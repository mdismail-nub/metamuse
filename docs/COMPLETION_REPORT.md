# MetaMuse Extension — Completion Report

Date: 2026-12-02. Work done in place on the existing Next.js 14 / TypeScript / Tailwind / SheetJS / Firebase codebase at `~/workspace/metamuse`. No framework change, no redesign, no deploy, no change to the live Firebase project `metamuse-d9832`.

## What changed, by priority

### 1. Auth, roles, authorization
- `lib/auth.tsx` — trusted identity is Firebase Auth + the `profiles/{uid}` Firestore doc, loaded fresh on auth state change and re-fetched before privileged actions. Role never comes from localStorage. Context exposes `mode: 'firebase' | 'local-demo'` and `cloudAvailable`.
- `lib/permissions.ts` (new) — `isAdmin`, `isVerifiedTeacher`, `canPublish`, `canManageDepartments/Rooms`, `canVerifyTeachers`, `canModerate`, `canManageUsers`, `canEditTeacherProfile`, `canEditLostFound`, `canCreateLostFound`, `assert*` variants, `filterTeacherContact`, `buildNewProfile`.
- `lib/adminBootstrap.ts` (new) — allowlist-based first-admin bootstrap helpers (no credentials in code).
- `firestore.rules` (rewritten, deny-by-default) — profile self-read/update only with role/verificationStatus immutable to self; allowlist-gated admin creation; admin-only writes with field validation; approved-only teacher reads; contact subcollection gated by `teacherContactVisibility`; `teacher_verifications` pending-only self-create; `lost_found` owner/admin rules + `reports`/`claims` subcollections; `routine_locks` admin-only; `audit_log` append-only (admin, or a signed-in user writing their own action); `config` admin-write.
- `docs/FIRST_ADMIN.md` (new) — bootstrap procedure and its honest limitation (rules cannot query "no admin exists").

### 2. Shared data + routine lifecycle
- `lib/types.ts` — added `Room`, `TeacherProfile`, `LostFoundPost`, `Settings`, `AuditEntry`; `Routine` gained `scopeKey/publishedBy/publishedAt/sheetNames`; `RoutineEntry` gained `worksheet/sourceRow/roomId`; added `normalizeKey()` + `scopeKeyFor()`.
- `lib/settings.ts` (new) — campus settings with `Asia/Dhaka` + Saturday defaults; `campusDayName`/`minutesInCampusDay` via `Intl` timezone (never browser tz).
- `lib/store.ts` — Firestore-first data layer. Production reads/writes go through Firestore; failures throw and set `lastCloudError` (visible "Cloud data unavailable" banner) instead of silently succeeding. Publish is transactional per scope on `routine_locks/{scopeKey}` (one active published routine per scope, archive-previous, version+1, entry batches, compensation that re-activates the previous routine on entry-write failure). Publish/unpublish/archive/rollback, rooms CRUD, teacher verification decisions, profiles, audit log, settings. LocalStorage is only a read cache in Firebase mode and the clearly-labelled local-demo store otherwise.
- `lib/rooms.ts` (new) — pure half-open availability logic. `lib/lostfound.ts` (new) — post validation, image validation (magic bytes, ≤5 MB), reports/claims.
- `firestore.indexes.json` — 7 composite indexes (routines scopeKey/status, lost_found status/createdAt, teachers verificationStatus/department, entries collection-group, audit_log, rooms).
- `docs/DATA_MODEL.md`, `docs/MIGRATION.md` (new); `scripts/migrate-local-to-firestore.mjs` (new, dry-run by default, admin sign-in via env vars, no service-account key).

### 3. Excel import
- `lib/excel.ts` — strict time parsing (`parseTimeValueDetailed`, ambiguous hour-only values reported, never guessed; serials, AM/PM, midnight, invalid times, reversed/midnight-crossing intervals all errors); limits (10 MB / 20,000 rows / 20 sheets) with content validation; multi-sheet selection; per-row `validateRow` recomputed on every call; normalized duplicate/overlap detection (case/whitespace, room aliases, half-open intervals, cross-department teacher/room checks, worksheet+row in every message); grid metadata requirement; `matchTeacherName` + `parseSheetNameHint`. Fixed a real bug: grid days were indexed by column position (Saturday parsed as Sunday).
- `app/admin/upload/page.tsx` — file validation, sheet picker, per-sheet metadata defaults, column mapping, preview with recalculated validation on every edit, teacher-matching review step, publish blocked on any invalid/duplicate/conflict/missing-metadata/unresolved teacher, publish errors shown with the previous routine left live.

### 4. Student routines
- `app/student/page.tsx`, `app/student/routine/page.tsx` — profile-bound placement (stable ids, never substring matching), onboarding card when placement is missing, "Your schedule" vs "Browsing" labels, campus-timezone today/now, cloud-error banner.
- `components/Timetable.tsx` — today/now/NEXT highlighting now computed in the campus timezone.

### 5. Teacher directory + verification
- `app/teachers/page.tsx` (new) — search + department/course filters, verified+active only, detail view with contact loaded from the rules-gated contact subcollection and filtered by visibility.
- `app/teacher/page.tsx`, `app/profile/page.tsx` — own verification status, request-verification, own schedule by stable teacher ID, permitted-field editing.
- `app/admin/teachers/page.tsx` — create/edit, verification queue (approve/reject/suspend/re-verify + reason + timestamps + audit).

### 6. Free-room finder
- `app/student/free-rooms/page.tsx` (new) + `app/admin/rooms/page.tsx` (new) — admin-managed room inventory only; half-open occupancy; building/type/capacity filters; "as of" campus time, schedule versions, no-reservation disclaimer; holidays/operating-hours handling; inactive/unlisted excluded.

### 7. Lost and found
- `app/lost-found/page.tsx` (new) — Lost/Found posts, open-only default + history, owner edit/close/resolve, admin moderation + audit, report button, private claim requests, validated photos stored as data URLs (see limitations).

### 8. UI shell
- `components/Shell.tsx` — nav for Teachers, Free Rooms, Lost & Found, Rooms (admin); "Local demo mode" banner; "Cloud data unavailable" banner.

## Integration reconciliations (done in the final pass)
- **Teacher-signup role:** one model now — role is always `student` on sign-up; a teacher request creates a pending `TeacherProfile` + verification request. (`lib/store.ts createProfileForSignup` was granting role `teacher`, which `firestore.rules` would have rejected.)
- **Overlap policy:** overlaps are now publication-blocking in the store as well as the UI (the store previously only logged them). No override exists.
- **Rules gaps closed:** added `routine_locks` (admin-only), `lost_found/claims`, `audit_log` self-action writes, required `scopeKey` on routines, admin read of drafts/archived routines.
- **Teacher contact privacy:** phone/email/officeHours are now written only to `teachers/{id}/contact/default` in cloud mode and stripped from `teachers` doc reads; directory detail loads contact via `getTeacherContact()` under the rules. Teacher self-edit now works for permitted fields (previously admin-only in the store).
- **Teacher listing queries:** public listing queries `verificationStatus == 'approved'` (matching the rules); admin listing passes `includeUnverified`; own-profile lookup uses `getTeacherByUserId` (owner-readable even when pending).
- **Timetable timezone:** `components/Timetable.tsx` now uses the campus timezone.
- **`.gitignore`:** test tmp dirs (`.tmp-*-test/`) excluded.

## Tests & commands actually run (all in ~/workspace/metamuse)
| Command | Result |
|---|---|
| `node scripts/generate-sample.mjs` | Wrote sample (6 data rows) |
| `node scripts/test-excel.mjs` | PASS (6 rows, 6 valid, 0 duplicates/conflicts) |
| `npm test` (`node --test "tests/*.test.mjs"`) | **71 tests, 70 pass, 0 fail, 1 skipped** (excel 27, rooms 9, lostfound 8, roles 15, rules static 11, emulator 1 skipped) |
| `npx tsc --noEmit` | Clean, exit 0 |
| `npm run build` | Pass, 21 routes (new: `/admin/rooms`, `/lost-found`, `/student/free-rooms`, `/teachers`) |
| `npm run lint` | **Could not run** — the repo has no ESLint config and `next lint` prompts interactively for setup. Static checking is covered by `tsc --noEmit` (clean). |
| Emulator rules suite (`tests/rules.test.mjs` layer B) | **Skipped — could not run here**: no Java in the VM, `firebase-tools` download timed out, `@firebase/rules-unit-testing@6` needs Firebase 13 peer while the app pins Firebase 10. Static rules tests (layer A) ran: 11/11 pass. |

## What still needs configuration (institutional decisions + deployment)
- First admin identity (`config/admin_allowlist`) — see `docs/FIRST_ADMIN.md`.
- Teacher contact visibility, holidays, operating hours, week start, campus timezone — Admin → Settings (defaults: `students`, none, 08:00–18:00, Saturday, `Asia/Dhaka`).
- Lost-and-found photo storage — data URLs today; wire Firebase Storage for larger photos.
- Conflict-override policy — none exists by design; if wanted, it must be admin-only + reason + audit.
- **Run the emulator rules suite before publishing `firestore.rules` to the live project** (see above for how).
- Deploy: see `docs/DEPLOYMENT.md` (Vercel + the six Firebase env vars). Do not deploy as part of this task.

## Honest limitations
- **Not claimed production-ready:** production data is Firestore-backed when configured, but the rules have only been validated by static tests in this environment — the emulator suite must run before the rules are trusted live. No live Firebase test was run (forbidden by the task); the transactional publish, rollback compensation and migration script are untested against a live project.
- Multi-scope publishes are atomic per scope, not all-or-nothing across scopes.
- Lost-and-found photos are data URLs (≤5 MB, ~700 KB cap in Firebase mode — Firestore's 1 MiB document limit).
- `npm run lint` has no config (see above).
- No live browser click-through was possible from this environment; pages are type-checked and logic-covered by tests, but a real browser pass is still untested.
