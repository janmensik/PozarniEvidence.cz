import { describe, expect, it } from 'vitest';
import {
  bulkCheckBodySchema,
  changePasswordBodySchema,
  equipmentBodySchema,
  importCatalogCsvBodySchema,
  individualCheckBodySchema,
  inspectionDateSchema,
  isoDateStringSchema,
  isValidIsoDateString,
  logsQuerySchema,
  registerBodySchema,
} from '../server/schemas.ts';

describe('API Zod request validation schemas', () => {
  it('enforces minimum 10-character password on registration', () => {
    const tooShort = registerBodySchema.safeParse({
      name: 'Jan Novák',
      email: 'jan@jsdh.cz',
      password: 'short890',
    });
    expect(tooShort.success).toBe(false);

    const valid = registerBodySchema.safeParse({
      name: 'Jan Novák',
      email: 'jan@jsdh.cz',
      password: 'BezpecneHeslo10',
    });
    expect(valid.success).toBe(true);
  });

  it('validates changePasswordBodySchema', () => {
    expect(
      changePasswordBodySchema.safeParse({
        currentPassword: 'OldPassword123',
        newPassword: 'short',
      }).success
    ).toBe(false);

    expect(
      changePasswordBodySchema.safeParse({
        currentPassword: 'OldPassword123',
        newPassword: 'NewStrongPassword123',
      }).success
    ).toBe(true);
  });

  it('caps bulk check payloads at 500 equipment IDs', () => {
    const overLimit = Array.from({ length: 501 }, (_, i) => `CA${String(i).padStart(4, '3')}`);
    const res = bulkCheckBodySchema.safeParse({
      equipmentIds: overLimit,
      logData: {
        performedBy: 'Technik',
        notes: '',
        statusAfter: 'Good',
        sharedTaskTitles: [],
      },
    });
    expect(res.success).toBe(false);
  });

  it('caps CSV catalog imports at 200 categories', () => {
    const tooMany = Array.from({ length: 201 }, (_, i) => ({
      id: `cat-${i}`,
      name: `Category ${i}`,
      defaultCheckIntervalDays: 30,
      defaultTasks: [],
      defaultMaintenanceNotes: '',
    }));
    expect(importCatalogCsvBodySchema.safeParse({ categories: tooMany }).success).toBe(false);
  });

  describe('Strict ISO 8601 date validation', () => {
    it('accepts valid ISO date-only and timezone-qualified timestamps', () => {
      expect(isValidIsoDateString('2026-04-12')).toBe(true);
      expect(isValidIsoDateString('2024-02-29')).toBe(true); // leap year
      expect(isValidIsoDateString('2026-04-12T10:15:00Z')).toBe(true);
      expect(isValidIsoDateString('2026-04-12T10:15:00.123Z')).toBe(true);
      expect(isValidIsoDateString('2026-04-12T12:15:00+02:00')).toBe(true);
      expect(isValidIsoDateString('2026-04-12T08:00-05:00')).toBe(true);
      expect(isoDateStringSchema.safeParse('2026-04-12T10:15:00.000Z').success).toBe(true);
    });

    it('rejects malformed dates, impossible calendar dates, and missing timezones', () => {
      expect(isValidIsoDateString('not-a-date')).toBe(false);
      expect(isValidIsoDateString('2026-02-31')).toBe(false);
      expect(isValidIsoDateString('2025-02-29')).toBe(false); // non-leap year
      expect(isValidIsoDateString('2026-13-01')).toBe(false);
      expect(isValidIsoDateString('2026-04-12T25:00:00Z')).toBe(false);
      expect(isValidIsoDateString('2026-04-12T10:15:00')).toBe(false); // missing timezone
      expect(isValidIsoDateString('12.04.2026')).toBe(false);
      expect(isoDateStringSchema.safeParse('2026-02-30').success).toBe(false);
    });

    it('enforces audit bounds on inspectionDateSchema (year >= 2000 and not far future)', () => {
      const todayIso = new Date().toISOString();
      expect(inspectionDateSchema.safeParse(todayIso).success).toBe(true);
      expect(inspectionDateSchema.safeParse('2024-06-15').success).toBe(true);
      expect(inspectionDateSchema.safeParse('1999-12-31').success).toBe(false);
      expect(inspectionDateSchema.safeParse('2099-01-01T00:00:00Z').success).toBe(false);
    });

    it('rejects invalid dates on individualCheckBodySchema and equipmentBodySchema', () => {
      expect(
        individualCheckBodySchema.safeParse({
          checkDate: '2026-02-31',
          performedBy: 'Jan Novák',
          notes: '',
          statusAfter: 'Good',
          completedTaskIds: [],
        }).success
      ).toBe(false);

      expect(
        equipmentBodySchema.safeParse({
          id: 'CA3467',
          name: 'Hadice C52',
          categoryId: 'cat-1',
          modelId: 'mod-1',
          maintenanceFrequency: 30,
          lastCheckDate: 'invalid-date',
        }).success
      ).toBe(false);
    });
  });

  describe('Paginated logs query schema', () => {
    it('defaults limit to 50 and enforces 1..100 bounds', () => {
      const defaults = logsQuerySchema.parse({});
      expect(defaults.limit).toBe(50);

      expect(logsQuerySchema.safeParse({ limit: '100' }).success).toBe(true);
      expect(logsQuerySchema.safeParse({ limit: '1' }).success).toBe(true);
      expect(logsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
      expect(logsQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    });

    it('validates statusAfter, fromDate, and toDate filters', () => {
      expect(
        logsQuerySchema.safeParse({
          equipmentId: 'CA3467',
          statusAfter: 'Needs Repair',
          fromDate: '2026-01-01',
          toDate: '2026-04-12',
          limit: '25',
        }).success
      ).toBe(true);

      expect(logsQuerySchema.safeParse({ statusAfter: 'Unknown' }).success).toBe(false);
      expect(logsQuerySchema.safeParse({ fromDate: '2026-99-99' }).success).toBe(false);
      expect(logsQuerySchema.safeParse({ toDate: 'bad' }).success).toBe(false);
    });
  });
});
