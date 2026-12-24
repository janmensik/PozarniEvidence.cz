import 'dotenv/config';
import compression from 'compression';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import fs from 'fs';
import helmet from 'helmet';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from './src/db/index.ts';
import { runMigrations } from './src/db/migrate.ts';
import {
  requireAdmin,
  requireAuth,
  requireEquipmentCodeChange,
  requireManager,
  requireSpecialist,
  requireStation,
  type AuthRequest,
} from './src/middleware/auth.ts';
import { signSessionToken, warnIfInsecureSessionConfig } from './src/lib/authCrypto.ts';
import { buildInvitationMailtoUrl, sendStationInvitationEmail } from './src/services/mailer.ts';
import {
  DomainError,
  acceptStationInvitation,
  adminDeleteUser,
  adminListAllStations,
  adminListAllUsers,
  adminUpdateUser,
  archiveStationEquipment,
  authenticatePasswordUser,
  changeUserPassword,
  createMaintenanceLog,
  createModelFromCategoryDefaults,
  createStationForUnassignedUser,
  deleteModelById,
  disconnectStationMember,
  ensureAppSeeded,
  getAllCategories,
  getAllModels,
  getInvitationPreview,
  getPendingInvitationsForEmail,
  getRecentStationLogs,
  getStationInventory,
  getStationInvitations,
  getStationLogsPage,
  getStationMembers,
  importGlobalCatalogCategories,
  inviteOrConnectUserToStation,
  performStationBulkCheck,
  recordIndividualEquipmentCheck,
  registerPasswordUser,
  renameStationEquipment,
  revokeStationInvitation,
  setEquipmentTaskDate,
  toClientUser,
  toStationSettings,
  updateStationMemberRole,
  updateUserAndStationSettings,
  upsertCategory,
  upsertModel,
  upsertStationEquipment,
} from './src/db/repository.ts';
import {
  acceptInvitationBodySchema,
  adminUpdateUserBodySchema,
  bulkCheckBodySchema,
  categoryBodySchema,
  changePasswordBodySchema,
  createModelFromCategoryBodySchema,
  equipmentBodySchema,
  importCatalogCsvBodySchema,
  individualCheckBodySchema,
  inviteMemberBodySchema,
  loginBodySchema,
  logsQuerySchema,
  maintenanceLogBodySchema,
  registerBodySchema,
  settingsBodySchema,
  taskDateBodySchema,
  updateMemberRoleBodySchema,
  upsertModelBodySchema,
  validateBody,
} from './src/server/schemas.ts';
import type {
  BulkCheckFormData,
  CheckFormData,
  Equipment,
  EquipmentCategory,
  GlobalEquipmentModel,
  StationAssignableRole,
  StationSettings,
} from './src/types.ts';
import { isValidEquipmentId } from './src/utils.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SAFE_HOST_PATTERN = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void> | void
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as AuthRequest, res, next)).catch(next);
  };
}

function getAppOrigin(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  const forwardedProto = req.headers['x-forwarded-proto'];
  const rawProto =
    typeof forwardedProto === 'string' && forwardedProto.split(',')[0].trim()
      ? forwardedProto.split(',')[0].trim().toLowerCase()
      : (req.protocol || 'https').toLowerCase();
  const proto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
  const rawHost = (req.get('host') || '').trim();
  const safeHost = SAFE_HOST_PATTERN.test(rawHost) ? rawHost : 'localhost:3000';
  return `${proto}://${safeHost}`;
}

function createAuthRateLimiter(max: number, message: string) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: message },
  });
}

function resolveServerPort(): number {
  for (let i = 2; i < process.argv.length; i += 1) {
    const arg = process.argv[i];
    if (arg === '--port' || arg === '-p') {
      const parsed = Number(process.argv[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) return parsed;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) return parsed;
    }
  }
  const envPort = Number(process.env.PORT);
  return Number.isInteger(envPort) && envPort > 0 && envPort < 65536 ? envPort : 3000;
}

async function startServer() {
  const isDevServer =
    process.env.NODE_ENV === 'development' || process.env.npm_lifecycle_event === 'dev';

  // Outside development, bring the schema up to date before accepting traffic. If this fails, the
  // process exits, so Cloud Run rejects the new revision and keeps serving the previous one.
  // Not tied to NODE_ENV=production, which not every host sets.
  if (!isDevServer) {
    await runMigrations();
  }

  const app = express();
  const PORT = resolveServerPort();

  warnIfInsecureSessionConfig();
  if (process.env.NODE_ENV === 'production' && !process.env.APP_URL?.trim()) {
    console.warn(
      '[SECURITY] APP_URL is not set in production — falling back to sanitized Host header for invitation links. Set APP_URL explicitly.'
    );
  }

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers compatible with AI Studio iframe preview and Google OAuth popups
  app.use(
    helmet({
      frameguard: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      crossOriginEmbedderPolicy: false,
      contentSecurityPolicy: false,
    })
  );
  app.use(compression());

  // Larger JSON limit ONLY on admin CSV catalog import; tight 256kb default elsewhere
  const csvJsonParser = express.json({ limit: '2mb' });
  const defaultJsonParser = express.json({ limit: '256kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/catalog/import-csv') {
      csvJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  // Rate limiters on public & credential endpoints
  const loginLimiter = createAuthRateLimiter(
    15,
    'Příliš mnoho pokusů o přihlášení. Zkuste to prosím za 15 minut.'
  );
  const registerLimiter = createAuthRateLimiter(
    10,
    'Příliš mnoho pokusů o registraci. Zkuste to prosím za 15 minut.'
  );
  const passwordChangeLimiter = createAuthRateLimiter(
    10,
    'Příliš mnoho pokusů o změnu hesla. Zkuste to prosím za 15 minut.'
  );
  const invitePreviewLimiter = createAuthRateLimiter(
    30,
    'Příliš mnoho dotazů na ověření pozvánky. Zkuste to prosím později.'
  );

  // --- Health Probe (Cloud Run / Docker) ---

  app.get('/healthz', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.status(200).json({ ok: true });
    } catch (error) {
      console.error('Health check DB probe failed:', error);
      res.status(503).json({ ok: false });
    }
  });

  // --- Public Authentication & Invitation Preview ---

  app.post(
    '/api/auth/register',
    registerLimiter,
    validateBody(registerBodySchema),
    asyncHandler(async (req, res) => {
      await ensureAppSeeded();
      const body = req.body as {
        name: string;
        email: string;
        password: string;
        inviteToken?: string;
      };
      const dbUser = await registerPasswordUser({
        name: body.name,
        email: body.email,
        password: body.password,
        inviteToken: body.inviteToken,
      });

      const token = signSessionToken({
        uid: dbUser.uid,
        email: dbUser.email,
        tokenVersion: dbUser.tokenVersion,
      });
      res.status(201).json({
        token,
        user: toClientUser(dbUser),
        stationSettings: toStationSettings(dbUser),
      });
    })
  );

  app.post(
    '/api/auth/login',
    loginLimiter,
    validateBody(loginBodySchema),
    asyncHandler(async (req, res) => {
      await ensureAppSeeded();
      const body = req.body as { email: string; password: string };
      const dbUser = await authenticatePasswordUser({
        email: body.email,
        password: body.password,
      });

      const token = signSessionToken({
        uid: dbUser.uid,
        email: dbUser.email,
        tokenVersion: dbUser.tokenVersion,
      });
      res.json({
        token,
        user: toClientUser(dbUser),
        stationSettings: toStationSettings(dbUser),
      });
    })
  );

  app.post(
    '/api/auth/change-password',
    passwordChangeLimiter,
    requireAuth,
    validateBody(changePasswordBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as { currentPassword: string; newPassword: string };
      const updated = await changeUserPassword({
        uid: req.dbUser!.uid,
        currentPassword: body.currentPassword,
        newPassword: body.newPassword,
      });
      const token = signSessionToken({
        uid: updated.uid,
        email: updated.email,
        tokenVersion: updated.tokenVersion,
      });
      res.json({
        token,
        user: toClientUser(updated),
        stationSettings: toStationSettings(updated),
      });
    })
  );

  app.get(
    '/api/invitations/preview',
    invitePreviewLimiter,
    asyncHandler(async (req, res) => {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const preview = await getInvitationPreview(token);
      res.json(preview);
    })
  );

  // --- Authenticated Bootstrap & Session Profile ---

  app.get('/api/me', requireAuth, (req: AuthRequest, res) => {
    const dbUser = req.dbUser!;
    res.json({
      user: toClientUser(dbUser),
      stationSettings: toStationSettings(dbUser),
    });
  });

  app.get(
    '/api/bootstrap',
    requireAuth,
    asyncHandler(async (req, res) => {
      const dbUser = req.dbUser!;
      const emailVerified =
        req.firebaseUser?.email_verified === true &&
        req.firebaseUser.email?.toLowerCase() === dbUser.email.toLowerCase();
      const [categories, models, inventory, recentLogs, pendingInvitationsForUser] =
        await Promise.all([
          getAllCategories(),
          getAllModels(),
          dbUser.stationId
            ? getStationInventory(dbUser.stationId, dbUser.warningDaysBeforeDue)
            : Promise.resolve([]),
          dbUser.stationId ? getRecentStationLogs(dbUser.stationId, 10) : Promise.resolve([]),
          getPendingInvitationsForEmail(dbUser.email, emailVerified),
        ]);
      res.json({
        user: toClientUser(dbUser),
        stationSettings: toStationSettings(dbUser),
        categories,
        models,
        inventory,
        recentLogs,
        pendingInvitationsForUser,
      });
    })
  );

  app.post(
    '/api/account/create-station',
    requireAuth,
    asyncHandler(async (req, res) => {
      const updated = await createStationForUnassignedUser(req.dbUser!.uid);
      res.status(201).json({
        user: toClientUser(updated),
        stationSettings: toStationSettings(updated),
      });
    })
  );

  app.post(
    '/api/invitations/accept',
    requireAuth,
    validateBody(acceptInvitationBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as { token: string };
      const updated = await acceptStationInvitation(req.dbUser!, body.token);
      res.json({
        user: toClientUser(updated),
        stationSettings: toStationSettings(updated),
      });
    })
  );

  app.put(
    '/api/settings',
    requireAuth,
    requireManager,
    validateBody(settingsBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as {
        userName?: string;
        userEmail?: string;
        stationSettings: StationSettings;
      };
      const result = await updateUserAndStationSettings(req.dbUser!, {
        userName: typeof body.userName === 'string' ? body.userName : req.dbUser!.name,
        userEmail: typeof body.userEmail === 'string' ? body.userEmail : req.dbUser!.email,
        stationSettings: body.stationSettings,
      });
      res.json(result);
    })
  );

  // --- Firestation Team & Invitations (Manager / Admin) ---

  app.get(
    '/api/station/team',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      const stationId = req.dbUser!.stationId!;
      const [members, invitations] = await Promise.all([
        getStationMembers(stationId),
        getStationInvitations(stationId),
      ]);
      const origin = getAppOrigin(req);
      res.json({
        members,
        invitations: invitations.map((inv) => {
          const inviteUrl = `${origin}/?invite=${encodeURIComponent(inv.token)}`;
          return {
            ...inv,
            inviteUrl,
            mailtoUrl: buildInvitationMailtoUrl({
              toEmail: inv.email,
              stationName: req.dbUser!.stationName || 'Hasičská jednotka',
              inviterName: inv.invitedByName || req.dbUser!.name,
              role: inv.role,
              inviteUrl,
            }),
          };
        }),
      });
    })
  );

  app.post(
    '/api/station/members/invite',
    requireAuth,
    requireManager,
    validateBody(inviteMemberBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as { email: string; role: StationAssignableRole };
      const result = await inviteOrConnectUserToStation(req.dbUser!, {
        email: body.email,
        role: body.role,
      });

      if (result.mode === 'connected') {
        res.status(200).json({
          mode: 'connected',
          member: result.member,
        });
        return;
      }

      const origin = getAppOrigin(req);
      const inviteUrl = `${origin}/?invite=${encodeURIComponent(result.invitation.token)}`;
      const mailParams = {
        toEmail: result.invitation.email,
        stationName: req.dbUser!.stationName || 'Hasičská jednotka',
        inviterName: req.dbUser!.name,
        role: result.invitation.role,
        inviteUrl,
      };
      const mailtoUrl = buildInvitationMailtoUrl(mailParams);
      const emailResult = await sendStationInvitationEmail(mailParams);

      res.status(201).json({
        mode: 'invited',
        invitation: result.invitation,
        inviteUrl,
        mailtoUrl,
        emailSent: emailResult.sent,
        emailNotice: emailResult.reason,
        existingUserInOtherStation: result.existingUserInOtherStation,
      });
    })
  );

  app.put(
    '/api/station/members/:uid/role',
    requireAuth,
    requireManager,
    validateBody(updateMemberRoleBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as { role: StationAssignableRole };
      const updated = await updateStationMemberRole(req.dbUser!, req.params.uid, body.role);
      res.json(updated);
    })
  );

  app.delete(
    '/api/station/members/:uid',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      await disconnectStationMember(req.dbUser!, req.params.uid);
      res.status(204).end();
    })
  );

  app.delete(
    '/api/station/invitations/:id',
    requireAuth,
    requireManager,
    asyncHandler(async (req, res) => {
      await revokeStationInvitation(req.dbUser!.stationId!, req.params.id);
      res.status(204).end();
    })
  );

  // --- Global Admin User & Station Management ---

  app.get(
    '/api/admin/users',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const [allUsers, allStations] = await Promise.all([
        adminListAllUsers(),
        adminListAllStations(),
      ]);
      res.json({ users: allUsers, stations: allStations });
    })
  );

  app.put(
    '/api/admin/users/:uid',
    requireAuth,
    requireAdmin,
    validateBody(adminUpdateUserBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as {
        name?: string;
        role?: 'admin' | 'manager' | 'specialist' | 'user';
        stationId?: string | null;
      };
      const updated = await adminUpdateUser(req.dbUser!.uid, req.params.uid, {
        name: body.name,
        role: body.role,
        stationId: body.stationId,
      });
      res.json(updated);
    })
  );

  app.delete(
    '/api/admin/users/:uid',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      await adminDeleteUser(req.dbUser!.uid, req.params.uid);
      res.status(204).end();
    })
  );

  // --- Global Equipment Categories (Read-only for everyone, Write for Admin only) ---

  app.get(
    '/api/categories',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const categories = await getAllCategories();
      res.json(categories);
    })
  );

  app.put(
    '/api/categories/:id',
    requireAuth,
    requireAdmin,
    validateBody(categoryBodySchema),
    asyncHandler(async (req, res) => {
      const category = req.body as EquipmentCategory;
      const saved = await upsertCategory({ ...category, id: req.params.id });
      res.json(saved);
    })
  );

  // --- Global Equipment Models (Read-only for everyone, Write for Admin only) ---

  app.get(
    '/api/models',
    requireAuth,
    asyncHandler(async (_req, res) => {
      const models = await getAllModels();
      res.json(models);
    })
  );

  app.post(
    '/api/models/from-category',
    requireAuth,
    requireAdmin,
    validateBody(createModelFromCategoryBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as {
        categoryId: string;
        name: string;
        manufacturer?: string;
        checkIntervalDays?: number;
      };
      const created = await createModelFromCategoryDefaults({
        categoryId: body.categoryId,
        name: body.name,
        manufacturer: body.manufacturer,
        checkIntervalDays: body.checkIntervalDays,
        createdByAdmin: true,
      });
      res.status(201).json(created);
    })
  );

  app.put(
    '/api/models/:id',
    requireAuth,
    requireAdmin,
    validateBody(upsertModelBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as {
        model: GlobalEquipmentModel;
        syncIntervalToExistingUnits: boolean;
      };
      const saved = await upsertModel(
        { ...body.model, id: req.params.id },
        body.syncIntervalToExistingUnits,
        req.dbUser!.stationId
      );
      res.json(saved);
    })
  );

  app.delete(
    '/api/models/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      await deleteModelById(req.params.id);
      res.status(204).end();
    })
  );

  app.post(
    '/api/catalog/import-csv',
    requireAuth,
    requireAdmin,
    validateBody(importCatalogCsvBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as { categories: EquipmentCategory[] };
      const summary = await importGlobalCatalogCategories(body.categories);
      res.json(summary);
    })
  );

  // --- Station Inventory (Read: all station roles; Edit/Delete: Specialist, Manager, Admin) ---

  app.get(
    '/api/inventory',
    requireAuth,
    requireStation,
    asyncHandler(async (req, res) => {
      const dbUser = req.dbUser!;
      const items = await getStationInventory(dbUser.stationId!, dbUser.warningDaysBeforeDue);
      res.json(items);
    })
  );

  app.put(
    '/api/inventory/:id',
    requireAuth,
    requireSpecialist,
    validateBody(equipmentBodySchema),
    asyncHandler(async (req, res) => {
      const item = req.body as Equipment;
      const targetId = req.params.id.trim().toUpperCase();
      if (!isValidEquipmentId(targetId)) {
        res.status(400).json({ error: 'ID vybavení musí mít přesně 6 znaků (A-Z, 0-9).' });
        return;
      }
      const dbUser = req.dbUser!;
      const saved = await upsertStationEquipment(
        dbUser.stationId!,
        dbUser.warningDaysBeforeDue,
        { ...item, id: targetId }
      );
      res.json(saved);
    })
  );

  app.put(
    '/api/inventory/:oldId/rename',
    requireAuth,
    requireEquipmentCodeChange,
    validateBody(equipmentBodySchema),
    asyncHandler(async (req, res) => {
      const newItem = req.body as Equipment;
      if (!newItem.id || !isValidEquipmentId(newItem.id)) {
        res.status(400).json({ error: 'Nové ID vybavení musí mít přesně 6 znaků (A-Z, 0-9).' });
        return;
      }
      const dbUser = req.dbUser!;
      const renamed = await renameStationEquipment(
        dbUser.stationId!,
        dbUser.warningDaysBeforeDue,
        req.params.oldId,
        newItem
      );
      res.json(renamed);
    })
  );

  app.delete(
    '/api/inventory/:id',
    requireAuth,
    requireSpecialist,
    asyncHandler(async (req, res) => {
      await archiveStationEquipment(req.dbUser!.stationId!, req.params.id);
      res.status(204).end();
    })
  );

  // --- Individual Equipment Check (All station roles including 'user') ---

  app.post(
    '/api/inventory/:id/check',
    requireAuth,
    requireStation,
    validateBody(individualCheckBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as Omit<CheckFormData, 'checkDate'> & { checkDate?: string };
      const dbUser = req.dbUser!;
      const result = await recordIndividualEquipmentCheck(
        dbUser.stationId!,
        dbUser.uid,
        dbUser.warningDaysBeforeDue,
        req.params.id,
        body
      );
      res.status(201).json(result);
    })
  );

  app.put(
    '/api/inventory/:id/task-date',
    requireAuth,
    requireSpecialist,
    validateBody(taskDateBodySchema),
    asyncHandler(async (req, res) => {
      const dbUser = req.dbUser!;
      const updated = await setEquipmentTaskDate(
        dbUser.stationId!,
        dbUser.warningDaysBeforeDue,
        req.params.id,
        dbUser.name,
        req.body as { taskId: string; lastDoneAt: string }
      );
      res.json(updated);
    })
  );

  // --- Maintenance Logs & Bulk Checks ---

  app.get(
    '/api/logs',
    requireAuth,
    requireStation,
    asyncHandler(async (req, res) => {
      const parsedQuery = logsQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        const firstIssue = parsedQuery.error.issues[0];
        res.status(400).json({
          error: firstIssue?.message || 'Neplatné parametry dotazu historie.',
        });
        return;
      }
      const page = await getStationLogsPage(req.dbUser!.stationId!, parsedQuery.data);
      res.json(page);
    })
  );

  app.post(
    '/api/logs',
    requireAuth,
    requireStation,
    validateBody(maintenanceLogBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as {
        equipmentId: string;
        checkDate?: string;
        performedBy: string;
        notes: string;
        statusAfter: 'Good' | 'Needs Repair' | 'Out of Service';
        completedTasks: string[];
      };
      const created = await createMaintenanceLog(req.dbUser!.stationId!, req.dbUser!.uid, {
        equipmentId: body.equipmentId,
        checkDate: body.checkDate,
        performedBy: body.performedBy,
        notes: body.notes,
        statusAfter: body.statusAfter,
        completedTasks: body.completedTasks,
      });
      res.status(201).json(created);
    })
  );

  app.post(
    '/api/checks/bulk',
    requireAuth,
    requireSpecialist,
    validateBody(bulkCheckBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as {
        equipmentIds: string[];
        logData: BulkCheckFormData;
      };
      const dbUser = req.dbUser!;
      const result = await performStationBulkCheck(
        dbUser.stationId!,
        dbUser.uid,
        dbUser.warningDaysBeforeDue,
        body.equipmentIds,
        body.logData
      );
      res.json(result);
    })
  );

  // Return JSON 404 for unknown /api/* endpoints instead of falling through to SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Požadovaný API endpoint neexistuje.' });
  });

  // --- Central API Error Middleware ---
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof DomainError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'Neplatný formát JSON požadavku.' });
      return;
    }
    console.error(`API error on ${req.method} ${req.path}:`, err);
    res.status(500).json({ error: 'Nastala neočekávaná chyba serveru. Zkuste to prosím znovu.' });
  });

  // --- Frontend Serving (Vite dev middleware or static dist build) ---

  const distDir = path.resolve(__dirname, 'dist');
  const hasDistBuild = fs.existsSync(path.join(distDir, 'index.html'));
  const shouldUseViteDev = process.env.NODE_ENV !== 'production' && (isDevServer || !hasDistBuild);

  let mountedViteDev = false;
  if (shouldUseViteDev) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      mountedViteDev = true;
    } catch (err) {
      if (!hasDistBuild) {
        throw err;
      }
      console.warn('Vite dev middleware unavailable; falling back to static dist build.');
    }
  }

  if (!mountedViteDev) {
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        immutable: true,
        maxAge: '1y',
      })
    );
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Run one-time startup seed eagerly (non-fatal if DB is waking from scale-to-zero; routes also guard lazily)
  void ensureAppSeeded().catch((err) => {
    console.warn('Initial startup seed check deferred until first request:', err?.message || err);
  });

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`PožárníEvidence server listening on http://0.0.0.0:${PORT}`);
  });

  // Graceful shutdown for Cloud Run / container SIGTERM & SIGINT
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down PožárníEvidence server gracefully...`);
    server.close(() => {
      pool
        .end()
        .catch((err) => console.error('Error closing PostgreSQL pool:', err))
        .finally(() => process.exit(0));
    });
    setTimeout(() => {
      console.error('Forced shutdown after timeout.');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
