'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, Printer } from 'lucide-react';
import { Shell } from '@/components/Shell';
import { Button, Card, EmptyState, Label, Select } from '@/components/ui';
import { loadDB, DB, publishedEntries, refreshFromFirestore, isCloudUnavailable, lastCloudError } from '@/lib/store';
import { getSettings, campusDayName, minutesInCampusDay, campusTimeString, DEFAULT_SETTINGS } from '@/lib/settings';
import { useAuth } from '@/lib/auth';
import { normalizeKey, RoutineEntry, Settings, timeToMinutes } from '@/lib/types';
import { Timetable } from '@/components/Timetable';
import { formatTime } from '@/lib/excel';

interface Placement { deptId?: string; deptName?: string; semNum?: number; sectionId?: string; sectionName?: string; }

/** Placement from the trusted profile (auth.tsx `profile`, falling back to
 *  the derived legacy `user`). Never read from localStorage directly. */
function placementFromAuth(profile: { departmentId?: string; semesterNumber?: number; sectionId?: string; sectionName?: string } | null, user: { department_id?: string; semester_number?: number; section_name?: string } | null, db: DB | null): Placement {
  const deptId = profile?.departmentId ?? user?.department_id;
  const deptName = deptId && db ? db.departments.find(d => d.id === deptId)?.name : undefined;
  return {
    deptId,
    deptName,
    semNum: profile?.semesterNumber ?? user?.semester_number,
    sectionId: profile?.sectionId,
    sectionName: profile?.sectionName ?? user?.section_name,
  };
}

function missingPlacementFields(p: Placement): string[] {
  const missing: string[] = [];
  if (!p.deptId && !p.deptName) missing.push('department');
  if (p.semNum === undefined || p.semNum === null) missing.push('semester');
  if (!p.sectionId && !p.sectionName) missing.push('section');
  return missing;
}

/**
 * Does this entry belong to the student's placement? Stable ids win when
 * present (department_id / semester_id / section_id); otherwise fall back
 * to NORMALIZED exact-name matching (trim + lowercase + collapsed
 * whitespace) — never substring matching, so "A" never matches "AB" and
 * "CSE" never matches "CSE-EEE".
 */
function entryMatchesPlacement(e: RoutineEntry, p: Placement, db: DB | null): boolean {
  // Department: stable id, else normalized department name from the
  // taxonomy lookup of the placement's department id.
  if (p.deptId) {
    if (e.department_id) { if (e.department_id !== p.deptId) return false; }
    else if (p.deptName) { if (normalizeKey(e.department) !== normalizeKey(p.deptName)) return false; }
    else return false; // id known, entry has no id and no name to compare against
  }
  // Semester: the semester number itself is the stable value; also honour
  // semester_id when both sides resolve through the taxonomy.
  if (p.semNum !== undefined && p.semNum !== null) {
    if (e.semester_id && db) {
      const sem = db.semesters.find(s => s.id === e.semester_id);
      if (sem && sem.semester_number !== p.semNum) return false;
      if (!sem && String(e.semester) !== String(p.semNum)) return false;
    } else if (String(e.semester) !== String(p.semNum)) return false;
  }
  // Section: stable id, else normalized exact section name.
  if (p.sectionId) {
    if (e.section_id) { if (e.section_id !== p.sectionId) return false; }
    else if (p.sectionName) { if (normalizeKey(e.section) !== normalizeKey(p.sectionName)) return false; }
    else return false;
  } else if (p.sectionName) {
    if (normalizeKey(e.section) !== normalizeKey(p.sectionName)) return false;
  }
  return true;
}

export default function StudentRoutinePage() {
  const [db, setDb] = useState<DB | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [dept, setDept] = useState(''); const [sem, setSem] = useState(''); const [sec, setSec] = useState('');
  const [view, setView] = useState<'week'|'today'>('week');
  const [mode, setMode] = useState<'mine'|'browse'>('mine');
  const { user, profile } = useAuth();
  useEffect(() => {
    const local = loadDB(); setDb(local);
    refreshFromFirestore(local).then(setDb).catch((e) => setCloudError(e instanceof Error ? e.message : String(e)));
    getSettings().then(setSettings).catch(() => {});
  }, []);
  const placement = useMemo(() => placementFromAuth(profile, user, db), [profile, user, db]);
  const missing = useMemo(() => missingPlacementFields(placement), [placement]);
  const entries = useMemo(() => db ? publishedEntries(db) : [], [db]);
  // While the database is still loading (db === null), show a skeleton —
  // never the "No routine published yet" empty state, which flashed
  // falsely on first load before Firestore/local data arrived.
  const loading = db === null;
  const myEntries = useMemo(
    () => (missing.length === 0 ? entries.filter(e => entryMatchesPlacement(e, placement, db)) : []),
    [entries, missing, placement, db],
  );
  const depts = useMemo(() => [...new Set(entries.map(e=>e.department).filter(Boolean))], [entries]);
  const sems = useMemo(() => [...new Set(entries.filter(e=>!dept||e.department===dept).map(e=>String(e.semester)))], [entries, dept]);
  const secs = useMemo(() => [...new Set(entries.filter(e=>(!dept||e.department===dept)&&(!sem||String(e.semester)===sem)).map(e=>e.section).filter(Boolean))], [entries, dept, sem]);
  const browsed = entries.filter(e=>(!dept||e.department===dept)&&(!sem||String(e.semester)===sem)&&(!sec||e.section===sec));
  const shown = mode === 'mine' && missing.length === 0 ? myEntries : browsed;
  const showAll = mode === 'browse' && !dept && !sem && !sec;
  const now = new Date();
  const todayName = campusDayName(now, settings.campusTimezone);
  const nowMin = minutesInCampusDay(settings, now);
  const todaysMine = myEntries.filter(e=>e.day===todayName).sort((a,b)=>timeToMinutes(a.start_time)-timeToMinutes(b.start_time));
  const current = todaysMine.find(e=>timeToMinutes(e.start_time) <= nowMin && nowMin < timeToMinutes(e.end_time));
  const next = todaysMine.find(e=>timeToMinutes(e.start_time) > nowMin);
  const browseLabel = [dept || 'All departments', sem ? `Semester ${sem}` : 'All semesters', sec || 'All sections'].join(' / ');
  const cloudUnavailable = cloudError !== null || isCloudUnavailable();
  return <Shell><div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-bold">My Routine</h1><p className="text-sm text-slate-500">Your weekly timetable, in campus time ({settings.campusTimezone}). Today is {todayName}, {campusTimeString(settings, now)}.</p></div>
      <Button variant="outline" onClick={()=>window.print()} className="no-print"><Printer className="h-4 w-4" /> Print / PDF</Button>
    </div>
    {cloudUnavailable && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200" role="alert">Cloud data unavailable — changes are not saved{cloudError || lastCloudError ? `: ${cloudError || lastCloudError}` : ''}</div>}
    {missing.length > 0 ? (
      <Card className="p-6">
        <h2 className="font-semibold">Complete your profile to see your schedule</h2>
        <p className="mt-1 text-sm text-slate-500">Your routine is matched to your placement. Please set your missing field(s): <b>{missing.join(', ')}</b>. Until then you can still browse routines below.</p>
        <Link href="/profile" className="mt-4 inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Complete my profile →</Link>
      </Card>
    ) : (
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">Your schedule</h2>
            <p className="text-sm text-slate-500">
              {placement.deptName || placement.deptId} · Semester {placement.semNum} · Section {placement.sectionName || placement.sectionId}
              {' · '}{todaysMine.length} class(es) today ({todayName})
              {current ? ` · Now: ${current.course_code} ${formatTime(current.start_time)}–${formatTime(current.end_time)}` : next ? ` · Next: ${next.course_code} at ${formatTime(next.start_time)}` : ' · No more classes today'}
            </p>
          </div>
          {mode === 'browse' && <Button variant="outline" onClick={()=>setMode('mine')}>Show my schedule</Button>}
        </div>
      </Card>
    )}
    <Card className="no-print grid gap-4 p-5 sm:grid-cols-3">
      <div><Label>Department</Label><Select value={dept} onChange={e=>{setDept(e.target.value); setSem(''); setSec(''); setMode('browse');}}><option value="">All departments</option>{depts.map(d=><option key={d} value={d}>{d}</option>)}</Select></div>
      <div><Label>Semester</Label><Select value={sem} onChange={e=>{setSem(e.target.value); setSec(''); setMode('browse');}}><option value="">All semesters</option>{sems.map(s=><option key={s} value={s}>Semester {s}</option>)}</Select></div>
      <div><Label>Section</Label><Select value={sec} onChange={e=>{setSec(e.target.value); setMode('browse');}}><option value="">All sections</option>{secs.map(s=><option key={s} value={s}>{s}</option>)}</Select></div>
    </Card>
    <div className="no-print flex flex-wrap items-center gap-2">
      <button onClick={()=>setView('week')} className={`rounded-lg px-4 py-2 text-sm font-medium ${view==='week'?'bg-blue-600 text-white':'border'}`}>Full week</button>
      <button onClick={()=>setView('today')} className={`rounded-lg px-4 py-2 text-sm font-medium ${view==='today'?'bg-blue-600 text-white':'border'}`}>Today only</button>
      <span className="self-center text-sm text-slate-500">
        {mode === 'mine' && missing.length === 0 ? `Your schedule · ${shown.length} classes` : `Browsing: ${browseLabel} · ${shown.length} classes`}
        {showAll ? ' (all published classes)' : ''}
      </span>
    </div>
    {loading ? <div className="space-y-3" aria-busy="true"><div className="h-8 w-48 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /><div className="h-64 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /><p className="text-sm text-slate-500">Loading your timetable…</p></div>
    : entries.length===0 ? <EmptyState icon={<CalendarDays className="h-10 w-10 text-slate-300" />} title="No routine published yet" body="An administrator needs to upload and publish an Excel routine first. Once published, it will appear here instantly." action={<Link href="/admin/upload" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Go to Excel Upload</Link>} />
    : shown.length===0 ? <EmptyState title={mode==='mine' ? 'No classes in your schedule' : 'No classes match this selection'} body={mode==='mine' ? 'No published routine matches your department, semester and section yet. Check that your profile placement is correct, or browse all routines with the filters above.' : 'Try a different department, semester or section — or clear the filters to see all published classes.'} action={<button onClick={()=>{setDept('');setSem('');setSec('');setMode('mine');}} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Clear filters</button>} />
    : <Timetable entries={shown} showTodayOnly={view==='today'} />}
    <p className="text-xs text-slate-400">Tip: use Print / PDF (Ctrl+P) to save this timetable as a PDF. Week runs {settings.weekStart} – Friday.</p>
  </div></Shell>;
}
