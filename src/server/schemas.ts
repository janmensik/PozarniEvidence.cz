import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

const checkOutcomeSchema = z.enum(['Good', 'Needs Repair', 'Out of Service']);
const equipmentStatusSchema = z.enum([
  'Good',
  'Needs Check',
  'Overdue',
  'Needs Repair',
  'Out of Service',
]);
const userRoleSchema = z.enum(['admin', 'manager', 'specialist', 'user']);
const stationAssignableRoleSchema = z.enum(['manager', 'specialist', 'user']);

const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Validates that a string is a real ISO 8601 date (YYYY-MM-DD) or timezone-qualified
 * ISO 8601 timestamp (e.g. 2026-04-12T10:15:00.000Z or 2026-04-12T12:15:00+02:00)
 * and represents a valid calendar date (rejecting e.g. 2026-02-31).
 */
export function isValidIsoDateString(value: string): boolean {
  const trimmed = value.trim();
  const dateMatch = ISO_DATE_ONLY_RE.exec(trimmed);
  const dtMatch = dateMatch ? null : ISO_DATETIME_RE.exec(trimmed);
  const match = dateMatch || dtMatch;
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  // Verify calendar date doesn't roll over (e.g., Feb 30 -> Mar 2)
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    return false;
  }

  if (dtMatch) {
    const hour = Number(dtMatch[4]);
    const minute = Number(dtMatch[5]);
    const second = dtMatch[6] ? Number(dtMatch[6]) : 0;
    if (hour > 23 || minute > 59 || second > 59) return false;
  }

  const parsed = new Date(trimmed);
  return !Number.isNaN(parsed.getTime());
}

const MIN_AUDIT_YEAR = 2000;
const MAX_FUTURE_DRIFT_MS = 24 * 60 * 60 * 1000; // Allow up to 24h ahead for timezone offsets

export const isoDateStringSchema = z
  .string()
  .trim()
  .max(64, 'Datum je příliš dlouhé.')
  .refine(isValidIsoDateString, {
    message: 'Neplatný formát data (očekává se ISO 8601, např. 2026-04-12 nebo 2026-04-12T10:00:00Z).',
  });

export const inspectionDateSchema = isoDateStringSchema.refine(
  (val) => {
    const ms = new Date(val).getTime();
    const minMs = Date.UTC(MIN_AUDIT_YEAR, 0, 1);
    const maxMs = Date.now() + MAX_FUTURE_DRIFT_MS;
    return ms >= minMs && ms <= maxMs;
  },
  {
    message: 'Datum kontroly musí být od roku 2000 do dnešního dne (nelze zapisovat budoucí kontroly).',
  }
);

export const logsQuerySchema = z.object({
  equipmentId: z.string().trim().min(1).max(16).optional(),
  statusAfter: checkOutcomeSchema.optional(),
  fromDate: isoDateStringSchema.optional(),
  toDate: isoDateStringSchema.optional(),
  cursor: z.string().trim().min(1).max(160).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
});

export const periodicalCheckTaskSchema = z.object({
  id: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1, 'Název kontrolního úkonu je povinný.').max(240),
  intervalDays: z.coerce.number().int().min(0).max(3650),
  kind: z.enum(['check', 'maintenance']).optional(),
  afterEachUsage: z.boolean().optional(),
  performedByRole: z.string().trim().max(120).optional(),
  intervalLabel: z.string().trim().max(80).optional(),
  instructions: z.string().trim().max(500).optional(),
});

export const registerBodySchema = z.object({
  name: z.string().trim().min(1, 'Vyplňte jméno a příjmení.').max(120),
  email: z.string().trim().email('Zadejte platnou e-mailovou adresu.').max(254),
  password: z
    .string()
    .min(10, 'Heslo musí mít alespoň 10 znaků.')
    .max(128, 'Heslo je příliš dlouhé.'),
  inviteToken: z.string().trim().max(128).optional(),
});

export const loginBodySchema = z.object({
  email: z.string().trim().min(1, 'Zadejte e-mail a heslo.').max(254),
  password: z.string().min(1, 'Zadejte e-mail a heslo.').max(128),
});

export const changePasswordBodySchema = z.object({
  currentPassword: z.string().min(1, 'Zadejte současné heslo.').max(128),
  newPassword: z
    .string()
    .min(10, 'Nové heslo musí mít alespoň 10 znaků.')
    .max(128, 'Nové heslo je příliš dlouhé.'),
});

export const acceptInvitationBodySchema = z.object({
  token: z.string().trim().min(1, 'Chybí token pozvánky.').max(128),
});

const stationLocationInputSchema = z.union([
  z.string().trim().min(1).max(120),
  z.object({
    id: z.string().trim().max(100).optional().default(''),
    name: z.string().trim().min(1).max(120),
    codePrefix: z.string().trim().max(4).optional(),
    sortOrder: z.coerce.number().int().min(0).max(1000).optional(),
  }),
]);

export const settingsBodySchema = z.object({
  userName: z.string().trim().max(120).optional(),
  userEmail: z.string().trim().max(254).optional(),
  stationSettings: z.object({
    stationName: z.string().trim().min(1, 'Zadejte platný název jednotky.').max(150),
    stationCode: z.string().trim().max(100).optional().default(''),
    stationAddress: z.string().trim().max(200).optional().default(''),
    warningDaysBeforeDue: z.coerce.number().int().min(0).max(60).optional().default(3),
    onboardingCompleted: z.boolean().optional(),
    locations: z
      .array(stationLocationInputSchema)
      .min(1, 'Musí zůstat nastaveno alespoň jedno umístění jednotky.')
      .max(100),
  }),
});

export const inviteMemberBodySchema = z.object({
  email: z.string().trim().email('Zadejte platnou e-mailovou adresu.').max(254),
  role: stationAssignableRoleSchema.optional().default('user'),
});

export const updateMemberRoleBodySchema = z.object({
  role: stationAssignableRoleSchema,
});

export const adminUpdateUserBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  role: userRoleSchema.optional(),
  stationId: z.string().trim().max(100).nullable().optional(),
});

export const categoryBodySchema = z.object({
  id: z.string().trim().max(100).optional(),
  name: z.string().trim().min(1, 'Název kategorie je povinný.').max(160),
  defaultCheckIntervalDays: z.coerce.number().int().min(1).max(3650),
  defaultTasks: z.array(periodicalCheckTaskSchema).max(100).optional().default([]),
  defaultMaintenanceNotes: z.string().max(2000).optional().default(''),
});

export const createModelFromCategoryBodySchema = z.object({
  categoryId: z.string().trim().min(1, 'Kategorie je povinná.').max(100),
  name: z.string().trim().min(1, 'Název modelu je povinný.').max(160),
  manufacturer: z.string().trim().max(120).optional(),
  checkIntervalDays: z.coerce.number().int().min(1).max(3650).optional(),
});

export const upsertModelBodySchema = z.object({
  model: z.object({
    id: z.string().trim().max(100).optional(),
    categoryId: z.string().trim().min(1).max(100),
    name: z.string().trim().min(1, 'Název modelu je povinný.').max(160),
    manufacturer: z.string().trim().max(120).optional().nullable(),
    checkIntervalDays: z.coerce.number().int().min(1).max(3650),
    periodicalChecks: z.array(periodicalCheckTaskSchema).max(100).optional().default([]),
    maintenanceNotes: z.string().max(2000).optional().default(''),
    needsAdminReview: z.boolean().optional().default(false),
    createdAt: isoDateStringSchema.optional(),
    updatedAt: isoDateStringSchema.optional(),
  }),
  syncIntervalToExistingUnits: z.boolean().optional().default(false),
});

export const importCatalogCsvBodySchema = z.object({
  categories: z
    .array(categoryBodySchema.extend({ id: z.string().trim().min(1).max(100) }))
    .min(1, 'Ze souboru CSV nebyly načteny žádné kategorie.')
    .max(200, 'Import nesmí obsahovat více než 200 kategorií.'),
});

export const equipmentBodySchema = z.object({
  id: z.string().trim().max(16).optional(),
  name: z.string().trim().min(1, 'Název vybavení je povinný.').max(180),
  inventoryNumber: z.string().trim().max(100).optional().nullable(),
  serialNumber: z.string().trim().max(100).optional().nullable(),
  categoryId: z.string().trim().min(1, 'Kategorie je povinná.').max(100),
  modelId: z.string().trim().min(1, 'Model je povinný.').max(100),
  lastCheckDate: isoDateStringSchema.nullable().optional(),
  nextCheckDate: isoDateStringSchema.nullable().optional(),
  maintenanceFrequency: z.coerce.number().int().min(1).max(3650),
  locationId: z.string().trim().max(100).nullable().optional(),
  location: z.string().trim().max(120).optional().default(''),
  status: equipmentStatusSchema.optional().default('Good'),
  notes: z.string().max(2000).optional().default(''),
  customChecks: z.array(periodicalCheckTaskSchema).max(50).nullable().optional(),
  createdAt: isoDateStringSchema.optional(),
});

const RELOAD_PAGE_MESSAGE = 'Aplikace byla aktualizována. Obnovte prosím stránku a zapište kontrolu znovu.';

export const individualCheckBodySchema = z.object({
  checkDate: inspectionDateSchema.optional(),
  performedBy: z.string().trim().min(1, 'Vyplňte jméno provádějící osoby.').max(120),
  notes: z.string().max(2000).optional().default(''),
  statusAfter: checkOutcomeSchema,
  // Required: a page loaded before due dates per task sends only titles that it ticked by itself
  completedTaskIds: z.array(z.string().trim().max(100), RELOAD_PAGE_MESSAGE).max(100),
});

export const taskDateBodySchema = z.object({
  taskId: z.string().trim().min(1, 'Chybí úkon.').max(100),
  lastDoneAt: inspectionDateSchema,
});

export const maintenanceLogBodySchema = z.object({
  equipmentId: z.string().trim().min(1, 'Chybí ID vybavení.').max(16),
  checkDate: inspectionDateSchema.optional(),
  performedBy: z.string().trim().min(1, 'Vyplňte jméno provádějící osoby.').max(120),
  notes: z.string().max(2000).optional().default(''),
  statusAfter: checkOutcomeSchema,
  completedTasks: z.array(z.string().trim().max(240)).max(100).optional().default([]),
});

export const bulkCheckBodySchema = z.object({
  equipmentIds: z
    .array(z.string().trim().min(1).max(16))
    .min(1, 'Vyberte alespoň jednu položku vybavení.')
    .max(500, 'Hromadná kontrola podporuje maximálně 500 položek najednou.'),
  logData: z.object({
    performedBy: z.string().trim().min(1, 'Vyplňte jméno provádějící osoby.').max(120),
    notes: z.string().max(2000).optional().default(''),
    statusAfter: checkOutcomeSchema,
    sharedTaskTitles: z.array(z.string().trim().max(240), RELOAD_PAGE_MESSAGE).max(100),
  }),
});

export function validateBody<T extends z.ZodTypeAny>(schema: T) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const firstIssue = result.error.issues[0];
      res.status(400).json({
        error: firstIssue?.message || 'Neplatná vstupní data požadavku.',
      });
      return;
    }
    req.body = result.data;
    next();
  };
}
