import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client, escapeIdentifier } from 'pg';

const MIGRATIONS_FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

// Any constant works as long as every instance uses the same one
const MIGRATION_LOCK_ID = 727_151_150;

const CONNECT_RETRY_DELAY_MS = 5_000;
const CONNECT_DEADLINE_MS = 120_000;

function createMigrationClient(): Client {
  const { SQL_ADMIN_USER, SQL_ADMIN_PASSWORD } = process.env;
  const useAdmin = Boolean(SQL_ADMIN_USER && SQL_ADMIN_PASSWORD);
  return new Client({
    host: process.env.SQL_HOST,
    database: process.env.SQL_DB_NAME,
    user: useAdmin ? SQL_ADMIN_USER : process.env.SQL_USER,
    password: useAdmin ? SQL_ADMIN_PASSWORD : process.env.SQL_PASSWORD,
    connectionTimeoutMillis: 15_000,
  });
}

/** SQLSTATE classes 28 (invalid credentials) and 3D (unknown database) do not fix themselves. */
function isPermanentConnectError(err: unknown): boolean {
  const code = (err as { code?: string }).code ?? '';
  return code.startsWith('28') || code.startsWith('3D');
}

/** Waits for a database that is still waking up from scale-to-zero. */
async function connectWithRetry(): Promise<Client> {
  const deadline = Date.now() + CONNECT_DEADLINE_MS;
  for (;;) {
    const client = createMigrationClient();
    // Without a listener, a connection lost while idle would crash the process
    client.on('error', (err) => console.warn('Migration connection error:', err.message));
    try {
      await client.connect();
      return client;
    } catch (err) {
      await client.end().catch(() => {});
      if (isPermanentConnectError(err) || Date.now() + CONNECT_RETRY_DELAY_MS > deadline) throw err;
      console.warn('Database not reachable yet, retrying:', (err as Error).message);
      await new Promise((resolve) => setTimeout(resolve, CONNECT_RETRY_DELAY_MS));
    }
  }
}

/**
 * Applies pending migrations from src/db/migrations. Each run is one transaction, so a failed
 * migration changes nothing. Concurrent instances wait for each other on an advisory lock.
 */
export async function runMigrations(): Promise<void> {
  // Without a host, pg silently tries localhost, which hides the missing configuration
  const missing = ['SQL_HOST', 'SQL_DB_NAME', 'SQL_USER'].filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`Database is not configured. Missing environment variables: ${missing.join(', ')}`);
  }

  const client = await connectWithRetry();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);

    // Tables created by the admin account must stay usable by the account the app runs as
    const appUser = process.env.SQL_USER;
    if (appUser && client.user !== appUser) {
      const grantee = escapeIdentifier(appUser);
      await client.query(
        `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${grantee}`
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${grantee}`
      );
    }

    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMigrations()
    .then(() => console.log('Database schema is up to date.'))
    .catch((err) => {
      console.error('Database migration failed:', err);
      process.exit(1);
    });
}
