import crypto from 'crypto';
import { addDays, parseISO } from 'date-fns';
import { and, asc, count, desc, eq, gte, getTableColumns, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { isValidIsoDateString } from '../server/schemas.ts';
import {
  ARCHIVED_EQUIPMENT_STATUS,
  equipment,
  equipmentCategories,
  equipmentTaskSchedules,
  globalModels,
  maintenanceLogs,
  stationInvitations,
  stationLocations,
  stations,
  users,
} from './schema.ts';
import {
  createInitialCategories,
  createInitialEquipment,
  createInitialLogs,
  createInitialModels,
} from '../mockData.ts';
import {
  DUMMY_PASSWORD_HASH,
  generateInviteToken,
  generateLocalUid,
  generateStationId,
  hashPassword,
  isValidEmail,
  needsPasswordRehash,
  verifyPassword,
} from '../lib/authCrypto.ts';
import type {
  BulkCheckFormData,
  CheckFormData,
  CheckOutcome,
  Equipment,
  EquipmentCategory,
  GlobalEquipmentModel,
  InvitePreview,
  MaintenanceLog,
  PeriodicalCheckTask,
  RecipientInvitation,
  StationAssignableRole,
  StationInvitation,
  StationLocation,
  StationMember,
  StationSettings,
  StationSummary,
  TaskDate,
  User,
  UserRole,
} from '../types.ts';
import {
  computeEquipmentStatus,
  diagnoseEquipmentId,
  isValidPlacePrefix,
  suggestPlacePrefix,
} from '../utils.ts';
import {
  getInitialTaskDates,
  getMostUrgentTask,
  getTaskSchedule,
  resolveEquipmentTasks,
} from '../taskSchedule.ts';

export const DEFAULT_STATION_ID = 'station-01';
/** Matches equipment still in the inventory (archived items keep their row and history). */
const isActiveEquipment = ne(equipment.status, ARCHIVED_EQUIPMENT_STATUS);
const VALID_ROLES: UserRole[] = ['admin', 'manager', 'specialist', 'user'];
const VALID_STATION_ROLES: StationAssignableRole[] = ['manager', 'specialist', 'user'];

function getBootstrapAdminEmail(): string | null {
  const configured = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  return configured && isValidEmail(configured) ? configured : null;
}

export const DEFAULT_STATION_LOCATIONS: StationLocation[] = [
  { id: 'loc-cas-30r', name: 'CAS 30R', codePrefix: 'CA', sortOrder: 0 },
  { id: 'loc-da', name: 'DA (Dopravní automobil)', codePrefix: 'DA', sortOrder: 1 },
  { id: 'loc-boat', name: 'Člun', codePrefix: 'CN', sortOrder: 2 },
  { id: 'loc-garage', name: 'Jednotka · Garáž', codePrefix: 'AR', sortOrder: 3 },
  { id: 'loc-storage', name: 'Jednotka · Sklad', codePrefix: 'KA', sortOrder: 4 },
  { id: 'loc-trailer', name: 'Technický přívěs', codePrefix: 'TP', sortOrder: 5 },
];

export interface DbUserWithStation {
  id: number;
  uid: string;
  email: string;
  name: string;
  role: UserRole;
  authProvider: 'google' | 'password' | 'both';
  tokenVersion: number;
  stationId: string | null;
  stationName: string | null;
  stationCode: string;
  stationAddress: string;
  warningDaysBeforeDue: number;
  onboardingCompleted: boolean;
  locations: StationLocation[];
}

export class DomainError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

const MIN_AUDIT_TIMESTAMP_MS = Date.UTC(2000, 0, 1);
const MAX_INSPECTION_FUTURE_DRIFT_MS = 24 * 60 * 60 * 1000;

function parseStrictIsoDate(raw: string, fieldLabel = 'Datum'): Date {
  const trimmed = raw.trim();
  if (!isValidIsoDateString(trimmed)) {
    throw new DomainError(
      `${fieldLabel} má neplatný formát (očekává se ISO 8601, např. 2026-04-12 nebo 2026-04-12T10:00:00Z).`,
      400
    );
  }
  const parsed = parseISO(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new DomainError(`${fieldLabel} není platné datum.`, 400);
  }
  return parsed;
}

function parseOptionalStrictIsoDate(
  raw: string | null | undefined,
  fieldLabel = 'Datum'
): Date | null {
  if (raw == null || raw === '') return null;
  return parseStrictIsoDate(raw, fieldLabel);
}

function parseStrictInspectionDate(raw: string | undefined): Date {
  if (raw === undefined) return new Date();
  const parsed = parseStrictIsoDate(raw, 'Datum kontroly');
  const ms = parsed.getTime();
  if (ms < MIN_AUDIT_TIMESTAMP_MS || ms > Date.now() + MAX_INSPECTION_FUTURE_DRIFT_MS) {
    throw new DomainError(
      'Datum kontroly musí být od roku 2000 do dnešního dne (nelze zapisovat budoucí kontroly).',
      400
    );
  }
  return parsed;
}

export interface LogsPageResult {
  items: MaintenanceLog[];
  nextCursor: string | null;
  hasMore: boolean;
  totalCount: number;
}

export interface LogsPageQuery {
  equipmentId?: string;
  statusAfter?: CheckOutcome;
  fromDate?: string;
  toDate?: string;
  cursor?: string;
  limit?: number;
}

function encodeLogCursor(checkDate: Date, id: string): string {
  return `${checkDate.toISOString()}|${id}`;
}

function decodeLogCursor(rawCursor: string): { checkDate: Date; id: string } {
  const separatorIndex = rawCursor.indexOf('|');
  if (separatorIndex <= 0 || separatorIndex === rawCursor.length - 1) {
    throw new DomainError('Neplatný kurzor stránkování historie.', 400);
  }
  const datePart = rawCursor.slice(0, separatorIndex);
  const idPart = rawCursor.slice(separatorIndex + 1).trim();
  if (!idPart || idPart.length > 100) {
    throw new DomainError('Neplatný kurzor stránkování historie.', 400);
  }
  const parsedDate = parseStrictIsoDate(datePart, 'Kurzor historie');
  return { checkDate: parsedDate, id: idPart };
}

function normalizeRole(role: string): UserRole {
  if (VALID_ROLES.includes(role as UserRole)) {
    return role as UserRole;
  }
  return 'user';
}

function sanitizeIncomingLocations(input: unknown): StationLocation[] {
  if (!Array.isArray(input)) return [];
  const seenNames = new Set<string>();
  const seenPrefixes = new Set<string>();
  const pending: { id: string; name: string; rawPrefix: string }[] = [];

  for (const raw of input) {
    let rawId = '';
    let rawName = '';
    let rawPrefix = '';
    if (typeof raw === 'string') {
      rawName = raw;
    } else if (raw && typeof raw === 'object') {
      const obj = raw as { id?: unknown; name?: unknown; codePrefix?: unknown };
      rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
      rawName = typeof obj.name === 'string' ? obj.name : '';
      rawPrefix = typeof obj.codePrefix === 'string' ? obj.codePrefix.trim().toUpperCase() : '';
    } else {
      continue;
    }

    const trimmedName = rawName.trim().slice(0, 120);
    if (!trimmedName) continue;
    const key = trimmedName.toLowerCase();
    if (seenNames.has(key)) {
      throw new DomainError(`Umístění „${trimmedName}“ je v seznamu uvedeno vícekrát.`, 400);
    }
    seenNames.add(key);

    if (rawPrefix) {
      if (!isValidPlacePrefix(rawPrefix)) {
        throw new DomainError(
          `Prefix „${rawPrefix}“ pro umístění „${trimmedName}“ musí mít přesně 2 povolené znaky (0–9 a 17 písmen bez O, Q, I, L, Z, S, G, B, U).`,
          400
        );
      }
      if (seenPrefixes.has(rawPrefix)) {
        throw new DomainError(
          `Prefix „${rawPrefix}“ je použit u více umístění. Každé umístění musí mít unikátní 2znakový prefix.`,
          400
        );
      }
      seenPrefixes.add(rawPrefix);
    }

    pending.push({ id: rawId, name: trimmedName, rawPrefix });
    if (pending.length >= 100) break;
  }

  return pending.map((item, idx) => {
    let prefix = item.rawPrefix;
    if (!prefix) {
      prefix = suggestPlacePrefix(item.name, seenPrefixes);
      seenPrefixes.add(prefix);
    }
    return {
      id: item.id,
      name: item.name,
      codePrefix: prefix,
      sortOrder: idx,
    };
  });
}

function sanitizeCustomChecks(input: unknown): PeriodicalCheckTask[] | null {
  if (input === null || input === undefined) return null;
  if (!Array.isArray(input)) return null;

  const cleaned: PeriodicalCheckTask[] = [];
  for (let i = 0; i < input.length && cleaned.length < 50; i++) {
    const raw = input[i];
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Partial<PeriodicalCheckTask>;
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 240) : '';
    if (!title) continue;
    const parsedDays = Number(obj.intervalDays);
    const intervalDays = Number.isFinite(parsedDays)
      ? Math.max(0, Math.min(3650, Math.round(parsedDays)))
      : 0;
    cleaned.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim().slice(0, 100)
          : `custom-task-${Date.now()}-${i}`,
      title,
      intervalDays,
      kind: obj.kind === 'maintenance' ? 'maintenance' : 'check',
      afterEachUsage: Boolean(obj.afterEachUsage),
      performedByRole:
        typeof obj.performedByRole === 'string' && obj.performedByRole.trim()
          ? obj.performedByRole.trim().slice(0, 120)
          : undefined,
      intervalLabel:
        typeof obj.intervalLabel === 'string' && obj.intervalLabel.trim()
          ? obj.intervalLabel.trim().slice(0, 80)
          : undefined,
      instructions:
        typeof obj.instructions === 'string' && obj.instructions.trim()
          ? obj.instructions.trim().slice(0, 500)
          : undefined,
    });
  }

  return cleaned;
}

function formatDisplayName(email: string, displayName?: string): string {
  if (displayName && displayName.trim()) {
    return displayName.trim().slice(0, 120);
  }
  const localPart = email.split('@')[0] || 'Uživatel';
  return localPart
    .split(/[._-]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase())
    .join(' ');
}

function toIsoString(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return value;
}

function mapCategoryRow(row: typeof equipmentCategories.$inferSelect): EquipmentCategory {
  return {
    id: row.id,
    name: row.name,
    defaultCheckIntervalDays: row.defaultCheckIntervalDays,
    defaultTasks: Array.isArray(row.defaultTasks) ? row.defaultTasks : [],
    defaultMaintenanceNotes: row.defaultMaintenanceNotes ?? '',
  };
}

function mapModelRow(row: typeof globalModels.$inferSelect): GlobalEquipmentModel {
  return {
    id: row.id,
    categoryId: row.categoryId,
    name: row.name,
    manufacturer: row.manufacturer ?? undefined,
    checkIntervalDays: row.checkIntervalDays,
    periodicalChecks: Array.isArray(row.periodicalChecks) ? row.periodicalChecks : [],
    maintenanceNotes: row.maintenanceNotes ?? '',
    needsAdminReview: row.needsAdminReview,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

type EquipmentRow = typeof equipment.$inferSelect;
type DbExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

function mapEquipmentRow(
  row: EquipmentRow,
  warningDaysBeforeDue: number,
  modelTasks: PeriodicalCheckTask[],
  taskDates: Record<string, TaskDate>,
  locationNameById?: Map<string, string>
): Equipment {
  const resolvedLocation =
    (row.locationId && locationNameById?.get(row.locationId)) || row.location || '';
  const base: Equipment = {
    id: row.id,
    name: row.name,
    inventoryNumber: row.inventoryNumber ?? undefined,
    serialNumber: row.serialNumber ?? undefined,
    categoryId: row.categoryId,
    modelId: row.modelId,
    lastCheckDate: toIsoString(row.lastCheckDate),
    nextCheckDate: null,
    maintenanceFrequency: row.maintenanceFrequency,
    locationId: row.locationId ?? null,
    location: resolvedLocation,
    status: row.status as Equipment['status'],
    notes: row.notes ?? '',
    customChecks: Array.isArray(row.customChecks) ? row.customChecks : null,
    taskDates,
    createdAt: row.createdAt.toISOString(),
  };
  const schedule = getTaskSchedule(base, modelTasks, warningDaysBeforeDue);
  base.nextCheckDate = getMostUrgentTask(schedule)?.nextDueAt ?? null;
  return {
    ...base,
    status: computeEquipmentStatus(base, new Date(), warningDaysBeforeDue),
  };
}

async function loadModelTasks(
  executor: DbExecutor,
  rows: Pick<EquipmentRow, 'modelId'>[]
): Promise<Map<string, PeriodicalCheckTask[]>> {
  const modelIds = Array.from(new Set(rows.map((row) => row.modelId)));
  if (modelIds.length === 0) return new Map();
  const models = await executor
    .select({ id: globalModels.id, tasks: globalModels.periodicalChecks })
    .from(globalModels)
    .where(inArray(globalModels.id, modelIds));
  return new Map(models.map((model) => [model.id, model.tasks]));
}

/** Maps rows to items whose due date and status follow from the dates of their tasks. */
async function toEquipment(
  executor: DbExecutor,
  rows: EquipmentRow[],
  warningDaysBeforeDue: number,
  locationNameById?: Map<string, string>
): Promise<Equipment[]> {
  if (rows.length === 0) return [];
  const modelTasks = await loadModelTasks(executor, rows);
  const dateRows = await executor
    .select()
    .from(equipmentTaskSchedules)
    .where(
      inArray(
        equipmentTaskSchedules.equipmentId,
        rows.map((row) => row.id)
      )
    );

  const datesByItem = new Map<string, Record<string, TaskDate>>();
  for (const row of dateRows) {
    const dates = datesByItem.get(row.equipmentId) ?? {};
    dates[row.taskId] = {
      lastDoneAt: toIsoString(row.lastDoneAt),
      startsAt: toIsoString(row.startsAt),
      enteredBy: row.enteredBy ?? undefined,
      enteredAt: toIsoString(row.enteredAt) ?? undefined,
    };
    datesByItem.set(row.equipmentId, dates);
  }

  return rows.map((row) =>
    mapEquipmentRow(
      row,
      warningDaysBeforeDue,
      modelTasks.get(row.modelId) ?? [],
      datesByItem.get(row.id) ?? {},
      locationNameById
    )
  );
}

async function insertInitialTaskDates(
  executor: DbExecutor,
  item: Pick<
    Equipment,
    'id' | 'customChecks' | 'maintenanceFrequency' | 'lastCheckDate' | 'createdAt'
  >,
  modelTasks: PeriodicalCheckTask[]
): Promise<void> {
  const values = Object.entries(getInitialTaskDates(item, modelTasks)).map(([taskId, date]) => ({
    equipmentId: item.id,
    taskId,
    lastDoneAt: parseOptionalStrictIsoDate(date.lastDoneAt),
    startsAt: parseOptionalStrictIsoDate(date.startsAt),
  }));
  if (values.length > 0) {
    await executor.insert(equipmentTaskSchedules).values(values).onConflictDoNothing();
  }
}

function mapLogRow(row: typeof maintenanceLogs.$inferSelect): MaintenanceLog {
  return {
    id: row.id,
    equipmentId: row.equipmentId,
    checkDate: row.checkDate.toISOString(),
    performedBy: row.performedBy,
    notes: row.notes ?? '',
    statusAfter: row.statusAfter,
    completedTasks: Array.isArray(row.completedTasks) ? row.completedTasks : [],
  };
}

const logWithEquipmentColumns = {
  ...getTableColumns(maintenanceLogs),
  equipmentName: equipment.name,
  equipmentStatus: equipment.status,
};

function mapLogWithEquipmentRow(
  row: typeof maintenanceLogs.$inferSelect & { equipmentName: string; equipmentStatus: string }
): MaintenanceLog {
  return {
    ...mapLogRow(row),
    equipmentName: row.equipmentName,
    equipmentArchived: row.equipmentStatus === ARCHIVED_EQUIPMENT_STATUS,
  };
}

function mapInvitationRow(
  row: typeof stationInvitations.$inferSelect,
  stationName?: string
): StationInvitation {
  return {
    id: row.id,
    stationId: row.stationId,
    stationName,
    email: row.email,
    role: row.role,
    token: row.token,
    status: row.status,
    invitedByName: row.invitedByName,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

let seedPromise: Promise<void> | null = null;
let seeded = false;

/**
 * Lazily seeds the default station, global JSDH/CAS 30R categories, built-in models,
 * and starter equipment/logs ONLY if the database is empty. Starter equipment is added only together
 * with the newly created default station, never to an existing one. Never executes at module load.
 */
export async function ensureAppSeeded(): Promise<void> {
  if (seeded) return;
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    try {
      const createdDefaultStation = await db
        .insert(stations)
        .values({
          id: DEFAULT_STATION_ID,
          name: 'JSDH Jednotka 01',
          code: 'JPO II · Jednotka 01',
          address: '',
          warningDaysBeforeDue: 3,
          onboardingCompleted: true,
          locations: DEFAULT_STATION_LOCATIONS.map((l) => l.name),
        })
        .onConflictDoNothing({ target: stations.id })
        .returning({ id: stations.id });

      const [{ value: categoryCount }] = await db
        .select({ value: count() })
        .from(equipmentCategories);

      if (categoryCount === 0) {
        const initialCategories = createInitialCategories();
        for (const cat of initialCategories) {
          await db
            .insert(equipmentCategories)
            .values({
              id: cat.id,
              name: cat.name,
              defaultCheckIntervalDays: cat.defaultCheckIntervalDays,
              defaultTasks: cat.defaultTasks,
              defaultMaintenanceNotes: cat.defaultMaintenanceNotes,
            })
            .onConflictDoNothing({ target: equipmentCategories.id });
        }
      }

      const [{ value: modelCount }] = await db.select({ value: count() }).from(globalModels);
      if (modelCount === 0) {
        const initialModels = createInitialModels();
        for (const model of initialModels) {
          await db
            .insert(globalModels)
            .values({
              id: model.id,
              categoryId: model.categoryId,
              name: model.name,
              manufacturer: model.manufacturer ?? null,
              checkIntervalDays: model.checkIntervalDays,
              periodicalChecks: model.periodicalChecks,
              maintenanceNotes: model.maintenanceNotes,
              needsAdminReview: model.needsAdminReview,
              createdAt: parseISO(model.createdAt),
              updatedAt: parseISO(model.updatedAt),
            })
            .onConflictDoNothing({ target: globalModels.id });
        }
      }

      if (createdDefaultStation.length > 0) {
        const initialEquipment = createInitialEquipment();
        const modelTasks = await loadModelTasks(db, initialEquipment);
        for (const item of initialEquipment) {
          const insertedItem = await db
            .insert(equipment)
            .values({
              id: item.id,
              stationId: DEFAULT_STATION_ID,
              name: item.name,
              inventoryNumber: item.inventoryNumber?.trim().slice(0, 100) || null,
              serialNumber: item.serialNumber?.trim().slice(0, 100) || null,
              categoryId: item.categoryId,
              modelId: item.modelId,
              lastCheckDate: item.lastCheckDate ? parseISO(item.lastCheckDate) : null,
              nextCheckDate: item.nextCheckDate ? parseISO(item.nextCheckDate) : null,
              maintenanceFrequency: item.maintenanceFrequency,
              location: item.location,
              status: item.status,
              notes: item.notes ?? '',
              createdAt: parseISO(item.createdAt),
            })
            .onConflictDoNothing({ target: equipment.id })
            .returning({ id: equipment.id });
          if (insertedItem.length > 0) {
            await insertInitialTaskDates(db, item, modelTasks.get(item.modelId) ?? []);
          }
        }

        const initialLogs = createInitialLogs();
        for (const log of initialLogs) {
          await db
            .insert(maintenanceLogs)
            .values({
              id: log.id,
              stationId: DEFAULT_STATION_ID,
              equipmentId: log.equipmentId,
              performedByUid: null,
              performedBy: log.performedBy,
              checkDate: parseISO(log.checkDate),
              notes: log.notes,
              statusAfter: log.statusAfter,
              completedTasks: log.completedTasks ?? [],
            })
            .onConflictDoNothing({ target: maintenanceLogs.id });
        }
      }

      seeded = true;
    } catch (error) {
      seedPromise = null;
      console.error('Database seed check failed:', error);
      throw new Error('Database initialization failed. Please try again later.', {
        cause: error,
      });
    }
  })();

  return seedPromise;
}

async function ensureStationLocationsSynced(
  stationId: string,
  legacyJsonLocations: string[] | null | undefined,
  onboardingCompleted: boolean
): Promise<StationLocation[]> {
  let rows = await db
    .select()
    .from(stationLocations)
    .where(eq(stationLocations.stationId, stationId))
    .orderBy(asc(stationLocations.sortOrder), asc(stationLocations.name));

  // Only backfill default places for existing onboarded stations (new stations start clean from scratch)
  if (rows.length === 0 && onboardingCompleted) {
    const legacyNames = Array.isArray(legacyJsonLocations)
      ? legacyJsonLocations.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [];

    const usedSeedPrefixes = new Set<string>();
    const seeds: StationLocation[] =
      legacyNames.length > 0
        ? legacyNames.map((name, idx) => {
            const prefix = suggestPlacePrefix(name.trim(), usedSeedPrefixes);
            usedSeedPrefixes.add(prefix);
            return {
              id: `loc-${stationId}-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`,
              name: name.trim(),
              codePrefix: prefix,
              sortOrder: idx,
            };
          })
        : stationId === DEFAULT_STATION_ID
          ? DEFAULT_STATION_LOCATIONS.map((loc, idx) => ({
              id: loc.id,
              name: loc.name,
              codePrefix: loc.codePrefix || suggestPlacePrefix(loc.name, usedSeedPrefixes),
              sortOrder: idx,
            }))
          : [];

    for (const loc of seeds) {
      await db
        .insert(stationLocations)
        .values({
          id: loc.id,
          stationId,
          name: loc.name,
          codePrefix: loc.codePrefix || '',
          sortOrder: loc.sortOrder ?? 0,
        })
        .onConflictDoNothing({ target: stationLocations.id });
    }

    if (seeds.length > 0) {
      rows = await db
        .select()
        .from(stationLocations)
        .where(eq(stationLocations.stationId, stationId))
        .orderBy(asc(stationLocations.sortOrder), asc(stationLocations.name));
    }
  }

  // Backfill unique 2-character safe code_prefix for any existing station_locations missing one
  const usedPrefixes = new Set<string>();
  for (const r of rows) {
    const p = (r.codePrefix || '').trim().toUpperCase();
    if (isValidPlacePrefix(p) && !usedPrefixes.has(p)) {
      usedPrefixes.add(p);
    }
  }
  const seenRowPrefixes = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const current = (r.codePrefix || '').trim().toUpperCase();
    if (isValidPlacePrefix(current) && !seenRowPrefixes.has(current)) {
      seenRowPrefixes.add(current);
      continue;
    }
    const assigned = suggestPlacePrefix(r.name, usedPrefixes);
    usedPrefixes.add(assigned);
    seenRowPrefixes.add(assigned);
    await db
      .update(stationLocations)
      .set({ codePrefix: assigned, updatedAt: new Date() })
      .where(and(eq(stationLocations.id, r.id), eq(stationLocations.stationId, stationId)));
    rows[i] = { ...r, codePrefix: assigned };
  }

  // Backfill equipment.location_id for any existing items not yet linked to station_locations
  const unlinkedEquipment = await db
    .select()
    .from(equipment)
    .where(
      and(eq(equipment.stationId, stationId), isNull(equipment.locationId), isActiveEquipment)
    );

  if (unlinkedEquipment.length > 0) {
    const byName = new Map(rows.map((r) => [r.name.trim().toLowerCase(), r]));
    let nextOrder = rows.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;

    for (const item of unlinkedEquipment) {
      const cleanName = (item.location || '').trim();
      if (!cleanName) continue;

      let matched = byName.get(cleanName.toLowerCase());
      if (!matched) {
        const newId = `loc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const assignedPrefix = suggestPlacePrefix(cleanName, usedPrefixes);
        usedPrefixes.add(assignedPrefix);
        const inserted = await db
          .insert(stationLocations)
          .values({
            id: newId,
            stationId,
            name: cleanName,
            codePrefix: assignedPrefix,
            sortOrder: nextOrder++,
          })
          .returning();
        matched = inserted[0];
        byName.set(cleanName.toLowerCase(), matched);
        rows.push(matched);
      }

      await db
        .update(equipment)
        .set({
          locationId: matched.id,
          location: matched.name,
        })
        .where(and(eq(equipment.id, item.id), eq(equipment.stationId, stationId)));
    }
  }

  return rows
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'cs'))
    .map((r) => ({
      id: r.id,
      name: r.name,
      codePrefix: r.codePrefix,
      sortOrder: r.sortOrder,
    }));
}

async function hydrateUserWithStation(
  userRow: typeof users.$inferSelect
): Promise<DbUserWithStation> {
  const role = normalizeRole(userRow.role);
  const authProvider =
    userRow.authProvider === 'password' || userRow.authProvider === 'both'
      ? userRow.authProvider
      : 'google';
  const tokenVersion = userRow.tokenVersion ?? 1;

  if (!userRow.stationId) {
    return {
      id: userRow.id,
      uid: userRow.uid,
      email: userRow.email,
      name: userRow.name,
      role,
      authProvider,
      tokenVersion,
      stationId: null,
      stationName: null,
      stationCode: '',
      stationAddress: '',
      warningDaysBeforeDue: 3,
      onboardingCompleted: true,
      locations: [],
    };
  }

  const stationRows = await db
    .select()
    .from(stations)
    .where(eq(stations.id, userRow.stationId))
    .limit(1);

  const stationRow = stationRows[0];
  if (!stationRow) {
    return {
      id: userRow.id,
      uid: userRow.uid,
      email: userRow.email,
      name: userRow.name,
      role,
      authProvider,
      tokenVersion,
      stationId: null,
      stationName: null,
      stationCode: '',
      stationAddress: '',
      warningDaysBeforeDue: 3,
      onboardingCompleted: true,
      locations: [],
    };
  }

  const stationLocationList = await ensureStationLocationsSynced(
    stationRow.id,
    stationRow.locations,
    stationRow.onboardingCompleted
  );

  return {
    id: userRow.id,
    uid: userRow.uid,
    email: userRow.email,
    name: userRow.name,
    role,
    authProvider,
    tokenVersion,
    stationId: stationRow.id,
    stationName: stationRow.name,
    stationCode: stationRow.code,
    stationAddress: stationRow.address,
    warningDaysBeforeDue: stationRow.warningDaysBeforeDue,
    onboardingCompleted: stationRow.onboardingCompleted,
    locations: stationLocationList,
  };
}

export async function getUserByUid(uid: string): Promise<DbUserWithStation | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (!rows[0]) return null;
    return await hydrateUserWithStation(rows[0]);
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (getUserByUid):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

async function resolveInviteForNewUser(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  normalizedEmail: string,
  options: { inviteToken?: string; emailVerified: boolean }
): Promise<typeof stationInvitations.$inferSelect | null> {
  const now = new Date();
  const cleanToken = options.inviteToken?.trim();

  if (cleanToken) {
    const byToken = await tx
      .select()
      .from(stationInvitations)
      .where(eq(stationInvitations.token, cleanToken))
      .limit(1);
    const invite = byToken[0];
    if (!invite || invite.status !== 'pending' || invite.expiresAt <= now) {
      throw new DomainError('Pozvánka je neplatná nebo její platnost vypršela.', 400);
    }
    if (invite.email.trim().toLowerCase() !== normalizedEmail) {
      throw new DomainError(
        `Tato pozvánka je vystavena pro e-mail ${invite.email}. Použijte prosím tento e-mail.`,
        400
      );
    }
    return invite;
  }

  // Without the invite link, only a verified e-mail address proves who the invitation is for
  if (!options.emailVerified) return null;

  // Auto-match latest pending non-expired invitation for this email
  const byEmail = await tx
    .select()
    .from(stationInvitations)
    .where(
      and(
        sql`lower(${stationInvitations.email}) = ${normalizedEmail}`,
        eq(stationInvitations.status, 'pending')
      )
    )
    .orderBy(desc(stationInvitations.createdAt))
    .limit(5);

  const validInvite = byEmail.find((inv) => inv.expiresAt > now) ?? null;
  return validInvite;
}

export async function registerPasswordUser(params: {
  name: string;
  email: string;
  password: string;
  inviteToken?: string;
}): Promise<DbUserWithStation> {
  try {
    const cleanEmail = params.email.trim();
    const normalizedEmail = cleanEmail.toLowerCase();
    const cleanName = params.name.trim().slice(0, 120);

    if (!cleanName) {
      throw new DomainError('Vyplňte jméno a příjmení.', 400);
    }
    if (!isValidEmail(cleanEmail)) {
      throw new DomainError('Zadejte platnou e-mailovou adresu.', 400);
    }
    if (typeof params.password !== 'string' || params.password.length < 10) {
      throw new DomainError('Heslo musí mít alespoň 10 znaků.', 400);
    }
    if (params.password.length > 128) {
      throw new DomainError('Heslo je příliš dlouhé.', 400);
    }

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${normalizedEmail}`)
      .limit(1);

    if (existing[0]) {
      throw new DomainError('Účet s tímto e-mailem již existuje. Přihlaste se prosím.', 409);
    }

    const passwordHash = await hashPassword(params.password);
    const uid = generateLocalUid();

    const createdUserRow = await db.transaction(async (tx) => {
      const now = new Date();
      const matchedInvite = await resolveInviteForNewUser(tx, normalizedEmail, {
        inviteToken: params.inviteToken,
        emailVerified: false,
      });

      let targetStationId: string;
      let assignedRole: UserRole;

      if (matchedInvite) {
        targetStationId = matchedInvite.stationId;
        assignedRole = matchedInvite.role;
        await tx
          .update(stationInvitations)
          .set({ status: 'accepted', acceptedAt: now })
          .where(eq(stationInvitations.id, matchedInvite.id));
      } else {
        // New standalone user becomes Manager of a brand-new empty Firestation (starts from scratch)
        targetStationId = generateStationId();
        assignedRole = 'manager';
        await tx.insert(stations).values({
          id: targetStationId,
          name: 'Nová jednotka',
          code: '',
          address: '',
          warningDaysBeforeDue: 3,
          onboardingCompleted: false,
          locations: [],
          createdAt: now,
          updatedAt: now,
        });
      }

      const inserted = await tx
        .insert(users)
        .values({
          uid,
          email: cleanEmail,
          name: cleanName,
          passwordHash,
          authProvider: 'password',
          role: assignedRole,
          stationId: targetStationId,
          tokenVersion: 1,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      return inserted[0];
    });

    return await hydrateUserWithStation(createdUserRow);
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (registerPasswordUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function authenticatePasswordUser(params: {
  email: string;
  password: string;
}): Promise<DbUserWithStation> {
  try {
    const normalizedEmail = params.email.trim().toLowerCase();
    if (!normalizedEmail || !params.password) {
      throw new DomainError('Zadejte e-mail a heslo.', 400);
    }

    const rows = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${normalizedEmail}`)
      .limit(1);

    const userRow = rows[0];
    if (!userRow || !userRow.passwordHash) {
      // Constant-time dummy scrypt to prevent timing-based user enumeration
      await verifyPassword(params.password, DUMMY_PASSWORD_HASH);
      throw new DomainError(
        'Neplatný e-mail nebo heslo. Pokud byl účet vytvořen přes Google, přihlaste se pomocí Google.',
        401
      );
    }

    const passwordValid = await verifyPassword(params.password, userRow.passwordHash);
    if (!passwordValid) {
      throw new DomainError(
        'Neplatný e-mail nebo heslo. Pokud byl účet vytvořen přes Google, přihlaste se pomocí Google.',
        401
      );
    }

    // Transparently upgrade legacy scrypt hashes to N=32768 on successful sign-in
    if (needsPasswordRehash(userRow.passwordHash)) {
      try {
        const upgradedHash = await hashPassword(params.password);
        await db
          .update(users)
          .set({ passwordHash: upgradedHash, updatedAt: new Date() })
          .where(eq(users.id, userRow.id));
      } catch (rehashErr) {
        console.warn('Password rehash skipped:', rehashErr);
      }
    }

    return await hydrateUserWithStation(userRow);
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (authenticatePasswordUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function changeUserPassword(params: {
  uid: string;
  currentPassword: string;
  newPassword: string;
}): Promise<DbUserWithStation> {
  try {
    if (typeof params.newPassword !== 'string' || params.newPassword.length < 10) {
      throw new DomainError('Nové heslo musí mít alespoň 10 znaků.', 400);
    }
    if (params.newPassword.length > 128) {
      throw new DomainError('Nové heslo je příliš dlouhé.', 400);
    }

    const rows = await db.select().from(users).where(eq(users.uid, params.uid)).limit(1);
    const userRow = rows[0];
    if (!userRow) {
      throw new DomainError('Uživatel nebyl nalezen.', 404);
    }
    if (!userRow.passwordHash) {
      throw new DomainError(
        'Tento účet používá přihlášení přes Google a nemá nastavené místní heslo.',
        400
      );
    }

    const matches = await verifyPassword(params.currentPassword, userRow.passwordHash);
    if (!matches) {
      throw new DomainError('Současné heslo není správné.', 401);
    }

    const nextHash = await hashPassword(params.newPassword);
    const updated = await db
      .update(users)
      .set({
        passwordHash: nextHash,
        tokenVersion: sql`${users.tokenVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userRow.id))
      .returning();

    return await hydrateUserWithStation(updated[0]);
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (changeUserPassword):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getOrCreateGoogleUser(params: {
  uid: string;
  email: string;
  displayName?: string;
  emailVerified?: boolean;
  inviteToken?: string;
}): Promise<DbUserWithStation> {
  try {
    const cleanEmail = params.email.trim();
    const normalizedEmail = cleanEmail.toLowerCase();

    if (!params.emailVerified || !isValidEmail(cleanEmail)) {
      throw new DomainError('Účet Google musí mít ověřenou e-mailovou adresu.', 400);
    }

    // 1. Lookup by Firebase UID
    const existingByUid = await db
      .select()
      .from(users)
      .where(eq(users.uid, params.uid))
      .limit(1);

    let userRow = existingByUid[0];

    // 2. If not found by UID, link verified Google email to existing account and
    //    invalidate any unverified pre-registered password credentials to prevent pre-hijacking.
    if (!userRow) {
      const existingByEmail = await db
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = ${normalizedEmail}`)
        .limit(1);

      if (existingByEmail[0]) {
        userRow = existingByEmail[0];
        if (userRow.authProvider === 'password' || userRow.passwordHash !== null) {
          const updated = await db
            .update(users)
            .set({
              authProvider: 'google',
              passwordHash: null,
              tokenVersion: sql`${users.tokenVersion} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(users.id, userRow.id))
            .returning();
          userRow = updated[0];
        }
      }
    }

    // 3. Brand new user signing in via Google OAuth
    if (!userRow) {
      const displayName = formatDisplayName(cleanEmail, params.displayName);

      userRow = await db.transaction(async (tx) => {
        const now = new Date();
        const [{ value: totalUsers }] = await tx.select({ value: count() }).from(users);
        const bootstrapAdminEmail = getBootstrapAdminEmail();
        const isInitialAdmin = bootstrapAdminEmail
          ? normalizedEmail === bootstrapAdminEmail
          : totalUsers === 0;

        let targetStationId: string;
        let assignedRole: UserRole;

        if (isInitialAdmin) {
          targetStationId = DEFAULT_STATION_ID;
          assignedRole = 'admin';
        } else {
          const matchedInvite = await resolveInviteForNewUser(
            tx,
            normalizedEmail,
            { inviteToken: params.inviteToken, emailVerified: true }
          );
          if (matchedInvite) {
            targetStationId = matchedInvite.stationId;
            assignedRole = matchedInvite.role;
            await tx
              .update(stationInvitations)
              .set({ status: 'accepted', acceptedAt: now })
              .where(eq(stationInvitations.id, matchedInvite.id));
          } else {
            // New user creates their own empty Firestation as Manager
            targetStationId = generateStationId();
            assignedRole = 'manager';
            await tx.insert(stations).values({
              id: targetStationId,
              name: 'Nová jednotka',
              code: '',
              address: '',
              warningDaysBeforeDue: 3,
              onboardingCompleted: false,
              locations: [],
              createdAt: now,
              updatedAt: now,
            });
          }
        }

        const upserted = await tx
          .insert(users)
          .values({
            uid: params.uid,
            email: cleanEmail,
            name: displayName,
            authProvider: 'google',
            role: assignedRole,
            stationId: targetStationId,
            tokenVersion: 1,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: users.uid,
            set: {
              email: cleanEmail,
              updatedAt: now,
            },
          })
          .returning();

        return upserted[0];
      });
    }

    return await hydrateUserWithStation(userRow);
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (getOrCreateGoogleUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export function toClientUser(dbUser: DbUserWithStation): User {
  return {
    id: dbUser.uid,
    name: dbUser.name,
    email: dbUser.email,
    stationId: dbUser.stationId,
    stationName: dbUser.stationName,
    role: dbUser.role,
    authProvider: dbUser.authProvider,
  };
}

export function toStationSettings(dbUser: DbUserWithStation): StationSettings {
  return {
    stationName: dbUser.stationName ?? '',
    stationCode: dbUser.stationCode,
    stationAddress: dbUser.stationAddress,
    warningDaysBeforeDue: dbUser.warningDaysBeforeDue,
    onboardingCompleted: dbUser.onboardingCompleted,
    locations: dbUser.locations,
  };
}

export async function createStationForUnassignedUser(uid: string): Promise<DbUserWithStation> {
  try {
    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    const userRow = existing[0];
    if (!userRow) {
      throw new DomainError('Uživatel nebyl nalezen.', 404);
    }
    if (userRow.stationId) {
      throw new DomainError('Uživatel je již přiřazen k hasičské jednotce.', 409);
    }

    await db.transaction(async (tx) => {
      const now = new Date();
      const newStationId = generateStationId();
      await tx.insert(stations).values({
        id: newStationId,
        name: 'Nová jednotka',
        code: '',
        address: '',
        warningDaysBeforeDue: 3,
        onboardingCompleted: false,
        locations: [],
        createdAt: now,
        updatedAt: now,
      });

      const nextRole: UserRole = userRow.role === 'admin' ? 'admin' : 'manager';
      await tx
        .update(users)
        .set({
          stationId: newStationId,
          role: nextRole,
          updatedAt: now,
        })
        .where(eq(users.uid, uid));
    });

    const refreshed = await getUserByUid(uid);
    if (!refreshed) {
      throw new DomainError('Nepodařilo se načíst aktualizovaný profil.', 500);
    }
    return refreshed;
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (createStationForUnassignedUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateUserAndStationSettings(
  dbUser: DbUserWithStation,
  payload: {
    userName: string;
    userEmail: string;
    stationSettings: StationSettings;
  }
): Promise<{ user: User; stationSettings: StationSettings }> {
  try {
    if (!dbUser.stationId) {
      throw new DomainError('Uživatel není přiřazen k žádné jednotce.', 400);
    }
    const stationId = dbUser.stationId;
    const cleanStationName =
      payload.stationSettings.stationName.trim() || dbUser.stationName || 'Hasičská jednotka';
    const cleanStationCode = payload.stationSettings.stationCode.trim().slice(0, 100);
    const cleanStationAddress = payload.stationSettings.stationAddress.trim().slice(0, 200);
    const warningDays = Math.max(
      0,
      Math.min(60, Math.round(Number(payload.stationSettings.warningDaysBeforeDue ?? 3)))
    );
    const cleanedLocations = sanitizeIncomingLocations(payload.stationSettings.locations);
    if (cleanedLocations.length === 0) {
      throw new DomainError('Musí zůstat nastaveno alespoň jedno umístění jednotky.', 400);
    }
    const cleanUserName = payload.userName.trim().slice(0, 120) || dbUser.name;
    // The e-mail identifies the account for sign-in and invitations, so it cannot be changed
    // without verifying ownership of the new address.
    const requestedEmail = payload.userEmail.trim().toLowerCase();
    if (requestedEmail && requestedEmail !== dbUser.email.toLowerCase()) {
      throw new DomainError('E-mail účtu nelze změnit.', 400);
    }

    await db.transaction(async (tx) => {
      const now = new Date();
      const existingLocs = await tx
        .select()
        .from(stationLocations)
        .where(eq(stationLocations.stationId, stationId));

      const existingById = new Map(existingLocs.map((loc) => [loc.id, loc]));
      const keptExistingIds = new Set<string>();

      for (const incoming of cleanedLocations) {
        if (incoming.id && existingById.has(incoming.id)) {
          keptExistingIds.add(incoming.id);
        }
      }

      // Check deletions first — disallow deleting a location that still has equipment assigned
      for (const existing of existingLocs) {
        if (keptExistingIds.has(existing.id)) continue;
        const [{ value: assignedCount }] = await tx
          .select({ value: count() })
          .from(equipment)
          .where(
            and(
              eq(equipment.stationId, stationId),
              eq(equipment.locationId, existing.id),
              isActiveEquipment
            )
          );

        if (assignedCount > 0) {
          throw new DomainError(
            `Umístění „${existing.name}“ nelze odebrat, protože je přiřazeno k ${assignedCount} položkám v inventáři. Nejprve přesuňte položky do jiného umístění.`,
            409
          );
        }

        await tx
          .delete(stationLocations)
          .where(
            and(eq(stationLocations.id, existing.id), eq(stationLocations.stationId, stationId))
          );
      }

      // Update existing locations in place (preserving ID!) and insert brand-new locations
      for (let idx = 0; idx < cleanedLocations.length; idx++) {
        const incoming = cleanedLocations[idx];
        const existing = incoming.id ? existingById.get(incoming.id) : undefined;

        if (existing) {
          await tx
            .update(stationLocations)
            .set({
              name: incoming.name,
              codePrefix: incoming.codePrefix || existing.codePrefix || '',
              sortOrder: idx,
              updatedAt: now,
            })
            .where(
              and(eq(stationLocations.id, existing.id), eq(stationLocations.stationId, stationId))
            );

          if (existing.name !== incoming.name) {
            await tx
              .update(equipment)
              .set({
                location: incoming.name,
                updatedAt: now,
              })
              .where(
                and(eq(equipment.stationId, stationId), eq(equipment.locationId, existing.id))
              );
          }
        } else {
          const newId = `loc-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
          await tx.insert(stationLocations).values({
            id: newId,
            stationId,
            name: incoming.name,
            codePrefix: incoming.codePrefix || '',
            sortOrder: idx,
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      await tx
        .update(stations)
        .set({
          name: cleanStationName,
          code: cleanStationCode,
          address: cleanStationAddress,
          warningDaysBeforeDue: warningDays,
          onboardingCompleted: true,
          locations: cleanedLocations.map((l) => l.name),
          updatedAt: now,
        })
        .where(eq(stations.id, stationId));

      await tx
        .update(users)
        .set({
          name: cleanUserName,
          updatedAt: now,
        })
        .where(eq(users.uid, dbUser.uid));
    });

    const refreshed = await getUserByUid(dbUser.uid);
    if (!refreshed) {
      throw new DomainError('Nepodařilo se načíst aktualizovaná data.', 500);
    }

    return {
      user: toClientUser(refreshed),
      stationSettings: toStationSettings(refreshed),
    };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (updateUserAndStationSettings):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// --- Station Team & Invitations (Manager / Admin) ---

export async function getStationMembers(stationId: string): Promise<StationMember[]> {
  try {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.stationId, stationId))
      .orderBy(asc(users.name));

    return rows.map((u) => ({
      uid: u.uid,
      name: u.name,
      email: u.email,
      role: normalizeRole(u.role),
      stationId: u.stationId,
      authProvider: u.authProvider,
      createdAt: u.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Database query failed (getStationMembers):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getStationInvitations(stationId: string): Promise<StationInvitation[]> {
  try {
    const now = new Date();
    const rows = await db
      .select()
      .from(stationInvitations)
      .where(
        and(eq(stationInvitations.stationId, stationId), eq(stationInvitations.status, 'pending'))
      )
      .orderBy(desc(stationInvitations.createdAt));

    return rows.filter((r) => r.expiresAt > now).map((r) => mapInvitationRow(r));
  } catch (error) {
    console.error('Database query failed (getStationInvitations):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getPendingInvitationsForEmail(
  email: string,
  emailVerified: boolean
): Promise<RecipientInvitation[]> {
  try {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return [];
    const now = new Date();

    const rows = await db
      .select({
        invitation: stationInvitations,
        stationName: stations.name,
      })
      .from(stationInvitations)
      .innerJoin(stations, eq(stationInvitations.stationId, stations.id))
      .where(
        and(
          sql`lower(${stationInvitations.email}) = ${normalizedEmail}`,
          eq(stationInvitations.status, 'pending')
        )
      )
      .orderBy(desc(stationInvitations.createdAt));

    return rows
      .filter((r) => r.invitation.expiresAt > now)
      .map((r) => {
        const invitation = mapInvitationRow(r.invitation, r.stationName);
        return { ...invitation, token: emailVerified ? invitation.token : null };
      });
  } catch (error) {
    console.error('Database query failed (getPendingInvitationsForEmail):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getInvitationPreview(token: string): Promise<InvitePreview> {
  try {
    const cleanToken = token.trim();
    if (!cleanToken) {
      return { valid: false, reason: 'Chybí token pozvánky.' };
    }

    const rows = await db
      .select({
        invitation: stationInvitations,
        stationName: stations.name,
      })
      .from(stationInvitations)
      .innerJoin(stations, eq(stationInvitations.stationId, stations.id))
      .where(eq(stationInvitations.token, cleanToken))
      .limit(1);

    const row = rows[0];
    if (!row) {
      return { valid: false, reason: 'Pozvánka nebyla nalezena.' };
    }
    if (row.invitation.status !== 'pending') {
      return { valid: false, reason: 'Tato pozvánka již byla použita nebo zrušena.' };
    }
    if (row.invitation.expiresAt <= new Date()) {
      return { valid: false, reason: 'Platnost této pozvánky vypršela.' };
    }

    return {
      valid: true,
      stationName: row.stationName,
      email: row.invitation.email,
      role: row.invitation.role,
      invitedByName: row.invitation.invitedByName,
    };
  } catch (error) {
    console.error('Database query failed (getInvitationPreview):', error);
    return { valid: false, reason: 'Nepodařilo se ověřit pozvánku.' };
  }
}

export async function inviteOrConnectUserToStation(
  actor: DbUserWithStation,
  params: {
    email: string;
    role: StationAssignableRole;
  }
): Promise<
  | { mode: 'connected'; member: StationMember }
  | { mode: 'invited'; invitation: StationInvitation; existingUserInOtherStation: boolean }
> {
  try {
    if (!actor.stationId) {
      throw new DomainError('Nejste přiřazeni k žádné jednotce.', 400);
    }
    const stationId = actor.stationId;
    const cleanEmail = params.email.trim();
    const normalizedEmail = cleanEmail.toLowerCase();

    if (!isValidEmail(cleanEmail)) {
      throw new DomainError('Zadejte platnou e-mailovou adresu.', 400);
    }
    if (!VALID_STATION_ROLES.includes(params.role)) {
      throw new DomainError('Neplatná role uživatele.', 400);
    }

    const existingRows = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${normalizedEmail}`)
      .limit(1);

    const existingUser = existingRows[0];

    if (existingUser && existingUser.stationId === stationId) {
      throw new DomainError('Tento uživatel je již připojen k Vaší jednotce.', 409);
    }

    // Connect a disconnected user immediately, but only if Google verified their e-mail.
    // Password accounts have to prove they own the address by opening the invite link.
    if (
      existingUser &&
      existingUser.stationId === null &&
      existingUser.authProvider === 'google'
    ) {
      const nextRole: UserRole = existingUser.role === 'admin' ? 'admin' : params.role;
      const updated = await db.transaction(async (tx) => {
        const now = new Date();
        const res = await tx
          .update(users)
          .set({
            stationId,
            role: nextRole,
            updatedAt: now,
          })
          .where(eq(users.uid, existingUser.uid))
          .returning();

        // Mark any pending invites for this email in this station as accepted
        await tx
          .update(stationInvitations)
          .set({ status: 'accepted', acceptedAt: now })
          .where(
            and(
              eq(stationInvitations.stationId, stationId),
              sql`lower(${stationInvitations.email}) = ${normalizedEmail}`,
              eq(stationInvitations.status, 'pending')
            )
          );

        return res[0];
      });

      return {
        mode: 'connected',
        member: {
          uid: updated.uid,
          name: updated.name,
          email: updated.email,
          role: normalizeRole(updated.role),
          stationId: updated.stationId,
          authProvider: updated.authProvider,
          createdAt: updated.createdAt.toISOString(),
        },
      };
    }

    // Otherwise create/refresh a pending invitation (either new user without account, or user in another station)
    const invitation = await db.transaction(async (tx) => {
      const now = new Date();
      await tx
        .update(stationInvitations)
        .set({ status: 'revoked' })
        .where(
          and(
            eq(stationInvitations.stationId, stationId),
            sql`lower(${stationInvitations.email}) = ${normalizedEmail}`,
            eq(stationInvitations.status, 'pending')
          )
        );

      const token = generateInviteToken();
      const id = `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const inserted = await tx
        .insert(stationInvitations)
        .values({
          id,
          stationId,
          email: cleanEmail,
          role: params.role,
          token,
          status: 'pending',
          invitedByUid: actor.uid,
          invitedByName: actor.name,
          expiresAt: addDays(now, 14),
          createdAt: now,
        })
        .returning();

      return inserted[0];
    });

    return {
      mode: 'invited',
      invitation: mapInvitationRow(invitation, actor.stationName ?? undefined),
      existingUserInOtherStation: Boolean(existingUser && existingUser.stationId),
    };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (inviteOrConnectUserToStation):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function acceptStationInvitation(
  actor: DbUserWithStation,
  token: string
): Promise<DbUserWithStation> {
  try {
    const cleanToken = token.trim();
    if (!cleanToken) {
      throw new DomainError('Chybí token pozvánky.', 400);
    }

    await db.transaction(async (tx) => {
      const now = new Date();
      const rows = await tx
        .select()
        .from(stationInvitations)
        .where(eq(stationInvitations.token, cleanToken))
        .limit(1);

      const invite = rows[0];
      if (!invite || invite.status !== 'pending' || invite.expiresAt <= now) {
        throw new DomainError('Pozvánka je neplatná nebo její platnost vypršela.', 400);
      }

      if (invite.email.trim().toLowerCase() !== actor.email.trim().toLowerCase()) {
        throw new DomainError(
          `Tato pozvánka byla vystavena pro e-mail ${invite.email}.`,
          403
        );
      }

      // If currently assigned to another station as its only manager/admin, prevent stranding it
      if (actor.stationId && actor.stationId !== invite.stationId) {
        if (actor.role === 'manager' || actor.role === 'admin') {
          const peers = await tx
            .select({ uid: users.uid, role: users.role })
            .from(users)
            .where(eq(users.stationId, actor.stationId));
          const otherManagers = peers.filter(
            (p) => p.uid !== actor.uid && (p.role === 'manager' || p.role === 'admin')
          );
          if (otherManagers.length === 0 && peers.length > 1) {
            throw new DomainError(
              'Jste jediným správcem své současné jednotky. Nejprve předejte roli správce jinému členovi.',
              409
            );
          }
        }
      }

      const nextRole: UserRole = actor.role === 'admin' ? 'admin' : invite.role;
      await tx
        .update(users)
        .set({
          stationId: invite.stationId,
          role: nextRole,
          updatedAt: now,
        })
        .where(eq(users.uid, actor.uid));

      await tx
        .update(stationInvitations)
        .set({ status: 'accepted', acceptedAt: now })
        .where(eq(stationInvitations.id, invite.id));
    });

    const refreshed = await getUserByUid(actor.uid);
    if (!refreshed) {
      throw new DomainError('Nepodařilo se načíst aktualizovaný profil.', 500);
    }
    return refreshed;
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (acceptStationInvitation):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateStationMemberRole(
  actor: DbUserWithStation,
  targetUid: string,
  nextRole: StationAssignableRole
): Promise<StationMember> {
  try {
    if (!actor.stationId) {
      throw new DomainError('Nejste přiřazeni k žádné jednotce.', 400);
    }
    if (!VALID_STATION_ROLES.includes(nextRole)) {
      throw new DomainError('Neplatná role uživatele.', 400);
    }

    const stationId = actor.stationId;
    const updated = await db.transaction(async (tx) => {
      const targetRows = await tx
        .select()
        .from(users)
        .where(and(eq(users.uid, targetUid), eq(users.stationId, stationId)))
        .limit(1);

      const target = targetRows[0];
      if (!target) {
        throw new DomainError('Uživatel nebyl v této jednotce nalezen.', 404);
      }
      if (target.role === 'admin') {
        throw new DomainError('Roli globálního administrátora nelze měnit v týmu jednotky.', 403);
      }

      if (target.role === 'manager' && nextRole !== 'manager') {
        const stationUsers = await tx
          .select({ uid: users.uid, role: users.role })
          .from(users)
          .where(eq(users.stationId, stationId));
        const remainingManagers = stationUsers.filter(
          (u) => u.uid !== targetUid && (u.role === 'manager' || u.role === 'admin')
        );
        if (remainingManagers.length === 0) {
          throw new DomainError('Jednotka musí mít alespoň jednoho správce.', 409);
        }
      }

      const res = await tx
        .update(users)
        .set({
          role: nextRole,
          tokenVersion: sql`${users.tokenVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(users.uid, targetUid), eq(users.stationId, stationId)))
        .returning();

      return res[0];
    });

    return {
      uid: updated.uid,
      name: updated.name,
      email: updated.email,
      role: normalizeRole(updated.role),
      stationId: updated.stationId,
      authProvider: updated.authProvider,
      createdAt: updated.createdAt.toISOString(),
    };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (updateStationMemberRole):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function disconnectStationMember(
  actor: DbUserWithStation,
  targetUid: string
): Promise<void> {
  try {
    if (!actor.stationId) {
      throw new DomainError('Nejste přiřazeni k žádné jednotce.', 400);
    }
    const stationId = actor.stationId;

    await db.transaction(async (tx) => {
      const targetRows = await tx
        .select()
        .from(users)
        .where(and(eq(users.uid, targetUid), eq(users.stationId, stationId)))
        .limit(1);

      const target = targetRows[0];
      if (!target) {
        throw new DomainError('Uživatel nebyl v této jednotce nalezen.', 404);
      }
      if (target.role === 'admin' && actor.role !== 'admin') {
        throw new DomainError('Globálního administrátora nemůže správce jednotky odpojit.', 403);
      }
      if (target.uid === actor.uid) {
        throw new DomainError('Nemůžete odpojit vlastní účet z jednotky.', 400);
      }

      if (target.role === 'manager' || target.role === 'admin') {
        const stationUsers = await tx
          .select({ uid: users.uid, role: users.role })
          .from(users)
          .where(eq(users.stationId, stationId));
        const remainingManagers = stationUsers.filter(
          (u) => u.uid !== targetUid && (u.role === 'manager' || u.role === 'admin')
        );
        if (remainingManagers.length === 0) {
          throw new DomainError('Nelze odpojit posledního správce jednotky.', 409);
        }
      }

      const nextRole: UserRole = target.role === 'admin' ? 'admin' : 'user';
      await tx
        .update(users)
        .set({
          stationId: null,
          role: nextRole,
          tokenVersion: sql`${users.tokenVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(users.uid, targetUid), eq(users.stationId, stationId)));
    });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (disconnectStationMember):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function revokeStationInvitation(
  stationId: string,
  invitationId: string
): Promise<void> {
  try {
    await db
      .update(stationInvitations)
      .set({ status: 'revoked' })
      .where(
        and(
          eq(stationInvitations.id, invitationId),
          eq(stationInvitations.stationId, stationId),
          eq(stationInvitations.status, 'pending')
        )
      );
  } catch (error) {
    console.error('Database query failed (revokeStationInvitation):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// --- Global Admin User & Station Management ---

export async function adminListAllUsers(): Promise<StationMember[]> {
  try {
    const [allUsers, allStations] = await Promise.all([
      db.select().from(users).orderBy(asc(users.name)),
      db.select({ id: stations.id, name: stations.name }).from(stations),
    ]);
    const stationNameById = new Map(allStations.map((s) => [s.id, s.name]));

    return allUsers.map((u) => ({
      uid: u.uid,
      name: u.name,
      email: u.email,
      role: normalizeRole(u.role),
      stationId: u.stationId,
      stationName: u.stationId ? stationNameById.get(u.stationId) ?? null : null,
      authProvider: u.authProvider,
      createdAt: u.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Database query failed (adminListAllUsers):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function adminListAllStations(): Promise<StationSummary[]> {
  try {
    const [stationRows, userRows, eqRows] = await Promise.all([
      db.select().from(stations).orderBy(asc(stations.name)),
      db.select({ stationId: users.stationId }).from(users),
      db.select({ stationId: equipment.stationId }).from(equipment).where(isActiveEquipment),
    ]);

    const memberCounts = new Map<string, number>();
    for (const u of userRows) {
      if (u.stationId) memberCounts.set(u.stationId, (memberCounts.get(u.stationId) ?? 0) + 1);
    }
    const eqCounts = new Map<string, number>();
    for (const eqRow of eqRows) {
      eqCounts.set(eqRow.stationId, (eqCounts.get(eqRow.stationId) ?? 0) + 1);
    }

    return stationRows.map((s) => ({
      id: s.id,
      name: s.name,
      code: s.code,
      address: s.address,
      memberCount: memberCounts.get(s.id) ?? 0,
      equipmentCount: eqCounts.get(s.id) ?? 0,
      createdAt: s.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Database query failed (adminListAllStations):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function adminUpdateUser(
  actorUid: string,
  targetUid: string,
  patch: {
    name?: string;
    role?: UserRole;
    stationId?: string | null;
  }
): Promise<StationMember> {
  try {
    const updated = await db.transaction(async (tx) => {
      const rows = await tx.select().from(users).where(eq(users.uid, targetUid)).limit(1);
      const target = rows[0];
      if (!target) {
        throw new DomainError('Uživatel nebyl nalezen.', 404);
      }

      const nextName =
        typeof patch.name === 'string' && patch.name.trim()
          ? patch.name.trim().slice(0, 120)
          : target.name;
      const nextRole: UserRole =
        patch.role && VALID_ROLES.includes(patch.role) ? patch.role : normalizeRole(target.role);

      if (target.role === 'admin' && nextRole !== 'admin') {
        const [{ value: adminCount }] = await tx
          .select({ value: count() })
          .from(users)
          .where(eq(users.role, 'admin'));
        if (adminCount <= 1) {
          throw new DomainError('V systému musí zůstat alespoň jeden globální Admin.', 409);
        }
        if (target.uid === actorUid) {
          throw new DomainError('Nemůžete odebrat oprávnění Admin vlastnímu účtu.', 400);
        }
      }

      let nextStationId = target.stationId;
      if (patch.stationId !== undefined) {
        if (patch.stationId === null || patch.stationId === '') {
          nextStationId = null;
        } else {
          const stRows = await tx
            .select({ id: stations.id })
            .from(stations)
            .where(eq(stations.id, patch.stationId))
            .limit(1);
          if (!stRows[0]) {
            throw new DomainError('Vybraná jednotka neexistuje.', 404);
          }
          nextStationId = stRows[0].id;
        }
      }

      const authChanged = nextRole !== target.role || nextStationId !== target.stationId;
      const res = await tx
        .update(users)
        .set({
          name: nextName,
          role: nextRole,
          stationId: nextStationId,
          ...(authChanged ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.uid, targetUid))
        .returning();

      return res[0];
    });

    let stationName: string | null = null;
    if (updated.stationId) {
      const st = await db
        .select({ name: stations.name })
        .from(stations)
        .where(eq(stations.id, updated.stationId))
        .limit(1);
      stationName = st[0]?.name ?? null;
    }

    return {
      uid: updated.uid,
      name: updated.name,
      email: updated.email,
      role: normalizeRole(updated.role),
      stationId: updated.stationId,
      stationName,
      authProvider: updated.authProvider,
      createdAt: updated.createdAt.toISOString(),
    };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (adminUpdateUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function adminDeleteUser(actorUid: string, targetUid: string): Promise<void> {
  try {
    if (actorUid === targetUid) {
      throw new DomainError('Nemůžete odstranit vlastní účet.', 400);
    }

    await db.transaction(async (tx) => {
      const rows = await tx.select().from(users).where(eq(users.uid, targetUid)).limit(1);
      const target = rows[0];
      if (!target) {
        throw new DomainError('Uživatel nebyl nalezen.', 404);
      }
      if (target.role === 'admin') {
        const [{ value: adminCount }] = await tx
          .select({ value: count() })
          .from(users)
          .where(eq(users.role, 'admin'));
        if (adminCount <= 1) {
          throw new DomainError('Nelze odstranit posledního globálního administrátora.', 409);
        }
      }

      await tx.delete(users).where(eq(users.uid, targetUid));
    });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (adminDeleteUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// --- Global Categories ---

export async function getAllCategories(): Promise<EquipmentCategory[]> {
  try {
    const rows = await db.select().from(equipmentCategories);
    return rows.map(mapCategoryRow);
  } catch (error) {
    console.error('Database query failed (getAllCategories):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertCategory(category: EquipmentCategory): Promise<EquipmentCategory> {
  try {
    const now = new Date();
    const result = await db
      .insert(equipmentCategories)
      .values({
        id: category.id,
        name: category.name.trim(),
        defaultCheckIntervalDays: Math.max(
          1,
          Math.min(3650, Math.round(category.defaultCheckIntervalDays))
        ),
        defaultTasks: category.defaultTasks ?? [],
        defaultMaintenanceNotes: category.defaultMaintenanceNotes ?? '',
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: equipmentCategories.id,
        set: {
          name: category.name.trim(),
          defaultCheckIntervalDays: Math.max(
            1,
            Math.min(3650, Math.round(category.defaultCheckIntervalDays))
          ),
          defaultTasks: category.defaultTasks ?? [],
          defaultMaintenanceNotes: category.defaultMaintenanceNotes ?? '',
          updatedAt: now,
        },
      })
      .returning();

    return mapCategoryRow(result[0]);
  } catch (error) {
    console.error('Database query failed (upsertCategory):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// --- Global Models ---

export async function getAllModels(): Promise<GlobalEquipmentModel[]> {
  try {
    const rows = await db.select().from(globalModels).orderBy(desc(globalModels.updatedAt));
    return rows.map(mapModelRow);
  } catch (error) {
    console.error('Database query failed (getAllModels):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createModelFromCategoryDefaults(params: {
  categoryId: string;
  name: string;
  manufacturer?: string;
  checkIntervalDays?: number;
  createdByAdmin: boolean;
}): Promise<GlobalEquipmentModel> {
  try {
    const cleanName = params.name.trim();
    if (!cleanName) {
      throw new DomainError('Název modelu nesmí být prázdný.', 400);
    }

    const catRows = await db
      .select()
      .from(equipmentCategories)
      .where(eq(equipmentCategories.id, params.categoryId))
      .limit(1);
    const category = catRows[0];
    if (!category) {
      throw new DomainError('Vybraná kategorie neexistuje.', 404);
    }

    const existingModels = await db
      .select()
      .from(globalModels)
      .where(eq(globalModels.categoryId, params.categoryId));

    const duplicate = existingModels.find(
      (m) => m.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) {
      return mapModelRow(duplicate);
    }

    const baseTasks: PeriodicalCheckTask[] = (category.defaultTasks ?? []).map((task, idx) => ({
      ...task,
      id: `task-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
    }));

    const now = new Date();
    const id = `mod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const inserted = await db
      .insert(globalModels)
      .values({
        id,
        categoryId: params.categoryId,
        name: cleanName,
        manufacturer: params.manufacturer?.trim() || null,
        checkIntervalDays: params.checkIntervalDays ?? category.defaultCheckIntervalDays ?? 30,
        periodicalChecks: baseTasks,
        maintenanceNotes: category.defaultMaintenanceNotes ?? '',
        needsAdminReview: !params.createdByAdmin,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return mapModelRow(inserted[0]);
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (createModelFromCategoryDefaults):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertModel(
  model: GlobalEquipmentModel,
  syncIntervalToExistingUnits: boolean,
  stationId: string | null
): Promise<GlobalEquipmentModel> {
  try {
    const now = new Date();
    const interval = Math.max(1, Math.min(3650, Math.round(model.checkIntervalDays)));

    const savedRow = await db.transaction(async (tx) => {
      const result = await tx
        .insert(globalModels)
        .values({
          id: model.id,
          categoryId: model.categoryId,
          name: model.name.trim(),
          manufacturer: model.manufacturer?.trim() || null,
          checkIntervalDays: interval,
          periodicalChecks: model.periodicalChecks ?? [],
          maintenanceNotes: model.maintenanceNotes ?? '',
          needsAdminReview: Boolean(model.needsAdminReview),
          createdAt: model.createdAt ? parseStrictIsoDate(model.createdAt, 'Datum vytvoření modelu') : now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: globalModels.id,
          set: {
            categoryId: model.categoryId,
            name: model.name.trim(),
            manufacturer: model.manufacturer?.trim() || null,
            checkIntervalDays: interval,
            periodicalChecks: model.periodicalChecks ?? [],
            maintenanceNotes: model.maintenanceNotes ?? '',
            needsAdminReview: Boolean(model.needsAdminReview),
            updatedAt: now,
          },
        })
        .returning();

      if (syncIntervalToExistingUnits && stationId) {
        await tx
          .update(equipment)
          .set({
            categoryId: model.categoryId,
            maintenanceFrequency: interval,
            updatedAt: now,
          })
          .where(
            and(
              eq(equipment.stationId, stationId),
              eq(equipment.modelId, model.id),
              isActiveEquipment
            )
          );
      }

      return result[0];
    });

    return mapModelRow(savedRow);
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (upsertModel):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteModelById(modelId: string): Promise<void> {
  try {
    const [{ value: usageCount }] = await db
      .select({ value: count() })
      .from(equipment)
      .where(eq(equipment.modelId, modelId));

    if (usageCount > 0) {
      throw new DomainError(
        'Tento model nelze odstranit, protože je přiřazen položkám v inventáři nebo vyřazeným položkám.',
        409
      );
    }

    await db.delete(globalModels).where(eq(globalModels.id, modelId));
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (deleteModelById):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// --- Station Inventory ---

async function resolveLocationForEquipment(
  stationId: string,
  locationId: string | null | undefined,
  locationName: string
): Promise<{ locationId: string | null; locationName: string }> {
  const stationLocs = await db
    .select()
    .from(stationLocations)
    .where(eq(stationLocations.stationId, stationId));

  if (locationId) {
    const byId = stationLocs.find((loc) => loc.id === locationId);
    if (byId) {
      return { locationId: byId.id, locationName: byId.name };
    }
  }

  const trimmed = (locationName || '').trim();
  if (trimmed) {
    const byName = stationLocs.find(
      (loc) => loc.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (byName) {
      return { locationId: byName.id, locationName: byName.name };
    }
  }

  return { locationId: null, locationName: trimmed };
}

export async function getStationInventory(
  stationId: string,
  warningDaysBeforeDue: number
): Promise<Equipment[]> {
  try {
    const [locRows, rows] = await Promise.all([
      db.select().from(stationLocations).where(eq(stationLocations.stationId, stationId)),
      db
        .select()
        .from(equipment)
        .where(and(eq(equipment.stationId, stationId), isActiveEquipment))
        .orderBy(desc(equipment.createdAt)),
    ]);

    const locNameMap = new Map(locRows.map((l) => [l.id, l.name]));
    return await toEquipment(db, rows, warningDaysBeforeDue, locNameMap);
  } catch (error) {
    console.error('Database query failed (getStationInventory):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertStationEquipment(
  stationId: string,
  warningDaysBeforeDue: number,
  item: Equipment
): Promise<Equipment> {
  try {
    const now = new Date();
    const cleanId = item.id.trim().toUpperCase();
    const existing = await db
      .select()
      .from(equipment)
      .where(eq(equipment.id, cleanId))
      .limit(1);

    if (existing[0] && existing[0].stationId !== stationId) {
      throw new DomainError('Toto ID nelze použít — vygenerujte prosím jiné.', 409);
    }
    if (existing[0]?.status === ARCHIVED_EQUIPMENT_STATUS) {
      throw new DomainError(
        'Toto ID patří vyřazené položce s uloženou historií — vygenerujte prosím jiné.',
        409
      );
    }

    // Enforce structured 6-char code rules for newly created equipment (preserve legacy codes on edit)
    if (!existing[0]) {
      const diag = diagnoseEquipmentId(cleanId);
      if (!diag.validStructured) {
        if (diag.excludedChars.length > 0) {
          throw new DomainError(
            `Nový kód obsahuje zakázaná zaměnitelná písmena (${diag.excludedChars.join(', ')}). Používejte O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V.`,
            400
          );
        }
        throw new DomainError(
          'Nový 6znakový kód má neplatný kontrolní znak (poslední znak). Vygenerujte prosím kód nebo opravte překlep.',
          400
        );
      }
    }

    const resolvedLoc = await resolveLocationForEquipment(
      stationId,
      item.locationId,
      item.location
    );
    const freq = Math.max(1, Math.min(3650, Math.round(item.maintenanceFrequency)));

    const cleanInventoryNumber =
      typeof item.inventoryNumber === 'string' && item.inventoryNumber.trim()
        ? item.inventoryNumber.trim().slice(0, 100)
        : null;
    const cleanSerialNumber =
      typeof item.serialNumber === 'string' && item.serialNumber.trim()
        ? item.serialNumber.trim().slice(0, 100)
        : null;
    const cleanCustomChecks = sanitizeCustomChecks(item.customChecks);

    const parsedCreatedAt = item.createdAt
      ? parseStrictIsoDate(item.createdAt, 'Datum vytvoření')
      : now;

    const saved = await db.transaction(async (tx) => {
      const result = await tx
        .insert(equipment)
        .values({
          id: cleanId,
          stationId,
          name: item.name.trim(),
          inventoryNumber: cleanInventoryNumber,
          serialNumber: cleanSerialNumber,
          categoryId: item.categoryId,
          modelId: item.modelId,
          maintenanceFrequency: freq,
          locationId: resolvedLoc.locationId,
          location: resolvedLoc.locationName,
          status: 'Needs Check',
          notes: item.notes ?? '',
          customChecks: cleanCustomChecks,
          createdAt: parsedCreatedAt,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: equipment.id,
          set: {
            name: item.name.trim(),
            inventoryNumber: cleanInventoryNumber,
            serialNumber: cleanSerialNumber,
            categoryId: item.categoryId,
            modelId: item.modelId,
            maintenanceFrequency: freq,
            locationId: resolvedLoc.locationId,
            location: resolvedLoc.locationName,
            notes: item.notes ?? '',
            customChecks: cleanCustomChecks,
            updatedAt: now,
          },
        })
        .returning();

      if (!existing[0]) {
        const modelTasks = await loadModelTasks(tx, result);
        await insertInitialTaskDates(
          tx,
          {
            id: cleanId,
            customChecks: cleanCustomChecks,
            maintenanceFrequency: freq,
            lastCheckDate: null,
            createdAt: parsedCreatedAt.toISOString(),
          },
          modelTasks.get(item.modelId) ?? []
        );
      }
      return toEquipment(tx, result, warningDaysBeforeDue);
    });

    return saved[0];
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (upsertStationEquipment):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function renameStationEquipment(
  stationId: string,
  warningDaysBeforeDue: number,
  oldId: string,
  newItem: Equipment
): Promise<Equipment> {
  try {
    const cleanOldId = oldId.trim().toUpperCase();
    const cleanNewId = newItem.id.trim().toUpperCase();
    const now = new Date();
    const resolvedLoc = await resolveLocationForEquipment(
      stationId,
      newItem.locationId,
      newItem.location
    );
    const freq = Math.max(1, Math.min(3650, Math.round(newItem.maintenanceFrequency)));
    const cleanCustomChecks = sanitizeCustomChecks(newItem.customChecks);

    const updated = await db.transaction(async (tx) => {
      const existingOld = await tx
        .select()
        .from(equipment)
        .where(
          and(
            eq(equipment.id, cleanOldId),
            eq(equipment.stationId, stationId),
            isActiveEquipment
          )
        )
        .limit(1);

      if (!existingOld[0]) {
        throw new DomainError('Položka vybavení nebyla nalezena.', 404);
      }

      if (cleanNewId !== cleanOldId) {
        const diag = diagnoseEquipmentId(cleanNewId);
        if (!diag.validStructured) {
          if (diag.excludedChars.length > 0) {
            throw new DomainError(
              `Nový kód obsahuje zakázaná zaměnitelná písmena (${diag.excludedChars.join(', ')}). Používejte O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V.`,
              400
            );
          }
          throw new DomainError(
            'Nový 6znakový kód má neplatný kontrolní znak (poslední znak). Vygenerujte prosím kód nebo opravte překlep.',
            400
          );
        }

        const collision = await tx
          .select({ id: equipment.id })
          .from(equipment)
          .where(eq(equipment.id, cleanNewId))
          .limit(1);
        if (collision[0]) {
          throw new DomainError('Toto ID nelze použít — vygenerujte prosím jiné.', 409);
        }
      }

      const cleanInventoryNumber =
        typeof newItem.inventoryNumber === 'string' && newItem.inventoryNumber.trim()
          ? newItem.inventoryNumber.trim().slice(0, 100)
          : null;
      const cleanSerialNumber =
        typeof newItem.serialNumber === 'string' && newItem.serialNumber.trim()
          ? newItem.serialNumber.trim().slice(0, 100)
          : null;

      const result = await tx
        .update(equipment)
        .set({
          id: cleanNewId,
          name: newItem.name.trim(),
          inventoryNumber: cleanInventoryNumber,
          serialNumber: cleanSerialNumber,
          categoryId: newItem.categoryId,
          modelId: newItem.modelId,
          maintenanceFrequency: freq,
          locationId: resolvedLoc.locationId,
          location: resolvedLoc.locationName,
          notes: newItem.notes ?? '',
          customChecks: cleanCustomChecks,
          updatedAt: now,
        })
        .where(and(eq(equipment.id, cleanOldId), eq(equipment.stationId, stationId)))
        .returning();

      return toEquipment(tx, result, warningDaysBeforeDue);
    });

    return updated[0];
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (renameStationEquipment):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

/** Removes an item from the inventory while keeping its row and full inspection history. */
export async function archiveStationEquipment(stationId: string, id: string): Promise<void> {
  try {
    await db
      .update(equipment)
      .set({ status: ARCHIVED_EQUIPMENT_STATUS, updatedAt: new Date() })
      .where(and(eq(equipment.id, id.trim().toUpperCase()), eq(equipment.stationId, stationId)));
  } catch (error) {
    console.error('Database query failed (archiveStationEquipment):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// --- Maintenance Logs, Individual Checks & Bulk Checks ---

export async function getRecentStationLogs(
  stationId: string,
  limit = 10
): Promise<MaintenanceLog[]> {
  try {
    const safeLimit = Math.max(1, Math.min(50, Math.round(limit)));
    const rows = await db
      .select(logWithEquipmentColumns)
      .from(maintenanceLogs)
      .innerJoin(equipment, eq(maintenanceLogs.equipmentId, equipment.id))
      .where(eq(maintenanceLogs.stationId, stationId))
      .orderBy(desc(maintenanceLogs.checkDate), desc(maintenanceLogs.id))
      .limit(safeLimit);

    return rows.map(mapLogWithEquipmentRow);
  } catch (error) {
    console.error('Database query failed (getRecentStationLogs):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getStationLogsPage(
  stationId: string,
  options: LogsPageQuery = {}
): Promise<LogsPageResult> {
  try {
    const safeLimit =
      typeof options.limit === 'number' && Number.isFinite(options.limit)
        ? Math.max(1, Math.min(100, Math.round(options.limit)))
        : 50;

    const baseConditions = [eq(maintenanceLogs.stationId, stationId)];

    if (options.equipmentId && options.equipmentId.trim()) {
      baseConditions.push(eq(maintenanceLogs.equipmentId, options.equipmentId.trim().toUpperCase()));
    }
    if (options.statusAfter) {
      baseConditions.push(eq(maintenanceLogs.statusAfter, options.statusAfter));
    }
    if (options.fromDate) {
      const fromParsed = parseStrictIsoDate(options.fromDate, 'Datum od');
      baseConditions.push(gte(maintenanceLogs.checkDate, fromParsed));
    }
    if (options.toDate) {
      const toRaw = options.toDate.trim();
      const toParsed = parseStrictIsoDate(toRaw, 'Datum do');
      // If date-only (YYYY-MM-DD), include the entire end day up to 23:59:59.999
      if (/^\d{4}-\d{2}-\d{2}$/.test(toRaw)) {
        toParsed.setUTCHours(23, 59, 59, 999);
      }
      baseConditions.push(lte(maintenanceLogs.checkDate, toParsed));
    }

    const baseWhere = and(...baseConditions);

    const pageConditions = [...baseConditions];
    if (options.cursor) {
      const decoded = decodeLogCursor(options.cursor);
      pageConditions.push(
        or(
          lt(maintenanceLogs.checkDate, decoded.checkDate),
          and(
            eq(maintenanceLogs.checkDate, decoded.checkDate),
            lt(maintenanceLogs.id, decoded.id)
          )
        )!
      );
    }

    const [totalRows, pageRows] = await Promise.all([
      db.select({ value: count() }).from(maintenanceLogs).where(baseWhere),
      db
        .select(logWithEquipmentColumns)
        .from(maintenanceLogs)
        .innerJoin(equipment, eq(maintenanceLogs.equipmentId, equipment.id))
        .where(and(...pageConditions))
        .orderBy(desc(maintenanceLogs.checkDate), desc(maintenanceLogs.id))
        .limit(safeLimit + 1),
    ]);

    const hasMore = pageRows.length > safeLimit;
    const slicedRows = hasMore ? pageRows.slice(0, safeLimit) : pageRows;
    const lastRow = slicedRows[slicedRows.length - 1];
    const nextCursor =
      hasMore && lastRow ? encodeLogCursor(lastRow.checkDate, lastRow.id) : null;

    return {
      items: slicedRows.map(mapLogWithEquipmentRow),
      nextCursor,
      hasMore,
      totalCount: Number(totalRows[0]?.value ?? 0),
    };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (getStationLogsPage):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createMaintenanceLog(
  stationId: string,
  performedByUid: string,
  log: Omit<MaintenanceLog, 'id' | 'checkDate'> & { id?: string; checkDate?: string }
): Promise<MaintenanceLog> {
  try {
    const cleanEquipmentId = log.equipmentId.trim().toUpperCase();
    const effectiveCheckDate = parseStrictInspectionDate(log.checkDate);

    const ownedItem = await db
      .select({ id: equipment.id })
      .from(equipment)
      .where(
        and(
          eq(equipment.id, cleanEquipmentId),
          eq(equipment.stationId, stationId),
          isActiveEquipment
        )
      )
      .limit(1);

    if (!ownedItem[0]) {
      throw new DomainError('Vybavení nebylo v této jednotce nalezeno.', 404);
    }

    const inserted = await db
      .insert(maintenanceLogs)
      .values({
        id: `log-${crypto.randomUUID()}`,
        stationId,
        equipmentId: cleanEquipmentId,
        performedByUid,
        performedBy: log.performedBy.trim(),
        checkDate: effectiveCheckDate,
        notes: log.notes ?? '',
        statusAfter: log.statusAfter,
        completedTasks: log.completedTasks ?? [],
      })
      .returning();

    return mapLogRow(inserted[0]);
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (createMaintenanceLog):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

interface CheckRecord {
  checkDate: Date;
  performedBy: string;
  performedByUid: string;
  notes: string;
  statusAfter: CheckOutcome;
}

/**
 * Records one check on the locked rows: writes a log for each item, moves the dates of the tasks
 * that were done and stores the resulting status. A check older than what is already recorded
 * goes to the history without moving any date back or changing the status.
 */
async function recordCheck(
  tx: DbExecutor,
  stationId: string,
  warningDaysBeforeDue: number,
  rows: EquipmentRow[],
  check: CheckRecord,
  isDone: (task: PeriodicalCheckTask) => boolean
): Promise<{ items: Equipment[]; logs: MaintenanceLog[] }> {
  const modelTasks = await loadModelTasks(tx, rows);
  const doneTasksByItem = new Map(
    rows.map((row) => [
      row.id,
      resolveEquipmentTasks(row, modelTasks.get(row.modelId)).filter(isDone),
    ])
  );

  if (check.statusAfter === 'Good') {
    const unchecked = rows.find((row) => doneTasksByItem.get(row.id)!.length === 0);
    if (unchecked) {
      throw new DomainError(
        `Pro výsledek „V pořádku“ označte alespoň jeden provedený úkon (${unchecked.name}).`,
        400
      );
    }
  }

  const taskDateRows = rows.flatMap((row) =>
    Array.from(new Set(doneTasksByItem.get(row.id)!.map((task) => task.id)), (taskId) => ({
      equipmentId: row.id,
      taskId,
      lastDoneAt: check.checkDate,
    }))
  );
  if (taskDateRows.length > 0) {
    await tx
      .insert(equipmentTaskSchedules)
      .values(taskDateRows)
      .onConflictDoUpdate({
        target: [equipmentTaskSchedules.equipmentId, equipmentTaskSchedules.taskId],
        set: { lastDoneAt: check.checkDate, enteredBy: null, enteredAt: null },
        setWhere: or(
          isNull(equipmentTaskSchedules.lastDoneAt),
          lte(equipmentTaskSchedules.lastDoneAt, check.checkDate)
        ),
      });
  }

  const now = new Date();
  const items = await toEquipment(
    tx,
    rows.map((row) =>
      row.lastCheckDate && row.lastCheckDate > check.checkDate
        ? row
        : { ...row, lastCheckDate: check.checkDate, status: check.statusAfter }
    ),
    warningDaysBeforeDue
  );

  const valueTuples = items.map(
    (item) =>
      sql`(${item.id}::text, ${item.lastCheckDate}::timestamp, ${item.nextCheckDate}::timestamp, ${item.status}::text)`
  );
  await tx.execute(sql`
    UPDATE equipment AS e
    SET
      last_check_date = v.last_check_date,
      next_check_date = v.next_check_date,
      status = v.status,
      updated_at = ${now}::timestamp
    FROM (VALUES ${sql.join(valueTuples, sql`, `)}) AS v(id, last_check_date, next_check_date, status)
    WHERE e.id = v.id AND e.station_id = ${stationId}
  `);

  const logRows = await tx
    .insert(maintenanceLogs)
    .values(
      rows.map((row) => ({
        id: `log-${crypto.randomUUID()}`,
        stationId,
        equipmentId: row.id,
        performedByUid: check.performedByUid,
        performedBy: check.performedBy.trim(),
        checkDate: check.checkDate,
        notes: check.notes,
        statusAfter: check.statusAfter,
        completedTasks: doneTasksByItem.get(row.id)!.map((task) => task.title),
        completedTaskIds: doneTasksByItem.get(row.id)!.map((task) => task.id),
      }))
    )
    .returning();

  return { items, logs: logRows.map(mapLogRow) };
}

/** Locks active items of one station so that concurrent checks cannot overwrite each other. */
async function lockStationEquipment(
  tx: DbExecutor,
  stationId: string,
  equipmentIds: string[]
): Promise<EquipmentRow[]> {
  return tx
    .select()
    .from(equipment)
    .where(
      and(
        eq(equipment.stationId, stationId),
        inArray(equipment.id, equipmentIds),
        isActiveEquipment
      )
    )
    .orderBy(asc(equipment.id))
    .for('update');
}

/** Records a check of one item. Accessible to all station members (including 'user'). */
export async function recordIndividualEquipmentCheck(
  stationId: string,
  performedByUid: string,
  warningDaysBeforeDue: number,
  equipmentId: string,
  data: Omit<CheckFormData, 'checkDate'> & { checkDate?: string }
): Promise<{ equipment: Equipment; log: MaintenanceLog }> {
  try {
    const checkDate = parseStrictInspectionDate(data.checkDate);

    return await db.transaction(async (tx) => {
      const rows = await lockStationEquipment(tx, stationId, [equipmentId.trim().toUpperCase()]);
      if (rows.length === 0) {
        throw new DomainError('Vybavení nebylo v této jednotce nalezeno.', 404);
      }
      const { items, logs } = await recordCheck(
        tx,
        stationId,
        warningDaysBeforeDue,
        rows,
        { ...data, checkDate, performedByUid },
        (task) => data.completedTaskIds.includes(task.id)
      );
      return { equipment: items[0], log: logs[0] };
    });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (recordIndividualEquipmentCheck):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export interface BulkCheckResult {
  updatedCount: number;
  updatedItems: Equipment[];
  createdLogs: MaintenanceLog[];
}

/** Records the same check on several items; each item moves only its own dates of shared tasks. */
export async function performStationBulkCheck(
  stationId: string,
  performedByUid: string,
  warningDaysBeforeDue: number,
  equipmentIds: string[],
  data: BulkCheckFormData
): Promise<BulkCheckResult> {
  try {
    const uniqueIds = Array.from(new Set(equipmentIds.map((id) => id.trim().toUpperCase())));
    if (uniqueIds.length === 0) {
      return { updatedCount: 0, updatedItems: [], createdLogs: [] };
    }

    return await db.transaction(async (tx) => {
      const rows = await lockStationEquipment(tx, stationId, uniqueIds);
      if (rows.length === 0) {
        return { updatedCount: 0, updatedItems: [], createdLogs: [] };
      }
      const { items, logs } = await recordCheck(
        tx,
        stationId,
        warningDaysBeforeDue,
        rows,
        { ...data, checkDate: new Date(), performedByUid },
        (task) => data.sharedTaskTitles.includes(task.title)
      );
      return { updatedCount: items.length, updatedItems: items, createdLogs: logs };
    });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (performStationBulkCheck):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

/** Sets by hand when a task was last done, for example from a paper record or a service sticker. */
export async function setEquipmentTaskDate(
  stationId: string,
  warningDaysBeforeDue: number,
  equipmentId: string,
  enteredBy: string,
  data: { taskId: string; lastDoneAt: string }
): Promise<Equipment> {
  try {
    const lastDoneAt = parseStrictInspectionDate(data.lastDoneAt);

    return await db.transaction(async (tx) => {
      const rows = await lockStationEquipment(tx, stationId, [equipmentId.trim().toUpperCase()]);
      if (rows.length === 0) {
        throw new DomainError('Vybavení nebylo v této jednotce nalezeno.', 404);
      }
      const modelTasks = await loadModelTasks(tx, rows);
      const task = resolveEquipmentTasks(rows[0], modelTasks.get(rows[0].modelId)).find(
        (candidate) => candidate.id === data.taskId && candidate.intervalDays > 0
      );
      if (!task) {
        throw new DomainError('Tento úkon u položky neexistuje nebo nemá interval.', 404);
      }

      const entry = { lastDoneAt, enteredBy, enteredAt: new Date() };
      await tx
        .insert(equipmentTaskSchedules)
        .values({ equipmentId: rows[0].id, taskId: task.id, ...entry })
        .onConflictDoUpdate({
          target: [equipmentTaskSchedules.equipmentId, equipmentTaskSchedules.taskId],
          set: entry,
        });
      return (await toEquipment(tx, rows, warningDaysBeforeDue))[0];
    });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (setEquipmentTaskDate):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// --- Global Catalog Manual CSV Import ---

export async function importGlobalCatalogCategories(
  incomingCategories: EquipmentCategory[]
): Promise<{ categoryCount: number; ruleCount: number; updatedModelsCount: number }> {
  try {
    if (incomingCategories.length === 0) {
      throw new DomainError('Ze souboru CSV nebyly načteny žádné kategorie.', 400);
    }

    return await db.transaction(async (tx) => {
      const existingCategories = await tx.select().from(equipmentCategories);
      const existingByName = new Map(
        existingCategories.map((c) => [c.name.trim().toLowerCase(), c])
      );

      const now = new Date();
      const normalizedCategories: EquipmentCategory[] = incomingCategories.map((inc) => {
        const existing = existingByName.get(inc.name.trim().toLowerCase());
        return {
          ...inc,
          id: existing ? existing.id : inc.id,
          defaultMaintenanceNotes:
            inc.defaultMaintenanceNotes || existing?.defaultMaintenanceNotes || '',
        };
      });

      for (const cat of normalizedCategories) {
        await tx
          .insert(equipmentCategories)
          .values({
            id: cat.id,
            name: cat.name,
            defaultCheckIntervalDays: cat.defaultCheckIntervalDays,
            defaultTasks: cat.defaultTasks,
            defaultMaintenanceNotes: cat.defaultMaintenanceNotes,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: equipmentCategories.id,
            set: {
              name: cat.name,
              defaultCheckIntervalDays: cat.defaultCheckIntervalDays,
              defaultTasks: cat.defaultTasks,
              defaultMaintenanceNotes: cat.defaultMaintenanceNotes,
              updatedAt: now,
            },
          });
      }

      const extractRuleCode = (title: string): string | null => {
        const match = title.trim().match(/^([A-Z0-9]{2,8}-\d{1,3})\s*:/i);
        return match ? match[1].toUpperCase() : null;
      };

      const rulesByCode = new Map<string, PeriodicalCheckTask>();
      for (const cat of normalizedCategories) {
        for (const task of cat.defaultTasks) {
          const code = extractRuleCode(task.title);
          if (code) {
            rulesByCode.set(code, task);
          }
        }
      }

      const allModels = await tx.select().from(globalModels);
      let updatedModelsCount = 0;

      for (const model of allModels) {
        let modelChanged = false;
        const checks = Array.isArray(model.periodicalChecks) ? model.periodicalChecks : [];
        const updatedChecks = checks.map((existingTask) => {
          const code = extractRuleCode(existingTask.title);
          if (!code) return existingTask;
          const freshRule = rulesByCode.get(code);
          if (!freshRule) return existingTask;

          if (
            existingTask.title !== freshRule.title ||
            existingTask.intervalDays !== freshRule.intervalDays ||
            existingTask.kind !== freshRule.kind ||
            Boolean(existingTask.afterEachUsage) !== Boolean(freshRule.afterEachUsage) ||
            (existingTask.performedByRole || '') !== (freshRule.performedByRole || '') ||
            (existingTask.instructions || '') !== (freshRule.instructions || '')
          ) {
            modelChanged = true;
            return {
              ...existingTask,
              title: freshRule.title,
              intervalDays: freshRule.intervalDays,
              kind: freshRule.kind,
              afterEachUsage: freshRule.afterEachUsage,
              performedByRole: freshRule.performedByRole,
              intervalLabel: freshRule.intervalLabel,
              instructions: freshRule.instructions,
            };
          }
          return existingTask;
        });

        if (modelChanged) {
          updatedModelsCount += 1;
          await tx
            .update(globalModels)
            .set({
              periodicalChecks: updatedChecks,
              updatedAt: now,
            })
            .where(eq(globalModels.id, model.id));
        }
      }

      const ruleCount = normalizedCategories.reduce((sum, c) => sum + c.defaultTasks.length, 0);
      return {
        categoryCount: normalizedCategories.length,
        ruleCount,
        updatedModelsCount,
      };
    });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    console.error('Database query failed (importGlobalCatalogCategories):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
