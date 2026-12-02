import { Department, Profile, Routine, RoutineEntry, Semester, Section, Teacher, Course, uid } from './types';
import { getDb } from './firebase';

export interface DB {
  departments: Department[]; semesters: Semester[]; sections: Section[];
  courses: Course[]; teachers: Teacher[]; profiles: Profile[];
  routines: Routine[]; entries: RoutineEntry[]; activity: { id: string; text: string; at: string }[];
}
const KEY = 'metamuse_db_v1';
export const emptyDB: DB = { departments: [], semesters: [], sections: [], courses: [], teachers: [], profiles: [], routines: [], entries: [], activity: [] };

export function loadDB(): DB {
  if (typeof window === 'undefined') return emptyDB;
  try { const raw = localStorage.getItem(KEY); if (raw) return { ...emptyDB, ...JSON.parse(raw) }; } catch {}
  return emptyDB;
}
export function saveDB(db: DB) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(KEY, JSON.stringify(db));
}
export function logActivity(db: DB, text: string) {
  db.activity.unshift({ id: uid(), text, at: new Date().toISOString() });
  db.activity = db.activity.slice(0, 50);
}
export function ensureTaxonomy(db: DB, e: { department: string; semester: string|number; section: string; course_code: string; course_name: string; teacher: string }) {
  let dept = db.departments.find(d => d.name.toLowerCase() === (e.department||'').toLowerCase() || d.code.toLowerCase() === (e.department||'').toLowerCase());
  if (!dept && e.department) { dept = { id: uid(), name: e.department, code: e.department.replace(/[^A-Za-z]/g,'').slice(0,4).toUpperCase() || 'GEN' }; db.departments.push(dept); }
  const semNum = parseInt(String(e.semester),10) || 1;
  let sem = dept ? db.semesters.find(s => s.department_id===dept!.id && s.semester_number===semNum) : undefined;
  if (dept && !sem) { sem = { id: uid(), department_id: dept.id, semester_number: semNum }; db.semesters.push(sem); }
  let sec = sem ? db.sections.find(s => s.semester_id===sem!.id && s.section_name.toLowerCase()===(e.section||'').toLowerCase()) : undefined;
  if (sem && !sec && e.section) { sec = { id: uid(), semester_id: sem.id, section_name: e.section }; db.sections.push(sec); }
  let course = db.courses.find(c => c.course_code.toLowerCase()===(e.course_code||'').toLowerCase());
  if (!course && e.course_code) { course = { id: uid(), course_code: e.course_code, course_name: e.course_name||e.course_code, department_id: dept?.id||'' }; db.courses.push(course); }
  let teacher = e.teacher ? db.teachers.find(t => t.full_name.toLowerCase()===e.teacher.toLowerCase()) : undefined;
  if (!teacher && e.teacher) { teacher = { id: uid(), full_name: e.teacher, department_id: dept?.id }; db.teachers.push(teacher); }
  return { dept, sem, sec, course, teacher };
}

export async function publishRoutine(db: DB, title: string, fileName: string, uploadedBy: string, rows: Omit<RoutineEntry,'id'|'routine_id'>[]): Promise<DB> {
  const version = (db.routines.filter(r=>r.title===title).length) + 1;
  // Archive previous published routine with same title
  db.routines.forEach(r => { if (r.title===title && r.status==='published') r.status='archived'; });
  const routine: Routine = { id: uid(), title, uploaded_file: fileName, uploaded_by: uploadedBy, status:'published', version, created_at: new Date().toISOString(), entry_count: rows.length };
  const entries: RoutineEntry[] = rows.map(r => {
    const tax = ensureTaxonomy(db, r);
    return { ...r, id: uid(), routine_id: routine.id, department_id: tax.dept?.id, semester_id: tax.sem?.id, section_id: tax.sec?.id, course_id: tax.course?.id, teacher_id: tax.teacher?.id };
  });
  db.routines.unshift(routine); db.entries.push(...entries);
  logActivity(db, `Published routine "${title}" v${version} — ${rows.length} classes`);
  saveDB(db);
  // Best-effort Firestore sync when configured (localStorage stays the source of truth offline)
  const fs = getDb();
  if (fs) {
    try {
      const { doc, setDoc, updateDoc, collection, query, where, getDocs, writeBatch } = await import('firebase/firestore');
      // Archive any previously published Firestore routine with the same title
      try {
        const prev = await getDocs(query(collection(fs, 'routines'), where('title', '==', title), where('status', '==', 'published')));
        for (const d of prev.docs) { if (d.id !== routine.id) await updateDoc(d.ref, { status: 'archived' }); }
      } catch { /* non-fatal */ }
      await setDoc(doc(fs, 'routines', routine.id), {
        title, uploaded_file: fileName, uploaded_by: uploadedBy || null,
        status: 'published', version, created_at: routine.created_at, entry_count: rows.length,
      });
      // Entries live in subcollection routines/{id}/entries — batched, max 500 ops per batch
      const plain = entries.map(e => ({
        department: e.department, semester: String(e.semester), section: e.section,
        course_code: e.course_code, course_name: e.course_name, teacher: e.teacher,
        classroom: e.classroom, day: e.day, start_time: e.start_time, end_time: e.end_time,
      }));
      for (let i = 0; i < plain.length; i += 450) {
        const batch = writeBatch(fs);
        plain.slice(i, i + 450).forEach((e, j) => batch.set(doc(fs, 'routines', routine.id, 'entries', entries[i + j].id), e));
        await batch.commit();
      }
    } catch { /* local copy is the source of truth offline */ }
  }
  return db;
}

/** Fetch published routines + their entries from Firestore. Returns empty arrays when not configured / offline. */
export async function fetchPublishedFromFirestore(): Promise<{ routines: Routine[]; entries: RoutineEntry[] }> {
  const db = getDb();
  if (!db) return { routines: [], entries: [] };
  const { collection, query, where, getDocs } = await import('firebase/firestore');
  const snap = await getDocs(query(collection(db, 'routines'), where('status', '==', 'published')));
  const routines: Routine[] = [];
  const entries: RoutineEntry[] = [];
  for (const d of snap.docs) {
    const r = d.data();
    routines.push({ id: d.id, title: r.title, uploaded_file: r.uploaded_file, uploaded_by: r.uploaded_by, status: 'published', version: r.version || 1, created_at: r.created_at || '', entry_count: r.entry_count || 0 });
    const esnap = await getDocs(collection(db, 'routines', d.id, 'entries'));
    for (const e of esnap.docs) {
      const x = e.data();
      entries.push({ id: e.id, routine_id: d.id, department: x.department || '', semester: x.semester || '', section: x.section || '', course_code: x.course_code || '', course_name: x.course_name || '', teacher: x.teacher || '', classroom: x.classroom || '', day: x.day || '', start_time: x.start_time || '', end_time: x.end_time || '' });
    }
  }
  return { routines, entries };
}

/**
 * Merge Firestore-published routines into a local DB (dedupe by routine id).
 * Only merges — never deletes local data. Returns the merged DB (also saved).
 */
export async function refreshFromFirestore(local: DB): Promise<DB> {
  try {
    const { routines, entries } = await fetchPublishedFromFirestore();
    if (routines.length === 0) return local;
    const knownRoutines = new Set(local.routines.map(r => r.id));
    const knownEntries = new Set(local.entries.map(e => e.id));
    const merged: DB = { ...local, routines: [...local.routines], entries: [...local.entries], departments: [...local.departments], semesters: [...local.semesters], sections: [...local.sections], courses: [...local.courses], teachers: [...local.teachers] };
    for (const r of routines) if (!knownRoutines.has(r.id)) merged.routines.unshift(r);
    for (const e of entries) {
      if (knownEntries.has(e.id)) continue;
      const tax = ensureTaxonomy(merged, { department: e.department, semester: e.semester, section: e.section, course_code: e.course_code, course_name: e.course_name, teacher: e.teacher });
      merged.entries.push({ ...e, department_id: tax.dept?.id, semester_id: tax.sem?.id, section_id: tax.sec?.id, course_id: tax.course?.id, teacher_id: tax.teacher?.id });
    }
    if (merged.entries.length !== local.entries.length || merged.routines.length !== local.routines.length) saveDB(merged);
    return merged;
  } catch { return local; }
}
export function publishedEntries(db: DB): RoutineEntry[] {
  const pub = new Set(db.routines.filter(r=>r.status==='published').map(r=>r.id));
  return db.entries.filter(e=>pub.has(e.routine_id));
}
export function activeRoutine(db: DB): Routine | undefined { return db.routines.find(r=>r.status==='published'); }
