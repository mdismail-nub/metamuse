# MetaMuse — Smart University Routine Management Platform

Upload one Excel routine workbook; students immediately see their correct class schedule by department, semester and section.

## Stack
Next.js 14 (App Router) · TypeScript · Tailwind CSS · lucide-react · SheetJS (`xlsx`) · Firebase (Firestore + Auth) — optional locally.

## Quick start
```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build
npm start
```

No database is required to run locally: without Firebase credentials the app persists routines, departments, teachers and users in the browser (localStorage). It starts **empty** — no hardcoded routines. Routines only appear after an administrator uploads an Excel file (or adds data via the management pages).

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

## Firebase setup (no SQL needed)
1. Create a project at https://console.firebase.google.com.
2. **Build → Authentication → Sign-in method**: enable **Email/Password**.
3. **Build → Firestore Database**: create a database (start in **production mode**).
4. **Project settings → Your apps → Web app** (`</>`): register the app and copy its config values into `.env.local`.
5. Deploy the security rules (install the Firebase CLI once: `npm install -g firebase-tools`, then `firebase login` and `firebase deploy --only firestore:rules`), or paste `firestore.rules` into the Firestore **Rules** tab in the console and publish.
6. Restart the dev server / redeploy. The login page then uses Firebase Auth (sign-in + sign-up); publishing also syncs routines to the `routines` collection and its `entries` subcollections, so students on other devices see them.

## Excel format guide
Download the sample template from **Admin → Excel Upload** (or run `npm run generate:sample` → `public/sample-routine.xlsx`).

**Flat-row layout (recommended)** — one class per row:
| Department | Semester | Section | Course Code | Course Title | Faculty | Room No | Day | Time |
|---|---|---|---|---|---|---|---|---|
| CSE | 3 | A | CSE301 | Database Management Systems | Dr. Ayesha Rahman | Room 301 | Saturday | 09:00-10:30 |

**Grid layout (also supported)** — columns are days, the first column is the time range, cells contain e.g. `CSE101 - DBMS - Dr. X - Room 301`.

The parser handles: multiple worksheets, header detection (first 10 rows), column synonyms (`Code`, `Course Title`, `Faculty`, `Room No`, `Time Slot`…), merged cells, blank-cell continuation (department/section/day carried down), and times as `9:00-10:30`, `09:00 AM - 10:30 AM`, `9.00-10.30`, or Excel serial times. Rows that cannot be parsed are shown as errors — never silently dropped. Duplicates, overlapping classes, double-booked teachers and rooms are flagged before publishing.

## Test the Excel workflow
```bash
npm run generate:sample   # creates public/sample-routine.xlsx
npm run test:excel        # parses it through lib/excel.ts and asserts 6 valid rows
```
Then in the app: sign in as **Admin** → Excel Upload → upload `public/sample-routine.xlsx` → review the preview → Publish → open **Student → My Routine** and filter CSE / Semester 3 / Section A.

## Project structure
```
app/            Pages: / (landing), /login, /about, /dashboard,
                /admin (overview, upload, routines, departments, teachers, users, settings),
                /student (overview, routine), /teacher, /profile
components/     ui.tsx (shadcn-style primitives), Shell.tsx (sidebar layout), Timetable.tsx
lib/            types.ts, excel.ts (parser/validation), store.ts (localStorage + Firestore sync),
                firebase.ts, auth.tsx (role context), utils.ts
scripts/        generate-sample.mjs, test-excel.mjs
firestore.rules (Firestore security rules), firebase.json
public/sample-routine.xlsx
```

## Deploy to Vercel
1. Push to GitHub: `git init && git add . && git commit -m "MetaMuse MVP" && git remote add origin <repo> && git push -u origin main`
2. Import the repo in Vercel, set the `NEXT_PUBLIC_FIREBASE_*` env vars, deploy. No extra build config is needed.

## Limitations (MVP)
- Local mode stores data per-browser (localStorage); use Firebase for shared, multi-user data.
- Firebase Auth roles are read from the local profile on sign-in; the Firestore rules allow any signed-in user to write — restrict publishing to admins (e.g. an admin allow-list or custom claim) before opening the app to untrusted users.
- Grid-layout cells without a recognisable course code are reported as unparseable rows.
