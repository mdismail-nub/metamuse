# MetaMuse — Deployment Guide

## Hosting target
Vercel (Next.js 14). The repo is `mdismail-nub/metamuse` (branch `main`, auto-deploys on push).

## 1. Firebase project (one-time)
1. Create a project at https://console.firebase.google.com (Spark/free plan is enough for an MVP).
2. Authentication → Sign-in method → enable **Email/Password**.
3. Firestore Database → create database in **production mode**.
4. Project settings → Your apps → Web app (`</>`) → register "MetaMuse Web", copy the config.
5. Deploy rules + indexes (from the repo root, with the Firebase CLI logged in as the project owner):
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes
   ```
   Or paste `firestore.rules` into the Firestore Rules tab and publish, and create the indexes from `firestore.indexes.json` (the console will also offer to create missing indexes when a query needs one — approve those).
6. Bootstrap the first admin — see `docs/FIRST_ADMIN.md`. Do this **before** opening sign-up to anyone else.

## 2. Environment variables (Vercel → Project → Settings → Environment Variables)
All six, for Production (and Preview if you want previews to work):
- `NEXT_PUBLIC_FIREBASE_API_KEY`
- `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`
- `NEXT_PUBLIC_FIREBASE_PROJECT_ID`
- `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`
- `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
- `NEXT_PUBLIC_FIREBASE_APP_ID`

Values come from Firebase console → Project settings → Your apps. They are public client configuration, not secrets — but never commit them (`.env.local` is gitignored) and never paste service-account keys anywhere in this project.

## 3. Vercel project
Import `mdismail-nub/metamuse` in Vercel. Defaults are fine (framework Next.js, build `next build`). After the first deploy, verify: homepage loads, login works, and the app shows Firebase mode (no "Local demo mode" banner).

## 4. After deploying — smoke check
1. Sign up as the allowlisted first admin; confirm Admin pages load.
2. Admin → Excel Upload → upload `public/sample-routine.xlsx` → publish.
3. Student view (CSE / Semester 3 / Section A) shows the timetable; Free Room Finder lists rooms; Teachers directory is empty until a teacher is verified.
4. Check Firestore: `routines` has one published routine per scope, `routine_locks` has one lock doc per scope, `audit_log` has the publish entry.

## 5. Rollback
- **Routine rollback:** Admin → Routine Management → pick a previous archived version → Rollback (re-publishes it as a new version; the current one is archived).
- **Bad deploy:** Vercel → Deployments → pick the previous production deployment → Promote to Production.
- **Rules rollback:** Firestore console → Rules → restore a previous published version (the console keeps history).

## 6. What still needs institutional decisions (not code)
- **First admin identity** — who owns the project and whose email goes in `config/admin_allowlist`.
- **Teacher contact visibility** — `public` | `students` | `hidden` (default `students`) in Admin → Settings.
- **Holidays** — dates with no classes, in Admin → Settings.
- **Operating hours** — default 08:00–18:00, in Admin → Settings.
- **Week start / campus timezone** — default Saturday start, `Asia/Dhaka`.
- **Lost-and-found photos** — data URLs today (≤5 MB, ~700 KB cap in Firebase mode). For larger photos, wire up Firebase Storage + `storage.rules` and replace the data-URL step in `lib/lostfound.ts`.
- **Conflict-override policy** — there is intentionally no override today; duplicates/overlaps block publication. If the institution wants an override, it must be admin-only, require a reason, and write an audit entry.

## 7. Rules / indexes must be validated before publishing
The static rules tests run in `npm test`, but the live rules behaviour is only proven by the emulator suite in `tests/rules.test.mjs`. Run it (Java + firebase-tools + `@firebase/rules-unit-testing` — see that file's header) before publishing new rules to the live project. Never run `scripts/test-firebase.mjs` against production.
