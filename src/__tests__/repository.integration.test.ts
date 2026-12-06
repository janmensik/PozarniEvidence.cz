import 'dotenv/config';
import crypto from 'crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { db, pool } from '../db/index.ts';
import {
  equipmentCategories,
  globalModels,
  maintenanceLogs,
  stations,
  users,
} from '../db/schema.ts';
import {
  createMaintenanceLog,
  deleteStationEquipment,
  getRecentStationLogs,
  getStationInventory,
  getStationLogsPage,
  performStationBulkCheck,
  recordIndividualEquipmentCheck,
  renameStationEquipment,
  upsertModel,
  upsertStationEquipment,
} from '../db/repository.ts';
import { EQUIPMENT_CODE_ALPHABET, computeEquipmentCheckChar } from '../utils.ts';
import type { Equipment } from '../types.ts';

const hasDbConfig = Boolean(
  process.env.SQL_HOST && process.env.SQL_USER && process.env.SQL_DB_NAME
);

function makeValidCode(prefix2: string, unique3: string): string {
  const base5 = `${prefix2}${unique3}`.toUpperCase();
  return `${base5}${computeEquipmentCheckChar(base5)}`;
}

describe.skipIf(!hasDbConfig)('PostgreSQL repository integration tests', () => {
  const suffix = crypto.randomBytes(3).toString('hex');
  const stationA = `test-st-a-${suffix}`;
  const stationB = `test-st-b-${suffix}`;
  const categoryId = `test-cat-${suffix}`;
  const modelId = `test-mod-${suffix}`;
  const testUserUid = `test-uid-${suffix}`;

  // Pick deterministic valid 6-char codes using the 27-char GF(27) safe alphabet
  const randBase = (prefix: string) => {
    const bytes = crypto.randomBytes(3);
    const u = Array.from(bytes, (b) => EQUIPMENT_CODE_ALPHABET[b % EQUIPMENT_CODE_ALPHABET.length]).join('');
    return makeValidCode(prefix, u);
  };

  const eqA1Id = randBase('CA');
  const eqA2Id = randBase('CA');
  const eqA3Id = randBase('DA');
  const eqB1Id = randBase('AR');
  const renamedA2Id = randBase('CN');

  const createdStationIds = [stationA, stationB];

  beforeAll(async () => {
    const now = new Date();
    await db.insert(stations).values([
      {
        id: stationA,
        name: `Test Station A ${suffix}`,
        code: 'TEST-A',
        address: '',
        warningDaysBeforeDue: 3,
        onboardingCompleted: true,
        locations: ['CAS 30R'],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: stationB,
        name: `Test Station B ${suffix}`,
        code: 'TEST-B',
        address: '',
        warningDaysBeforeDue: 3,
        onboardingCompleted: true,
        locations: ['Garáž'],
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(users).values({
      uid: testUserUid,
      email: `integration-${suffix}@fireguard.test`,
      name: 'Integration Tester',
      authProvider: 'password',
      role: 'specialist',
      stationId: stationA,
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(equipmentCategories).values({
      id: categoryId,
      name: `Test Category ${suffix}`,
      defaultCheckIntervalDays: 30,
      defaultTasks: [],
      defaultMaintenanceNotes: '',
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(globalModels).values({
      id: modelId,
      categoryId,
      name: `Test Model ${suffix}`,
      manufacturer: 'TestMfg',
      checkIntervalDays: 30,
      periodicalChecks: [],
      maintenanceNotes: '',
      needsAdminReview: false,
      createdAt: now,
      updatedAt: now,
    });

    const baseEquipment = (id: string, name: string, freq: number): Equipment => ({
      id,
      name,
      categoryId,
      modelId,
      lastCheckDate: null,
      nextCheckDate: new Date(Date.now() + freq * 86_400_000).toISOString(),
      maintenanceFrequency: freq,
      location: 'CAS 30R',
      status: 'Good',
      notes: '',
      createdAt: now.toISOString(),
    });

    await upsertStationEquipment(stationA, 3, baseEquipment(eqA1Id, 'Položka A1', 30));
    await upsertStationEquipment(stationA, 3, baseEquipment(eqA2Id, 'Položka A2', 30));
    await upsertStationEquipment(stationA, 3, baseEquipment(eqA3Id, 'Položka A3 (jiný interval)', 90));
    await upsertStationEquipment(stationB, 3, baseEquipment(eqB1Id, 'Položka B1 (jiná stanice)', 30));
  });

  afterAll(async () => {
    try {
      await db.delete(stations).where(inArray(stations.id, createdStationIds));
      await db.delete(users).where(eq(users.uid, testUserUid));
      await db.delete(globalModels).where(eq(globalModels.id, modelId));
      await db.delete(equipmentCategories).where(eq(equipmentCategories.id, categoryId));
    } finally {
      await pool.end();
    }
  });

  it('paginates >500 maintenance logs via stable cursor without duplicates or loss', async () => {
    // Seed 520 logs: 515 on eqA1Id (including intentional timestamp ties) + 5 on eqA2Id
    const baseMs = Date.UTC(2025, 0, 1, 12, 0, 0);
    const seedRows = [];
    for (let i = 0; i < 515; i++) {
      // Create intentional timestamp ties every 10 records to verify (checkDate DESC, id DESC) stability
      const bucket = Math.floor(i / 10) * 10;
      const checkDate = new Date(baseMs + bucket * 3600_000);
      seedRows.push({
        id: `test-log-${suffix}-${String(i).padStart(4, '0')}`,
        stationId: stationA,
        equipmentId: eqA1Id,
        performedByUid: testUserUid,
        performedBy: 'Tester JSDH',
        checkDate,
        notes: `Záznam #${i}`,
        statusAfter: (i % 25 === 0 ? 'Needs Repair' : 'Good') as 'Good' | 'Needs Repair',
        completedTasks: ['Vizuální kontrola'],
      });
    }
    for (let j = 0; j < 5; j++) {
      seedRows.push({
        id: `test-log-${suffix}-a2-${j}`,
        stationId: stationA,
        equipmentId: eqA2Id,
        performedByUid: testUserUid,
        performedBy: 'Tester JSDH',
        checkDate: new Date(baseMs + (600 + j) * 3600_000),
        notes: `A2 záznam #${j}`,
        statusAfter: 'Out of Service' as const,
        completedTasks: [],
      });
    }

    // Batch insert all 520 rows
    await db.insert(maintenanceLogs).values(seedRows);

    // 1. Recent bootstrap query should return exactly 10 newest logs
    const recent10 = await getRecentStationLogs(stationA, 10);
    expect(recent10).toHaveLength(10);
    expect(recent10[0].equipmentId).toBe(eqA2Id);

    // 2. Walk every page across the full 520-record station history
    const collectedIds: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    let reportedTotal = 0;

    while (true) {
      const page = await getStationLogsPage(stationA, { limit: 100, cursor });
      pages += 1;
      reportedTotal = page.totalCount;
      for (const item of page.items) {
        collectedIds.push(item.id);
      }
      if (!page.hasMore) {
        expect(page.nextCursor).toBeNull();
        break;
      }
      expect(page.nextCursor).toBeTruthy();
      cursor = page.nextCursor ?? undefined;
      expect(pages).toBeLessThan(20); // safety guard
    }

    expect(reportedTotal).toBe(520);
    expect(collectedIds).toHaveLength(520);
    expect(new Set(collectedIds).size).toBe(520);
    // Confirm the very oldest record (#0000) was reached past the old 500 cap
    expect(collectedIds).toContain(`test-log-${suffix}-0000`);

    // 3. Item-scoped pagination returns only eqA1Id (515 records)
    const itemPage1 = await getStationLogsPage(stationA, { equipmentId: eqA1Id, limit: 100 });
    expect(itemPage1.totalCount).toBe(515);
    expect(itemPage1.items).toHaveLength(100);
    expect(itemPage1.items.every((l) => l.equipmentId === eqA1Id)).toBe(true);

    // 4. Server-side status and date-range filters
    const outOfServicePage = await getStationLogsPage(stationA, {
      statusAfter: 'Out of Service',
      limit: 50,
    });
    expect(outOfServicePage.totalCount).toBe(5);
    expect(outOfServicePage.items.every((l) => l.statusAfter === 'Out of Service')).toBe(true);

    // On 2025-01-01, bucket 0 (12:00 UTC) and bucket 10 (22:00 UTC) both fall within the day (20 logs)
    const dayOnlyRange = await getStationLogsPage(stationA, {
      equipmentId: eqA1Id,
      fromDate: '2025-01-01',
      toDate: '2025-01-01',
      limit: 100,
    });
    expect(dayOnlyRange.totalCount).toBe(20);

    // 5. Malformed cursor throws DomainError(400)
    await expect(
      getStationLogsPage(stationA, { cursor: 'malformed-cursor' })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('executes performStationBulkCheck in batched SQL with rollback on mixed intervals and tenant isolation', async () => {
    // Empty batch returns zero without DB write
    const emptyRes = await performStationBulkCheck(stationA, testUserUid, 3, [], {
      performedBy: 'Technik',
      notes: '',
      statusAfter: 'Good',
      completedTasks: [],
    });
    expect(emptyRes.updatedCount).toBe(0);

    // Mixed intervals (30d and 90d) must reject with DomainError(400)
    await expect(
      performStationBulkCheck(stationA, testUserUid, 3, [eqA1Id, eqA3Id], {
        performedBy: 'Technik',
        notes: 'Mixed test',
        statusAfter: 'Good',
        completedTasks: [],
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    // Valid batch including cross-tenant eqB1Id — must update ONLY stationA items (eqA1Id, eqA2Id)
    const bulkRes = await performStationBulkCheck(
      stationA,
      testUserUid,
      3,
      [eqA1Id, eqA2Id, eqB1Id],
      {
        performedBy: 'Velitel JSDH',
        notes: 'Hromadná kontrola',
        statusAfter: 'Needs Repair',
        completedTasks: ['Tlaková zkouška'],
      }
    );

    expect(bulkRes.updatedCount).toBe(2);
    expect(bulkRes.updatedItems.map((i) => i.id).sort()).toEqual([eqA1Id, eqA2Id].sort());
    expect(bulkRes.updatedItems.every((i) => i.status === 'Needs Repair')).toBe(true);
    expect(bulkRes.createdLogs).toHaveLength(2);

    // Verify stationB's item was NOT modified (remains uninspected -> 'Needs Check', lastCheckDate null)
    const stationBInv = await getStationInventory(stationB, 3);
    const bItem = stationBInv.find((i) => i.id === eqB1Id);
    expect(bItem).toBeDefined();
    expect(bItem?.lastCheckDate).toBeNull();
    expect(bItem?.status).toBe('Needs Check');
  });

  it('batches upsertModel interval sync scoped strictly to caller station', async () => {
    await upsertModel(
      {
        id: modelId,
        categoryId,
        name: `Test Model ${suffix}`,
        manufacturer: 'TestMfg',
        checkIntervalDays: 60,
        periodicalChecks: [],
        maintenanceNotes: 'Updated interval',
        needsAdminReview: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      true,
      stationA,
      3
    );

    const invA = await getStationInventory(stationA, 3);
    const invB = await getStationInventory(stationB, 3);

    expect(invA.find((i) => i.id === eqA1Id)?.maintenanceFrequency).toBe(60);
    expect(invA.find((i) => i.id === eqA2Id)?.maintenanceFrequency).toBe(60);
    // stationB's unit of the same global model must remain untouched at 30 days
    expect(invB.find((i) => i.id === eqB1Id)?.maintenanceFrequency).toBe(30);
  });

  it('rejects malformed/future check dates with HTTP 400 and preserves timezone instants', async () => {
    await expect(
      recordIndividualEquipmentCheck(stationA, testUserUid, 3, eqA1Id, {
        checkDate: '2026-02-31',
        performedBy: 'Člen',
        notes: '',
        statusAfter: 'Good',
        completedTasks: [],
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      recordIndividualEquipmentCheck(stationA, testUserUid, 3, eqA1Id, {
        checkDate: '2099-05-01T10:00:00Z',
        performedBy: 'Člen',
        notes: '',
        statusAfter: 'Good',
        completedTasks: [],
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      createMaintenanceLog(stationA, testUserUid, {
        equipmentId: eqA1Id,
        checkDate: 'not-a-date',
        performedBy: 'Člen',
        notes: '',
        statusAfter: 'Good',
        completedTasks: [],
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    // Timezone-qualified timestamp must store exact UTC instant
    const checkResult = await recordIndividualEquipmentCheck(
      stationA,
      testUserUid,
      3,
      eqA1Id,
      {
        checkDate: '2026-04-12T12:30:00+02:00',
        performedBy: 'Člen JSDH',
        notes: 'Kontrola s časovým pásmem',
        statusAfter: 'Good',
        completedTasks: ['Kontrola'],
      }
    );

    expect(checkResult.log.checkDate).toBe('2026-04-12T10:30:00.000Z');
    expect(checkResult.equipment.lastCheckDate).toBe('2026-04-12T10:30:00.000Z');
  });

  it('cascades equipment rename to maintenance_logs and blocks cross-tenant mutations', async () => {
    const invA = await getStationInventory(stationA, 3);
    const a2 = invA.find((i) => i.id === eqA2Id)!;

    // Cross-tenant check & rename from stationB targeting stationA's item must fail with 404
    await expect(
      recordIndividualEquipmentCheck(stationB, testUserUid, 3, eqA2Id, {
        performedBy: 'Vetřelec',
        notes: '',
        statusAfter: 'Good',
        completedTasks: [],
      })
    ).rejects.toMatchObject({ statusCode: 404 });

    await expect(
      renameStationEquipment(stationB, 3, eqA2Id, { ...a2, id: renamedA2Id })
    ).rejects.toMatchObject({ statusCode: 404 });

    // Cross-tenant delete from stationB must not delete stationA's item
    await deleteStationEquipment(stationB, eqA2Id);
    const stillExists = (await getStationInventory(stationA, 3)).some((i) => i.id === eqA2Id);
    expect(stillExists).toBe(true);

    // Valid rename within stationA must cascade to maintenance_logs
    const renamed = await renameStationEquipment(stationA, 3, eqA2Id, {
      ...a2,
      id: renamedA2Id,
      name: 'Položka A2 Přejmenovaná',
    });
    expect(renamed.id).toBe(renamedA2Id);

    const oldLogs = await getStationLogsPage(stationA, { equipmentId: eqA2Id, limit: 50 });
    const newLogs = await getStationLogsPage(stationA, { equipmentId: renamedA2Id, limit: 50 });
    expect(oldLogs.totalCount).toBe(0);
    expect(newLogs.totalCount).toBeGreaterThanOrEqual(6); // 5 seeded + 1 bulk check
  });
});
