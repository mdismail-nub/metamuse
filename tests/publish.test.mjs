// Publish safety tests — node:test + node:assert, no network, no Firebase.
// Loads the real lib/store.ts the same way tests/rooms.test.mjs does:
// compile lib/store.ts + lib/types.ts + lib/firebase.ts + lib/settings.ts +
// lib/excel.ts with the project's TypeScript to .tmp-publish-test/ and
// import the JS.
//
// What is covered here:
//   - publishRoutine() in local-demo mode (getDb() is null in node --test
//     because no NEXT_PUBLIC_FIREBASE_* env vars are set — verified by a
//     probe: isFirebaseConfigured false, getDb() null, mode 'local-demo').
//   - A failed publish (invalid / duplicate / conflicting / empty rows)
//     throws BEFORE any write and leaves the previous published routine
//     untouched — the upload page relies on this to never report a false
//     success (see app/admin/upload/page.tsx publish()).
//   - A successful publish archives (never deletes) the previous published
//     routine for the same scope and increments the per-scope version.
//   - Publishing a different scope leaves other scopes untouched.
//
// The cloud (transactional) path is NOT exercised here — it needs the
// Firestore emulator + authenticated contexts. The validation +
// local-demo swap logic is shared, and the cloud path re-validates with
// the same validators before opening any transaction.
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = path.join(root, '.tmp-publish-test');
fs.rmSync(outDir, { recursive: true, force: true });
execSync(
  `npx tsc lib/store.ts lib/types.ts lib/firebase.ts lib/settings.ts lib/excel.ts --outDir ${outDir} --module commonjs --target es2020 --esModuleInterop --skipLibCheck --moduleResolution node`,
  { cwd: root, stdio: 'inherit' },
);
const store = await import(path.join(outDir, 'store.js'));
const firebaseMod = await import(path.join(outDir, 'firebase.js'));
const { publishRoutine, emptyDB } = store;
const { getDb, isFirebaseConfigured } = firebaseMod;

test('precondition: node --test runs publishRoutine in local-demo mode', () => {
  assert.equal(isFirebaseConfigured, false, 'no Firebase env vars in node --test');
  assert.equal(getDb(), null, 'getDb() is null without Firebase config');
  assert.equal(store.getDataMode(), 'local-demo');
});

function freshDB() {
  return JSON.parse(JSON.stringify(emptyDB));
}
function row(over = {}) {
  return {
    department: 'CSE', semester: 3, section: 'A',
    course_code: 'CSE301', course_name: 'Database Management Systems',
    teacher: 'Dr. Ayesha Rahman', classroom: 'Room 301',
    day: 'Saturday', start_time: '09:00', end_time: '10:30',
    worksheet: 'Routine', sourceRow: 2, ...over,
  };
}
function validRows() {
  return [
    row(),
    row({ course_code: 'CSE303', course_name: 'Data Structures', teacher: 'Prof. Tanvir Hasan', start_time: '10:45', end_time: '12:15', sourceRow: 3 }),
  ];
}
function seedPublished(db, over = {}) {
  const routine = {
    id: 'r-old', title: 'Old routine', uploaded_file: 'old.xlsx', uploaded_by: 'admin@uni.edu',
    status: 'published', version: 1, created_at: '2026-12-01T00:00:00.000Z', entry_count: 1,
    scopeKey: 'cse|3|a', publishedBy: 'admin@uni.edu', publishedAt: '2026-12-01T00:00:00.000Z',
    ...over,
  };
  db.routines.push(routine);
  db.entries.push({ ...row(), id: 'e-old', routine_id: 'r-old' });
  return routine;
}

test('invalid rows throw before any write and the db is unchanged', async () => {
  const db = freshDB();
  seedPublished(db);
  const before = JSON.stringify(db);
  await assert.rejects(
    publishRoutine(db, 'Routine', 'new.xlsx', 'admin@uni.edu', [
      row(),
      row({ course_code: 'CSE303', course_name: 'Data Structures', teacher: '', start_time: '10:45', end_time: '12:15', sourceRow: 3 }),
    ]),
    /invalid row/i,
  );
  assert.equal(JSON.stringify(db), before, 'failed publish must not mutate the db');
  assert.equal(db.routines.filter(r => r.status === 'published').length, 1);
  assert.equal(db.routines.find(r => r.id === 'r-old')?.status, 'published');
});

test('duplicate rows throw and the db is unchanged', async () => {
  const db = freshDB();
  seedPublished(db);
  const before = JSON.stringify(db);
  await assert.rejects(
    publishRoutine(db, 'Routine', 'new.xlsx', 'admin@uni.edu', [row(), row({ sourceRow: 3 })]),
    /duplicate/i,
  );
  assert.equal(JSON.stringify(db), before, 'failed publish must not mutate the db');
  assert.equal(db.routines.find(r => r.id === 'r-old')?.status, 'published');
});

test('conflicting rows throw and the db is unchanged', async () => {
  const db = freshDB();
  seedPublished(db);
  const before = JSON.stringify(db);
  // Same section, overlapping times (09:00-10:30 vs 10:00-11:00), different
  // course/room/teacher — a pure section double-booking.
  await assert.rejects(
    publishRoutine(db, 'Routine', 'new.xlsx', 'admin@uni.edu', [
      row(),
      row({ course_code: 'CSE303', course_name: 'Data Structures', teacher: 'Prof. Tanvir Hasan', classroom: 'Room 302', start_time: '10:00', end_time: '11:00', sourceRow: 3 }),
    ]),
    /conflict/i,
  );
  assert.equal(JSON.stringify(db), before, 'failed publish must not mutate the db');
  assert.equal(db.routines.find(r => r.id === 'r-old')?.status, 'published');
});

test('empty rows throw and the db is unchanged', async () => {
  const db = freshDB();
  seedPublished(db);
  const before = JSON.stringify(db);
  await assert.rejects(publishRoutine(db, 'Routine', 'new.xlsx', 'admin@uni.edu', []), /no rows/i);
  assert.equal(JSON.stringify(db), before, 'failed publish must not mutate the db');
});

test('valid publish archives the previous routine for the same scope and increments the version', async () => {
  const db = freshDB();
  const old = seedPublished(db);
  const out = await publishRoutine(db, 'Routine', 'new.xlsx', 'admin@uni.edu', validRows());
  assert.equal(out, db, 'publishRoutine resolves with the db');
  // The old routine is archived, NOT deleted.
  const archived = db.routines.find(r => r.id === 'r-old');
  assert.ok(archived, 'previous routine still exists');
  assert.equal(archived.status, 'archived');
  assert.equal(archived.version, 1, 'archived routine keeps its version');
  // Exactly one published routine for the scope, version 2.
  const published = db.routines.filter(r => (r.scopeKey ?? '') === 'cse|3|a' && r.status === 'published');
  assert.equal(published.length, 1);
  assert.equal(published[0].version, 2, 'per-scope version increments');
  assert.equal(published[0].title, 'Routine');
  assert.equal(published[0].entry_count, 2);
  assert.notEqual(published[0].id, old.id);
  // Entries: old entry kept (under the archived routine) + 2 new entries.
  assert.equal(db.entries.filter(e => e.routine_id === 'r-old').length, 1);
  assert.equal(db.entries.filter(e => e.routine_id === published[0].id).length, 2);
  // Taxonomy was created from the rows.
  assert.ok(db.departments.some(d => d.name === 'CSE'));
  assert.ok(db.sections.some(s => s.section_name === 'A'));
});

test('publishing a different scope leaves the existing published routine untouched', async () => {
  const db = freshDB();
  seedPublished(db);
  await publishRoutine(db, 'Routine', 'new.xlsx', 'admin@uni.edu', [
    row({ department: 'EEE', semester: 2, course_code: 'EEE201', course_name: 'Circuit Theory', teacher: 'Eng. Rahim Uddin', classroom: 'Room 104', day: 'Monday' }),
  ]);
  const cse = db.routines.find(r => r.id === 'r-old');
  assert.equal(cse?.status, 'published', 'other scope still published');
  assert.equal(cse?.version, 1);
  const eee = db.routines.filter(r => (r.scopeKey ?? '') === 'eee|2|a' && r.status === 'published');
  assert.equal(eee.length, 1);
  assert.equal(eee[0].version, 1, 'first publish for a new scope starts at version 1');
});

test('first publish for a scope creates version 1', async () => {
  const db = freshDB();
  await publishRoutine(db, 'Routine', 'new.xlsx', 'admin@uni.edu', validRows());
  const published = db.routines.filter(r => r.status === 'published');
  assert.equal(published.length, 1);
  assert.equal(published[0].version, 1);
  assert.equal(db.entries.length, 2);
});
