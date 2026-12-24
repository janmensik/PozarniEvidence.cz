export type EquipmentType = 'Vehicle' | 'Personal' | 'Tool' | 'Medical' | 'Other';

/**
 * 4-tier RBAC roles:
 * - admin: Global administrator (manages all users & global catalog of equipment types/models/checks)
 * - manager (Správce): Firestation manager (station settings, places, team members/invitations, station inventory)
 * - specialist (Technik): Firestation technician (edits station equipment, custom per-item checks, records checks)
 * - user (Uživatel): Firestation member (views items & checks, records individual checks)
 */
export type UserRole = 'admin' | 'manager' | 'specialist' | 'user';
export type StationAssignableRole = 'manager' | 'specialist' | 'user';

export type EquipmentStatus =
  | 'Good'
  | 'Needs Check'
  | 'Overdue'
  | 'Needs Repair'
  | 'Out of Service';

export type CheckOutcome = 'Good' | 'Needs Repair' | 'Out of Service';

export interface User {
  id: string;
  name: string;
  email: string;
  stationId: string | null;
  stationName: string | null;
  role: UserRole;
  authProvider?: 'google' | 'password' | 'both';
}

export interface StationMember {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  stationId: string | null;
  stationName?: string | null;
  authProvider: string;
  createdAt: string;
}

export interface StationSummary {
  id: string;
  name: string;
  code: string;
  address: string;
  memberCount: number;
  equipmentCount: number;
  createdAt: string;
}

export interface StationInvitation {
  id: string;
  stationId: string;
  stationName?: string;
  email: string;
  role: StationAssignableRole;
  token: string;
  status: 'pending' | 'accepted' | 'revoked';
  invitedByName: string;
  expiresAt: string;
  createdAt: string;
}

/**
 * Invitation as shown to its recipient. The token is only included when the server has proof
 * that the signed-in account owns the invited e-mail; otherwise the invite link is required.
 */
export type RecipientInvitation = Omit<StationInvitation, 'token'> & { token: string | null };

export interface InvitePreview {
  valid: boolean;
  stationName?: string;
  email?: string;
  role?: StationAssignableRole;
  invitedByName?: string;
  reason?: string;
}

export interface StationLocation {
  id: string;
  name: string;
  /** 2-character Place prefix from the 27-character safe alphabet */
  codePrefix?: string;
  sortOrder?: number;
}

export interface StationSettings {
  stationName: string;
  stationCode: string;
  stationAddress: string;
  warningDaysBeforeDue: number;
  onboardingCompleted: boolean;
  locations: StationLocation[];
}

export interface PeriodicalCheckTask {
  id: string;
  title: string;
  intervalDays: number;
  kind: 'check' | 'maintenance';
  afterEachUsage?: boolean;
  performedByRole?: string;
  intervalLabel?: string;
  instructions?: string;
}

export interface EquipmentCategory {
  id: string;
  name: string;
  defaultCheckIntervalDays: number;
  defaultTasks: PeriodicalCheckTask[];
  defaultMaintenanceNotes: string;
}

export interface GlobalEquipmentModel {
  id: string;
  categoryId: string;
  name: string;
  manufacturer?: string;
  checkIntervalDays: number;
  periodicalChecks: PeriodicalCheckTask[];
  maintenanceNotes: string;
  needsAdminReview: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Dates of one inspection task on one item */
export interface TaskDate {
  lastDoneAt: string | null;
  /** Day from which a task that was never done counts its interval */
  startsAt: string | null;
  /** Set when a person entered the last date by hand instead of recording a check */
  enteredBy?: string;
  enteredAt?: string;
}

export interface Equipment {
  id: string; // 6 chars (numbers and uppercase letters)
  name: string;
  /** Optional station inventory number ("Evidenční číslo" / "ev.č.") */
  inventoryNumber?: string;
  /** Optional manufacturer serial number ("Výrobní číslo") */
  serialNumber?: string;
  categoryId: string;
  modelId: string;
  /** Legacy field preserved for backward compatibility */
  type?: EquipmentType;
  lastCheckDate: string | null;
  nextCheckDate: string | null;
  maintenanceFrequency: number; // in days
  locationId?: string | null;
  location: string;
  status: EquipmentStatus;
  notes?: string;
  /** Optional custom periodical checks overriding the read-only global model for this specific item */
  customChecks?: PeriodicalCheckTask[] | null;
  /** Dates by task ID; a timed task without an entry has an unknown due date */
  taskDates?: Record<string, TaskDate>;
  createdAt: string;
}

export interface EquipmentFormData {
  id: string;
  name: string;
  inventoryNumber?: string;
  serialNumber?: string;
  categoryId: string;
  modelId: string;
  /** Only admins may create a new global model inline */
  newModelName?: string;
  newModelManufacturer?: string;
  locationId?: string | null;
  location: string;
  maintenanceFrequency: number;
  notes: string;
  customChecks?: PeriodicalCheckTask[] | null;
}

export interface MaintenanceLog {
  id: string;
  equipmentId: string;
  /** Included by history reads so entries of archived items keep their name */
  equipmentName?: string;
  equipmentArchived?: boolean;
  checkDate: string;
  performedBy: string;
  notes: string;
  statusAfter: CheckOutcome;
  completedTasks?: string[];
}

export interface CheckFormData {
  checkDate: string;
  performedBy: string;
  notes: string;
  statusAfter: CheckOutcome;
  completedTaskIds: string[];
}

export interface BulkCheckFormData {
  performedBy: string;
  notes: string;
  statusAfter: CheckOutcome;
  /** Titles, because the same task has a different ID on each model */
  sharedTaskTitles: string[];
}

export type StatusFilter = 'All' | EquipmentStatus;
export type CategoryFilter = 'All' | string;
export type SortOption = 'priority' | 'nextCheck' | 'name' | 'id';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}
