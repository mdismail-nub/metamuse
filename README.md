# MetaMuse — Smart University Routine Management Platform

Upload one Excel routine workbook; students immediately see their correct class schedule by department, semester and section. Teachers get a verified directory, students get a free-room finder and a lost-and-found board.

## Stack
Next.js 14 (App Router) · TypeScript · Tailwind CSS · lucide-react · SheetJS (`xlsx`) · Firebase (Firestore + Auth).

## Quick start
```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build
npm start
```

## Data modes — read this first
- **Firebase mode** (production): when the six `NEXT_PUBLIC_FIREBASE_*` variables are set, all production data lives in Firestore. The app shows a banner if the cloud is unreachable, and cloud writes that fail are reported as errors — they are never silently treated as saved. LocalStorage is only a read cache in this mode.
- **Local demo mode**: without Firebase credentials the app stores everything in the browser (localStorage) and the UI is labelled **"Local demo mode — data stays in this browser"**. It starts **empty** — no hardcoded routines. Demo mode is for trying the app on one machine only; it is not shared university data and must not be presented as production.

## Roles & authorization
Roles are `admin`, `teacher`, `student`. The trusted role is the `profiles/{uid}` Firestore document, read fresh from Firebase Auth + Firestore on sign-in and re-fetched before privileged actions — **never localStorage, and never a role the client claims**. Enforcement lives in `firestore.rules` (deny-by-default) and is mirrored by `lib/permissions.ts` for the UI.

- **New sign-ups get the least-privileged role (`student`).** Public sign-up can never create an admin or a verified teacher.
- **Teacher sign-up** creates a teacher profile + verification request with `verificationStatus: 'pending'`. The account stays a student until an admin approves it (approve / reject / suspend / re-verify in Admin → Teachers, with an audit record).
- **First admin:** see `docs/FIRST_ADMIN.md`. The project owner seeds `config/admin_allowlist` in the Firebase console with their email; only a listed email may create a profile with role `admin`. There are no privileged credentials in code or environment variables.
- **Teacher contact privacy:** phone / email / office hours live only in `teachers/{id}/contact/default`, gated by the `config/settings.teacherContactVisibility` setting (`public` | `students` | `hidden`, default `students`). The app also strips contact fields client-side via `filterTeacherContact()`.

## Environment variables
Copy `.env.example` to `.env.local`:
```bash
cp .env.example .env.local
```
| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Firebase web-app API key |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | e.g. `your-project.firebaseapp.com` |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Firebase project ID |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | Storage bucket |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Sender ID |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Web-app ID |

All six are required for Firebase mode; if any is missing the app runs in local demo mode and says so. Never commit `.env.local` or any service-account key.

## Firebase setup (no SQL needed)
1. Create a project at https://console.firebase.google.com.
2. **Build → Authentication → Sign-in method**: enable **Email/Password**.
3. **Build → Firestore Database**: create a database (start in **production mode**).
4. **Project settings → Your apps → Web app** (`</>`): register the app and copy its config values into `.env.local` (and into Vercel, when deploying).
5. Deploy the security rules **and indexes**: `firebase deploy --only firestore:rules,firestore:indexes` (or paste `firestore.rules` into the Firestore **Rules** tab and publish; indexes are in `firestore.indexes.json`).
6. Bootstrap the first admin per `docs/FIRST_ADMIN.md`.
7. Restart the dev server / redeploy.

## Data model
See `docs/DATA_MODEL.md`. Collections: `profiles`, `departments`, `semesters`, `sections`, `courses`, `rooms`, `teachers` (+ `contact` subcollection), `teacher_verifications`, `routines` (+ `entries` subcollection), `routine_locks`, `lost_found` (+ `reports`, `claims`), `audit_log`, `config` (`settings`, `admin_allowlist`).

**Routines:** one active published routine per scope (`scopeKey = department|semester|section`, normalized). Publishing runs in a Firestore transaction on `routine_locks/{scopeKey}`: it archives the current published version, creates the new version, and writes entries. If entry writes fail, the new version is marked `draft` and the previous published routine is re-activated. Prior versions are kept for rollback (Admin → Routine Management). Every publish / unpublish / archive / rollback / verification decision / moderation action / role change is written to the append-only `audit_log`.

**Migration:** existing browser data is never discarded silently. Admin → Settings → **Export local DB** downloads the local database as JSON; `docs/MIGRATION.md` explains importing it into Firestore (`scripts/migrate-local-to-firestore.mjs`, dry-run by default).

## Excel format guide
Download the sample template from **Admin → Excel Upload** (or run `npm run generate:sample` → `public/sample-routine.xlsx`).

**Flat-row layout (recommended)** — one class per row:
| Department | Semester | Section | Course Code | Course Title | Faculty | Room No | Day | Time |
|---|---|---|---|---|---|---|---|---|
| CSE | 3 | A | CSE301 | Database Management Systems | Dr. Ayesha Rahman | Room 301 | Saturday | 09:00-10:30 |

**Grid layout (also supported)** — columns are days, the first column is the time range, cells contain e.g. `CSE101 - DBMS - Dr. X - Room 301`. Grid sheets without department/semester/section require explicit admin defaults before publishing.

**Limits:** max 10 MB, max 20,000 rows, max 20 sheets. The parser validates actual workbook contents, not just the file extension. It handles multiple worksheets (the admin picks which sheets to include — the staged import is exactly those sheets), header detection (first 10 rows), column synonyms, merged cells, blank-cell continuation (department/semester/section/day carried down), and times as `9:00-10:30`, `09:00 AM - 10:30 AM`, `9.00-10.30`, or Excel serial times. Times without a meridiem on an hour-only value are reported ambiguous, never guessed; invalid times, reversed intervals and midnight-crossing intervals are errors. Rows that cannot be parsed are shown as errors — never silently dropped. **Duplicates and overlaps (same section, same teacher across sections/departments, same room across departments) are publication-blocking**; intervals are half-open, so a class ending at 10:30 and another starting at 10:30 do not overlap. Validation is recalculated after every preview edit and again in the data layer immediately before publication. There is no conflict override.

Teacher names from an upload are matched against existing teachers (exact / ambiguous / none); ambiguous or unmatched names go through an admin review step and are never auto-created as verified teachers.

## Features
- **Students:** profile-bound schedule (department/semester/section from the trusted profile, with an onboarding prompt when placement is missing), "Your schedule" vs "Browsing" labels, week/day timetable in the campus timezone (default Saturday–Friday, Asia/Dhaka), print, free-room finder (published routine + admin room inventory, half-open intervals, "as of" time + schedule version shown, never reserves a room), teacher directory (verified teachers only), lost-and-found board (own posts only, report/claim paths, no public phone numbers).
- **Teachers:** own schedule by stable teacher ID, verification request flow, own directory fields editable (identity/verification changes need admin approval).
- **Admins:** Excel upload/publish/rollback, departments, rooms, teachers + verification queue, users, settings (campus settings, contact-visibility policy), lost-and-found moderation, audit log.

## Tests
```bash
npm run generate:sample   # creates public/sample-routine.xlsx
npm run test:excel        # parses it through lib/excel.ts and asserts 6 valid rows
npm test                  # node --test, all suites: excel, rooms, roles, rules (static), lost-found
npm run lint              # NOTE: no ESLint config exists in this repo; `next lint` prompts interactively. Static checking is `npx tsc --noEmit`.
npm run build
```
Tests are isolated from production Firebase: they use pure functions and localStorage stubs. The Firestore **emulator** rules suite in `tests/rules.test.mjs` is skipped without an emulator — run it with Java + firebase-tools + `@firebase/rules-unit-testing` (see the header of that file; the package needs Firebase 13 peer, the app pins Firebase 10, so install with `--legacy-peer-deps` or upgrade Firebase first). **Never run `scripts/test-firebase.mjs` against the production project** — it is a live smoke test kept for reference only.

## Project structure
```
app/            Pages: / (landing), /login, /about, /dashboard,
                /admin (overview, upload, routines, departments, teachers, rooms, users, settings),
                /student (overview, routine, free-rooms), /teacher, /teachers (directory),
                /lost-found, /profile
components/     ui.tsx (shadcn-style primitives), Shell.tsx (sidebar layout), Timetable.tsx
lib/            types.ts, excel.ts (parser/validation), store.ts (Firestore-first data layer),
                firebase.ts, auth.tsx (trusted roles), permissions.ts, settings.ts (campus settings),
                rooms.ts (availability), lostfound.ts, adminBootstrap.ts, utils.ts
scripts/        generate-sample.mjs, test-excel.mjs, test-firebase.mjs (live only — see above),
                migrate-local-to-firestore.mjs
docs/           DATA_MODEL.md, FIRST_ADMIN.md, MIGRATION.md, DEPLOYMENT.md, COMPLETION_REPORT.md
firestore.rules, firestore.indexes.json, firebase.json
public/sample-routine.xlsx
```

## Deploy to Vercel
See `docs/DEPLOYMENT.md`. In short: push to GitHub, import the repo in Vercel, set the six `NEXT_PUBLIC_FIREBASE_*` env vars, deploy. No extra build config is needed. Do not deploy to production or alter the live Firebase project as part of development work.

## Honest limitations
- **Not production-ready as shipped until the institution configures it:** first admin identity, teacher contact-visibility policy, holidays, operating hours, week start and campus timezone are institutional decisions (see `docs/DEPLOYMENT.md`).
- The Firestore rules have been validated by static tests only in this environment — the emulator suite must run before the rules are published (no Java / firebase-tools here).
- Lost-and-found photos are stored as validated data URLs on the post (≤5 MB, magic-byte checked, capped at ~700 KB in Firebase mode because a Firestore document cannot exceed 1 MiB). Wire up Firebase Storage for larger photos.
- Multi-scope publishes are atomic per scope, not all-or-nothing across scopes.
- Local demo mode stores data per-browser (localStorage); use Firebase for shared, multi-user data.
- Grid-layout cells without a recognisable course code are reported as unparseable rows.
