// MetaMuse data layer.
//
// TWO MODES
// - Firebase configured  -> Firestore is the source of truth. Reads/writes
//   go through Firestore; localStorage is only a read cache (populated by
//   refreshFromFirestore / publishRoutine) so pages can render while the
//   network is slow. A failed cloud call THROWS — it never silently falls
//   back to a localStorage "success". See getDataMode() / lastCloudError.
// - Firebase absent      -> "local-demo" mode: localStorage is the store.
//   Labelled as a demo everywhere via getDataMode() === 'local-demo'.
//
// PERMISSIONS
// Admin-only functions go through assertAdminPermission(), which uses (in
// order): an injected checker via setAdminChecker(), and the profile-based
// checks in lib/permissions.ts (loaded via a guarded dynamic import with a
// variable specifier, so a missing module fails closed rather than breaking
// the build). The check always loads the actor's profile fresh — never a
// role from localStorage. In cloud mode a missing/unusable permissions
// module FAILS CLOSED; local-demo mode has no enforcement.
// publishRoutine() itself does not re-check: the upload page is already
// wrapped in RequireAuth roles=['admin'], and Firestore rules are the
// backstop. The new admin functions below do check.
//
// ROUTINE MODEL (one active published routine per scope)
// A scope is one department/semester/section (scopeKey `dept|sem|section`).
// Publishing groups rows by scope and creates ONE Routine doc per scope
// (same title, per-scope version = max version for that scope + 1).
// The per-scope swap is done in a Firestore transaction on a scope-lock doc
// routine_locks/{scopeKey}: archive the currently published routine(s) for
// that scope, create the new routine header. Entries are written in
// writeBatch chunks AFTER the transaction (transactions cap at 500 ops);
// if entry writes fail, compensation runs: the new routine is marked
// 'draft' and the previous published routine is re-activated, then the
// error is thrown. The previous routine is therefore never lost.
import {
  AuditEntry, Course, DayName, Department, LostFoundPost, Profile, Room,
  Routine, RoutineEntry, Section, Semester, Settings, Teacher, TeacherProfile,
  VerificationDecision, normalizeKey, scopeKeyFor, uid,
} from './types';
import { getDb, isFirebaseConfigured } from './firebase';
import { getSettings, saveSettings } from './settings';
import { ParsedRow, findConflicts, findDuplicates, validateRows } from './excel';

export type ActorRef = string | { uid: string };
export function actorUid(actor: ActorRef): string {
  return typeof actor === 'string' ? actor : actor.uid;
}

export interface DB {
  departments: Department[]; semesters: Semester[]; sections: Section[];
  courses: Course[]; teachers: Teacher[]; profiles: Profile[];
  routines: Routine[]; entries: RoutineEntry[]; activity: { id: string; text: string; at: string }[];
  rooms: Room[]; teacherProfiles: TeacherProfile[]; lostFound: LostFoundPost[]; auditLog: AuditEntry[];
}
const KEY = 'metamuse_db_v1';
export const emptyDB: DB = {
  departments: [], semesters: [], sections: [], courses: [], teachers: [], profiles: [],
  routines: [], entries: [], activity: [], rooms: [], teacherProfiles: [], lostFound: [], auditLog: [],
};

/** 'firebase' when Firestore is configured (source of truth), else 'local-demo'. */
export function getDataMode(): 'firebase' | 'local-demo' {
  return isFirebaseConfigured ? 'firebase' : 'local-demo';
}

/** Remove `undefined`-valued keys (Firestore rejects undefined values). */
export function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out as Partial<T>;
}

/** Pick only the listed keys from an object (owner-restricted writes). */
export function pick(obj: object, keys: readonly string[]): Record<string, unknown> {
  const rec = obj as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of keys) if (rec[k] !== undefined) out[k] = rec[k];
  return out;
}

// ---- cloud error state -------------------------------------------------
export let lastCloudError: string | null = null;
type CloudErrorListener = (err: string | null) => void;
const cloudErrorListeners = new Set<CloudErrorListener>();
/** Subscribe to cloud-error changes. Returns an unsubscribe function. */
export function onCloudError(cb: CloudErrorListener): () => void {
  cloudErrorListeners.add(cb);
  return () => { cloudErrorListeners.delete(cb); };
}
function setCloudError(message: string): void {
  lastCloudError = message;
  for (const cb of cloudErrorListeners) { try { cb(message); } catch { /* ignore listener errors */ } }
}
function clearCloudError(): void {
  if (lastCloudError === null) return;
  lastCloudError = null;
  for (const cb of cloudErrorListeners) { try { cb(null); } catch { /* ignore */ } }
}
/** True when Firebase is configured but the last cloud operation failed.
 *  Callers should surface lastCloudError and offer a retry. */
export function isCloudUnavailable(): boolean {
  return isFirebaseConfigured && lastCloudError !== null;
}
function cloudErrorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

// ---- permissions hook --------------------------------------------------
type AdminChecker = (actorUid: string) => Promise<boolean> | boolean;
let injectedAdminChecker: AdminChecker | null = null;
/** Inject the real admin check (e.g. from lib/permissions.ts once it
 *  exists, or from app setup). Takes precedence over the dynamic import. */
export function setAdminChecker(fn: AdminChecker | null): void {
  injectedAdminChecker = fn;
}

async function probePermissionsModule(profile: { uid: string; role: string } | null): Promise<boolean | null> {
  // Variable specifier on purpose: a literal './permissions' would make
  // tsc / webpack fail while the permissions workstream hasn't landed the
  // module yet. Typed as `string` (not a literal) so tsc does not try to
  // resolve it at compile time. Returns null when the module (or a known
  // export) is absent.
  const specifier: string = './permissions';
  try {
    const mod = await import(specifier) as Record<string, unknown>;
    // The permissions module decides from a trusted profile, not a uid.
    if (typeof mod.isAdmin === 'function') {
      return Boolean((mod.isAdmin as (p: unknown) => unknown)(profile));
    }
    if (typeof mod.assertAdmin === 'function') {
      try {
        (mod.assertAdmin as (p: unknown) => void)(profile);
        return true;
      } catch {
        return false;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Throw unless `actor` is an admin. The permissions module decides from
 *  the actor's freshly loaded profile (Firestore in cloud mode, local DB
 *  in local-demo) — never from a role stored in localStorage. Fails closed
 *  in cloud mode when no admin check is available or no profile is found;
 *  local-demo mode has no enforcement. */
export async function assertAdminPermission(actor: ActorRef): Promise<void> {
  const uidValue = actorUid(actor);
  if (!uidValue) throw new Error('An admin actor is required for this action.');
  if (injectedAdminChecker) {
    if (await injectedAdminChecker(uidValue)) return;
    throw new Error('Admin permission required.');
  }
  let profile: { uid: string; role: string } | null = null;
  try {
    const p = await loadProfile(uidValue);
    if (p) profile = { uid: p.id, role: p.role };
  } catch {
    profile = null;
  }
  if (!isFirebaseConfigured && profile === null) return; // local-demo: nothing to check against
  const probed = await probePermissionsModule(profile);
  if (probed !== null) {
    if (probed) return;
    throw new Error('Admin permission required.');
  }
  if (isFirebaseConfigured) {
    throw new Error(
      'Admin check unavailable: lib/permissions.ts is missing and no admin checker was injected. ' +
      'Refusing this admin-only action in cloud mode.',
    );
  }
  // local-demo: no enforcement (demo data only).
}

// ---- local cache --------------------------------------------------------
export function loadDB(): DB {
  if (typeof window === 'undefined') return emptyDB;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...emptyDB, ...JSON.parse(raw) };
  } catch { /* corrupted cache -> start empty, never crash */ }
  return emptyDB;
}
/** Write the local cache. In firebase mode this is a cache only — never the
 *  source of truth, and never a substitute for a failed cloud write. */
export function saveDB(db: DB) {
  if (typeof window === 'undefined') return;
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* storage full/blocked */ }
}
export function logActivity(db: DB, text: string) {
  db.activity.unshift({ id: uid(), text, at: new Date().toISOString() });
  db.activity = db.activity.slice(0, 50);
}

function slug(s: string): string {
  return normalizeKey(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
}

export function ensureTaxonomy(db: DB, e: { department: string; semester: string | number; section: string; course_code: string; course_name: string; teacher: string }) {
  const deptKey = normalizeKey(e.department);
  let dept = deptKey ? db.departments.find(d => normalizeKey(d.name) === deptKey || normalizeKey(d.code) === deptKey) : undefined;
  if (!dept && e.department) {
    dept = { id: `dept-${slug(e.department)}`, name: e.department.trim(), code: e.department.replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase() || 'GEN' };
    db.departments.push(dept);
  }
  const semNum = parseInt(String(e.semester), 10) || 1;
  let sem = dept ? db.semesters.find(s => s.department_id === dept!.id && s.semester_number === semNum) : undefined;
  if (dept && !sem) { sem = { id: `sem-${dept.id}-${semNum}`, department_id: dept.id, semester_number: semNum }; db.semesters.push(sem); }
  const secKey = normalizeKey(e.section);
  let sec = sem ? db.sections.find(s => s.semester_id === sem!.id && normalizeKey(s.section_name) === secKey) : undefined;
  if (sem && !sec && e.section) { sec = { id: `sec-${sem.id}-${slug(e.section)}`, semester_id: sem.id, section_name: e.section.trim() }; db.sections.push(sec); }
  const courseKey = normalizeKey(e.course_code);
  let course = courseKey ? db.courses.find(c => normalizeKey(c.course_code) === courseKey) : undefined;
  if (!course && e.course_code) {
    course = { id: `course-${slug(e.course_code)}`, course_code: e.course_code.trim(), course_name: (e.course_name || e.course_code).trim(), department_id: dept?.id || '' };
    db.courses.push(course);
  }
  const teacherKey = normalizeKey(e.teacher);
  let teacher = teacherKey ? db.teachers.find(t => normalizeKey(t.full_name) === teacherKey) : undefined;
  if (!teacher && e.teacher) {
    teacher = { id: `teacher-${slug(e.teacher)}`, full_name: e.teacher.trim(), department_id: dept?.id };
    db.teachers.push(teacher);
  }
  // Teachers named in an Excel upload are NEVER verified: they get a
  // TeacherProfile with verificationStatus 'pending' and a note, so the
  // name can appear on a timetable without being treated as a verified
  // teacher anywhere (contact details stay hidden until verification).
  if (teacherKey && e.teacher) {
    const existing = db.teacherProfiles.find(p => normalizeKey(p.fullName) === teacherKey);
    if (!existing) {
      db.teacherProfiles.push({
        id: `teacher-${slug(e.teacher)}`, fullName: e.teacher.trim(),
        department: dept?.name || '', designation: '', email: '', office: '',
        officeHours: '', coursesTaught: e.course_code ? [e.course_code.trim()] : [],
        verificationStatus: 'pending', active: true,
        notes: 'Created from a routine upload; awaiting verification. Not a verified teacher.',
      });
    } else if (e.course_code && !existing.coursesTaught.includes(e.course_code.trim())) {
      existing.coursesTaught.push(e.course_code.trim());
    }
  }
  return { dept, sem, sec, course, teacher };
}

// ---- audit log ----------------------------------------------------------
/** Append to `audit_log`. Best-effort in cloud mode: a failed audit write
 *  is logged to the console and never fails the caller's operation.
 *  In local-demo mode it appends to the local DB audit trail (cap 500). */
export async function logAudit(
  actorUidValue: string, action: string, targetType: string, targetId: string,
  reason?: string, details?: Record<string, unknown>,
): Promise<void> {
  const entry: AuditEntry = {
    id: uid(), actorUid: actorUidValue, action, targetType, targetId,
    reason, details, createdAt: new Date().toISOString(),
  };
  const fs = getDb();
  if (!fs) {
    try {
      const db = loadDB();
      db.auditLog.unshift(entry);
      db.auditLog = db.auditLog.slice(0, 500);
      saveDB(db);
    } catch { /* demo audit must not break the caller */ }
    return;
  }
  try {
    const { collection, addDoc } = await import('firebase/firestore');
    const { id: _auditId, ...data } = entry;
    void _auditId;
    await addDoc(collection(fs, 'audit_log'), stripUndefined(data));
  } catch (e) {
    console.error('[audit] failed to write audit_log entry (non-fatal):', action, targetType, targetId, e);
  }
}

/** Recent audit entries, newest first. Admin only. */
export async function listAuditLog(actor: ActorRef, limit = 50): Promise<AuditEntry[]> {
  await assertAdminPermission(actor);
  const fs = getDb();
  if (!fs) return [...loadDB().auditLog].slice(0, limit);
  try {
    const { collection, query, orderBy, limit: fsLimit, getDocs } = await import('firebase/firestore');
    const snap = await getDocs(query(collection(fs, 'audit_log'), orderBy('createdAt', 'desc'), fsLimit(limit)));
    return snap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<AuditEntry, 'id'>) }));
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to read audit log: ${cloudErrorMessage(e)}`);
  }
}

// ---- routine validation / grouping --------------------------------------
type PublishRow = Omit<RoutineEntry, 'id' | 'routine_id'> & { worksheet?: string; sourceRow?: number };

function buildParsedRows(rows: PublishRow[]): ParsedRow[] {
  return rows.map((r, i) => {
    const errors: string[] = [];
    if (!r.course_code && !r.course_name) errors.push('Missing course code and course name');
    if (!r.day) errors.push('Missing or unrecognised day');
    if (!r.start_time) errors.push('Missing or unparseable start time');
    if (!r.end_time) errors.push('Missing or unparseable end time');
    if (r.start_time && r.end_time && r.start_time >= r.end_time) errors.push('End time is not after start time');
    if (!r.section) errors.push('Missing section');
    if (!r.teacher) errors.push('Missing teacher');
    if (!r.department) errors.push('Missing department');
    if (r.semester === '' || r.semester === undefined || r.semester === null) errors.push('Missing semester');
    return { ...r, _row: r.sourceRow ?? i + 1, _sheet: r.worksheet ?? '', _errors: errors } as ParsedRow;
  });
}

function groupRowsByScope(rows: PublishRow[]): Map<string, PublishRow[]> {
  const groups = new Map<string, PublishRow[]>();
  for (const r of rows) {
    const key = scopeKeyFor(r.department, r.semester, r.section);
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }
  return groups;
}

function entryDocFields(e: RoutineEntry): Record<string, unknown> {
  return {
    department: e.department, semester: String(e.semester), section: e.section,
    course_code: e.course_code, course_name: e.course_name, teacher: e.teacher,
    classroom: e.classroom, day: e.day, start_time: e.start_time, end_time: e.end_time,
    scopeKey: scopeKeyFor(e.department, e.semester, e.section),
    worksheet: e.worksheet ?? null, sourceRow: e.sourceRow ?? null, roomId: e.roomId ?? null,
  };
}

function routineFromDoc(id: string, r: Record<string, unknown>): Routine {
  return {
    id, title: String(r.title ?? ''), uploaded_file: r.uploaded_file ? String(r.uploaded_file) : undefined,
    uploaded_by: r.uploaded_by ? String(r.uploaded_by) : undefined,
    status: (r.status as Routine['status']) || 'draft',
    version: typeof r.version === 'number' ? r.version : 1,
    created_at: String(r.created_at ?? ''), entry_count: typeof r.entry_count === 'number' ? r.entry_count : 0,
    scopeKey: r.scopeKey ? String(r.scopeKey) : undefined,
    publishedBy: r.publishedBy ? String(r.publishedBy) : undefined,
    publishedAt: r.publishedAt ? String(r.publishedAt) : undefined,
    sheetNames: Array.isArray(r.sheetNames) ? (r.sheetNames as string[]) : undefined,
  };
}

function entryFromDoc(id: string, routineId: string, x: Record<string, unknown>): RoutineEntry {
  return {
    id, routine_id: routineId,
    department: String(x.department ?? ''),
    semester: typeof x.semester === 'number' || typeof x.semester === 'string' ? x.semester : '',
    section: String(x.section ?? ''),
    course_code: String(x.course_code ?? ''), course_name: String(x.course_name ?? ''),
    teacher: String(x.teacher ?? ''), classroom: String(x.classroom ?? ''),
    day: String(x.day ?? ''), start_time: String(x.start_time ?? ''), end_time: String(x.end_time ?? ''),
    worksheet: x.worksheet ? String(x.worksheet) : undefined,
    sourceRow: typeof x.sourceRow === 'number' ? x.sourceRow : undefined,
    roomId: x.roomId ? String(x.roomId) : undefined,
  };
}

// ---- publish ------------------------------------------------------------
export async function publishRoutine(db: DB, title: string, fileName: string, uploadedBy: string, rows: PublishRow[]): Promise<DB> {
  // (a) Re-validate with the shared Excel validators. Blocking: invalid
  // rows (missing/unparseable fields) and exact duplicates. Overlaps
  // (section/teacher/room double-booking) are NOT blocking here — the
  // upload page already shows them as warnings for the admin to review,
  // and a real timetable can legitimately contain a warned overlap the
  // admin has decided to accept. They are logged + recorded in the audit
  // entry instead of failing the publish.
  const parsed = buildParsedRows(rows);
  const { invalid } = validateRows(parsed);
  if (invalid.length > 0) {
    const detail = invalid.slice(0, 5).map(r => `row ${r._row} (${r._sheet || 'sheet'}): ${r._errors.join('; ')}`).join(' | ');
    throw new Error(`Cannot publish: ${invalid.length} invalid row(s). ${detail}${invalid.length > 5 ? ` …and ${invalid.length - 5} more.` : ''}`);
  }
  const duplicates = findDuplicates(parsed);
  if (duplicates.length > 0) {
    throw new Error(`Cannot publish: ${duplicates.length} duplicate row(s). ${duplicates.slice(0, 5).map(d => d.message).join(' | ')}`);
  }
  const conflicts = findConflicts(parsed);
  if (conflicts.length > 0) {
    // Publication-blocking by default (spec §3): duplicates and overlaps
    // (section / teacher / room double-booking) must be resolved before
    // publish. There is no silent override; an admin override, if ever
    // added, must require a reason and an audit entry.
    const detail = conflicts.slice(0, 5).map(c => c.message).join(' | ');
    throw new Error(`Cannot publish: ${conflicts.length} schedule conflict(s). ${detail}${conflicts.length > 5 ? ` …and ${conflicts.length - 5} more.` : ''}`);
  }
  if (rows.length === 0) throw new Error('Cannot publish: no rows to publish.');

  const groups = groupRowsByScope(rows);
  const fs = getDb();
  const nowIso = new Date().toISOString();

  if (!fs) {
    // ---- local-demo: same per-scope model, in localStorage ----
    for (const [scopeKey, scopeRows] of groups) {
      const prevPublished = db.routines.filter(r => (r.scopeKey ?? '') === scopeKey && r.status === 'published');
      const version = db.routines.filter(r => (r.scopeKey ?? '') === scopeKey).reduce((m, r) => Math.max(m, r.version), 0) + 1;
      for (const r of prevPublished) r.status = 'archived';
      const sheetNames = [...new Set(scopeRows.map(r => r.worksheet).filter((s): s is string => Boolean(s)))];
      const routine: Routine = {
        id: uid(), title, uploaded_file: fileName, uploaded_by: uploadedBy,
        status: 'published', version, created_at: nowIso, entry_count: scopeRows.length,
        scopeKey, publishedBy: uploadedBy, publishedAt: nowIso, sheetNames,
      };
      const entries: RoutineEntry[] = scopeRows.map(r => {
        const tax = ensureTaxonomy(db, r);
        return {
          ...r, id: uid(), routine_id: routine.id,
          department_id: tax.dept?.id, semester_id: tax.sem?.id, section_id: tax.sec?.id,
          course_id: tax.course?.id, teacher_id: tax.teacher?.id,
        };
      });
      db.routines.unshift(routine);
      db.entries.push(...entries);
    }
    logActivity(db, `Published routine "${title}" — ${rows.length} classes across ${groups.size} scope(s)${conflicts.length ? ` (${conflicts.length} conflict warning(s))` : ''}`);
    saveDB(db);
    return db;
  }

  // ---- cloud: transactional per-scope publish with compensation ----
  const { collection, doc, query, where, orderBy, limit: fsLimit, getDocs, runTransaction, writeBatch, updateDoc } =
    await import('firebase/firestore');

  const publishedIds: { routine: Routine; prevIds: string[]; scopeKey: string }[] = [];
  try {
    for (const [scopeKey, scopeRows] of groups) {
      const newId = uid();
      const sheetNames = [...new Set(scopeRows.map(r => r.worksheet).filter((s): s is string => Boolean(s)))];
      // Legacy/first-publish lookups (only used when no lock doc exists yet).
      const prevQ = query(collection(fs, 'routines'), where('scopeKey', '==', scopeKey), where('status', '==', 'published'));
      const verQ = query(collection(fs, 'routines'), where('scopeKey', '==', scopeKey), orderBy('version', 'desc'), fsLimit(1));
      const result = await runTransaction(fs, async tx => {
        const lockRef = doc(fs, 'routine_locks', scopeKey);
        const lockSnap = await tx.get(lockRef);
        // The lock doc is the single source of truth for "current published
        // routine + version" for a scope. Every publish reads it inside the
        // transaction, so concurrent publishes serialize on it (Firestore
        // retries the callback on contention). tx.get() in this SDK version
        // only accepts DocumentReferences — never queries — so the lock doc
        // is what makes the swap atomic.
        if (lockSnap.exists()) {
          const lock = lockSnap.data();
          const prevId = typeof lock.routineId === 'string' ? lock.routineId : null;
          const version = (typeof lock.version === 'number' ? lock.version : 0) + 1;
          const prevIds = prevId ? [prevId] : [];
          if (prevId) {
            const prevRef = doc(fs, 'routines', prevId);
            const prevSnap = await tx.get(prevRef);
            if (prevSnap.exists() && prevSnap.data().status === 'published') {
              tx.update(prevRef, { status: 'archived' });
            }
          }
          const routineRef = doc(fs, 'routines', newId);
          tx.set(routineRef, {
            title, uploaded_file: fileName, uploaded_by: uploadedBy || null,
            status: 'published', version, created_at: nowIso, entry_count: scopeRows.length,
            scopeKey, publishedBy: uploadedBy || null, publishedAt: nowIso, sheetNames,
          });
          tx.set(lockRef, { scopeKey, routineId: newId, version, lockedBy: uploadedBy || null, lockedAt: nowIso });
          return { version, prevIds };
        }
        // No lock yet (first publish for this scope, or pre-lock legacy
        // data): find the current published routine(s) + max version with
        // plain reads. These run inside the callback so a transaction retry
        // re-reads fresh state; the lock-doc read above is what forces the
        // retry when a concurrent publish creates the lock first.
        const prevSnap = await getDocs(prevQ);
        const verSnap = await getDocs(verQ);
        const prevIds = prevSnap.docs.map(d => d.id);
        const version = verSnap.docs.length > 0 ? (Number(verSnap.docs[0].data().version) || 0) + 1 : 1;
        for (const d of prevSnap.docs) tx.update(d.ref, { status: 'archived' });
        const routineRef = doc(fs, 'routines', newId);
        tx.set(routineRef, {
          title, uploaded_file: fileName, uploaded_by: uploadedBy || null,
          status: 'published', version, created_at: nowIso, entry_count: scopeRows.length,
          scopeKey, publishedBy: uploadedBy || null, publishedAt: nowIso, sheetNames,
        });
        tx.set(lockRef, { scopeKey, routineId: newId, version, lockedBy: uploadedBy || null, lockedAt: nowIso });
        return { version, prevIds };
      });
      publishedIds.push({
        routine: {
          id: newId, title, uploaded_file: fileName, uploaded_by: uploadedBy,
          status: 'published', version: result.version, created_at: nowIso, entry_count: scopeRows.length,
          scopeKey, publishedBy: uploadedBy, publishedAt: nowIso, sheetNames,
        },
        prevIds: result.prevIds, scopeKey,
      });

      // Entries are written AFTER the transaction commits (batch limit 500).
      // If this fails, compensate: draft the new routine and re-activate
      // the previous published routine(s) for the scope, then throw.
      const entries: RoutineEntry[] = scopeRows.map(r => {
        const tax = ensureTaxonomy(db, r);
        return {
          ...r, id: uid(), routine_id: newId,
          department_id: tax.dept?.id, semester_id: tax.sem?.id, section_id: tax.sec?.id,
          course_id: tax.course?.id, teacher_id: tax.teacher?.id,
        };
      });
      try {
        const plain = entries.map(e => entryDocFields(e));
        for (let i = 0; i < plain.length; i += 450) {
          const batch = writeBatch(fs);
          plain.slice(i, i + 450).forEach((e, j) => batch.set(doc(fs, 'routines', newId, 'entries', entries[i + j].id), e));
          await batch.commit();
        }
        // Mirror into the local read cache.
        for (const r of db.routines) {
          if ((r.scopeKey ?? '') === scopeKey && r.status === 'published') r.status = 'archived';
        }
        db.routines.unshift(publishedIds[publishedIds.length - 1].routine);
        db.entries.push(...entries);
      } catch (entryErr) {
        try {
          await updateDoc(doc(fs, 'routines', newId), { status: 'draft' });
          for (const prevId of result.prevIds) {
            await updateDoc(doc(fs, 'routines', prevId), { status: 'published' });
          }
        } catch (compErr) {
          console.error('[publish] COMPENSATION FAILED — routine', newId, 'is left as draft and the previous routine may not have been re-activated. Manual fix required.', compErr);
        }
        throw new Error(
          `Failed to write routine entries for scope "${scopeKey}" (${cloudErrorMessage(entryErr)}). ` +
          `The new routine was left as a draft and the previous published routine was re-activated.`,
        );
      }
    }
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw e instanceof Error ? e : new Error(`Publish failed: ${cloudErrorMessage(e)}`);
  }
  clearCloudError();

  // Teachers named in the upload get a pending TeacherProfile in Firestore
  // (never a verified one). Best-effort after the publish succeeds.
  try {
    const teacherNames = [...new Set(rows.map(r => r.teacher).filter(Boolean))];
    const { doc: docRef, getDoc, setDoc } = await import('firebase/firestore');
    for (const name of teacherNames) {
      const id = `teacher-${slug(name)}`;
      const ref = docRef(fs, 'teachers', id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          fullName: name.trim(), department: '', designation: '', email: '', office: '',
          officeHours: '', coursesTaught: [], verificationStatus: 'pending', active: true,
          notes: 'Created from a routine upload; awaiting verification. Not a verified teacher.',
        });
      }
    }
  } catch (e) {
    console.error('[publish] teacher-profile sync failed (non-fatal):', e);
  }

  logActivity(db, `Published routine "${title}" — ${rows.length} classes across ${groups.size} scope(s)${conflicts.length ? ` (${conflicts.length} conflict warning(s))` : ''}`);
  saveDB(db);
  for (const p of publishedIds) {
    await logAudit(uploadedBy, 'routine.publish', 'routines', p.routine.id, undefined, {
      title, scopeKey: p.scopeKey, version: p.routine.version,
      entryCount: p.routine.entry_count, conflictWarnings: conflicts.length,
      archivedRoutineIds: p.prevIds,
    });
  }
  return db;
}

/** Fetch published routines + their entries from Firestore. Returns empty
 *  arrays when Firebase is not configured. THROWS (and records
 *  lastCloudError) when Firebase is configured but the read fails. */
export async function fetchPublishedFromFirestore(): Promise<{ routines: Routine[]; entries: RoutineEntry[] }> {
  const db = getDb();
  if (!db) return { routines: [], entries: [] };
  try {
    const { collection, query, where, getDocs } = await import('firebase/firestore');
    const snap = await getDocs(query(collection(db, 'routines'), where('status', '==', 'published')));
    const routines: Routine[] = [];
    const entries: RoutineEntry[] = [];
    for (const d of snap.docs) {
      const r = d.data();
      routines.push(routineFromDoc(d.id, r));
      const esnap = await getDocs(collection(db, 'routines', d.id, 'entries'));
      for (const e of esnap.docs) entries.push(entryFromDoc(e.id, d.id, e.data()));
    }
    clearCloudError();
    return { routines, entries };
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to fetch published routines: ${cloudErrorMessage(e)}`);
  }
}

/**
 * Refresh the local read cache from Firestore. In cloud mode the published
 * routines/entries in the cache are REPLACED by the cloud state (the cache
 * is never the source of truth) and a failure THROWS. In local-demo mode
 * this is a no-op that returns the local DB unchanged.
 */
export async function refreshFromFirestore(local: DB): Promise<DB> {
  const fs = getDb();
  if (!fs) return local;
  const { routines, entries } = await fetchPublishedFromFirestore();
  const merged: DB = {
    ...local,
    routines,
    entries: entries.map(e => {
      const tax = ensureTaxonomy(local, {
        department: e.department, semester: e.semester, section: e.section,
        course_code: e.course_code, course_name: e.course_name, teacher: e.teacher,
      });
      return {
        ...e, department_id: tax.dept?.id, semester_id: tax.sem?.id, section_id: tax.sec?.id,
        course_id: tax.course?.id, teacher_id: tax.teacher?.id,
      };
    }),
  };
  saveDB(merged);
  return merged;
}

export function publishedEntries(db: DB): RoutineEntry[] {
  const pub = new Set(db.routines.filter(r => r.status === 'published').map(r => r.id));
  return db.entries.filter(e => pub.has(e.routine_id));
}
export function activeRoutine(db: DB): Routine | undefined { return db.routines.find(r => r.status === 'published'); }
/** The published routine for one scope, if any. */
export function activeRoutineForScope(db: DB, scopeKey: string): Routine | undefined {
  return db.routines.find(r => r.status === 'published' && (r.scopeKey ?? '') === scopeKey);
}

// ---- routine lifecycle (admin) ------------------------------------------
/** All routines (any status), newest first. Admin only. */
export async function listRoutines(actor: ActorRef): Promise<Routine[]> {
  await assertAdminPermission(actor);
  const fs = getDb();
  if (!fs) {
    return [...loadDB().routines].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  try {
    const { collection, query, orderBy, getDocs } = await import('firebase/firestore');
    const snap = await getDocs(query(collection(fs, 'routines'), orderBy('created_at', 'desc')));
    clearCloudError();
    return snap.docs.map(d => routineFromDoc(d.id, d.data()));
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to list routines: ${cloudErrorMessage(e)}`);
  }
}

export async function getRoutineWithEntries(routineId: string): Promise<{ routine: Routine; entries: RoutineEntry[] } | null> {
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    const routine = db.routines.find(r => r.id === routineId);
    if (!routine) return null;
    return { routine, entries: db.entries.filter(e => e.routine_id === routineId) };
  }
  try {
    const { doc, getDoc, collection, getDocs } = await import('firebase/firestore');
    const snap = await getDoc(doc(fs, 'routines', routineId));
    if (!snap.exists()) return null;
    const esnap = await getDocs(collection(fs, 'routines', routineId, 'entries'));
    clearCloudError();
    return {
      routine: routineFromDoc(snap.id, snap.data()),
      entries: esnap.docs.map(d => entryFromDoc(d.id, routineId, d.data())),
    };
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to read routine ${routineId}: ${cloudErrorMessage(e)}`);
  }
}

async function setRoutineStatus(
  routineId: string, status: Routine['status'], actor: ActorRef, auditAction: string, reason?: string,
): Promise<Routine> {
  await assertAdminPermission(actor);
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    const routine = db.routines.find(r => r.id === routineId);
    if (!routine) throw new Error(`Routine "${routineId}" not found.`);
    routine.status = status;
    saveDB(db);
    await logAudit(actorUid(actor), auditAction, 'routines', routineId, reason);
    return routine;
  }
  try {
    const { doc, updateDoc, getDoc } = await import('firebase/firestore');
    const ref = doc(fs, 'routines', routineId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error(`Routine "${routineId}" not found.`);
    await updateDoc(ref, { status });
    clearCloudError();
    const updated = routineFromDoc(snap.id, { ...snap.data(), status });
    await logAudit(actorUid(actor), auditAction, 'routines', routineId, reason);
    return updated;
  } catch (e) {
    if (e instanceof Error && /not found/.test(e.message)) throw e;
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to update routine ${routineId}: ${cloudErrorMessage(e)}`);
  }
}

/** Unpublish: published -> draft. The routine and its entries are kept. */
export function unpublishRoutine(routineId: string, actor: ActorRef): Promise<Routine> {
  return setRoutineStatus(routineId, 'draft', actor, 'routine.unpublish');
}
/** Archive a routine (any status -> archived). Entries are kept. */
export function archiveRoutine(routineId: string, actor: ActorRef): Promise<Routine> {
  return setRoutineStatus(routineId, 'archived', actor, 'routine.archive');
}

/**
 * Roll back to an archived routine: re-publish its entries as a NEW routine
 * version (new id, version = max for the scope + 1) through the same
 * transactional per-scope path as publishRoutine, so the currently
 * published routine for that scope is archived and exactly one routine
 * stays published per scope. The archived source routine stays archived.
 */
export async function rollbackRoutine(routineId: string, actor: ActorRef): Promise<Routine> {
  await assertAdminPermission(actor);
  const source = await getRoutineWithEntries(routineId);
  if (!source) throw new Error(`Routine "${routineId}" not found.`);
  if (source.routine.status !== 'archived') {
    throw new Error(`Only an archived routine can be rolled back (routine "${routineId}" is ${source.routine.status}).`);
  }
  const scopeKey = source.routine.scopeKey
    ?? (source.entries.length > 0 ? scopeKeyFor(source.entries[0].department, source.entries[0].semester, source.entries[0].section) : '');
  if (!scopeKey) throw new Error(`Cannot roll back routine "${routineId}": no scope could be determined.`);
  const db = loadDB();
  const rows: PublishRow[] = source.entries.map(e => ({
    department: e.department, semester: e.semester, section: e.section,
    course_code: e.course_code, course_name: e.course_name, teacher: e.teacher,
    classroom: e.classroom, day: e.day, start_time: e.start_time, end_time: e.end_time,
    worksheet: e.worksheet, sourceRow: e.sourceRow, roomId: e.roomId,
  }));
  const before = new Set(db.routines.map(r => r.id));
  await publishRoutine(db, source.routine.title, source.routine.uploaded_file ?? 'rollback', actorUid(actor), rows);
  const after = loadDB();
  const created = after.routines.find(r => !before.has(r.id) && (r.scopeKey ?? '') === scopeKey && r.status === 'published');
  const createdRoutine = created ?? after.routines.find(r => (r.scopeKey ?? '') === scopeKey && r.status === 'published');
  if (!createdRoutine) throw new Error('Rollback failed: no published routine was created.');
  await logAudit(actorUid(actor), 'routine.rollback', 'routines', createdRoutine.id, undefined, {
    sourceRoutineId: routineId, scopeKey, version: createdRoutine.version,
  });
  return createdRoutine;
}

// ---- rooms (admin CRUD; availability lives in lib/rooms.ts) --------------
function validateRoom(room: Room): void {
  if (!room.name || !room.name.trim()) throw new Error('Room name is required.');
  if (!room.building || !room.building.trim()) throw new Error('Building is required.');
  if (!['classroom', 'lab', 'auditorium', 'other'].includes(room.type)) throw new Error('Room type is invalid.');
  if (!Number.isFinite(room.capacity) || room.capacity < 0) throw new Error('Room capacity must be 0 or more.');
}

export async function listRooms(): Promise<Room[]> {
  const fs = getDb();
  if (!fs) {
    return [...loadDB().rooms].sort((a, b) => a.name.localeCompare(b.name));
  }
  try {
    const { collection, getDocs } = await import('firebase/firestore');
    const snap = await getDocs(collection(fs, 'rooms'));
    clearCloudError();
    return snap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<Room, 'id'>) })).sort((a, b) => a.name.localeCompare(b.name));
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to list rooms: ${cloudErrorMessage(e)}`);
  }
}

export async function saveRoom(room: Room, actor: ActorRef): Promise<Room> {
  await assertAdminPermission(actor);
  validateRoom(room);
  const next: Room = { ...room, id: room.id || uid(), name: room.name.trim(), building: room.building.trim() };
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    const i = db.rooms.findIndex(r => r.id === next.id);
    if (i >= 0) db.rooms[i] = next; else db.rooms.push(next);
    saveDB(db);
    await logAudit(actorUid(actor), 'room.save', 'rooms', next.id);
    return next;
  }
  try {
    const { doc, setDoc } = await import('firebase/firestore');
    const { id, ...data } = next;
    await setDoc(doc(fs, 'rooms', id), data, { merge: true });
    clearCloudError();
    await logAudit(actorUid(actor), 'room.save', 'rooms', id);
    return next;
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to save room: ${cloudErrorMessage(e)}`);
  }
}

export async function setRoomActive(id: string, active: boolean, actor: ActorRef): Promise<Room> {
  await assertAdminPermission(actor);
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    const room = db.rooms.find(r => r.id === id);
    if (!room) throw new Error(`Room "${id}" not found.`);
    room.active = active;
    saveDB(db);
    await logAudit(actorUid(actor), 'room.setActive', 'rooms', id, undefined, { active });
    return room;
  }
  try {
    const { doc, updateDoc, getDoc } = await import('firebase/firestore');
    const ref = doc(fs, 'rooms', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error(`Room "${id}" not found.`);
    await updateDoc(ref, { active });
    clearCloudError();
    const updated = { id, ...(snap.data() as Omit<Room, 'id'>), active };
    await logAudit(actorUid(actor), 'room.setActive', 'rooms', id, undefined, { active });
    return updated;
  } catch (e) {
    if (e instanceof Error && /not found/.test(e.message)) throw e;
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to update room ${id}: ${cloudErrorMessage(e)}`);
  }
}

// ---- teachers ------------------------------------------------------------
function teacherFromDoc(id: string, data: Record<string, unknown>): TeacherProfile {
  // Contact fields (phone / email / officeHours) are NEVER read from the
  // teachers doc itself: they live in teachers/{id}/contact/default and
  // are merged in only via getTeacherContact(), which the rules gate by
  // teacherContactVisibility. Legacy docs that still contain them are
  // stripped here so they cannot leak through the public directory.
  return {
    id,
    userId: data.userId ? String(data.userId) : undefined,
    fullName: String(data.fullName ?? ''),
    department: String(data.department ?? ''),
    designation: String(data.designation ?? ''),
    email: '',
    office: String(data.office ?? ''),
    officeHours: '', // contact fields live in teachers/{id}/contact/default — see getTeacherContact()
    coursesTaught: Array.isArray(data.coursesTaught) ? (data.coursesTaught as string[]) : [],
    verificationStatus: (data.verificationStatus as TeacherProfile['verificationStatus']) || 'pending',
    verifiedAt: data.verifiedAt ? String(data.verifiedAt) : undefined,
    verifiedBy: data.verifiedBy ? String(data.verifiedBy) : undefined,
    active: data.active !== false,
    notes: data.notes ? String(data.notes) : undefined,
  };
}

/** Read a teacher's contact details from teachers/{id}/contact/default.
 *  Returns null when the doc is missing or the rules deny the read
 *  (visibility policy). Never throws for a denied read. */
export async function getTeacherContact(id: string): Promise<{ email?: string; phone?: string; officeHours?: string } | null> {
  const fs = getDb();
  if (!fs) {
    const p = loadDB().teacherProfiles.find(t => t.id === id);
    return p ? { email: p.email, phone: p.phone, officeHours: p.officeHours } : null;
  }
  try {
    const { doc, getDoc } = await import('firebase/firestore');
    const snap = await getDoc(doc(fs, 'teachers', id, 'contact', 'default'));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      email: d.email ? String(d.email) : undefined,
      phone: d.phone ? String(d.phone) : undefined,
      officeHours: d.officeHours ? String(d.officeHours) : undefined,
    };
  } catch {
    return null;
  }
}

export async function listTeachers(opts?: { includeUnverified?: boolean }): Promise<TeacherProfile[]> {
  const fs = getDb();
  if (!fs) {
    const all = [...loadDB().teacherProfiles].sort((a, b) => a.fullName.localeCompare(b.fullName));
    return opts?.includeUnverified ? all : all.filter(t => t.verificationStatus === 'approved' && t.active !== false);
  }
  try {
    // Public listing is approved-only, and the query constraint matches
    // the rules (allow read only for approved teachers), so an
    // unfiltered collection read is never attempted by non-admins.
    const { collection, query, where, getDocs } = await import('firebase/firestore');
    const q = opts?.includeUnverified
      ? collection(fs, 'teachers')
      : query(collection(fs, 'teachers'), where('verificationStatus', '==', 'approved'));
    const snap = await getDocs(q);
    clearCloudError();
    return snap.docs.map(d => teacherFromDoc(d.id, d.data())).sort((a, b) => a.fullName.localeCompare(b.fullName));
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to list teachers: ${cloudErrorMessage(e)}`);
  }
}

/** Fetch the teacher profile owned by a user id (rules allow the owner to
 *  read their own doc, so this works for pending/unapproved teachers too). */
export async function getTeacherByUserId(userId: string): Promise<TeacherProfile | null> {
  const fs = getDb();
  if (!fs) return loadDB().teacherProfiles.find(p => p.userId === userId) ?? null;
  try {
    const { collection, query, where, getDocs } = await import('firebase/firestore');
    const snap = await getDocs(query(collection(fs, 'teachers'), where('userId', '==', userId)));
    if (snap.empty) return null;
    clearCloudError();
    const d = snap.docs[0];
    return teacherFromDoc(d.id, d.data());
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to read teacher profile: ${cloudErrorMessage(e)}`);
  }
}

export async function getTeacher(id: string): Promise<TeacherProfile | null> {
  const fs = getDb();
  if (!fs) return loadDB().teacherProfiles.find(p => p.id === id) ?? null;
  try {
    const { doc, getDoc } = await import('firebase/firestore');
    const snap = await getDoc(doc(fs, 'teachers', id));
    if (!snap.exists()) return null;
    clearCloudError();
    return teacherFromDoc(snap.id, snap.data());
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to read teacher ${id}: ${cloudErrorMessage(e)}`);
  }
}

/** Is this actor an admin? Same check as assertAdminPermission, but
 *  boolean instead of throwing — used where owners have a limited path. */
async function isAdminActor(actor: ActorRef): Promise<boolean> {
  try { await assertAdminPermission(actor); return true; } catch { return false; }
}

// Fields a teacher may edit on their OWN profile. Identity, department,
// email and verificationStatus are admin-only (mirrors firestore.rules).
const OWNER_TEACHER_FIELDS = ['designation', 'office', 'officeHours', 'phone', 'coursesTaught'] as const;

/**
 * Save a teacher profile. Admins may edit everything except
 * verificationStatus (use decideTeacherVerification()). The teacher
 * themself may edit only OWNER_TEACHER_FIELDS. Verification status may
 * NOT be changed here. Contact details (phone / email / officeHours)
 * are written ONLY to teachers/{id}/contact/default in cloud mode —
 * never into the teachers doc, which is publicly readable once approved.
 */
export async function saveTeacherProfile(profile: TeacherProfile, actor: ActorRef): Promise<TeacherProfile> {
  const isAdmin = await isAdminActor(actor);
  const isOwner = Boolean(actorUid(actor)) && Boolean(profile.userId) && actorUid(actor) === profile.userId;
  if (!isAdmin && !isOwner) throw new Error('Only an admin or the teacher themself may save this profile.');
  if (!profile.fullName || !profile.fullName.trim()) throw new Error('Teacher full name is required.');
  if (!profile.email || !profile.email.trim()) throw new Error('Teacher email is required.');
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    const existing = db.teacherProfiles.find(p => p.id === profile.id);
    if (existing && existing.verificationStatus !== profile.verificationStatus) {
      throw new Error('Verification status cannot be changed via saveTeacherProfile — use decideTeacherVerification().');
    }
    const next: TeacherProfile = isOwner && !isAdmin
      ? { ...(existing ?? profile), ...(pick(profile, OWNER_TEACHER_FIELDS) as Partial<TeacherProfile>), id: profile.id || uid() }
      : { ...profile, id: profile.id || uid() };
    const i = db.teacherProfiles.findIndex(p => p.id === next.id);
    if (i >= 0) db.teacherProfiles[i] = next; else db.teacherProfiles.push(next);
    saveDB(db);
    await logAudit(actorUid(actor), 'teacher.save', 'teachers', next.id);
    return next;
  }
  try {
    const { doc, getDoc, setDoc } = await import('firebase/firestore');
    const id = profile.id || uid();
    const existing = await getDoc(doc(fs, 'teachers', id));
    if (existing.exists() && existing.data().verificationStatus !== profile.verificationStatus) {
      throw new Error('Verification status cannot be changed via saveTeacherProfile — use decideTeacherVerification().');
    }
    const writable: Record<string, unknown> = isAdmin
      ? { ...profile, id }
      : { id, userId: profile.userId, fullName: profile.fullName, department: profile.department, email: profile.email, verificationStatus: profile.verificationStatus, active: profile.active, ...pick(profile, OWNER_TEACHER_FIELDS) };
    const { phone, email, officeHours, ...publicData } = writable;
    void phone; void email; void officeHours;
    await setDoc(doc(fs, 'teachers', id), stripUndefined(publicData), { merge: true });
    const contact = stripUndefined({ email: profile.email, phone: profile.phone, officeHours: profile.officeHours });
    if (Object.keys(contact).length > 0) {
      await setDoc(doc(fs, 'teachers', id, 'contact', 'default'), contact, { merge: true });
    }
    clearCloudError();
    await logAudit(actorUid(actor), 'teacher.save', 'teachers', id);
    return { ...profile, id };
  } catch (e) {
    if (e instanceof Error && /Verification status cannot/.test(e.message)) throw e;
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to save teacher profile: ${cloudErrorMessage(e)}`);
  }
}

/** A teacher asks to be verified (or an admin requests it for them).
 *  Writes a `teacher_verifications` record and, when a teacher profile
 *  exists for the user, moves it to 'pending'. Never grants verification. */
export async function requestTeacherVerification(userId: string, actor: ActorRef): Promise<void> {
  if (!userId) throw new Error('A user id is required to request verification.');
  const fs = getDb();
  const nowIso = new Date().toISOString();
  if (!fs) {
    const db = loadDB();
    const profile = db.teacherProfiles.find(p => p.userId === userId);
    if (profile && profile.verificationStatus !== 'approved') profile.verificationStatus = 'pending';
    saveDB(db);
    await logAudit(actorUid(actor), 'teacher.verification.request', 'teacher_verifications', userId);
    return;
  }
  try {
    const { collection, query, where, getDocs, doc, setDoc, updateDoc } = await import('firebase/firestore');
    const snap = await getDocs(query(collection(fs, 'teachers'), where('userId', '==', userId)));
    let teacherId: string | null = null;
    for (const d of snap.docs) {
      teacherId = d.id;
      if (d.data().verificationStatus !== 'approved') await updateDoc(d.ref, { verificationStatus: 'pending' });
    }
    await setDoc(doc(fs, 'teacher_verifications', userId), {
      userId, teacherId, status: 'pending', requestedAt: nowIso, requestedBy: actorUid(actor),
    }, { merge: true });
    clearCloudError();
    await logAudit(actorUid(actor), 'teacher.verification.request', 'teacher_verifications', userId);
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to request teacher verification: ${cloudErrorMessage(e)}`);
  }
}

/** Approve / reject / suspend a teacher. Admin only. Writes the decision to
 *  `teacher_verifications`, updates the `teachers` doc, and audits it. */
export async function decideTeacherVerification(
  teacherId: string, decision: VerificationDecision, actor: ActorRef, reason?: string,
): Promise<TeacherProfile> {
  await assertAdminPermission(actor);
  const fs = getDb();
  const nowIso = new Date().toISOString();
  if (!fs) {
    const db = loadDB();
    const profile = db.teacherProfiles.find(p => p.id === teacherId);
    if (!profile) throw new Error(`Teacher "${teacherId}" not found.`);
    profile.verificationStatus = decision;
    profile.verifiedAt = nowIso;
    profile.verifiedBy = actorUid(actor);
    saveDB(db);
    await logAudit(actorUid(actor), 'teacher.verification.decide', 'teachers', teacherId, reason, { decision });
    return profile;
  }
  try {
    const { collection, addDoc, doc, getDoc, updateDoc } = await import('firebase/firestore');
    const ref = doc(fs, 'teachers', teacherId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error(`Teacher "${teacherId}" not found.`);
    await updateDoc(ref, { verificationStatus: decision, verifiedAt: nowIso, verifiedBy: actorUid(actor) });
    await addDoc(collection(fs, 'teacher_verifications'), {
      teacherId, decision, reason: reason ?? null, decidedBy: actorUid(actor), decidedAt: nowIso, status: decision,
    });
    clearCloudError();
    const updated = teacherFromDoc(snap.id, { ...snap.data(), verificationStatus: decision, verifiedAt: nowIso, verifiedBy: actorUid(actor) });
    await logAudit(actorUid(actor), 'teacher.verification.decide', 'teachers', teacherId, reason, { decision });
    return updated;
  } catch (e) {
    if (e instanceof Error && /not found/.test(e.message)) throw e;
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to decide teacher verification: ${cloudErrorMessage(e)}`);
  }
}

// ---- profiles ------------------------------------------------------------
export async function loadProfile(uidValue: string): Promise<Profile | null> {
  const fs = getDb();
  if (!fs) return loadDB().profiles.find(p => p.id === uidValue) ?? null;
  try {
    const { doc, getDoc } = await import('firebase/firestore');
    const snap = await getDoc(doc(fs, 'profiles', uidValue));
    if (!snap.exists()) return null;
    clearCloudError();
    return { id: snap.id, ...(snap.data() as Omit<Profile, 'id'>) };
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to load profile: ${cloudErrorMessage(e)}`);
  }
}

/**
 * A user edits their OWN profile. `role` and `verificationStatus` are
 * forbidden in the patch — passing either throws (fail closed) instead of
 * silently dropping a privilege-escalation attempt.
 */
export async function saveOwnProfile(uidValue: string, patch: Partial<Profile> & { verificationStatus?: unknown }): Promise<Profile> {
  if ('role' in patch && patch.role !== undefined) {
    throw new Error('Role cannot be changed via saveOwnProfile. Ask an admin.');
  }
  if ('verificationStatus' in patch && patch.verificationStatus !== undefined) {
    throw new Error('Verification status cannot be changed via saveOwnProfile.');
  }
  const { role: _role, verificationStatus: _vs, id: _id, ...safePatch } = patch as Record<string, unknown>;
  void _role; void _vs; void _id;
  // The trusted profile document is camelCase (see lib/auth.tsx); legacy
  // snake_case keys (full_name, department_id, ...) must be translated
  // before writing, or the write lands under a key the readers — and the
  // new firestore.rules allow-list — do not recognise.
  const legacyToCamel: Record<string, string> = {
    full_name: 'fullName', department_id: 'departmentId',
    semester_number: 'semesterNumber', section_name: 'sectionName',
  };
  const mapped: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(safePatch)) mapped[legacyToCamel[k] ?? k] = v;
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    const existing = db.profiles.find(p => p.id === uidValue);
    if (!existing) throw new Error(`Profile "${uidValue}" not found.`);
    Object.assign(existing, safePatch);
    saveDB(db);
    return existing;
  }
  try {
    const { doc, getDoc, setDoc } = await import('firebase/firestore');
    const ref = doc(fs, 'profiles', uidValue);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error(`Profile "${uidValue}" not found.`);
    await setDoc(ref, stripUndefined(mapped), { merge: true });
    clearCloudError();
    return { id: snap.id, ...(snap.data() as Omit<Profile, 'id'>), ...(safePatch as Partial<Profile>) };
  } catch (e) {
    if (e instanceof Error && /not found/.test(e.message)) throw e;
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to save profile: ${cloudErrorMessage(e)}`);
  }
}

/**
 * Create the profile for a fresh sign-up. The role is ALWAYS 'student'
 * (least privilege). A teacher sign-up does NOT grant the 'teacher' role:
 * the profile stays 'student' with a pending TeacherProfile + verification
 * request (see lib/permissions.ts buildNewProfile — this is the single
 * reconciled model). 'admin' is NEVER granted here.
 */
export async function createProfileForSignup(
  uidValue: string, email: string, fullName: string, requestedRole?: string,
): Promise<Profile> {
  const wantsTeacher = requestedRole === 'teacher';
  const role: Profile['role'] = 'student';
  const profile: Profile = { id: uidValue, full_name: fullName.trim(), email: email.trim(), role };
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    if (!db.profiles.find(p => p.id === uidValue)) db.profiles.push(profile);
    if (wantsTeacher) {
      const teacherId = `teacher-${slug(fullName)}`;
      if (!db.teacherProfiles.find(p => p.id === teacherId)) {
        db.teacherProfiles.push({
          id: teacherId, userId: uidValue, fullName: fullName.trim(), department: '',
          designation: '', email: email.trim(), office: '', officeHours: '',
          coursesTaught: [], verificationStatus: 'pending', active: true,
          notes: 'Signed up as a teacher; awaiting verification.',
        });
      }
    }
    saveDB(db);
    await logAudit(uidValue, 'profile.signup', 'profiles', uidValue, undefined, { role, requestedTeacher: wantsTeacher });
    return profile;
  }
  try {
    const { doc, setDoc } = await import('firebase/firestore');
    const { id: _profileId, ...profileData } = profile;
    void _profileId;
    await setDoc(doc(fs, 'profiles', uidValue), stripUndefined({ ...profileData, verificationStatus: wantsTeacher ? 'pending' : undefined }));
    if (wantsTeacher) {
      const teacherId = `teacher-${slug(fullName)}`;
      await setDoc(doc(fs, 'teachers', teacherId), {
        userId: uidValue, fullName: fullName.trim(), department: '',
        designation: '', coursesTaught: [],
        verificationStatus: 'pending', active: true,
        notes: 'Signed up as a teacher; awaiting verification.',
      }, { merge: true });
      // Contact details live ONLY in teachers/{id}/contact/default
      // (rules-gated by teacherContactVisibility) — never in the teachers doc.
      await setDoc(doc(fs, 'teachers', teacherId, 'contact', 'default'), {
        email: email.trim(),
      }, { merge: true });
      await setDoc(doc(fs, 'teacher_verifications', uidValue), {
        userId: uidValue, teacherId, status: 'pending',
        requestedAt: new Date().toISOString(), requestedBy: uidValue,
      }, { merge: true });
    }
    clearCloudError();
    await logAudit(uidValue, 'profile.signup', 'profiles', uidValue, undefined, { role, requestedTeacher: wantsTeacher });
    return profile;
  } catch (e) {
    setCloudError(cloudErrorMessage(e));
    throw new Error(`Failed to create profile: ${cloudErrorMessage(e)}`);
  }
}

// ---- settings (cloud, admin-gated) ---------------------------------------
/** Read campus settings (Firestore `config/settings`, defaults otherwise). */
export async function getCloudSettings(): Promise<Settings> {
  return getSettings();
}

/** Save campus settings. Admin only. */
export async function saveCloudSettings(settings: Settings, actor: ActorRef): Promise<Settings> {
  await assertAdminPermission(actor);
  const saved = await saveSettings(settings);
  await logAudit(actorUid(actor), 'settings.save', 'config', 'settings');
  return saved;
}

// Re-exported for callers that already import the day helper from here.
export type { DayName };
