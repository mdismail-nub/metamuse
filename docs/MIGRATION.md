# Migrating Local (Browser) Data to Firestore

MetaMuse has two modes (`lib/store.ts` `getDataMode()`):

- **local-demo** — Firebase not configured; all data lives in the browser's
  `localStorage` under key `metamuse_db_v1`.
- **firebase** — Firestore is the source of truth; localStorage is only a
  read cache.

This document covers moving a local-demo browser's data into Firestore.
**Local data is never discarded silently**: the export is a file the admin
keeps, the import is a separate explicit step, and the script below is
**dry-run by default** — nothing is written unless `--apply` is passed.

## 1. Export from the browser

The Admin **Settings** page will provide an **Export local data** button
(pages workstream). Its contract:

- It calls `loadDB()` from `lib/store.ts`, serializes the returned object
  with `JSON.stringify(db, null, 2)`, and downloads it as a file named
  `metamuse-export-YYYY-MM-DD.json`.
- The export is the full local `DB` shape (see `lib/store.ts`):

```jsonc
{
  "departments": [{ "id": "dept-cse", "name": "CSE", "code": "CSE" }],
  "semesters": [{ "id": "sem-dept-cse-3", "department_id": "dept-cse", "semester_number": 3 }],
  "sections": [{ "id": "sec-sem-dept-cse-3-a", "semester_id": "sem-dept-cse-3", "section_name": "A" }],
  "courses": [{ "id": "course-cse301", "course_code": "CSE301", "course_name": "Database Management Systems", "department_id": "dept-cse" }],
  "teachers": [{ "id": "teacher-dr-ayesha-rahman", "full_name": "Dr. Ayesha Rahman", "department_id": "dept-cse" }],
  "profiles": [{ "id": "demo-admin-...", "full_name": "Administrator", "email": "admin@example.com", "role": "admin" }],
  "routines": [{ "id": "...", "title": "...", "status": "published", "version": 1, "created_at": "...", "entry_count": 7, "scopeKey": "cse|3|a", "publishedBy": "admin", "publishedAt": "...", "sheetNames": ["Routine"] }],
  "entries": [{ "id": "...", "routine_id": "...", "department": "CSE", "semester": 3, "section": "A", "course_code": "CSE301", "course_name": "Database Management Systems", "teacher": "Dr. Ayesha Rahman", "classroom": "Room 301", "day": "Saturday", "start_time": "09:00", "end_time": "10:30", "worksheet": "Routine", "sourceRow": 2 }],
  "activity": [{ "id": "...", "text": "Published routine ...", "at": "..." }],
  "rooms": [],
  "teacherProfiles": [],
  "lostFound": [],
  "auditLog": []
}
```

- Older exports may lack the newer arrays (`rooms`, `teacherProfiles`,
  `lostFound`, `auditLog`, `scopeKey`, …) — the import script treats every
  array as optional and defaults it to empty.
- Keep the exported file: it is the only copy of the local data, and the
  import never deletes it or clears the browser's localStorage.

## 2. Import into Firestore

Script: `scripts/migrate-local-to-firestore.mjs`. It uses the **Firebase
client SDK** (the same SDK the app uses) with an **admin account sign-in**
— there is no service-account key anywhere in this flow.

### Prerequisites

1. Firebase is configured (`.env.local` holds the `NEXT_PUBLIC_FIREBASE_*`
   web-app config, as for the app itself).
2. An admin account exists in Firebase Auth for the project (the admin who
   will run the migration). The account's UID must be able to write the
   target collections under the deployed `firestore.rules`.
3. The export JSON file from step 1.

### Usage

```bash
# Dry run (default): validates the file and prints exactly what WOULD be
# written. Writes nothing.
METAMUSE_ADMIN_EMAIL=admin@example.com \
METAMUSE_ADMIN_PASSWORD='<admin password>' \
node scripts/migrate-local-to-firestore.mjs --file ./metamuse-export-2026-12-02.json

# Actually write (after reviewing the dry-run output):
METAMUSE_ADMIN_EMAIL=admin@example.com \
METAMUSE_ADMIN_PASSWORD='<admin password>' \
node scripts/migrate-local-to-firestore.mjs --file ./metamuse-export-2026-12-02.json --apply
```

- `--file <path>` — required, the export JSON.
- `--apply` — required to write anything. Without it the script only
  reports.
- Credentials come from **environment variables**
  (`METAMUSE_ADMIN_EMAIL`, `METAMUSE_ADMIN_PASSWORD`); `--email` /
  `--password` flags are also accepted but env vars take precedence.
  Credentials are never hardcoded, never written to a file, and never
  printed in logs (only the email's domain-less local part is masked in
  output — the script prints the signed-in UID, not the email).
- `--project <id>` — optional sanity check that the configured project id
  matches what you expect before writing.

### What the import writes (with `--apply`)

| Export array | Firestore destination |
| --- | --- |
| `routines` | `routines/{id}` (all statuses kept; `scopeKey` recomputed from the routine's entries when missing) |
| `entries` | `routines/{routine_id}/entries/{id}` (batched, ≤ 450 per batch; entries whose `routine_id` has no matching routine are reported and skipped, never silently dropped) |
| `departments` | `departments/{id}` |
| `courses` | `courses/{id}` |
| `teachers` (bare names) | `teachers/{id}` as **pending** `TeacherProfile`s (never verified — see `docs/DATA_MODEL.md`) |
| `teacherProfiles` | `teachers/{id}` (merge; keeps any existing `verificationStatus` already in Firestore) |
| `rooms` | `rooms/{id}` |
| `profiles` | `profiles/{id}` — **roles are never escalated**: an exported `role: 'admin'` is imported as `'student'` unless the importing admin passes `--allow-admin-roles` (see below); `teacher` profiles also get a pending verification request |
| `lostFound` | `lost_found/{id}` |
| `activity`, `auditLog` | `audit_log` (as `migration.import` entries; the original text is preserved in `details`) |

Writes use `setDoc(..., { merge: true })`, so re-running the import is
idempotent: it upserts the same document IDs and does not duplicate data.
`semesters` / `sections` have no Firestore collection (they are derived
from `scopeKey` — see `docs/DATA_MODEL.md`), so they are validated and
reported but not written as their own docs.

### Admin roles

Exported profiles with `role: 'admin'` are a privilege risk: a local-demo
browser could have a self-assigned admin. The import therefore **downgrades
exported admins to `'student'` by default** and prints a warning per
affected profile. To preserve admin roles, pass `--allow-admin-roles` and
confirm each affected email in the dry-run output first. There is no way
to create the *first* admin through this script.

### After the import

1. Open the app with Firebase configured and confirm the routines,
   rooms, teachers, and lost & found posts appear.
2. Run `npx tsc --noEmit` / the app's checks if you changed anything.
3. Only then clear the browser's local data (Admin → Settings →
   "Clear all local data"). Clearing is a manual, confirmed action in the
   UI — the import script never touches the browser.
4. Deploy the matching `firestore.indexes.json` if you have not already:
   `firebase deploy --only firestore:indexes`.

## 3. What is NOT migrated

- Firebase Auth users (passwords cannot be exported). Users sign up / sign
  in again against the Firebase project; `createProfileForSignup()` creates
  their profile on first sign-in.
- Photo bytes for lost & found posts (only `photoUrl`/`photoName` strings
  are migrated; the Storage upload is a separate workstream).
- `routine_locks/{scopeKey}` — these are rebuilt by the next publish.
