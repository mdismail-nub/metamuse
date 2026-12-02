// Migrate a local-demo browser export (see docs/MIGRATION.md) into Firestore.
//
// Usage:
//   METAMUSE_ADMIN_EMAIL=admin@example.com METAMUSE_ADMIN_PASSWORD='...' \
//     node scripts/migrate-local-to-firestore.mjs --file ./metamuse-export-2026-12-02.json [--apply]
//
// DRY-RUN BY DEFAULT: without --apply nothing is written — the script only
// validates the export and prints what WOULD be written.
// Credentials come from env vars (METAMUSE_ADMIN_EMAIL /
// METAMUSE_ADMIN_PASSWORD) or --email / --password flags (env wins). They
// are never hardcoded, never written to a file, and never printed.
// Auth is an admin account sign-in via the Firebase CLIENT SDK — there is
// no service-account key in this flow. Do NOT run this against a project
// you do not intend to write to, and review the dry-run output first.
//
// Exit codes: 0 ok, 1 failed, 2 usage error.
import { readFileSync } from 'node:fs';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import {
  getFirestore, collection, doc, setDoc, getDoc, addDoc, writeBatch,
} from 'firebase/firestore';

// ---------- args / env ----------
const args = process.argv.slice(2);
function flag(name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}
const file = flag('--file');
const apply = args.includes('--apply');
const allowAdminRoles = args.includes('--allow-admin-roles');
const expectedProject = flag('--project');
const email = process.env.METAMUSE_ADMIN_EMAIL || flag('--email');
const password = process.env.METAMUSE_ADMIN_PASSWORD || flag('--password');

if (!file) {
  console.error('Usage: node scripts/migrate-local-to-firestore.mjs --file <export.json> [--apply] [--allow-admin-roles] [--project <id>]');
  console.error('Credentials via METAMUSE_ADMIN_EMAIL / METAMUSE_ADMIN_PASSWORD env vars (or --email / --password).');
  process.exit(2);
}
if (apply && (!email || !password)) {
  console.error('ERROR: --apply requires admin credentials (METAMUSE_ADMIN_EMAIL / METAMUSE_ADMIN_PASSWORD).');
  process.exit(2);
}

// ---------- firebase config (same source as scripts/test-firebase.mjs) ----------
const env = {};
try {
  for (const line of readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n')) {
    const m = line.match(/^([^#=]+)=(.+)$/);
    if (m) env[m[1].trim()] = m[2].trim();
  }
} catch {
  console.error('ERROR: could not read .env.local — Firebase web-app config is required.');
  process.exit(2);
}
const app = initializeApp({
  apiKey: env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.NEXT_PUBLIC_FIREBASE_APP_ID,
});
if (expectedProject && env.NEXT_PUBLIC_FIREBASE_PROJECT_ID !== expectedProject) {
  console.error(`ERROR: configured project is "${env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}", expected "${expectedProject}". Refusing to continue.`);
  process.exit(2);
}
const db = getFirestore(app);
const auth = getAuth(app);

// ---------- helpers ----------
const normalizeKey = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const scopeKeyFor = (dept, sem, sec) => [normalizeKey(dept), normalizeKey(String(sem ?? '')), normalizeKey(sec)].join('|');
const slug = (s) => normalizeKey(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
const asArray = (v) => (Array.isArray(v) ? v : []);
const stripUndefined = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

// ---------- load + validate export ----------
let data;
try {
  data = JSON.parse(readFileSync(file, 'utf8'));
} catch (e) {
  console.error(`ERROR: could not read/parse ${file}: ${e.message}`);
  process.exit(1);
}
if (!data || typeof data !== 'object' || Array.isArray(data)) {
  console.error('ERROR: export must be a JSON object (the loadDB() DB shape).');
  process.exit(1);
}
const departments = asArray(data.departments);
const courses = asArray(data.courses);
const teachers = asArray(data.teachers);
const teacherProfiles = asArray(data.teacherProfiles);
const rooms = asArray(data.rooms);
const profiles = asArray(data.profiles);
const routines = asArray(data.routines);
const entries = asArray(data.entries);
const lostFound = asArray(data.lostFound);
const activity = asArray(data.activity);
const auditLog = asArray(data.auditLog);
const deptNameById = new Map(departments.map((d) => [d.id, d.name || d.code || '']));

const routineIds = new Set(routines.map((r) => r.id));
const orphanEntries = entries.filter((e) => !routineIds.has(e.routine_id));
const entriesByRoutine = new Map();
for (const e of entries) {
  if (!routineIds.has(e.routine_id)) continue;
  if (!entriesByRoutine.has(e.routine_id)) entriesByRoutine.set(e.routine_id, []);
  entriesByRoutine.get(e.routine_id).push(e);
}
const downgradedAdmins = profiles.filter((p) => p.role === 'admin');
const routinesMissingScope = routines.filter((r) => !r.scopeKey);

// ---------- plan ----------
console.log(`Export: ${file}`);
console.log(`Project: ${env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}`);
console.log(`Mode: ${apply ? 'APPLY (will write)' : 'DRY RUN (writes nothing)'}`);
console.log('Would write:');
console.log(`  routines:        ${routines.length}`);
console.log(`  entries:         ${entries.length - orphanEntries.length} (in routines/{id}/entries)`);
console.log(`  departments:     ${departments.length}`);
console.log(`  courses:         ${courses.length}`);
console.log(`  teachers:        ${teachers.length} bare names -> pending TeacherProfiles`);
console.log(`  teacherProfiles: ${teacherProfiles.length}`);
console.log(`  rooms:           ${rooms.length}`);
console.log(`  profiles:        ${profiles.length}`);
console.log(`  lost_found:      ${lostFound.length}`);
console.log(`  audit_log:       ${activity.length + auditLog.length} (migration.import entries)`);
console.log(`  semesters/sections in export: ${asArray(data.semesters).length}/${asArray(data.sections).length} (validated only — derived from scopeKey, not written as collections)`);
if (orphanEntries.length) console.log(`  WARNING: ${orphanEntries.length} entr(ies) reference unknown routine_id(s) and will be SKIPPED: ${[...new Set(orphanEntries.map((e) => e.routine_id))].slice(0, 5).join(', ')}`);
if (routinesMissingScope.length) console.log(`  NOTE: ${routinesMissingScope.length} routine(s) lack scopeKey — it will be recomputed from their entries.`);
if (downgradedAdmins.length && !allowAdminRoles) {
  console.log(`  WARNING: ${downgradedAdmins.length} exported profile(s) have role 'admin' and will be imported as 'student': ${downgradedAdmins.map((p) => p.email).join(', ')}`);
  console.log('           Pass --allow-admin-roles to preserve admin roles (confirm each email first).');
}
if (!apply) {
  console.log('\nDry run complete. Review the plan above, then re-run with --apply to write.');
  process.exit(0);
}

// ---------- apply ----------
let failures = 0;
const fail = (what, e) => { failures += 1; console.error(`FAIL: ${what}: ${e?.message || e}`); };

try {
  const cred = await signInWithEmailAndPassword(auth, email, password);
  console.log(`Signed in as admin uid ${cred.user.uid}.`);

  // Taxonomy (merge — idempotent).
  for (const d of departments) {
    try { await setDoc(doc(db, 'departments', String(d.id)), stripUndefined({ name: d.name, code: d.code }), { merge: true }); }
    catch (e) { fail(`department ${d.id}`, e); }
  }
  for (const c of courses) {
    try { await setDoc(doc(db, 'courses', String(c.id)), stripUndefined({ course_code: c.course_code, course_name: c.course_name, department_id: c.department_id }), { merge: true }); }
    catch (e) { fail(`course ${c.id}`, e); }
  }

  // Routines + entries. scopeKey recomputed from entries when missing.
  for (const r of routines) {
    try {
      const scopeKey = r.scopeKey || (() => {
        const first = (entriesByRoutine.get(r.id) || [])[0];
        return first ? scopeKeyFor(first.department, first.semester, first.section) : '';
      })();
      await setDoc(doc(db, 'routines', String(r.id)), stripUndefined({
        title: r.title, uploaded_file: r.uploaded_file, uploaded_by: r.uploaded_by,
        status: r.status, version: r.version, created_at: r.created_at,
        entry_count: r.entry_count, scopeKey: scopeKey || undefined,
        publishedBy: r.publishedBy, publishedAt: r.publishedAt, sheetNames: r.sheetNames,
      }), { merge: true });
      const rows = entriesByRoutine.get(r.id) || [];
      for (let i = 0; i < rows.length; i += 450) {
        const batch = writeBatch(db);
        for (const e of rows.slice(i, i + 450)) {
          batch.set(doc(db, 'routines', String(r.id), 'entries', String(e.id)), stripUndefined({
            department: e.department, semester: String(e.semester), section: e.section,
            course_code: e.course_code, course_name: e.course_name, teacher: e.teacher,
            classroom: e.classroom, day: e.day, start_time: e.start_time, end_time: e.end_time,
            scopeKey: scopeKeyFor(e.department, e.semester, e.section),
            worksheet: e.worksheet, sourceRow: e.sourceRow, roomId: e.roomId,
          }));
        }
        await batch.commit();
      }
    } catch (e) { fail(`routine ${r.id}`, e); }
  }
  if (orphanEntries.length) console.log(`Skipped ${orphanEntries.length} orphan entr(ies) (unknown routine_id).`);

  // Bare teacher names from uploads -> PENDING profiles, never verified.
  for (const t of teachers) {
    try {
      const id = String(t.id || `teacher-${slug(t.full_name || '')}`);
      await setDoc(doc(db, 'teachers', id), {
        fullName: t.full_name, department: deptNameById.get(t.department_id) || '',
        designation: '', email: t.email || '', office: '', officeHours: '',
        coursesTaught: [], verificationStatus: 'pending', active: true,
        notes: 'Imported from a local export; awaiting verification. Not a verified teacher.',
      }, { merge: true });
    } catch (e) { fail(`teacher ${t.id}`, e); }
  }
  // Full teacher profiles — keep any verificationStatus already in Firestore.
  for (const p of teacherProfiles) {
    try {
      const ref = doc(db, 'teachers', String(p.id));
      const existing = await getDoc(ref);
      const keep = existing.exists() ? { verificationStatus: existing.data().verificationStatus } : {};
      await setDoc(ref, stripUndefined({ ...p, id: undefined, ...keep }), { merge: true });
    } catch (e) { fail(`teacherProfile ${p.id}`, e); }
  }

  for (const room of rooms) {
    try { await setDoc(doc(db, 'rooms', String(room.id)), stripUndefined({ name: room.name, building: room.building, type: room.type, capacity: room.capacity, active: room.active !== false, listed: room.listed !== false }), { merge: true }); }
    catch (e) { fail(`room ${room.id}`, e); }
  }

  // Profiles — admin roles downgraded unless explicitly allowed.
  for (const p of profiles) {
    try {
      const role = p.role === 'admin' && !allowAdminRoles ? 'student' : (p.role === 'teacher' ? 'teacher' : 'student');
      if (role !== p.role) console.log(`Downgraded exported admin ${p.email} to 'student'.`);
      await setDoc(doc(db, 'profiles', String(p.id)), stripUndefined({
        full_name: p.full_name, email: p.email, role,
        department_id: p.department_id, semester_number: p.semester_number, section_name: p.section_name,
      }), { merge: true });
      if (role === 'teacher') {
        await setDoc(doc(db, 'teacher_verifications', String(p.id)), {
          userId: String(p.id), status: 'pending', requestedAt: new Date().toISOString(), requestedBy: cred.user.uid,
        }, { merge: true });
      }
    } catch (e) { fail(`profile ${p.id}`, e); }
  }

  for (const post of lostFound) {
    try { await setDoc(doc(db, 'lost_found', String(post.id)), stripUndefined({ ...post, id: undefined }), { merge: true }); }
    catch (e) { fail(`lost_found ${post.id}`, e); }
  }

  // Activity + audit trail preserved as migration entries (never dropped).
  for (const a of [...activity.map((x) => ({ action: 'migration.import.activity', text: x.text, at: x.at })), ...auditLog]) {
    try {
      await addDoc(collection(db, 'audit_log'), stripUndefined({
        actorUid: cred.user.uid, action: a.action || 'migration.import',
        targetType: a.targetType || 'migration', targetId: a.targetId || '',
        reason: 'Imported from local browser export', details: { text: a.text, originalAt: a.at || a.createdAt },
        createdAt: new Date().toISOString(),
      }));
    } catch (e) { fail('audit_log entry', e); }
  }

  await signOut(auth);
  console.log(failures === 0 ? '\nMigration complete.' : `\nMigration finished with ${failures} failure(s) — see FAIL lines above. Re-running is safe (upserts).`);
  process.exit(failures === 0 ? 0 : 1);
} catch (e) {
  console.error(`ERROR: migration failed: ${e?.message || e}`);
  try { await signOut(auth); } catch { /* ignore */ }
  process.exit(1);
}
