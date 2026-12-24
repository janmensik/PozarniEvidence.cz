import { differenceInCalendarDays, format, isValid, parseISO } from 'date-fns';
import { cs } from 'date-fns/locale';
import type {
  CheckOutcome,
  Equipment,
  EquipmentCategory,
  EquipmentStatus,
  EquipmentType,
  GlobalEquipmentModel,
  PeriodicalCheckTask,
  UserRole,
} from './types.ts';
import type { ScheduledTask, TaskDueState } from './taskSchedule.ts';

export function getRoleLabel(role: UserRole | string): string {
  switch (role) {
    case 'admin':
      return 'Admin';
    case 'manager':
      return 'Správce';
    case 'specialist':
      return 'Technik';
    case 'user':
    default:
      return 'Člen jednotky';
  }
}

export function getRoleDescription(role: UserRole | string): string {
  switch (role) {
    case 'admin':
      return 'Globální katalog, všichni uživatelé, správa jednotky a změna kódů QR';
    case 'manager':
      return 'Správa jednotky, umístění, členů týmu a vybavení (bez změny kódů QR)';
    case 'specialist':
      return 'Úprava vybavení jednotky, změna kódů QR, vlastní a hromadné kontroly';
    case 'user':
    default:
      return 'Pouze prohlížení inventáře a zapisování periodických kontrol a údržby';
  }
}

export function canManageStationRole(role?: UserRole | null): boolean {
  return role === 'admin' || role === 'manager';
}

export function canEditEquipmentRole(role?: UserRole | null): boolean {
  return role === 'admin' || role === 'manager' || role === 'specialist';
}

export function canChangeEquipmentCodeRole(role?: UserRole | null): boolean {
  return role === 'admin' || role === 'specialist';
}

export const STATUS_PRIORITY: Record<EquipmentStatus, number> = {
  Overdue: 0,
  'Needs Repair': 1,
  'Needs Check': 2,
  'Out of Service': 3,
  Good: 4,
};

/**
 * 27-character safe alphabet (3^3, prime power for GF(27) check character) for newly
 * generated 6-character equipment codes and 2-character Place prefixes.
 * Includes all 10 digits (0-9) and 17 unambiguous uppercase letters.
 * Excludes 9 visually ambiguous letters (O, Q, I, L, Z, S, G, B, U) which are
 * automatically mapped to their canonical counterparts on manual entry/lookup.
 */
export const EQUIPMENT_CODE_ALPHABET = '0123456789ACDEFHJKMNPRTVWXY';

export const CODE_CHAR_AUTOCORRECT_MAP: Readonly<Record<string, string>> = {
  O: '0',
  Q: '0',
  I: '1',
  L: '1',
  Z: '2',
  S: '5',
  G: '6',
  B: '8',
  U: 'V',
};

export const EXCLUDED_CODE_CHARS = [
  'O',
  'Q',
  'I',
  'L',
  'Z',
  'S',
  'G',
  'B',
  'U',
] as const;

export interface CodeCharReplacement {
  from: string;
  to: string;
}

const SAFE_CHAR_SET = new Set(EQUIPMENT_CODE_ALPHABET.split(''));
const SAFE_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

export function isSafeCodeChar(ch: string): boolean {
  return ch.length === 1 && SAFE_CHAR_SET.has(ch.toUpperCase());
}

/**
 * Replaces the 9 excluded lookalike letters (O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V)
 * with their canonical 27-character alphabet counterparts.
 */
export function autoCorrectCodeChars(raw: string): {
  value: string;
  replacements: CodeCharReplacement[];
} {
  const ascii = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const seen = new Set<string>();
  const replacements: CodeCharReplacement[] = [];
  let value = '';

  for (const ch of ascii) {
    const mapped = CODE_CHAR_AUTOCORRECT_MAP[ch];
    if (mapped) {
      value += mapped;
      if (!seen.has(ch)) {
        seen.add(ch);
        replacements.push({ from: ch, to: mapped });
      }
    } else {
      value += ch;
    }
  }

  return { value, replacements };
}

export function formatCodeReplacements(replacements: CodeCharReplacement[]): string {
  return replacements.map((r) => `${r.from} → ${r.to}`).join(', ');
}

export function autoCorrectPlacePrefix(raw: string): {
  prefix: string;
  replacements: CodeCharReplacement[];
} {
  const ascii = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const seen = new Set<string>();
  const replacements: CodeCharReplacement[] = [];
  let prefix = '';

  for (const ch of ascii) {
    if (prefix.length >= 2) break;
    const mapped = CODE_CHAR_AUTOCORRECT_MAP[ch];
    if (mapped) {
      prefix += mapped;
      if (!seen.has(ch)) {
        seen.add(ch);
        replacements.push({ from: ch, to: mapped });
      }
    } else if (SAFE_CHAR_SET.has(ch)) {
      prefix += ch;
    }
  }

  return { prefix, replacements };
}

export function sanitizePlacePrefix(raw: string): string {
  return autoCorrectPlacePrefix(raw).prefix;
}

export function findExcludedCodeChars(raw: string): string[] {
  const seen = new Set<string>();
  const excluded: string[] = [];
  for (const ch of raw.toUpperCase()) {
    if (/[0-9A-Z]/.test(ch) && !SAFE_CHAR_SET.has(ch) && !seen.has(ch)) {
      seen.add(ch);
      excluded.push(ch);
    }
  }
  return excluded;
}

export function isValidPlacePrefix(prefix: string | null | undefined): boolean {
  if (!prefix) return false;
  const upper = prefix.trim().toUpperCase();
  return upper.length === 2 && SAFE_CHAR_SET.has(upper[0]) && SAFE_CHAR_SET.has(upper[1]);
}

/**
 * Derives a human-intuitive, unique 2-character Place prefix strictly from the
 * 27-character safe alphabet (stripping diacritics and skipping excluded lookalike letters).
 */
export function suggestPlacePrefix(name: string, usedPrefixes: Iterable<string> = []): string {
  const used = new Set(Array.from(usedPrefixes, (p) => p.trim().toUpperCase()).filter(Boolean));
  const ascii = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const tokens = ascii.split(/[^A-Z0-9]+/).filter(Boolean);
  const safeOf = (str: string) =>
    str
      .split('')
      .filter((ch) => SAFE_CHAR_SET.has(ch));

  const candidates: string[] = [];
  const pushCandidate = (c: string) => {
    if (c.length === 2 && isValidPlacePrefix(c) && !candidates.includes(c)) {
      candidates.push(c);
    }
  };

  // If named "Jednotka · Garáž" / "Zbrojnice · Sklad" (or legacy "Stanice · ..."), prioritize the distinguishing sub-location word
  if (
    tokens.length >= 2 &&
    (tokens[0] === 'JEDNOTKA' || tokens[0] === 'ZBROJNICE' || tokens[0] === 'STANICE')
  ) {
    const subSafe = safeOf(tokens[1]);
    if (subSafe.length >= 2) {
      pushCandidate(`${subSafe[0]}${subSafe[1]}`);
      pushCandidate(`${subSafe[0]}${subSafe[subSafe.length - 1]}`);
    }
  }

  // Short vehicle/unit acronyms or short words (e.g., CAS -> CA, DA -> DA, Člun -> CN)
  if (tokens.length >= 1) {
    const firstSafe = safeOf(tokens[0]);
    if (tokens[0].length <= 4 && firstSafe.length >= 2) {
      pushCandidate(`${firstSafe[0]}${firstSafe[1]}`);
    }
  }

  // Initials from the first two meaningful words (e.g., Technický přívěs -> TP)
  if (tokens.length >= 2) {
    const s0 = safeOf(tokens[0]);
    const s1 = safeOf(tokens[1]);
    if (s0.length > 0 && s1.length > 0) {
      pushCandidate(`${s0[0]}${s1[0]}`);
    }
  }

  // Fallback combinations from all safe characters in the Place name
  const allSafe = safeOf(ascii);
  if (allSafe.length >= 2) {
    pushCandidate(`${allSafe[0]}${allSafe[1]}`);
    for (let i = 1; i < allSafe.length; i++) {
      pushCandidate(`${allSafe[0]}${allSafe[i]}`);
    }
  }

  // First safe char + safe digit (e.g., C1, C2...)
  if (allSafe.length >= 1) {
    for (const d of SAFE_DIGITS) {
      pushCandidate(`${allSafe[0]}${d}`);
    }
  }

  for (const c of candidates) {
    if (!used.has(c)) return c;
  }

  // Guaranteed deterministic fallback across safe letters + digits
  const letters = EQUIPMENT_CODE_ALPHABET.slice(SAFE_DIGITS.length); // A..Y safe letters
  for (const a of letters) {
    for (const b of EQUIPMENT_CODE_ALPHABET) {
      const pair = `${a}${b}`;
      if (!used.has(pair)) return pair;
    }
  }

  return 'AA';
}

// Finite field GF(27) = GF(3)[x] / (x^3 + 2x + 1), where x is primitive (order 26) and x^3 = x + 2.
function gf27Add(a: number, b: number): number {
  const a0 = a % 3;
  const a1 = Math.floor(a / 3) % 3;
  const a2 = Math.floor(a / 9);
  const b0 = b % 3;
  const b1 = Math.floor(b / 3) % 3;
  const b2 = Math.floor(b / 9);
  return ((a2 + b2) % 3) * 9 + ((a1 + b1) % 3) * 3 + ((a0 + b0) % 3);
}

function gf27Neg(a: number): number {
  const a0 = a % 3;
  const a1 = Math.floor(a / 3) % 3;
  const a2 = Math.floor(a / 9);
  return ((3 - a2) % 3) * 9 + ((3 - a1) % 3) * 3 + ((3 - a0) % 3);
}

function gf27MulX(a: number): number {
  const a0 = a % 3;
  const a1 = Math.floor(a / 3) % 3;
  const a2 = Math.floor(a / 9);
  const n2 = a1;
  const n1 = (a0 + a2) % 3;
  const n0 = (2 * a2) % 3;
  return n2 * 9 + n1 * 3 + n0;
}

/**
 * Finite-field GF(27) check character over the 27-character safe alphabet (27 = 3^3).
 * Computes 1 check symbol from a 5-character payload (P1 P2 R1 R2 R3) such that
 * sum(v_i * x^(5-i)) = 0 in GF(27) = GF(3)[x]/(x^3 + 2x + 1).
 * Because GF(27) is a finite field (no zero divisors) and x is a primitive element
 * (so x^0..x^5 are distinct and nonzero), this mathematically guarantees 100% detection
 * of ALL single-character substitutions and ALL two-character transpositions at any distance.
 */
export function computeEquipmentCheckChar(fiveCharBase: string): string {
  const upper = fiveCharBase.toUpperCase();
  if (upper.length !== 5) return '';
  let acc = 0;
  for (let i = 0; i < 5; i++) {
    const val = EQUIPMENT_CODE_ALPHABET.indexOf(upper[i]);
    if (val < 0) return '';
    acc = gf27Add(gf27MulX(acc), val);
  }
  const checkVal = gf27Neg(gf27MulX(acc));
  return EQUIPMENT_CODE_ALPHABET[checkVal];
}

export interface EquipmentIdDiagnostics {
  /** Legacy-compatible 6-char alphanumeric check (accepts older existing codes) */
  validLegacyFormat: boolean;
  /** True only when strictly using the 27-char safe alphabet AND matching the GF(27) check character */
  validStructured: boolean;
  /** Any characters from the 9 excluded lookalike letters found in the input */
  excludedChars: string[];
  /** True when all 6 chars are in the safe alphabet, but the 6th check character does not match */
  checkCharMismatch: boolean;
  /** Expected 6th check character if first 5 chars are valid safe symbols */
  expectedCheckChar: string | null;
}

export function diagnoseEquipmentId(rawId: string): EquipmentIdDiagnostics {
  const upper = rawId.trim().toUpperCase();
  const validLegacyFormat = /^[0-9A-Z]{6}$/.test(upper);
  const excludedChars = findExcludedCodeChars(upper);

  if (!validLegacyFormat || excludedChars.length > 0) {
    const base5 = upper.slice(0, 5);
    const expectedCheckChar =
      base5.length === 5 && findExcludedCodeChars(base5).length === 0 && /^[0-9A-Z]{5}$/.test(base5)
        ? computeEquipmentCheckChar(base5)
        : null;
    return {
      validLegacyFormat,
      validStructured: false,
      excludedChars,
      checkCharMismatch: false,
      expectedCheckChar,
    };
  }

  const expected = computeEquipmentCheckChar(upper.slice(0, 5));
  const validStructured = expected.length === 1 && upper[5] === expected;
  return {
    validLegacyFormat: true,
    validStructured,
    excludedChars: [],
    checkCharMismatch: !validStructured,
    expectedCheckChar: expected || null,
  };
}

export function isStructuredEquipmentId(id: string): boolean {
  return diagnoseEquipmentId(id).validStructured;
}

function isTrivialRun(body3: string): boolean {
  const [a, b, c] = body3.split('');
  // Reject identical triplets (e.g. AAA, 777)
  if (a === b && b === c) return true;
  // Reject direct sequential alphabet runs (e.g. 234, CDE, FED)
  const ia = EQUIPMENT_CODE_ALPHABET.indexOf(a);
  const ib = EQUIPMENT_CODE_ALPHABET.indexOf(b);
  const ic = EQUIPMENT_CODE_ALPHABET.indexOf(c);
  if (ib - ia === 1 && ic - ib === 1) return true;
  if (ia - ib === 1 && ib - ic === 1) return true;
  // Reject direct ASCII sequential runs (e.g. 234, 678, ABC)
  const ca = a.charCodeAt(0);
  const cb = b.charCodeAt(0);
  const cc = c.charCodeAt(0);
  if (cb - ca === 1 && cc - cb === 1) return true;
  if (ca - cb === 1 && cb - cc === 1) return true;
  return false;
}

/**
 * Generates a structured 6-character code: [P1][P2][R1][R2][R3][K]
 * - P1, P2: 2-character Place prefix from the 27-char safe alphabet (or semi-random safe pair if omitted)
 * - R1, R2, R3: 3 semi-random safe characters avoiding sequential runs / triplets
 * - K: GF(27) finite-field check character for 100% single-char & any-distance transposition detection
 */
export function generateEquipmentId(
  existingIds: string[] = [],
  placePrefix?: string | null
): string {
  const existingSet = new Set(existingIds.map((id) => id.trim().toUpperCase()));
  const validPrefix = isValidPlacePrefix(placePrefix)
    ? placePrefix!.trim().toUpperCase()
    : null;

  const pickChar = () =>
    EQUIPMENT_CODE_ALPHABET.charAt(Math.floor(Math.random() * EQUIPMENT_CODE_ALPHABET.length));

  for (let attempt = 0; attempt < 250; attempt++) {
    const p = validPrefix ?? `${pickChar()}${pickChar()}`;
    const body = `${pickChar()}${pickChar()}${pickChar()}`;
    if (isTrivialRun(body)) continue;

    const base5 = `${p}${body}`;
    const check = computeEquipmentCheckChar(base5);
    const candidate = `${base5}${check}`;
    if (!existingSet.has(candidate)) {
      return candidate;
    }
  }

  // Deterministic collision-safe fallback if random attempts exhausted
  const fallbackPrefix = validPrefix ?? 'AA';
  for (let i = 0; i < EQUIPMENT_CODE_ALPHABET.length; i++) {
    for (let j = 0; j < EQUIPMENT_CODE_ALPHABET.length; j++) {
      for (let k = 0; k < EQUIPMENT_CODE_ALPHABET.length; k++) {
        const body = `${EQUIPMENT_CODE_ALPHABET[i]}${EQUIPMENT_CODE_ALPHABET[j]}${EQUIPMENT_CODE_ALPHABET[k]}`;
        const base5 = `${fallbackPrefix}${body}`;
        const candidate = `${base5}${computeEquipmentCheckChar(base5)}`;
        if (!existingSet.has(candidate)) {
          return candidate;
        }
      }
    }
  }

  const base5 = `${fallbackPrefix}2A7`;
  return `${base5}${computeEquipmentCheckChar(base5)}`;
}

/** Legacy-compatible format check (accepts both existing legacy codes and new structured codes) */
export function isValidEquipmentId(id: string): boolean {
  return /^[0-9A-Z]{6}$/.test(id.trim().toUpperCase());
}

export function sanitizeEquipmentId(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 6);
}

/**
 * Sanitizes a 6-character equipment ID and automatically replaces excluded lookalike
 * letters (O/Q→0, I/L→1, Z→2, S→5, G→6, B→8, U→V) with canonical 27-char symbols.
 */
export function autoCorrectEquipmentId(raw: string): {
  id: string;
  original: string;
  wasCorrected: boolean;
  replacements: CodeCharReplacement[];
} {
  const original = sanitizeEquipmentId(raw);
  const { value, replacements } = autoCorrectCodeChars(original);
  return {
    id: value,
    original,
    wasCorrected: value !== original,
    replacements,
  };
}

/**
 * Builds the canonical deep-link URL encoded into printed QR stickers.
 * Opening this URL lands directly on the item's detail & Kontrola screen.
 */
export function buildEquipmentCheckUrl(equipmentId: string, origin?: string): string {
  const normalized = equipmentId.trim().toUpperCase();
  const resolvedOrigin =
    origin ?? (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  if (resolvedOrigin) {
    return `${resolvedOrigin.replace(/\/+$/, '')}/item/${encodeURIComponent(normalized)}`;
  }
  return normalized;
}

/**
 * Extracts a 6-character equipment ID from a browser URL pathname/search
 * supporting both `/item/XXXXXX` (canonical QR link) and `/?id=XXXXXX` (legacy).
 */
export function extractEquipmentIdFromUrl(pathname: string, search: string): string | null {
  const pathMatch = pathname.match(/\/(?:item|e)\/([0-9A-Za-z]{6})(?:\/|$)/i);
  if (pathMatch) {
    const id = pathMatch[1].toUpperCase();
    return isValidEquipmentId(id) ? id : null;
  }
  const params = new URLSearchParams(search);
  const queryId = params.get('id')?.trim().toUpperCase();
  if (queryId && isValidEquipmentId(queryId)) {
    return queryId;
  }
  return null;
}

export function parseScannedEquipmentId(raw: string): string {
  const trimmed = raw.trim();
  const prefixMatch = trimmed.match(/FIREGUARD[:/ -]([0-9A-Za-z]{6})/i);
  if (prefixMatch) {
    return prefixMatch[1].toUpperCase();
  }
  const pathMatch = trimmed.match(/\/(?:item|e)\/([0-9A-Za-z]{6})(?:[/?#]|$)/i);
  if (pathMatch) {
    return pathMatch[1].toUpperCase();
  }
  const queryMatch = trimmed.match(/[?&]id=([0-9A-Za-z]{6})/i);
  if (queryMatch) {
    return queryMatch[1].toUpperCase();
  }
  return trimmed.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 6);
}

/**
 * Computes effective operational status based on nextCheckDate while
 * preserving explicit maintenance holds (Out of Service, Needs Repair).
 */
export function computeEquipmentStatus(
  item: Equipment,
  now: Date = new Date(),
  warningDaysBeforeDue = 3
): EquipmentStatus {
  if (item.status === 'Out of Service' || item.status === 'Needs Repair') {
    return item.status;
  }

  if (!item.nextCheckDate) {
    return 'Needs Check';
  }

  const nextDate = parseISO(item.nextCheckDate);
  if (!isValid(nextDate)) {
    return item.status;
  }

  const daysRemaining = differenceInCalendarDays(nextDate, now);

  if (daysRemaining < 0) {
    return 'Overdue';
  }

  if (!item.lastCheckDate || daysRemaining <= warningDaysBeforeDue) {
    return 'Needs Check';
  }

  return 'Good';
}

export function getStatusLabel(status: EquipmentStatus | CheckOutcome | string): string {
  switch (status) {
    case 'Good':
      return 'V pořádku';
    case 'Needs Check':
      return 'Vyžaduje kontrolu';
    case 'Overdue':
      return 'Po termínu';
    case 'Needs Repair':
      return 'Vyžaduje opravu';
    case 'Out of Service':
      return 'Mimo provoz';
    default:
      return status;
  }
}

export function getStatusTextClass(status: EquipmentStatus | CheckOutcome): string {
  switch (status) {
    case 'Good':
      return 'text-emerald-700';
    case 'Needs Check':
      return 'text-amber-700';
    case 'Needs Repair':
      return 'text-orange-700';
    case 'Overdue':
      return 'text-red-700';
    case 'Out of Service':
      return 'text-slate-600';
    default:
      return 'text-slate-600';
  }
}

export function getLegacyTypeLabel(type?: EquipmentType | string): string {
  switch (type) {
    case 'Vehicle':
      return 'Vozidlo';
    case 'Personal':
      return 'Osobní výstroj';
    case 'Tool':
      return 'Nářadí';
    case 'Medical':
      return 'Zdravotnické vybavení';
    case 'Other':
      return 'Jiné';
    default:
      return 'Ostatní';
  }
}

export function formatCzechDate(isoDate: string | null, pattern = 'd. M. yyyy'): string {
  if (!isoDate) return '—';
  const parsed = parseISO(isoDate);
  if (!isValid(parsed)) return '—';
  return format(parsed, pattern, { locale: cs });
}

export function formatRelativeDue(isoDate: string | null, now: Date = new Date()): string {
  if (!isoDate) return 'Bez termínu';
  const parsed = parseISO(isoDate);
  if (!isValid(parsed)) return 'Bez termínu';

  const days = differenceInCalendarDays(parsed, now);
  if (days < -1) return `${Math.abs(days)} dnů po termínu`;
  if (days === -1) return '1 den po termínu';
  if (days === 0) return 'Kontrola dnes';
  if (days === 1) return 'Zítra';
  if (days <= 4) return `Za ${days} dny`;
  return `Za ${days} dní`;
}

export function getTaskDueLabel(entry: Pick<ScheduledTask, 'state' | 'nextDueAt'>): string {
  if (entry.state === 'usage') return 'Podle použití';
  if (entry.state === 'unknown') return 'Termín neznámý';
  return formatRelativeDue(entry.nextDueAt);
}

export function getTaskDueClass(state: TaskDueState): string {
  switch (state) {
    case 'overdue':
      return 'text-red-700';
    case 'due':
    case 'unknown':
      return 'text-amber-700';
    default:
      return 'text-slate-600';
  }
}

export function formatIntervalDays(days: number): string {
  if (days <= 0) return 'Dle použití';
  if (days === 1) return '1 den';
  if (days >= 2 && days <= 4) return `${days} dny`;
  return `${days} dní`;
}

export function formatTaskPrimaryInterval(
  task: Pick<PeriodicalCheckTask, 'intervalDays' | 'afterEachUsage' | 'intervalLabel'>
): string | null {
  if (task.intervalDays > 0) {
    return formatIntervalDays(task.intervalDays);
  }
  if (task.intervalLabel === 'Před použitím') {
    return 'Před použitím';
  }
  if (task.afterEachUsage) {
    return null;
  }
  return task.intervalLabel || 'Před použitím';
}

export function formatTaskSchedule(
  task: Pick<PeriodicalCheckTask, 'intervalDays' | 'afterEachUsage' | 'intervalLabel'>
): string {
  const primary = formatTaskPrimaryInterval(task);
  if (primary && task.afterEachUsage) return `${primary} · Po použití`;
  if (task.afterEachUsage) return 'Po použití';
  return primary ?? 'Dle použití';
}

export function exportInventoryToCsv(
  items: Equipment[],
  stationName: string,
  categoryMap: Record<string, EquipmentCategory>,
  modelMap: Record<string, GlobalEquipmentModel>
): void {
  const headers = [
    'ID',
    'Evidenční číslo (ev.č.)',
    'Výrobní číslo',
    'Název',
    'Kategorie',
    'Globální model',
    'Umístění',
    'Stav',
    'Interval (dny)',
    'Poslední kontrola',
    'Příští kontrola',
    'Poznámky',
  ];

  const escapeCsv = (val: string | number | null | undefined) => {
    const str = String(val ?? '');
    if (/[",;\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = items.map((item) => [
    item.id,
    item.inventoryNumber ?? '',
    item.serialNumber ?? '',
    item.name,
    categoryMap[item.categoryId]?.name ?? getLegacyTypeLabel(item.type),
    modelMap[item.modelId]?.name ?? '—',
    item.location,
    getStatusLabel(item.status),
    item.maintenanceFrequency,
    formatCzechDate(item.lastCheckDate),
    formatCzechDate(item.nextCheckDate),
    item.notes ?? '',
  ]);

  const csvContent =
    '\uFEFF' +
    [headers, ...rows].map((row) => row.map(escapeCsv).join(';')).join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const dateStamp = format(new Date(), 'yyyy-MM-dd');
  const safeStation = stationName.toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');

  const link = document.createElement('a');
  link.href = url;
  link.download = `pozarni-evidence-inventar-${safeStation || 'jednotka'}-${dateStamp}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Strips Czech/Unicode combining diacritics and lowercases text for accent-insensitive search.
 */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export interface EquipmentSuggestionMatch {
  item: Equipment;
  matchedByCode: boolean;
  matchedByAutoCorrectedCode: boolean;
}

/**
 * Ranks partial inventory matches for manual lookup by 6-char code (raw or lookalike-corrected),
 * item name, equipment type/category, model/manufacturer, location, inventory number, or serial number.
 */
export function matchEquipmentSuggestions(
  rawQuery: string,
  inventory: Equipment[],
  categoryMap: Record<string, EquipmentCategory> = {},
  modelMap: Record<string, GlobalEquipmentModel> = {},
  limit = 10
): EquipmentSuggestionMatch[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return [...inventory]
      .sort((a, b) => {
        const prioDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
        if (prioDiff !== 0) return prioDiff;
        return a.name.localeCompare(b.name, 'cs');
      })
      .slice(0, limit)
      .map((item) => ({
        item,
        matchedByCode: false,
        matchedByAutoCorrectedCode: false,
      }));
  }

  const normalizedQuery = normalizeSearchText(trimmed);
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  const isCodeLike = /^[A-Za-z0-9]{1,6}$/.test(trimmed);
  const rawCodeUpper = isCodeLike ? trimmed.toUpperCase() : '';
  const correctedCodeUpper = isCodeLike ? autoCorrectCodeChars(rawCodeUpper).value : '';
  const hasCorrection = isCodeLike && correctedCodeUpper !== rawCodeUpper;

  const scored: Array<EquipmentSuggestionMatch & { score: number }> = [];

  for (const item of inventory) {
    const idUpper = item.id.trim().toUpperCase();
    const categoryName = categoryMap[item.categoryId]?.name ?? getLegacyTypeLabel(item.type);
    const model = modelMap[item.modelId];
    const modelName = model?.name ?? '';
    const manufacturer = model?.manufacturer ?? '';

    const normName = normalizeSearchText(item.name);
    const normCategory = normalizeSearchText(categoryName);
    const normModel = normalizeSearchText(modelName);
    const normManufacturer = normalizeSearchText(manufacturer);
    const normLocation = normalizeSearchText(item.location);
    const normInv = normalizeSearchText(item.inventoryNumber ?? '');
    const normSerial = normalizeSearchText(item.serialNumber ?? '');

    let score = 0;
    let matchedByCode = false;
    let matchedByAutoCorrectedCode = false;

    if (isCodeLike) {
      if (idUpper === rawCodeUpper) {
        score = 1000;
        matchedByCode = true;
      } else if (hasCorrection && idUpper === correctedCodeUpper) {
        score = 950;
        matchedByCode = true;
        matchedByAutoCorrectedCode = true;
      } else if (idUpper.startsWith(rawCodeUpper)) {
        score = 850;
        matchedByCode = true;
      } else if (hasCorrection && idUpper.startsWith(correctedCodeUpper)) {
        score = 800;
        matchedByCode = true;
        matchedByAutoCorrectedCode = true;
      } else if (idUpper.includes(rawCodeUpper)) {
        score = 650;
        matchedByCode = true;
      } else if (hasCorrection && idUpper.includes(correctedCodeUpper)) {
        score = 600;
        matchedByCode = true;
        matchedByAutoCorrectedCode = true;
      }
    }

    const combinedSearchable = [
      idUpper.toLowerCase(),
      normName,
      normCategory,
      normModel,
      normManufacturer,
      normLocation,
      normInv,
      normSerial,
    ].join(' ');

    const allTokensMatch =
      tokens.length > 0 &&
      tokens.every((token) => {
        if (combinedSearchable.includes(token)) return true;
        if (/^[a-z0-9]{1,6}$/.test(token)) {
          const correctedToken = autoCorrectCodeChars(token.toUpperCase()).value.toLowerCase();
          if (idUpper.toLowerCase().includes(correctedToken)) return true;
        }
        return false;
      });

    if (allTokensMatch) {
      let textScore = 300;
      if (normName === normalizedQuery) textScore = 760;
      else if (normName.startsWith(normalizedQuery)) textScore = 700;
      else if (normCategory.startsWith(normalizedQuery)) textScore = 640;
      else if (normInv && normInv.startsWith(normalizedQuery)) textScore = 620;
      else if (normName.includes(normalizedQuery)) textScore = 540;
      else if (normCategory.includes(normalizedQuery)) textScore = 500;
      else if (normModel.includes(normalizedQuery) || normManufacturer.includes(normalizedQuery)) {
        textScore = 460;
      } else if (normLocation.includes(normalizedQuery)) {
        textScore = 420;
      }

      if (textScore > score) {
        score = textScore;
      }
    }

    if (score > 0) {
      scored.push({
        item,
        score,
        matchedByCode,
        matchedByAutoCorrectedCode,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const prioDiff = STATUS_PRIORITY[a.item.status] - STATUS_PRIORITY[b.item.status];
    if (prioDiff !== 0) return prioDiff;
    return a.item.name.localeCompare(b.item.name, 'cs');
  });

  return scored.slice(0, limit).map(({ item, matchedByCode, matchedByAutoCorrectedCode }) => ({
    item,
    matchedByCode,
    matchedByAutoCorrectedCode,
  }));
}

