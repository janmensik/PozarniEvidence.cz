import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  CheckOutcome,
  EquipmentStatus,
  PeriodicalCheckTask,
  StationAssignableRole,
  UserRole,
} from '../types.ts';

/** Stored status of equipment removed from the inventory; its row and inspection history are kept. */
export const ARCHIVED_EQUIPMENT_STATUS = 'Archived';

export const stations = pgTable('stations', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull().default(''),
  address: text('address').notNull().default(''),
  warningDaysBeforeDue: integer('warning_days_before_due').notNull().default(3),
  onboardingCompleted: boolean('onboarding_completed').notNull().default(true),
  sheetSyncConfig: jsonb('sheet_sync_config'), // legacy nullable column retained for non-interactive schema push
  locations: jsonb('locations').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const stationLocations = pgTable(
  'station_locations',
  {
    id: text('id').primaryKey(),
    stationId: text('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    codePrefix: text('code_prefix').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('station_locations_station_idx').on(table.stationId)]
);

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash'),
    authProvider: text('auth_provider').notNull().default('google'),
    role: text('role').$type<UserRole>().notNull().default('user'),
    stationId: text('station_id').references(() => stations.id, { onDelete: 'set null' }),
    tokenVersion: integer('token_version').notNull().default(1),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('users_email_lower_idx').on(sql`lower(${table.email})`),
    index('users_station_idx').on(table.stationId),
  ]
);

export const stationInvitations = pgTable(
  'station_invitations',
  {
    id: text('id').primaryKey(),
    stationId: text('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    email: text('email').notNull(),
    role: text('role').$type<StationAssignableRole>().notNull().default('user'),
    token: text('token').notNull().unique(),
    status: text('status').$type<'pending' | 'accepted' | 'revoked'>().notNull().default('pending'),
    invitedByUid: text('invited_by_uid').references(() => users.uid, { onDelete: 'set null' }),
    invitedByName: text('invited_by_name').notNull().default(''),
    expiresAt: timestamp('expires_at').notNull(),
    acceptedAt: timestamp('accepted_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('station_invitations_email_lower_idx').on(sql`lower(${table.email})`),
    index('station_invitations_station_idx').on(table.stationId),
  ]
);

export const equipmentCategories = pgTable('equipment_categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  defaultCheckIntervalDays: integer('default_check_interval_days').notNull().default(30),
  defaultTasks: jsonb('default_tasks').$type<PeriodicalCheckTask[]>().notNull().default([]),
  defaultMaintenanceNotes: text('default_maintenance_notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const globalModels = pgTable('global_models', {
  id: text('id').primaryKey(),
  categoryId: text('category_id')
    .references(() => equipmentCategories.id, { onDelete: 'restrict' })
    .notNull(),
  name: text('name').notNull(),
  manufacturer: text('manufacturer'),
  checkIntervalDays: integer('check_interval_days').notNull().default(30),
  periodicalChecks: jsonb('periodical_checks').$type<PeriodicalCheckTask[]>().notNull().default([]),
  maintenanceNotes: text('maintenance_notes').notNull().default(''),
  needsAdminReview: boolean('needs_admin_review').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const equipment = pgTable(
  'equipment',
  {
    id: text('id').primaryKey(),
    stationId: text('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    inventoryNumber: text('inventory_number'),
    serialNumber: text('serial_number'),
    categoryId: text('category_id')
      .references(() => equipmentCategories.id, { onDelete: 'restrict' })
      .notNull(),
    modelId: text('model_id')
      .references(() => globalModels.id, { onDelete: 'restrict' })
      .notNull(),
    lastCheckDate: timestamp('last_check_date'),
    // Written with each check for reference; the app computes due dates from equipment_task_schedules
    nextCheckDate: timestamp('next_check_date'),
    maintenanceFrequency: integer('maintenance_frequency').notNull().default(30),
    locationId: text('location_id').references(() => stationLocations.id, {
      onDelete: 'set null',
    }),
    location: text('location').notNull().default(''),
    status: text('status').$type<EquipmentStatus | typeof ARCHIVED_EQUIPMENT_STATUS>().notNull().default('Good'),
    notes: text('notes').notNull().default(''),
    customChecks: jsonb('custom_checks').$type<PeriodicalCheckTask[] | null>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('equipment_station_idx').on(table.stationId),
    index('equipment_station_next_check_idx').on(table.stationId, table.nextCheckDate),
  ]
);

/** When each inspection task was last done on each item; due dates are computed from it. */
export const equipmentTaskSchedules = pgTable(
  'equipment_task_schedules',
  {
    equipmentId: text('equipment_id')
      .references(() => equipment.id, { onDelete: 'cascade', onUpdate: 'cascade' })
      .notNull(),
    taskId: text('task_id').notNull(),
    lastDoneAt: timestamp('last_done_at'),
    startsAt: timestamp('starts_at'),
    enteredBy: text('entered_by'),
    enteredAt: timestamp('entered_at'),
  },
  (table) => [primaryKey({ columns: [table.equipmentId, table.taskId] })]
);

export const maintenanceLogs = pgTable(
  'maintenance_logs',
  {
    id: text('id').primaryKey(),
    stationId: text('station_id')
      .references(() => stations.id, { onDelete: 'cascade' })
      .notNull(),
    equipmentId: text('equipment_id')
      .references(() => equipment.id, { onDelete: 'cascade', onUpdate: 'cascade' })
      .notNull(),
    performedByUid: text('performed_by_uid').references(() => users.uid, {
      onDelete: 'set null',
    }),
    performedBy: text('performed_by').notNull(),
    checkDate: timestamp('check_date').notNull(),
    notes: text('notes').notNull().default(''),
    statusAfter: text('status_after').$type<CheckOutcome>().notNull(),
    completedTasks: jsonb('completed_tasks').$type<string[]>().notNull().default([]),
    completedTaskIds: jsonb('completed_task_ids').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('maintenance_logs_station_date_idx').on(table.stationId, table.checkDate),
    index('maintenance_logs_station_equipment_date_idx').on(
      table.stationId,
      table.equipmentId,
      table.checkDate
    ),
    index('maintenance_logs_equipment_idx').on(table.equipmentId),
  ]
);

export const stationsRelations = relations(stations, ({ many }) => ({
  users: many(users),
  locations: many(stationLocations),
  invitations: many(stationInvitations),
  equipment: many(equipment),
  maintenanceLogs: many(maintenanceLogs),
}));

export const stationLocationsRelations = relations(stationLocations, ({ one, many }) => ({
  station: one(stations, {
    fields: [stationLocations.stationId],
    references: [stations.id],
  }),
  equipment: many(equipment),
}));

export const stationInvitationsRelations = relations(stationInvitations, ({ one }) => ({
  station: one(stations, {
    fields: [stationInvitations.stationId],
    references: [stations.id],
  }),
  inviter: one(users, {
    fields: [stationInvitations.invitedByUid],
    references: [users.uid],
  }),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  station: one(stations, {
    fields: [users.stationId],
    references: [stations.id],
  }),
  maintenanceLogs: many(maintenanceLogs),
}));

export const equipmentCategoriesRelations = relations(equipmentCategories, ({ many }) => ({
  models: many(globalModels),
  equipment: many(equipment),
}));

export const globalModelsRelations = relations(globalModels, ({ one, many }) => ({
  category: one(equipmentCategories, {
    fields: [globalModels.categoryId],
    references: [equipmentCategories.id],
  }),
  equipment: many(equipment),
}));

export const equipmentRelations = relations(equipment, ({ one, many }) => ({
  station: one(stations, {
    fields: [equipment.stationId],
    references: [stations.id],
  }),
  stationLocation: one(stationLocations, {
    fields: [equipment.locationId],
    references: [stationLocations.id],
  }),
  category: one(equipmentCategories, {
    fields: [equipment.categoryId],
    references: [equipmentCategories.id],
  }),
  model: one(globalModels, {
    fields: [equipment.modelId],
    references: [globalModels.id],
  }),
  logs: many(maintenanceLogs),
}));

export const maintenanceLogsRelations = relations(maintenanceLogs, ({ one }) => ({
  station: one(stations, {
    fields: [maintenanceLogs.stationId],
    references: [stations.id],
  }),
  equipmentItem: one(equipment, {
    fields: [maintenanceLogs.equipmentId],
    references: [equipment.id],
  }),
  author: one(users, {
    fields: [maintenanceLogs.performedByUid],
    references: [users.uid],
  }),
}));
