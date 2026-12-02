# MetaMuse — Pilot Runbook

Small, controlled university pilot. Read `docs/DEPLOYMENT.md` and
`docs/FIRST_ADMIN.md` alongside this file — this runbook is the pilot
checklist; those docs are the setup reference.

**Scope of this pilot:** one department, one routine file, a handful of
students, one teacher, one admin. No real data leaves the university's
control, no users are invited until every item in §0 is done.

**Live state as of 2026-12-03:** the rules published live on 2026-12-02
23:23 are verified. The repo's `firestore.rules` has since gained three
tightenings (profile email pinned to the verified Auth email, profile `uid`
field must match the doc id, routine `version >= 1`) — all emulator-verified
below — but they are **not yet published live**. Publish them (§0) before
inviting anyone.

## 0. Pre-pilot gate (do all of these first)

- [ ] **Publish the updated rules.** In the Firebase console
  (Firestore → Rules), paste `firestore.rules` from the repo and Publish.
  Confirm the new version appears in the Rules history. Do not edit the
  rules in the console — the repo is the source of truth.
- [ ] **Deploy the Firestore indexes.** The repo's
  `firestore.indexes.json` declares 7 composite indexes, but until
  2026-12-03 none of them existed in the live project — publishing a
  routine failed with "The query requires an index" because the
  `routines (scopeKey, version)` index was missing, and the lost-and-found
  page needs `lost_found (status, createdAt)`. Either run
  `firebase deploy --only firestore:indexes` from the repo (logged in as
  the project owner), or create each index from the console's Indexes
  page. The other 5 declared indexes are not used by current code
  (equality-only or unused queries) — they can stay uncreated, but check
  this list again before enabling any feature that filters + sorts.
- [ ] **Re-run the checks after publishing:**
  `npm test` (83 pass, 1 skipped), `npx tsc --noEmit` clean,
  `npm run build` passes. Emulator suites: `/tmp/verify-rules-base.sh`
  (72 checks) and `/tmp/verify-rules-matrix.sh` (46 checks) — see
  `tests/rules.test.mjs` header for the emulator recipe
  (Temurin JRE 21 in `~/java`, `JAVA_TOOL_OPTIONS="-Djava.net.preferIPv4Stack=true"`,
  `--host 0.0.0.0` or data requests 503).
- [ ] **First admin exists** and the allowlist email was removed after
  bootstrap (`docs/FIRST_ADMIN.md` step 4). Confirm the admin can open
  Admin pages and a non-admin cannot.
- [ ] **Settings set** (Admin → Settings): operating hours (default
  08:00–18:00), holidays, week start Saturday, timezone Asia/Dhaka,
  teacher contact visibility (`students` default — decide before pilot).
- [ ] **Rooms seeded** (Admin → Rooms). Free-rooms shows "No rooms in the
  inventory yet" until an admin adds rooms — rooms are never guessed from
  a routine upload.
- [ ] **Backup taken** (§1).

## 1. Back up and restore

### Rules
- Source of truth: `firestore.rules` in the repo (`mdismail-nub/metamuse`,
  branch `main`). The Firebase console keeps every published version
  (Rules → version timeline) — a bad publish is undone by restoring a
  previous version there.

### Database
- **Before the pilot and before every routine publish**, export Firestore
  from the console: Firestore Database → ⋮ (top right) → **Export**,
  to a Cloud Storage bucket in the same project (create one first if
  needed). Note the export's folder path and date.
- **Restore:** Firestore Database → ⋮ → **Import**, pointing at the
  export folder. Import replaces documents it contains; it does not delete
  documents created after the export. If a restore is needed, export the
  current state first (so the bad state is itself recoverable).
- **Routine-level fallback (fastest):** the admin's source Excel file *is*
  the routine backup. Re-uploading it and publishing restores that
  version's classes; the previous published version can also be restored
  from the admin UI (§5) without any export.
- **Never** run `scripts/test-firebase.mjs` or the migration script against
  the live project (see §6).

## 2. First real routine upload — review before publishing

1. Prepare the Excel file from the real timetable. Use
   `public/sample-routine.xlsx` as the format reference (one row per class:
   department, semester, section, day, time range, course, teacher, room).
2. Admin → Excel Upload → select the file. Review the preview carefully:
   - **Invalid rows** (missing/unparseable fields) — fix in Excel and
     re-upload; they block publishing.
   - **Duplicates** (same class twice, including case/whitespace variants)
     — block publishing.
   - **Conflicts** (same section, teacher, or room double-booked) — block
     publishing. There is intentionally no override; resolve them in the
     timetable, not in the app.
   - Adjacent classes (one ends 10:30, the next starts 10:30) are **not**
     a conflict — a room is free at the exact end time of a class.
3. Spot-check at least 3 classes against the source: day, time, room,
   teacher, and that the class appears under the right
   department/semester/section filter.
4. Publish. Confirm the success message appears **only after** the publish
   completes; if an error appears, nothing was published and the previous
   routine is still live — fix the file and try again.
5. Check the student view (§4) before telling students to look.

## 3. Confirm access with separate accounts

Use three separate accounts (never share one account between roles):

| Account | Check |
|---|---|
| **Admin** (allowlisted email) | Admin pages load; can upload/publish; can approve a teacher; can change a user's role. |
| **Teacher** (signs up with the Teacher tab) | After sign-up the profile is `student` + verification `pending`; the teacher is **not** listed in the directory and cannot publish. Admin approves the verification request (Admin → Teachers); then the teacher appears in the directory. A teacher cannot approve themself. |
| **Student** (signs up with the Student tab) | Dashboard shows their own schedule after setting placement; `/admin` redirects away; cannot publish, cannot edit another student's profile, cannot change their own role. |

Also confirm: a signed-out visitor can see the public routine page but
cannot see lost-and-found posts or rooms (those need sign-in), and cannot
reach `/student` (redirects to login).

## 4. Check routine filters and free rooms on another device

On a second device (phone, or another browser):

- Open the public routine page; use the Department / Semester / Section
  filters and the Today / Full-week toggle. The counts must match the
  desktop view for the same selection.
- Sign in as the student: the dashboard must show the same classes.
- Free rooms: check at a known time and compare with the real timetable —
  a room with a class in progress shows occupied until its end time; a
  room between classes shows free until the next class starts; a room is
  free at the exact minute a class ends. A day with no classes shows every
  room free until operating-hours end (18:00).
- Known cosmetic quirk (no action needed): on first paint the profile name
  can briefly show the email prefix, and the routine page can briefly show
  the "complete your profile" banner with the unfiltered class count.
  Both settle to the correct values within 1–2 seconds.

## 5. Report issues and roll back a bad routine

**Reporting an issue — capture:** screenshot, the page URL, the account's
role (admin/teacher/student), the time in Asia/Dhaka, and the exact error
text. Send it to the pilot admin (md). Do not paste passwords or codes.

**Roll back a bad routine version** (Admin → Routine Management):
pick the previous archived version → **Rollback**. It re-publishes that
version as a new version and archives the bad one. The bad version stays
in history — nothing is deleted.

**Roll back bad rules:** Firebase console → Firestore → Rules → restore
the previous published version from the history.

**Roll back a bad deploy:** Vercel → Deployments → previous production
deployment → Promote to Production.

**If a publish fails midway:** the publish is transactional per scope —
the old version is archived only as part of a successful publish, and an
entry-write failure drafts the new routine and re-activates the previous
one. If the site ever shows a routine with missing classes after a
publish, report it immediately and roll back to the previous version
(above); do not re-upload the same file first.

## 6. Known limitations (do not work around them during the pilot)

- `createProfileForSignup` (`lib/store.ts`) is dead code and incompatible
  with the current rules (snake_case fields, no `uid` field). Nothing calls
  it; do not call it. Sign-ups go through `lib/auth.tsx` /
  `lib/adminBootstrap.ts` only.
- `scripts/migrate-local-to-firestore.mjs` writes snake_case profiles
  without `uid`/`fullName` and would be denied by the current rules. Do
  not use it for the pilot; migrate via the console or update the script
  first.
- Cloud publish compensation (entry-write failure → draft + re-activate
  previous) is implemented but **not** covered by automated tests — it
  needs an authenticated emulator context. Publish a small test routine
  first in the pilot, and treat §5 as the safety net.
- ESLint is not configured in this repo (`npm run lint` prompts for
  setup). The gates that run are `npm test`, `npx tsc --noEmit`, and
  `npm run build`.
- Lost-and-found posts are visible only to signed-in users (by design);
  reports are readable only by the post owner and admins; the audit log is
  append-only (nobody, not even an admin, can edit or delete entries).
- The first-paint flashes in §4 are cosmetic and known; they are not data
  errors.

## 7. Pilot close-out

- Remove pilot test accounts (Auth + their `profiles/{uid}` doc — note:
  profile docs are admin-only delete under the current rules, so remove
  them from the Firebase console, not from the app).
- Take a final Firestore export (§1) and record which routine version is
  live.
- Collect the issue list from §5 before deciding to widen the pilot.
