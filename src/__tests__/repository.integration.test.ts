import 'dotenv/config';
import crypto from 'crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { differenceInCalendarDays } from 'date-fns';
import { eq, inArray } from 'drizzle-orm';
import { db, pool } from '../db/index.ts';
import {
  equipment,
  equipmentCategories,
  globalModels,
  maintenanceLogs,
  stations,
  users,
} from '../db/schema.ts';
import {
  acceptStationInvitation,
  archiveStationEquipment,
  DEFAULT_STATION_ID,
  createMaintenanceLog,
  ensureAppSeeded,
  getOrCreateGoogleUser,
  getPendingInvitationsForEmail,
  getRecentStationLogs,
  getStationInventory,
  getStationLogsPage,
  performStationBulkCheck,
  getUserByUid,
  inviteOrConnectUserToStation,
  recordIndividualEquipmentCheck,
  registerPasswordUser,
  renameStationEquipment,
  setEquipmentTaskDate,
  updateUserAndStationSettings,
  upsertModel,
  upsertStationEquipment,
} from '../db/repository.ts';
import { EQUIPMENT_CODE_ALPHABET, computeEquipmentCheckChar } from '../utils.ts';
import { GENERAL_TASK_ID } from '../taskSchedule.ts';
import type { Equipment } from '../types.ts';

const GENERAL_TASK_TITLE = 'Pravidelná kontrola';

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
  const createdUserUids = [testUserUid];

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
      await db.delete(users).where(inArray(users.uid, createdUserUids));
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

  it('executes performStationBulkCheck in batched SQL across intervals with tenant isolation', async () => {
    // Empty batch returns zero without DB write
    const emptyRes = await performStationBulkCheck(stationA, testUserUid, 3, [], {
      performedBy: 'Technik',
      notes: '',
      statusAfter: 'Good',
      sharedTaskTitles: [],
    });
    expect(emptyRes.updatedCount).toBe(0);

    // 'Good' needs at least one task that the item really has, and a refused batch writes nothing
    await expect(
      performStationBulkCheck(stationA, testUserUid, 3, [eqA1Id, eqA3Id], {
        performedBy: 'Technik',
        notes: '',
        statusAfter: 'Good',
        sharedTaskTitles: ['Neexistující úkon'],
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    // Items with different intervals each get a due date from their own interval
    const mixed = await performStationBulkCheck(stationA, testUserUid, 3, [eqA1Id, eqA3Id], {
      performedBy: 'Technik',
      notes: '',
      statusAfter: 'Good',
      sharedTaskTitles: [GENERAL_TASK_TITLE],
    });
    const daysUntilDue = (id: string) =>
      differenceInCalendarDays(
        mixed.updatedItems.find((i) => i.id === id)!.nextCheckDate!,
        new Date()
      );
    expect([daysUntilDue(eqA1Id), daysUntilDue(eqA3Id)]).toEqual([30, 90]);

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
        sharedTaskTitles: [GENERAL_TASK_TITLE],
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
      stationA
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
        completedTaskIds: [],
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      recordIndividualEquipmentCheck(stationA, testUserUid, 3, eqA1Id, {
        checkDate: '2099-05-01T10:00:00Z',
        performedBy: 'Člen',
        notes: '',
        statusAfter: 'Good',
        completedTaskIds: [],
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
        completedTaskIds: [GENERAL_TASK_ID],
      }
    );

    expect(checkResult.log.checkDate).toBe('2026-04-12T10:30:00.000Z');
    // The bulk check above is newer, so this older one only goes to the history
    expect(checkResult.log.completedTasks).toEqual([GENERAL_TASK_TITLE]);
    expect(checkResult.equipment.lastCheckDate! > '2026-04-12T10:30:00.000Z').toBe(true);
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
        completedTaskIds: [],
      })
    ).rejects.toMatchObject({ statusCode: 404 });

    await expect(
      renameStationEquipment(stationB, 3, eqA2Id, { ...a2, id: renamedA2Id })
    ).rejects.toMatchObject({ statusCode: 404 });

    // Cross-tenant archive from stationB must not remove stationA's item
    await archiveStationEquipment(stationB, eqA2Id);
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

  it('archives equipment without losing its inspection history', async () => {
    const before = await getStationLogsPage(stationA, { equipmentId: eqA1Id });
    const item = (await getStationInventory(stationA, 3)).find((i) => i.id === eqA1Id)!;
    expect(before.totalCount).toBeGreaterThan(0);

    await archiveStationEquipment(stationA, eqA1Id);

    expect((await getStationInventory(stationA, 3)).some((i) => i.id === eqA1Id)).toBe(false);
    const after = await getStationLogsPage(stationA, { equipmentId: eqA1Id });
    expect(after.totalCount).toBe(before.totalCount);
    expect(after.items[0]).toMatchObject({ equipmentName: item.name, equipmentArchived: true });

    // An archived item accepts no new checks and its code cannot be taken over
    const check = { performedBy: 'Člen', notes: '', statusAfter: 'Good' as const, completedTaskIds: [] };
    await expect(
      recordIndividualEquipmentCheck(stationA, testUserUid, 3, eqA1Id, check)
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(
      (await performStationBulkCheck(stationA, testUserUid, 3, [eqA1Id], { ...check, sharedTaskTitles: [] })).updatedCount
    ).toBe(0);
    await expect(upsertStationEquipment(stationA, 3, item)).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  describe('due dates per task', () => {
    const DAY_MS = 86_400_000;
    const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();
    const monthly = { id: 'monthly', title: 'Měsíční kontrola', intervalDays: 30, kind: 'check' as const };
    const yearly = { id: 'yearly', title: 'Roční revize', intervalDays: 365, kind: 'check' as const };
    const afterUse = { id: 'use', title: 'Očista po použití', intervalDays: 0, kind: 'maintenance' as const };

    const createItem = (): Promise<Equipment> =>
      upsertStationEquipment(stationA, 3, {
        id: randBase('CA'),
        name: 'Položka s více úkony',
        categoryId,
        modelId,
        lastCheckDate: null,
        nextCheckDate: null,
        maintenanceFrequency: 30,
        location: 'CAS 30R',
        status: 'Good',
        customChecks: [monthly, yearly, afterUse],
        createdAt: new Date().toISOString(),
      });
    const check = (
      id: string,
      completedTaskIds: string[],
      extra: { checkDate?: string; statusAfter?: 'Good' | 'Needs Repair' } = {}
    ) =>
      recordIndividualEquipmentCheck(stationA, testUserUid, 3, id, {
        performedBy: 'Technik',
        notes: '',
        statusAfter: 'Good',
        completedTaskIds,
        ...extra,
      }).then((result) => result.equipment);
    const dueInDays = (item: Equipment) => differenceInCalendarDays(item.nextCheckDate!, new Date());

    it('starts counting short tasks of a new item and leaves longer ones unknown', async () => {
      const item = await createItem();
      expect(item.status).toBe('Needs Check');
      expect(Object.keys(item.taskDates!)).toEqual(['monthly']);
      expect(dueInDays(item)).toBe(30);
    });

    it('moves only the tasks that were done', async () => {
      const { id } = await createItem();
      await setEquipmentTaskDate(stationA, 3, id, 'Technik', {
        taskId: 'yearly',
        lastDoneAt: daysAgo(400),
      });
      const afterMonthly = await check(id, ['monthly', 'use']);
      expect(afterMonthly.status).toBe('Overdue');
      expect(dueInDays(afterMonthly)).toBe(-35);
      expect(afterMonthly.taskDates!.yearly.enteredBy).toBe('Technik');
      expect(afterMonthly.taskDates!.use.lastDoneAt).not.toBeNull();

      const afterYearly = await check(id, ['yearly']);
      expect(afterYearly.status).toBe('Good');
      expect(dueInDays(afterYearly)).toBe(30);
      expect(afterYearly.taskDates!.yearly.enteredBy).toBeUndefined();
    });

    it('refuses a good result without any task done', async () => {
      const { id } = await createItem();
      await expect(check(id, [])).rejects.toMatchObject({ statusCode: 400 });
      await expect(check(id, ['unknown-task'])).rejects.toMatchObject({ statusCode: 400 });
      expect((await getStationLogsPage(stationA, { equipmentId: id })).totalCount).toBe(0);
      expect((await check(id, [], { statusAfter: 'Needs Repair' })).status).toBe('Needs Repair');
    });

    it('keeps newer dates and status when an older check is added later', async () => {
      const { id } = await createItem();
      const current = await check(id, ['monthly'], { statusAfter: 'Needs Repair' });
      const afterOld = await check(id, ['monthly', 'yearly'], { checkDate: daysAgo(20) });
      expect(afterOld.status).toBe('Needs Repair');
      expect(afterOld.lastCheckDate).toBe(current.lastCheckDate);
      expect(afterOld.taskDates!.monthly).toEqual(current.taskDates!.monthly);
      // The older check is still the latest record of the yearly task
      expect(differenceInCalendarDays(new Date(), afterOld.taskDates!.yearly.lastDoneAt!)).toBe(20);
      expect((await check(id, ['monthly'])).status).toBe('Good');
    });

    it('ignores dates and status sent with an edit and keeps task dates on a code change', async () => {
      const { id } = await createItem();
      const checked = await check(id, ['monthly']);
      const edited = await upsertStationEquipment(stationA, 3, {
        ...checked,
        name: 'Nový název',
        lastCheckDate: daysAgo(500),
        status: 'Out of Service',
        customChecks: [{ ...monthly, intervalDays: 90 }, yearly],
      });
      expect(edited).toMatchObject({ status: 'Good', lastCheckDate: checked.lastCheckDate });
      expect(dueInDays(edited)).toBe(90);

      const renamed = await renameStationEquipment(stationA, 3, id, { ...edited, id: randBase('CA') });
      expect(renamed.taskDates).toEqual(edited.taskDates);
    });

    it('accepts a manual date only for a timed task of an own item', async () => {
      const { id } = await createItem();
      const set = (stationId: string, taskId: string, lastDoneAt = daysAgo(1)) =>
        setEquipmentTaskDate(stationId, 3, id, 'Technik', { taskId, lastDoneAt });
      await expect(set(stationB, 'yearly')).rejects.toMatchObject({ statusCode: 404 });
      await expect(set(stationA, 'use')).rejects.toMatchObject({ statusCode: 404 });
      await expect(set(stationA, 'yearly', '2099-01-01')).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  describe('invitations require proof of e-mail ownership', () => {
    const invite = async (email: string) => {
      const manager = (await getUserByUid(testUserUid))!;
      const result = await inviteOrConnectUserToStation(manager, { email, role: 'manager' });
      if (result.mode !== 'invited') throw new Error('Expected an invitation');
      return result.invitation;
    };
    const register = async (email: string, inviteToken?: string) => {
      const user = await registerPasswordUser({
        name: 'Pozvaný',
        email,
        password: 'dlouhe-heslo-123',
        inviteToken,
      });
      createdUserUids.push(user.uid);
      if (user.stationId !== stationA) createdStationIds.push(user.stationId!);
      return user;
    };

    it('joins a password registration only through the invite link', async () => {
      const email = `invited-${suffix}@fireguard.test`;
      const invitation = await invite(email);

      const withoutLink = await register(email);
      expect(withoutLink.stationId).not.toBe(stationA);

      const [pending] = await getPendingInvitationsForEmail(email, false);
      expect(pending.id).toBe(invitation.id);
      expect(pending.token).toBeNull();

      const joined = await acceptStationInvitation(withoutLink, invitation.token);
      expect(joined).toMatchObject({ stationId: stationA, role: 'manager' });

      const linkEmail = `link-${suffix}@fireguard.test`;
      const withLink = await register(linkEmail, (await invite(linkEmail)).token);
      expect(withLink).toMatchObject({ stationId: stationA, role: 'manager' });
    });

    it('matches a verified Google account without the link', async () => {
      const email = `google-${suffix}@fireguard.test`;
      await invite(email);
      const user = await getOrCreateGoogleUser({
        uid: `google-${suffix}`,
        email,
        emailVerified: true,
      });
      createdUserUids.push(user.uid);
      expect(user).toMatchObject({ stationId: stationA, role: 'manager' });
    });

    it('invites a disconnected password account instead of connecting it', async () => {
      const email = `disconnected-${suffix}@fireguard.test`;
      const user = await register(email);
      await db.update(users).set({ stationId: null }).where(eq(users.uid, user.uid));
      await invite(email);
      expect((await getUserByUid(user.uid))?.stationId).toBeNull();
    });

    it('does not let a user change the account e-mail', async () => {
      const user = (await getUserByUid(testUserUid))!;
      await expect(
        updateUserAndStationSettings(user, {
          userName: user.name,
          userEmail: `other-${suffix}@fireguard.test`,
          stationSettings: {
            stationName: 'X',
            stationCode: '',
            stationAddress: '',
            warningDaysBeforeDue: 3,
            onboardingCompleted: true,
            locations: user.locations,
          },
        })
      ).rejects.toMatchObject({ statusCode: 400 });
      expect((await getUserByUid(testUserUid))?.email).toBe(user.email);
    });
  });

  it('does not re-add demo equipment to an emptied default station', async () => {
    const stationItems = () =>
      db.select().from(equipment).where(eq(equipment.stationId, DEFAULT_STATION_ID));
    // Only touch the default station if this database does not already have one
    const [existing] = await db.select().from(stations).where(eq(stations.id, DEFAULT_STATION_ID));
    if (!existing) {
      createdStationIds.push(DEFAULT_STATION_ID);
      await db.insert(stations).values({ id: DEFAULT_STATION_ID, name: 'Výchozí jednotka' });
    }
    const before = await stationItems();
    await ensureAppSeeded();
    expect(await stationItems()).toHaveLength(before.length);
  });
});
