# PožárníEvidence — Technical & Application Reference (`APP.md`)

> Living technical documentation for **PožárníEvidence** — a multi-tenant firestation equipment inventory, periodic inspection, and maintenance tracking web application. Keep this document updated whenever architecture, business rules, database schema, or API endpoints change.

---

## 1. Application Overview

PožárníEvidence helps firefighting units (volunteer JSDH units and municipal firestations) maintain operational readiness by tracking every piece of equipment, its physical location (fire engine, utility vehicle, boat, garage, storage room, trailer), its required periodic inspections/maintenance checklists, and a permanent audit trail of completed checks.

The application is designed around a **shared read-only global catalog** of equipment types, specific models, and regulatory inspection rules (maintained by Global Admins), paired with **strictly isolated per-station workspaces** for each firefighting unit's Places, inventory instances, custom per-item checks, team members, and inspection logs.

---

## 2. Architecture & Technology Stack

### High-Level System Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                          Browser (React 19 SPA)                              │
│  Tailwind CSS 4 · Lucide Icons · html5-qrcode · qrcode.react · date-fns      │
│                                                                              │
│  Auth State:                                                                 │
│   • Email+Password → In-memory HMAC Bearer token (never in Web Storage)      │
│   • Google OAuth   → Firebase Auth client popup → Firebase ID Bearer token   │
└──────────────────────────────────┬───────────────────────────────────────────┘
                                   │ HTTPS / JSON + Authorization: Bearer <tok>
                                   ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                  Node.js 22 + Express 4 Server (server.ts)                   │
│  Dev: Vite middleware mounted on Express (port 3000)                         │
│  Prod: Static dist/ bundle + /api/* REST endpoints (port 8080 / PORT)        │
│                                                                              │
│  Middleware:                                                                 │
│   • requireAuth       (verifies fg1.* HMAC token OR Firebase ID token)       │
│   • requireStation    (ensures user belongs to a firestation)                │
│   • requireSpecialist (specialist | manager | admin)                         │
│   • requireManager    (manager | admin)                                      │
│   • requireAdmin      (admin only)                                           │
└───────────────┬─────────────────────────────────────────┬────────────────────┘
                │ Drizzle ORM (parameterized SQL)         │ Optional SMTP
                ▼                                         ▼
┌────────────────────────────────────┐    ┌────────────────────────────────────┐
│     PostgreSQL (Cloud SQL)         │    │     Nodemailer SMTP Transport      │
│  • stations                        │    │  • HTML + plain-text join invites  │
│  • station_locations               │    │  • Falls back to copyable invite   │
│  • users                           │    │    URL + mailto: link if unset     │
│  • station_invitations             │    └────────────────────────────────────┘
│  • equipment_categories (global)   │
│  • global_models        (global)   │
│  • equipment            (station)  │
│  • maintenance_logs     (station)  │
└────────────────────────────────────┘
```

### Core Technologies

| Layer | Technology | Role |
| --- | --- | --- |
| Frontend UI | React 19, TypeScript 5.8 (`"strict": true`), Vite 6 (`React.lazy` + `manualChunks`) | Single-page application with code-split views/modals, decomposed `AppShell`/`DashboardView`/`InventoryView`, and QR deep-linking (`/item/<ID>` & legacy `/?id=`) |
| Styling | Tailwind CSS 4 (`@tailwindcss/vite`), Lucide React | Responsive desktop sidebar + mobile bottom-tab navigation, print-ready QR label sheets |
| QR & Dates | `html5-qrcode`, `qrcode.react`, `date-fns` | Camera QR scanning, deep-link QR label rendering, Czech date/due-interval math |
| Backend Server | Node.js 22 (native ESM `.ts`), Express 4, `helmet`, `compression`, `express-rate-limit`, `zod` | Single-process full-stack server hosting `/api/*`, `/healthz`, and compressed/cached SPA assets |
| Database & ORM | PostgreSQL (Google Cloud SQL), `pg`, Drizzle ORM, `drizzle-kit` | Primary and sole persistent data store with composite hot-path indexes and set-based batched SQL writes (zero Firestore usage) |
| Authentication | Node `crypto` (async `scrypt` N=32768 + HMAC-SHA256 w/ `token_version`), `firebase` + `firebase-admin` | Email+password auth stored in PostgreSQL; Firebase used strictly for Google OAuth popup & server-side ID token verification |
| Outbound Mail | `nodemailer` | Optional SMTP delivery of firestation invitation emails |
| Automated Tests | Vitest (`npm test`) | Unit tests (code engine, auth crypto, status logic, strict ISO date & query schemas) + PostgreSQL repository integration tests (>500-log cursor pagination, batched bulk/sync transactions, tenant isolation) |

---

## 3. Core Business Logic

### 3.1 Multi-Tenant Firestation Isolation & Onboarding

- Every firestation (`stations`) has completely isolated:
  - **Places** (`station_locations`: vehicles, rooms, boats, trailers — each with a unique 2-character code prefix)
  - **Inventory** (`equipment`: station-owned physical units referencing global categories/models)
  - **Custom Periodic Checks** (`equipment.custom_checks`: optional per-item checklist overriding the global model)
  - **Maintenance Logs** (`maintenance_logs`: permanent inspection audit trail)
  - **Team & Invitations** (`users.station_id`, `station_invitations`)
- **From-Scratch Onboarding for New Users**:
  - When a user registers via email+password **without** an invite link, or via Google OAuth **without** a matching pending invitation, the backend atomically creates a brand-new empty firestation with `onboarding_completed = false` and assigns the user as its `manager` (`Správce`).
  - On first load, the user sees the **Station Onboarding** screen where they define their station name, optional JPO code/address, warning lead days, and initial Places (with 2-character prefixes). No default starter equipment is injected into new stations.
- **Disconnected Users**:
  - If a Manager disconnects a user (`users.station_id = null`), that user sees an **Unassigned Station** screen where they can accept pending station invitations matching their email (password accounts must open the invite link) or create their own new firestation as Manager.

### 3.2 Authentication & Session Lifecycle

PožárníEvidence supports two equal authentication paths backed by the same `users` table in PostgreSQL:

1. **Email + Password (`auth_provider = 'password'`)**:
   - Passwords require **minimum 10 characters** (max 128) on registration and password changes, hashed asynchronously with Node `crypto.scrypt` (`N=32768, r=8, p=1`, 64-byte key, 16-byte random salt, stored as `scrypt$32768$8$1$<salt>$<hash>`). Legacy 3-part hashes remain verifiable and are transparently upgraded on login. Missing-user logins execute a dummy `scrypt` pass to prevent timing-based account enumeration.
   - Login, registration, and password changes return a signed `fg1.<base64urlPayload>.<base64urlHmacSha256>` Bearer token (7-day TTL) embedding `tv` (`users.token_version`) and signed with `SESSION_SECRET` (warns loudly in production if unset or `<32` chars).
   - **Instant Revocation**: Incrementing `users.token_version` (on password change, role change, station disconnect, or Google-account linking) immediately invalidates all prior password tokens server-side in `requireAuth`.
   - **Security rule**: Password session tokens are held strictly in JavaScript memory (`src/services/googleAuth.ts`) and are never written to `localStorage` or `sessionStorage`.
2. **Google OAuth (`auth_provider = 'google'`)**:
   - Uses Firebase Auth's Google Sign-In popup in the browser to obtain a Firebase ID token, verified server-side via `firebase-admin` (`verifyIdToken`), requiring a verified email address (`email_verified === true`).
   - **Pre-hijacking mitigation**: If a verified Google user signs in with an email matching an existing unverified password-registered account, the server clears `password_hash = null`, switches `auth_provider = 'google'`, and increments `token_version`, immediately invalidating any pre-registered password credentials.
   - **Bootstrap Admin**: Initial global Admin provisioning is controlled via `BOOTSTRAP_ADMIN_EMAIL` (verified Google sign-in only) or the first verified Google user on an empty database — never hardcoded in source code and never granted via unverified password signup.
   - Note: `firebase-applet-config.json` is imported with Node 22 JSON import attributes (`with { type: 'json' }`) solely for Google OAuth client config (`apiKey`, `authDomain`, `projectId`). Firestore is completely unused.

### 3.3 4-Tier Role-Based Access Control (RBAC)

All permissions are enforced server-side in Express middleware and mirrored in UI visibility:

| Capability | `user` (Člen jednotky) | `specialist` (Technik) | `manager` (Správce) | `admin` (Admin) |
| --- | :---: | :---: | :---: | :---: |
| View station dashboard, inventory, schedules, logs, QR labels | Yes | Yes | Yes | Yes |
| Record **individual** equipment check/maintenance (`POST /api/inventory/:id/check`) | Yes | Yes | Yes | Yes |
| Add, edit, copy, or archive station equipment | No | Yes | Yes | Yes |
| Change existing item's 6-char code / QR ID (`PUT /api/inventory/:oldId/rename`) | No | Yes (with warnings) | No | Yes (with warnings) |
| Customize per-item periodic checks (`customChecks`) | No | Yes | Yes | Yes |
| Perform **bulk** equipment checks (`POST /api/checks/bulk`) | No | Yes | Yes | Yes |
| Edit station settings, warning days, and Places / prefixes | No | No | Yes | Yes |
| Invite, connect, disconnect, and change roles of station members | No | No | Yes | Yes |
| Edit global equipment categories, models, default checks & CSV import | No | No | No | Yes |
| Manage all users and stations globally (`AdminUsersView`) | No | No | No | Yes |

Guardrails enforced in `src/db/repository.ts`:
- A station cannot be left without at least one `manager` or `admin` when demoting or disconnecting members.
- A non-admin Manager cannot demote or disconnect a Global Admin.
- The last remaining Global Admin cannot be demoted or deleted.

### 3.4 User Invitations & Team Management

- When a Manager enters an email and role (`manager`, `specialist`, `user`) in **Tým jednotky**:
  - If the email belongs to an existing **disconnected** Google user (`station_id IS NULL`), they are connected to the station immediately.
  - If the email has no account yet (or belongs to another station or a password account), a **14-day expiring invitation** (`station_invitations`) is created with a cryptographically random token (`?invite=<token>`).
- **Email Delivery & Fallbacks**:
  - If `SMTP_HOST`, `SMTP_USER`, and `SMTP_PASS` are configured, Nodemailer sends an HTML + plain-text Czech invitation email with HTML-escaped variables.
  - Whether or not SMTP is configured, the Manager immediately gets a copyable direct invite URL (`/?invite=<token>`) and a pre-filled `mailto:` link.
- **Acceptance**:
  - Clicking an invite link previews the station name, inviter, and assigned role via `GET /api/invitations/preview`.
  - Accepting requires proof that the user owns the invited email. A new Google user is matched by the invite token or by any pending unexpired invitation for their Google-verified email. Password accounts must use the invite link, because their email is not verified; the server never returns invite tokens to them.
  - Signing in with a password through an invite link joins the station directly when the account is disconnected, or asks for confirmation when it belongs to another station.
  - An account's email cannot be changed, because it identifies the user for sign-in and invitations.

### 3.5 Structured 6-Character Equipment Code System

All newly generated and renamed equipment IDs follow a human-proof, typo-detecting 6-character format implemented identically on client and server (`src/utils.ts` and `src/db/repository.ts`):

```
┌────────┬───────────────┬──────────┐
│ P1  P2 │  R1   R2   R3 │    K     │
└────────┴───────────────┴──────────┘
  Place    3 semi-random    GF(27)
  Prefix   safe characters  Finite-Field
  (2 chr)  (19,683 / Place) Check Char
```

1. **27-Character Safe Alphabet & Lookalike Auto-Correction**:
   - Permitted characters (27 = $3^3$): `0123456789ACDEFHJKMNPRTVWXY` (all 10 digits `0–9` + 17 unambiguous uppercase letters).
   - Omitted lookalike letters (9): `O`, `Q`, `I`, `L`, `Z`, `S`, `G`, `B`, `U`.
   - Automatic input/lookup normalization maps lookalikes to their canonical 27-char equivalents: `O/Q → 0`, `I/L → 1`, `Z → 2`, `S → 5`, `G → 6`, `B → 8`, `U → V`.
2. **2-Character Place Prefix (`P1 P2`)**:
   - Every Place in `station_locations` owns a unique 2-character prefix (`code_prefix`) drawn from the same 27-character safe alphabet ($27^2 = 729$ unique Places per station).
   - Smart Czech diacritic-stripping auto-suggestion derives readable prefixes (e.g., `CAS 30R` → `CA`, `DA (Dopravní automobil)` → `DA`, `Člun` → `CN`, `Jednotka · Garáž` → `AR`, `Jednotka · Sklad` → `KA`, `Technický přívěs` → `TP`), and Managers can customize them in Unit Settings or Onboarding (with instant lookalike auto-correction).
   - When adding or copying an item, selecting or changing its Place automatically updates the generated code prefix (unless manually edited).
3. **Semi-Random Body (`R1 R2 R3`)**:
   - 3 randomly selected safe characters yield $27^3 = 19,683$ unique items per Place ($19,606$ excluding trivial runs; $27^5 = 14,348,907$ total valid codes across all Places, or $14,292,774$ excluding trivial runs).
   - Rejects identical triplets (e.g., `AAA`, `000`) and direct ascending/descending runs (e.g., `123`, `CDE`) so neighboring items are never sequential ("in direct line").
4. **GF(27) Finite-Field Check Character (`K`)**:
   - Computed over the 5-character payload `P1 P2 R1 R2 R3` in the finite field $\mathbb{F}_{27} = \mathbb{F}_3[x]/(x^3 + 2x + 1)$ so that $\sum_{i=0}^{5} v_i \cdot x^{5-i} = 0$ in $\mathbb{F}_{27}$.
   - Because $\mathbb{F}_{27}$ is a finite field (no zero divisors) and $x$ is a primitive element (order 26, so $x^0 \dots x^5$ are distinct and nonzero), it mathematically guarantees **100% detection of all single-character substitutions and 100% detection of all two-character transpositions at any distance**.
5. **Legacy Compatibility, Locked Codes & Moving Places**:
   - Existing legacy equipment codes remain valid, searchable, scannable, and editable untouched.
   - Because each 6-character code is printed on a physical QR sticker attached to the equipment, **existing item codes are locked by default** in the edit form. Only **`admin`** and **`specialist` (Technik)** can unlock and change an existing code (`requireEquipmentCodeChange` on `PUT /api/inventory/:oldId/rename`), and doing so requires two explicit QR-invalidation warning confirmations (once to unlock the field and once before saving).
   - When editing an existing item and changing its Place to one with a different prefix, the original code stays unchanged by default. Admins and Techniks see an optional prompt to unlock and generate a new Place-prefixed code (with the QR sticker warning); Managers see an informational note that the existing code stays preserved. Saving a renamed ID executes `PUT /api/inventory/:oldId/rename`, cascading the new ID to all past `maintenance_logs` automatically.
6. **Exact-First Lookup, Auto-Correction & Typo Detection**:
   - In `Scanner` manual lookup, QR/deep-link resolution (`handleScan`), and inventory ID search, the app checks for an **exact match** in existing station inventory first (preserving any legacy codes containing `O, Q, I, L, Z, S, G, B, U`).
   - If no exact match exists, lookalike letters are automatically normalized (`O/Q → 0`, `I/L → 1`, `Z → 2`, `S → 5`, `G → 6`, `B → 8`, `U → V`) and re-matched against station inventory (with user notification). If still not found and the GF(27) check character fails, the UI flags it immediately as a likely typo rather than prompting creation of a bogus new item.

### 3.6 Equipment Status, Checklists & Inventory Operations

- **Operational Status Calculation (`computeEquipmentStatus`)**:
  - Explicit maintenance holds (`Out of Service`, `Needs Repair`) are preserved until a subsequent inspection clears them.
  - `nextCheckDate` is the earliest due date among the item's tasks. Tasks with an unknown due date do not affect it.
  - Otherwise, comparing `nextCheckDate` against today using the station's `warningDaysBeforeDue` threshold produces:
    - `Overdue`: `daysRemaining < 0`
    - `Needs Check`: missing `nextCheckDate` or `0 <= daysRemaining <= warningDaysBeforeDue`
    - `Good`: `daysRemaining > warningDaysBeforeDue`
- **Checklist Resolution Order**:
  1. `equipment.customChecks` (if non-null — per-item override editable by Specialist/Manager/Admin)
  2. `global_models.periodicalChecks` (shared read-only model template)
  3. `equipment_categories.defaultTasks` (category fallback)
- **Due Date per Task (`src/taskSchedule.ts`, table `equipment_task_schedules`)**:
  - The table stores when each task was last done on each item. The due date (`last done + task interval`) is computed on read, so a changed interval takes effect at once.
  - A check moves only the tasks that were ticked. Nothing is ticked in advance, and the result `Good` needs at least one ticked task.
  - A check older than the latest one goes to the history without moving any date back or changing the status.
  - On a new item, tasks up to the item's `maintenanceFrequency` count from the day it was added. Longer tasks, and tasks added later, have an unknown due date until they are recorded or a Specialist/Manager/Admin enters when they were last done (stored with name and time).
  - Tasks with interval `0` (before/after use) are recorded but have no due date.
  - An item without any timed task gets one general task (`GENERAL_TASK_ID`) with the interval `maintenanceFrequency`.
  - A bulk check offers the tasks that all selected items share, matched by title.
- **Item Duplication**: Editing an item provides **Vytvořit kopii**, which opens the Add form pre-filled with category, model, name, place, frequency, notes, and custom checks, leaving `inventoryNumber` (Evidenční číslo) and `serialNumber` (Výrobní číslo) blank and generating a fresh Place-prefixed 6-character code. The copy is persisted only when submitted.
- **Global Catalog CSV Import**: Global Admins can upload a semicolon/comma-delimited CSV to update global categories and default inspection rules (`POST /api/catalog/import-csv`), optionally synchronizing matching rule codes to existing global models.

---

## 4. PostgreSQL Database Schema

Defined in `src/db/schema.ts` and managed with Drizzle ORM (`drizzle-kit` config in `src/db/drizzle.config.ts`).

**Changing the schema:** edit `src/db/schema.ts`, run `npm run db:generate`, review the SQL it writes to `src/db/migrations`, and commit both. CI fails if a schema change has no migration.

**Applying migrations:** the production server applies pending migrations before it accepts traffic (`src/db/migrate.ts`). In development, run `npm run db:migrate`. Do not use `drizzle-kit push` on a shared database, because later migrations would then conflict with it.

**Keep migrations backward compatible:** the previous version keeps serving traffic while the new one migrates, and stays live if the deploy fails. Add columns and tables first, and remove old ones only in a later release.

### Entity-Relationship Overview

```
stations (1) ──┬── (N) station_locations ◄── (N) equipment (1) ── (N) maintenance_logs
               ├── (N) users ───────────────────────────────────────► (performed_by_uid)
               ├── (N) station_invitations
               ├── (N) equipment
               └── (N) maintenance_logs

equipment_categories (1) ──┬── (N) global_models (1) ── (N) equipment
                           └── (N) equipment
```

### Table Definitions

#### `stations`
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `text` | PK (e.g., `station-01`, `station-<random>`) |
| `name` | `text` | NOT NULL — Firestation / JSDH unit name |
| `code` | `text` | NOT NULL DEFAULT `''` — JPO category / station code |
| `address` | `text` | NOT NULL DEFAULT `''` |
| `warning_days_before_due` | `integer` | NOT NULL DEFAULT `3` — Days before due date to flag `Needs Check` |
| `onboarding_completed` | `boolean` | NOT NULL DEFAULT `true` (`false` for newly registered standalone stations until wizard finishes) |
| `sheet_sync_config` | `jsonb` | Nullable legacy column retained for non-interactive schema pushes |
| `locations` | `jsonb` (`string[]`) | NOT NULL DEFAULT `[]` — Mirrored location names |
| `created_at` / `updated_at` | `timestamp` | NOT NULL DEFAULT `now()` |

#### `station_locations`
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `text` | PK |
| `station_id` | `text` | NOT NULL FK → `stations.id` (`ON DELETE CASCADE`) |
| `name` | `text` | NOT NULL — Place/vehicle name (e.g., `CAS 30R`, `Člun`) |
| `code_prefix` | `text` | NOT NULL DEFAULT `''` — Unique 2-char safe prefix per station (e.g., `CA`, `CL`) |
| `sort_order` | `integer` | NOT NULL DEFAULT `0` |
| `created_at` / `updated_at` | `timestamp` | NOT NULL DEFAULT `now()` |

#### `users`
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `serial` | PK |
| `uid` | `text` | NOT NULL UNIQUE (Firebase UID or `local-<random>`) |
| `email` | `text` | NOT NULL (enforced unique on `lower(email)` via `users_email_lower_idx`) |
| `name` | `text` | NOT NULL |
| `password_hash` | `text` | Nullable (`scrypt$32768$8$1$<salt>$<hash>` for email+password accounts) |
| `auth_provider` | `text` | NOT NULL DEFAULT `'google'` (`'google' \| 'password' \| 'both'`) |
| `role` | `text` | NOT NULL DEFAULT `'user'` (`'admin' \| 'manager' \| 'specialist' \| 'user'`) |
| `station_id` | `text` | Nullable FK → `stations.id` (`ON DELETE SET NULL`), indexed via `users_station_idx` |
| `token_version` | `integer` | NOT NULL DEFAULT `1` — Monotonic counter checked on every HMAC Bearer request for instant session revocation |
| `created_at` / `updated_at` | `timestamp` | NOT NULL DEFAULT `now()` |

#### `station_invitations`
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `text` | PK |
| `station_id` | `text` | NOT NULL FK → `stations.id` (`ON DELETE CASCADE`) |
| `email` | `text` | NOT NULL — Target recipient email |
| `role` | `text` | NOT NULL DEFAULT `'user'` (`'manager' \| 'specialist' \| 'user'`) |
| `token` | `text` | NOT NULL UNIQUE — Random URL-safe invitation token |
| `status` | `text` | NOT NULL DEFAULT `'pending'` (`'pending' \| 'accepted' \| 'revoked'`) |
| `invited_by_uid` | `text` | Nullable FK → `users.uid` (`ON DELETE SET NULL`) |
| `invited_by_name` | `text` | NOT NULL DEFAULT `''` |
| `expires_at` | `timestamp` | NOT NULL (14 days from creation) |
| `accepted_at` | `timestamp` | Nullable |
| `created_at` | `timestamp` | NOT NULL DEFAULT `now()` |

#### `equipment_categories` *(Global Read-Only Catalog — Admin Write Only)*
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `text` | PK |
| `name` | `text` | NOT NULL |
| `default_check_interval_days` | `integer` | NOT NULL DEFAULT `30` |
| `default_tasks` | `jsonb` (`PeriodicalCheckTask[]`) | NOT NULL DEFAULT `[]` |
| `default_maintenance_notes` | `text` | NOT NULL DEFAULT `''` |
| `created_at` / `updated_at` | `timestamp` | NOT NULL DEFAULT `now()` |

#### `global_models` *(Global Read-Only Catalog — Admin Write Only)*
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `text` | PK |
| `category_id` | `text` | NOT NULL FK → `equipment_categories.id` (`ON DELETE RESTRICT`) |
| `name` | `text` | NOT NULL |
| `manufacturer` | `text` | Nullable |
| `check_interval_days` | `integer` | NOT NULL DEFAULT `30` |
| `periodical_checks` | `jsonb` (`PeriodicalCheckTask[]`) | NOT NULL DEFAULT `[]` |
| `maintenance_notes` | `text` | NOT NULL DEFAULT `''` |
| `needs_admin_review` | `boolean` | NOT NULL DEFAULT `false` |
| `created_at` / `updated_at` | `timestamp` | NOT NULL DEFAULT `now()` |

#### `equipment` *(Station-Scoped Inventory)*
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `text` | PK — 6-character code (`[P1][P2][R1][R2][R3][K]` for new/renamed items; legacy codes preserved) |
| `station_id` | `text` | NOT NULL FK → `stations.id` (`ON DELETE CASCADE`) |
| `name` | `text` | NOT NULL — Unit label/designation |
| `inventory_number` | `text` | Nullable — Evidenční číslo (`ev.č.`) |
| `serial_number` | `text` | Nullable — Výrobní číslo |
| `category_id` | `text` | NOT NULL FK → `equipment_categories.id` (`ON DELETE RESTRICT`) |
| `model_id` | `text` | NOT NULL FK → `global_models.id` (`ON DELETE RESTRICT`) |
| `last_check_date` | `timestamp` | Nullable |
| `next_check_date` | `timestamp` | Nullable — written with each check for reference; the app computes due dates from `equipment_task_schedules` |
| `maintenance_frequency` | `integer` | NOT NULL DEFAULT `30` (days, 1–3650) |
| `location_id` | `text` | Nullable FK → `station_locations.id` (`ON DELETE SET NULL`) |
| `location` | `text` | NOT NULL DEFAULT `''` — Cached Place name (synced on Place rename) |
| `status` | `text` | NOT NULL DEFAULT `'Good'` (`Good \| Needs Check \| Overdue \| Needs Repair \| Out of Service`, or `Archived` for items removed from the inventory) |
| `notes` | `text` | NOT NULL DEFAULT `''` |
| `custom_checks` | `jsonb` (`PeriodicalCheckTask[] \| null`) | Nullable per-item override of global periodical checks |
| `created_at` / `updated_at` | `timestamp` | NOT NULL DEFAULT `now()` |

#### `equipment_task_schedules` *(Dates of Each Task on Each Item)*
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `equipment_id` | `text` | PK part, FK → `equipment.id` (`ON DELETE CASCADE`, `ON UPDATE CASCADE`) |
| `task_id` | `text` | PK part — ID of the task in the checklist that applies to the item |
| `last_done_at` | `timestamp` | Nullable |
| `starts_at` | `timestamp` | Nullable — day from which a task that was never done counts its interval |
| `entered_by` / `entered_at` | `text` / `timestamp` | Nullable — set when `last_done_at` was entered by hand |

#### `maintenance_logs` *(Station-Scoped Inspection History)*
| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `text` | PK |
| `station_id` | `text` | NOT NULL FK → `stations.id` (`ON DELETE CASCADE`) |
| `equipment_id` | `text` | NOT NULL FK → `equipment.id` (`ON DELETE CASCADE`, `ON UPDATE CASCADE`) |
| `performed_by_uid` | `text` | Nullable FK → `users.uid` (`ON DELETE SET NULL`) |
| `performed_by` | `text` | NOT NULL — Inspector display name |
| `check_date` | `timestamp` | NOT NULL |
| `notes` | `text` | NOT NULL DEFAULT `''` |
| `status_after` | `text` | NOT NULL (`Good \| Needs Repair \| Out of Service`) |
| `completed_tasks` | `jsonb` (`string[]`) | NOT NULL DEFAULT `[]` — task titles at the time of the check |
| `completed_task_ids` | `jsonb` (`string[]`) | NOT NULL DEFAULT `[]` — empty for entries older than due dates per task |
| `created_at` | `timestamp` | NOT NULL DEFAULT `now()` |

### Database Indexes
- `users_email_lower_idx` (`UNIQUE` on `lower(users.email)`) & `users_station_idx` (`users.station_id`)
- `station_locations_station_idx` (`station_locations.station_id`)
- `station_invitations_email_lower_idx` (`lower(station_invitations.email)`) & `station_invitations_station_idx` (`station_invitations.station_id`)
- `equipment_station_idx` (`equipment.station_id`) & `equipment_station_next_check_idx` (`equipment.station_id, equipment.next_check_date`)
- `maintenance_logs_station_date_idx` (`maintenance_logs.station_id, maintenance_logs.check_date`), `maintenance_logs_station_equipment_date_idx` (`maintenance_logs.station_id, maintenance_logs.equipment_id, maintenance_logs.check_date`), & `maintenance_logs_equipment_idx` (`maintenance_logs.equipment_id`)

---

## 5. REST API Reference

All endpoints are served from `server.ts`. Protected routes require `Authorization: Bearer <token>`.

### Public Endpoints, Health Probe & Authentication
| Method | Endpoint | Access / Protection | Purpose |
| --- | --- | --- | --- |
| `GET` | `/healthz` | Public | Liveness/readiness probe executing `SELECT 1` against PostgreSQL (`200` / `503`) |
| `POST` | `/api/auth/register` | Public + Rate Limit + Zod | Register email+password account (min 10-char password; accepts the invite passed as `inviteToken` or creates a new empty station as Manager) |
| `POST` | `/api/auth/login` | Public + Rate Limit + Zod | Authenticate email+password account (constant-time dummy scrypt on miss) and issue HMAC Bearer token |
| `POST` | `/api/auth/change-password` | `requireAuth` + Rate Limit + Zod | Rotate password for local password accounts, increment `token_version` (revoking other sessions), and return fresh Bearer token |
| `GET` | `/api/invitations/preview?token=...` | Public + Rate Limit | Validate invite token and preview station name, role, and recipient email |

### Account, Bootstrap & Station Settings
| Method | Endpoint | Middleware | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/me` | `requireAuth` | Return current user profile & station settings |
| `GET` | `/api/bootstrap` | `requireAuth` | Load user, station settings (with Places + prefixes), global catalog, station inventory, 10 most recent station logs (`recentLogs`) for dashboard activity, and pending user invitations |
| `POST` | `/api/account/create-station` | `requireAuth` | Create a new empty firestation for a disconnected user |
| `POST` | `/api/invitations/accept` | `requireAuth` + Zod | Accept a pending station invitation by token (must match the authenticated user's email) |
| `PUT` | `/api/settings` | `requireAuth, requireManager` + Zod | Update user profile, station metadata, warning days, and Places (with 2-char prefixes); marks `onboardingCompleted = true` |

### Firestation Team & Invitations
| Method | Endpoint | Middleware | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/station/team` | `requireAuth, requireManager` | List station members and pending invitations (with generated invite & `mailto:` URLs) |
| `POST` | `/api/station/members/invite` | `requireAuth, requireManager` | Immediately connect a disconnected Google user or create a 14-day invitation and dispatch SMTP email if configured |
| `PUT` | `/api/station/members/:uid/role` | `requireAuth, requireManager` | Change a station member's role (`manager`, `specialist`, `user`) |
| `DELETE` | `/api/station/members/:uid` | `requireAuth, requireManager` | Disconnect a member from the station (`station_id = null`) |
| `DELETE` | `/api/station/invitations/:id` | `requireAuth, requireManager` | Revoke a pending station invitation |

### Global Admin Management
| Method | Endpoint | Middleware | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/admin/users` | `requireAuth, requireAdmin` | List all users and station summaries across the platform |
| `PUT` | `/api/admin/users/:uid` | `requireAuth, requireAdmin` | Edit any user's name, global role, or assigned station |
| `DELETE` | `/api/admin/users/:uid` | `requireAuth, requireAdmin` | Permanently delete a user account |

### Global Catalog (Read: Authenticated · Write: Admin Only)
| Method | Endpoint | Middleware | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/categories` | `requireAuth` | Fetch all global equipment categories |
| `PUT` | `/api/categories/:id` | `requireAuth, requireAdmin` | Create or update a global equipment category |
| `GET` | `/api/models` | `requireAuth` | Fetch all global equipment models |
| `POST` | `/api/models/from-category` | `requireAuth, requireAdmin` | Create a global model inheriting category defaults |
| `PUT` | `/api/models/:id` | `requireAuth, requireAdmin` | Update a global model (optionally syncing intervals) |
| `DELETE` | `/api/models/:id` | `requireAuth, requireAdmin` | Delete an unused global model |
| `POST` | `/api/catalog/import-csv` | `requireAuth, requireAdmin` | Bulk upsert global categories and inspection rules from CSV |

### Station Inventory, Checks & Logs
| Method | Endpoint | Middleware | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/inventory` | `requireAuth, requireStation` | List all equipment belonging to the user's station |
| `PUT` | `/api/inventory/:id` | `requireAuth, requireSpecialist` | Create new equipment (enforces structured 6-char code) or update existing equipment (preserves legacy codes) |
| `PUT` | `/api/inventory/:oldId/rename` | `requireAuth, requireEquipmentCodeChange` | Update equipment and rename its 6-character ID (`admin` or `specialist` only; enforces structured format, cascades to `maintenance_logs`) |
| `DELETE` | `/api/inventory/:id` | `requireAuth, requireSpecialist` | Archive equipment (`status = 'Archived'`): hidden from inventory and closed to new checks, with its row, code, and inspection history kept |
| `POST` | `/api/inventory/:id/check` | `requireAuth, requireStation` + Zod | Atomically record an individual inspection (strict ISO 8601 date validation, rejecting malformed/future dates with `400`) and move the dates of the tasks in `completedTaskIds` (accessible to `user` role) |
| `PUT` | `/api/inventory/:id/task-date` | `requireAuth, requireSpecialist` + Zod | Enter by hand when a timed task was last done (`{ taskId, lastDoneAt }`) |
| `GET` | `/api/logs` | `requireAuth, requireStation` + Zod | Cursor-paginated station maintenance logs (`{ items, nextCursor, hasMore, totalCount }`) ordered by `(checkDate DESC, id DESC)` with bounded `limit` (default 50, max 100) and optional `equipmentId`, `statusAfter`, `fromDate`, `toDate`, and `cursor` query parameters |
| `POST` | `/api/logs` | `requireAuth, requireStation` + Zod | Append a maintenance log (strict ISO 8601 date validation) for an owned station equipment item |
| `POST` | `/api/checks/bulk` | `requireAuth, requireSpecialist` + Zod | Set-based batched SQL bulk inspection (`UPDATE ... FROM (VALUES ...)` + multi-row `INSERT`) across up to 500 station items; `sharedTaskTitles` names the tasks done on all of them; returns `{ updatedCount, updatedItems, createdLogs }` |

---

## 6. Security Model & Safeguards

- **Password Storage & Rotation**: Async salted `scrypt` (`N=32768, r=8, p=1`, 64-byte derived key, min 10-char policy) verified with `crypto.timingSafeEqual`, dummy `scrypt` on missing users to eliminate timing enumeration, transparent upgrade of legacy hashes on login, and self-service password rotation (`POST /api/auth/change-password`).
- **In-Memory Revocable Tokens**: Password session tokens are stored strictly in JS memory (never `localStorage`/`sessionStorage`) and include `tv` (`users.token_version`), enabling instant server-side revocation on password change, role change, station disconnect, or Google-account linking.
- **Rate Limiting & HTTP Hardening**: `helmet` security headers (configured for iframe & Google OAuth popup compatibility), `x-powered-by` disabled, `compression`, tight `256kb` default JSON body limit (`2mb` strictly on admin CSV import), and `express-rate-limit` on `/api/auth/login`, `/api/auth/register`, `/api/auth/change-password`, and `/api/invitations/preview`.
- **Schema & Date Validation + Server-Side IDs**: All write endpoints and paginated query parameters validate inputs with Zod (`src/server/schemas.ts`), enforce strict ISO 8601 date/calendar validation and audit bounds (rejecting invalid or future inspection dates with HTTP `400` rather than substituting `now`), cap array lengths (500 IDs on bulk checks, 200 categories on CSV import, max 100 logs per page), and always generate `maintenance_logs.id` server-side via `crypto.randomUUID()`.
- **Strict Tenant Scoping & Anti-Enumeration**: Every inventory, location, team, invitation, and log query (including set-based batched SQL updates) filters by `req.dbUser.stationId` on the server; cross-station equipment ID collisions return a generic conflict message without revealing another station's existence; `?invite=` and `?id=` URL parameters are stripped from the browser address bar immediately on load.
- **Parameterized Queries & Email Safety**: 100% of SQL queries (including batched `VALUES` tuple updates) go through Drizzle ORM parameter bindings; invitation emails HTML-escape all dynamic fields and sanitize the `Host` header fallback when `APP_URL` is unset.
- **Server-Side Code Integrity**: New and renamed 6-character equipment IDs are validated server-side against the 27-character safe alphabet and GF(27) finite-field check character, and verified unique before commit.

---

## 7. Environment Variables, CI & Publishing

### Environment Variables (`.env.example`)

| Variable | Required | Description |
| --- | --- | --- |
| `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD` | Yes | PostgreSQL / Cloud SQL runtime connection credentials |
| `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` | Optional | Account used for database migrations. It must own the tables. If unset, migrations run as `SQL_USER`, which then must own the tables and be allowed to create schemas |
| `APP_URL` | Recommended | Public base URL used when generating invitation links (`https://...`); server warns in production if unset |
| `SESSION_SECRET` | Recommended | Random secret (`>=32` chars) for signing HMAC-SHA256 password session tokens; server warns in production and falls back to an ephemeral per-instance secret if unset |
| `BOOTSTRAP_ADMIN_EMAIL` | Optional | Verified Google email granted initial global Admin privileges on first bootstrap (replaces any hardcoded email) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional | SMTP server configuration for automatic outbound invitation emails |
| `PORT` | Optional | HTTP listen port (`3000` in dev, `8080` in Docker/Cloud Run) |

### Docker, CI & Publishing

- **`Dockerfile`**: Multi-stage `node:22-slim` container — Stage 1 builds the code-split Vite bundle (`dist/`); Stage 2 installs production dependencies (`npm ci --omit=dev`), runs as non-root `USER node`, exposes port `8080`, configures a native Node `fetch` `HEALTHCHECK` against `/healthz`, and boots `npm start` (`node server.ts`) with graceful `SIGTERM`/`SIGINT` shutdown draining HTTP & PostgreSQL pool connections.
- **`.github/workflows/ci.yml`**: Runs on every pull request, push to `main`, and manual `workflow_dispatch`: `npm ci`, `npm run lint` (`tsc --noEmit`), the migration check, migrations and `npm test` (Vitest) against a PostgreSQL 16 service, and `npm run build`. It does not deploy.
- **Publishing**: Done by hand from Google AI Studio, which provides the database settings. After merging to `main`, back up the database if the release has a migration, pull the changes from GitHub in AI Studio (Settings → GitHub), and publish. The new version runs pending migrations when it starts. Pull before pushing from AI Studio, so that it does not overwrite newer code on GitHub.

---

## 8. Key Source Layout Summary

- `server.ts` — Express server entry point, security/compression/rate-limit middleware, `/healthz`, all REST API routes, centralized error handler, static SPA caching (`immutable` on `/assets`) / Vite dev middleware, and graceful shutdown.
- `src/server/schemas.ts` — Zod validation schemas (including strict ISO 8601 date validation, inspection date bounds, and paginated `logsQuerySchema`) and `validateBody` middleware.
- `src/db/schema.ts` — Drizzle PostgreSQL table definitions, relations, `token_version`, and composite/secondary/expression indexes (including `maintenance_logs_station_equipment_date_idx`).
- `src/db/migrate.ts` & `src/db/migrations/` — Versioned SQL migrations and the runner used at production startup and by `npm run db:migrate`.
- `src/db/index.ts` — Exported PostgreSQL connection pool and Drizzle client.
- `src/db/repository.ts` — Transactional business logic, auth user CRUD, password rotation, RBAC invariants, station isolation, location prefix backfill, cursor-paginated log queries (`getStationLogsPage`), and set-based batched SQL writes (`performStationBulkCheck`, `upsertModel` interval sync).
- `src/middleware/auth.ts` — Dual Bearer token verification (`fg1.*` HMAC w/ `tokenVersion` check & verified-email Firebase ID token) + RBAC middleware guards.
- `src/lib/authCrypto.ts` — Async `scrypt` (`N=32768`) password hashing with legacy compatibility & rehash detection, HMAC session signing/verification, random token generators.
- `src/lib/errors.ts` — Shared client error-to-toast message extraction (`getErrorMessage`) and abort detection (`isAbortError`).
- `src/services/mailer.ts` — Nodemailer SMTP transport and `mailto:` fallback builder.
- `src/taskSchedule.ts` — Shared rules for due dates per task: which tasks apply to an item, their due dates and states, and the most urgent one.
- `src/utils.ts` — Shared 6-character equipment code engine (27-char safe alphabet, lookalike auto-correction, Place prefix suggestion, GF(27) finite-field check character, diagnostics, QR URL parser), status computation, Czech formatting, CSV export.
- `src/data/performerRoles.ts` — Lightweight client-side performer role autocomplete list (keeping the 42 KB `src/data/jsdhoDefaults.ts` seed rules server-only).
- `src/services/googleAuth.ts` — Firebase Google OAuth popup + in-memory password session token store.
- `src/services/api.ts` — Typed frontend HTTP client with per-request timeouts (20s default, 45s long operations), `AbortSignal` support, and cursor-paginated history fetching (`getLogsPage`).
- `src/lib/lazyWithRetry.ts` — Automatic retry and stale-chunk reload wrapper around `React.lazy()` dynamic imports (paired with Vite `optimizeDeps.include` pre-bundling).
- `src/App.tsx` & `src/components/*` — Root state orchestrator (with sequence-guarded bootstrap, targeted local state updates, precomputed search index, `Set<string>` selection, single-pass stats), extracted layout/views (`AppShell`, `DashboardView`, `InventoryView`), top-level `ErrorBoundary`, paginated `MaintenanceHistory`, and lazy-loaded modals (`LoginForm`, `ChangePasswordModal`, `StationOnboarding`, `UnassignedStationView`, `EquipmentForm`, `EquipmentCard`, `CheckForm`, `BulkCheckModal`, `QuickCheckModal`, `Scanner`, `QRCodeModal`, `GlobalCatalog`, `StationTeamView`, `AdminUsersView`, `SettingsModal`, `SettingsMenu`).
- `src/__tests__/*` — Vitest unit & PostgreSQL integration tests (`codeEngine.test.ts`, `authAndStatus.test.ts`, `schemas.test.ts`, `repository.integration.test.ts`).
