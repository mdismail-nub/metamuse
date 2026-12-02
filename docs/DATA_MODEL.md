# MetaMuse Data Model

Source of truth: **Cloud Firestore** when Firebase is configured
(`getDataMode() === 'firebase'`). When it is not configured the app runs in
**local-demo** mode and `localStorage` (key `metamuse_db_v1`) is the store.
In cloud mode localStorage is only a read cache populated by
`refreshFromFirestore()` / `publishRoutine()` — never the source of truth,
and a failed cloud call throws instead of silently succeeding locally.
See `lib/store.ts` (`lastCloudError`, `onCloudError`, `isCloudUnavailable()`).

Conventions used across collections:

- Timestamps are ISO-8601 strings (`createdAt`, `created_at`, `publishedAt`,
  `verifiedAt`, …). Routines keep the legacy snake_case field names
  (`created_at`, `uploaded_file`, …); newer collections use camelCase.
- IDs are Firestore document IDs. Taxonomy IDs created from uploads are
  deterministic slugs (`dept-cse`, `course-cse301`, `teacher-dr-ayesha-rahman`)
  so re-imports do not duplicate them. Routine/entry/room IDs are random
  (`uid()` from `lib/types.ts`).
- `normalizeKey(s)` (trim + lowercase + collapse whitespace) is the canonical
  comparison for names/codes. `scopeKeyFor(department, semester, section)`
  returns `dept|sem|section` with each part normalized.

## Collections

### `routines` — one document per published version, per scope

| Field | Type | Notes |
| --- | --- | --- |
| `title` | string | Admin-supplied routine title (shared across scopes of one upload) |
| `uploaded_file` | string | Original workbook file name |
| `uploaded_by` | string | UID (or email in local-demo) of the publisher |
| `status` | `'published' \| 'draft' \| 'archived'` | Exactly one `published` routine per scope |
| `version` | number | Per-scope version, starts at 1, increments per publish/rollback |
| `created_at` | string (ISO) | |
| `entry_count` | number | Number of entries in the subcollection |
| `scopeKey` | string | `dept\|sem\|section`, normalized — the scope this routine covers |
| `publishedBy` | string | UID/email of the publisher |
| `publishedAt` | string (ISO) | |
| `sheetNames` | string[] | Worksheets the rows came from |

**Subcollection `routines/{routineId}/entries`** — one doc per class:

| Field | Type | Notes |
| --- | --- | --- |
| `department`, `semester`, `section` | string | As printed on the timetable |
| `course_code`, `course_name`, `teacher`, `classroom` | string | |
| `day` | string | `Saturday`…`Friday` |
| `start_time`, `end_time` | string | `"HH:MM"` 24h |
| `scopeKey` | string | Denormalized from the parent routine, for collection-group queries |
| `worksheet` | string \| null | Source worksheet name |
| `sourceRow` | number \| null | 1-based source row in that worksheet |
| `roomId` | string \| null | Managed-room id when the classroom resolves to a `rooms` doc |

**Version / rollback model.** Publishing archives the currently published
routine(s) for the scope and creates a new routine doc with `version =
max(previous versions for the scope) + 1`. Archived routines are never
deleted. `rollbackRoutine(routineId, actor)` re-publishes an *archived*
routine's entries as a **new** routine doc with a new version number (the
archived source stays archived), through the same transactional path as a
fresh publish. `unpublishRoutine` moves `published → draft`;
`archiveRoutine` moves any status → `archived`.

**Concurrency.** A publish runs inside a Firestore transaction on a scope
lock (see `routine_locks` below): it reads the lock, archives the current
published routine(s) for the scope, and creates the new routine header
atomically. Entries are written afterwards in `writeBatch` chunks of ≤450
(transactions cap at 500 operations). If entry writes fail, compensation
runs: the new routine is marked `draft` and the previous published
routine(s) are re-activated, then the error is thrown — the previous
timetable stays live. Multi-scope uploads are per-scope atomic, **not**
all-or-nothing across scopes: if scope B fails after scope A succeeded,
scope A stays published and the error names scope B.

### `routine_locks/{scopeKey}` — publish lock per scope

| Field | Type | Notes |
| --- | --- | --- |
| `scopeKey` | string | Same value as the document ID |
| `routineId` | string | Routine created by the last publish for the scope |
| `version` | number | Version of that routine (max version for the scope) |
| `lockedBy` | string \| null | Publisher UID/email |
| `lockedAt` | string (ISO) | |

Written inside the publish transaction. It is a coordination record, not a
long-held lock — the transaction itself provides the atomicity.

### `departments`, `courses` — taxonomy (public read)

- `departments/{id}`: `{ name, code }`. `id` is a slug (`dept-cse`).
- `courses/{id}`: `{ course_code, course_name, department_id }`.
  `department_id` references `departments/{id}` (by value, not a Firestore
  reference — the app resolves it in code).

Semesters/sections are currently kept in the local `DB` only
(`lib/store.ts` `ensureTaxonomy`) and are **not** synced to Firestore as
their own collections; the scope key on routines/entries carries the
department/semester/section identity instead.

### `teachers` — verified teacher profiles (`TeacherProfile`)

| Field | Type | Notes |
| --- | --- | --- |
| `userId` | string? | Firebase Auth UID when the teacher has an account |
| `fullName`, `department`, `designation`, `email` | string | |
| `phone` | string? | Only shown per `teacherContactVisibility` (see settings) |
| `office`, `officeHours` | string | |
| `coursesTaught` | string[] | Course codes |
| `verificationStatus` | `'pending' \| 'approved' \| 'rejected' \| 'suspended'` | |
| `verifiedAt`, `verifiedBy` | string? | Set by `decideTeacherVerification()` |
| `active` | boolean | |
| `notes` | string? | e.g. "Created from a routine upload; awaiting verification." |

**Teachers named in an Excel upload are never verified.** Uploads create a
`TeacherProfile` with `verificationStatus: 'pending'` and a note (and a
legacy bare-name `Teacher` taxonomy record in the local DB). Verification
changes are admin-only and go through `decideTeacherVerification()`, which
writes the decision to `teacher_verifications` and the audit log.
`saveTeacherProfile()` refuses any change to `verificationStatus`.

### `teacher_verifications` — verification requests & decisions

- Request docs (ID = user UID): `{ userId, teacherId?, status: 'pending',
  requestedAt, requestedBy }` — written by `requestTeacherVerification()`
  and by teacher sign-up (`createProfileForSignup`).
- Decision docs (auto ID): `{ teacherId, decision: 'approved' | 'rejected'
  | 'suspended', reason?, decidedBy, decidedAt, status }` — written by
  `decideTeacherVerification()`.

### `profiles` — user profiles (`Profile`)

`profiles/{uid}`: `{ full_name, email, role: 'admin' | 'teacher' |
'student', department_id?, semester_number?, section_name? }`.
Created by `createProfileForSignup()`: the role is **always `'student'`**
unless the requested role is `'teacher'` (then role `'teacher'` +
`verificationStatus: 'pending'` teacher profile + verification request).
`'admin'` is never granted here. `saveOwnProfile()` throws if the patch
contains `role` or `verificationStatus`.

### `rooms` — managed rooms (`Room`)

`rooms/{id}`: `{ name, building, type: 'classroom' | 'lab' | 'auditorium' |
'other', capacity, active, listed }`. Admin CRUD via `listRooms()`,
`saveRoom()`, `setRoomActive()` in `lib/store.ts`. Availability is computed
purely in `lib/rooms.ts` (`isRoomFree`, `freeRoomsAt`, `roomStatusForDay`)
from the published entries: a room is occupied when a published entry's
half-open interval `[start, end)` contains "now" (campus timezone). An
entry matches a room by `roomId`, or by normalized `classroom` name when
`roomId` is absent (legacy / Excel rows).

### `lost_found` — lost & found posts (`LostFoundPost`)

| Field | Type | Notes |
| --- | --- | --- |
| `type` | `'lost' \| 'found'` | |
| `title`, `description`, `category`, `dateTime`, `location` | string | All required; `dateTime` must parse |
| `photoUrl`, `photoName` | string? | Photo bytes live in Storage (other workstream); validated by `validateImageFile()` — JPEG/PNG/WebP/GIF only, ≤ 5 MB, magic bytes checked when supplied |
| `status` | `'open' \| 'resolved' \| 'removed'` | Removal is a soft delete (admin only) |
| `ownerUid`, `ownerName` | string | Owner of the post |
| `createdAt` | string (ISO) | |
| `reportCount` | number | Incremented by `reportLostFoundPost()` |

Subcollections (owner/admin readable only — see `firestore.rules`):

- `lost_found/{id}/reports`: `{ reporterUid, reason, createdAt }`.
- `lost_found/{id}/claims`: `{ claimerUid, message, status: 'pending',
  createdAt }`. Claims carry **no public contact details** — the owner /
  admin reads them and contacts the claimer out of band.

### `config/settings` — campus settings (`Settings`)

Single doc `config/settings`: `{ weekStart: DayName ('Saturday' default),
campusTimezone: 'Asia/Dhaka', operatingHours: { start: '08:00', end: '18:00' },
holidays: string[] (YYYY-MM-DD), teacherContactVisibility: 'public' |
'students' | 'hidden' ('students' default), updatedAt? }`.
Read via `getSettings()` / `getCloudSettings()` (defaults when the doc is
missing or Firebase is unconfigured); written via `saveSettings()` /
`saveCloudSettings(settings, actor)` (admin-gated in the store wrapper).
All day/time derivation uses the campus timezone via
`Intl.DateTimeFormat` (`campusNow`, `campusDayName`, `minutesInCampusDay`
in `lib/settings.ts`) — never the browser's local timezone.

### `audit_log` — append-only audit trail (`AuditEntry`)

Auto-ID docs: `{ actorUid, action, targetType, targetId, reason?,
details?, createdAt }`. Actions include `routine.publish`,
`routine.unpublish`, `routine.archive`, `routine.rollback`, `room.save`,
`room.setActive`, `teacher.save`, `teacher.verification.request`,
`teacher.verification.decide`, `profile.signup`, `settings.save`,
`lostfound.resolve`, `lostfound.close`, `lostfound.remove`,
`lostfound.report`, `lostfound.claim`. Writes are best-effort: a failed
audit write is logged to the console and never fails the operation it
audits. Reads are admin-only (`listAuditLog(actor, limit)`).

## Relationships (summary)

```text
profiles/{uid}  ──1:1──  teachers/{id} (userId) ──1:n── teacher_verifications
routines/{id}   ──1:n──  routines/{id}/entries (subcollection)
entries         ──n:1──  rooms/{id} (roomId, or classroom name match)
entries         ──n:1──  teachers (by normalized name; pending until verified)
lost_found/{id} ──1:n──  reports, claims (subcollections)
config/settings ──1:1──  campus-wide settings
routine_locks/{scopeKey} ──1:1── routines of that scope (latest publish)
```

## Indexes (`firestore.indexes.json`)

| Collection (scope) | Fields | Used by |
| --- | --- | --- |
| `routines` | `scopeKey ASC, status ASC, created_at DESC` | Per-scope publish transaction (find current published) |
| `routines` | `scopeKey ASC, version DESC` | Per-scope version numbering |
| `lost_found` | `status ASC, createdAt DESC` | `listLostFound(status)` |
| `teachers` | `verificationStatus ASC, department ASC` | Admin verification queues |
| `entries` (collection group) | `day ASC, start_time ASC` | Cross-routine timetable lookups |
| `audit_log` | `actorUid ASC, createdAt DESC` | Audit review per actor |
| `rooms` | `active ASC, name ASC` | Room listings |

Deploy them with `firebase deploy --only firestore:indexes` (after the
rules workstream lands the matching `firestore.rules` entries for
`routine_locks`, `rooms`, `teachers`, `teacher_verifications`,
`lost_found`, `audit_log`, and `config` — the current rules file only
covers `routines`, `profiles`, `departments`, `courses`, and `teachers`,
so cloud writes to the new collections will be denied until those rules
land).

## What is denormalized vs referenced

- **Denormalized:** `scopeKey` on routines and entries; entry `department` /
  `semester` / `section` / `course_*` / `teacher` / `classroom` strings on
  every entry (a timetable row must render without extra reads);
  `reportCount` on lost & found posts; `entry_count` on routines.
- **Referenced (by id / by value):** `department_id`, `semester_id`,
  `section_id`, `course_id`, `teacher_id` on entries (local taxonomy
  resolution); `roomId` on entries → `rooms`; `userId` on teacher profiles
  → `profiles` / Auth; `routineId` on lock docs → `routines`.
