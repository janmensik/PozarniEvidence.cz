# PožárníEvidence — Firestation Equipment & Inspection Manager

**PožárníEvidence** is a multi-tenant web application for fire departments and volunteer firefighting units (JSDH / HZS) to manage station equipment inventory, track periodic safety inspections and maintenance logs, generate printable QR labels, and coordinate unit teams.

> **Full Technical Documentation:** See **[APP.md](./APP.md)** for a complete specification of the architecture, technology stack, business logic (including RBAC, authentication, and the 6-character equipment code standard), PostgreSQL database schema, REST API endpoints, and deployment pipeline.

---

## Key Features

- **Multi-Tenant Firestations**: Each firestation maintains isolated Places (vehicles, boats, garages, storage rooms), equipment inventory, custom periodic checks, and inspection history.
- **Dual Authentication**: Sign in or register with any **email + password** or via **Google OAuth**. New standalone registrants automatically become the Manager (`Správce`) of a brand-new firestation with a guided setup wizard.
- **4-Tier Role-Based Access Control (RBAC)**:
  - **Admin**: Manages all users globally and edits the shared global catalog of equipment categories, models, and default periodic checks.
  - **Manager (`Správce`)**: Configures station settings and Places, invites/connects/disconnects team members, assigns station roles, and manages station inventory.
  - **Specialist (`Technik`)**: Adds/edits/copies/archives station equipment, customizes per-item periodic checks, and records individual or bulk inspections.
  - **User (`Uživatel`)**: Views station inventory and check schedules and records individual inspections.
- **Structured 6-Character Equipment Codes & QR Labels**:
  - Uses a 27-character safe alphabet (`0–9` and 17 unambiguous uppercase letters) omitting 9 visually ambiguous letters (`O, Q, I, L, Z, S, G, B, U`) with automatic lookalike correction (`O/Q→0`, `I/L→1`, `Z→2`, `S→5`, `G→6`, `B→8`, `U→V`) on manual entry and lookup (exact legacy IDs always match first).
  - Starts with a customizable 2-character Place prefix (e.g., `CA` for CAS 30R, `DA` for Dopravní automobil, `CN` for Člun) followed by 3 semi-random characters and a **GF(27) finite-field** check character for 100% single-character and any-distance two-character transposition detection.
  - Built-in camera QR scanner, manual lookup with auto-correction & typo diagnostics, canonical deep-link QR labels (`/item/XXXXXX` opening directly into the item's inspection view), printable QR label sheets, and CSV export.
- **PostgreSQL-Only Persistence & Paginated Audit History**: Powered by PostgreSQL (Cloud SQL) and Drizzle ORM with zero Firestore dependency (Firebase is used strictly for optional Google OAuth sign-in), cursor-paginated inspection history with server-side status/date filters, and set-based batched SQL bulk checks.

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js 22+** (required for native TypeScript execution in production)
- **PostgreSQL** database (local or Google Cloud SQL)

### Setup

1. **Install dependencies**
   ```bash
   npm ci
   ```

2. **Configure environment variables**
   Copy `.env.example` to `.env` and fill in your PostgreSQL credentials (and optional SMTP settings for automatic invitation emails):
   ```bash
   cp .env.example .env
   ```

3. **Create or update the database schema**
   ```bash
   npm run db:migrate
   ```

4. **Start the development server** (runs Express API + Vite dev middleware on port `3000`)
   ```bash
   npm run dev
   ```

### Available Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Starts Express + Vite dev server via `tsx server.ts` on port `3000` |
| `npm run build` | Builds the production React frontend bundle into `dist/` |
| `npm run start` | Runs the production Node.js 22 server (`node server.ts`) serving `dist/` and `/api/*` |
| `npm run clean` | Cross-platform removal of the `dist/` build output |
| `npm run lint` | Runs strict TypeScript (`"strict": true`) typechecking (`tsc --noEmit`) |
| `npm test` | Runs Vitest unit & PostgreSQL repository integration tests (`vitest run`); the integration tests are skipped unless `SQL_*` variables point to a database |
| `npm run db:generate` | Creates a migration in `src/db/migrations` after a change to `src/db/schema.ts` |
| `npm run db:migrate` | Applies pending migrations to the configured database |

---

## Deployment

PožárníEvidence includes a multi-stage non-root `Dockerfile` (`node:22-slim` with `/healthz` healthcheck) and a GitHub Actions workflow (`.github/workflows/deploy.yml`) that typechecks, tests against PostgreSQL, and builds every pull request and push to `main`, then redeploys `main` to **Google Cloud Run**. Database migrations run when the new version starts.

See **[APP.md](./APP.md)** for full environment variable documentation, Cloud Run CI/CD secrets/variables setup, database schema details, and system architecture.
