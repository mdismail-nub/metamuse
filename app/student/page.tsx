'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Shell, RequireAuth } from '@/components/Shell';
import { Card, StatCard } from '@/components/ui';
import { loadDB, DB, publishedEntries, refreshFromFirestore, isCloudUnavailable, lastCloudError } from '@/lib/store';
import { getSettings, campusDayName, minutesInCampusDay, campusTimeString, DEFAULT_SETTINGS } from '@/lib/settings';
import { useAuth } from '@/lib/auth';
import { timeToMinutes, Settings, RoutineEntry, normalizeKey } from '@/lib/types';
import { formatTime } from '@/lib/excel';
import { Timetable } from '@/components/Timetable';

// Placement helpers (duplicated from app/student/routine/page.tsx — page
// files may not export helpers in Next.js, so each student page keeps its
// own copy; keep the matching logic identical in both places).
interface Placement { deptId?: string; deptName?: string; semNum?: number; sectionId?: string; sectionName?: string; }
function placementFromAuth(profile: { departmentId?: string; semesterNumber?: number; sectionId?: string; sectionName?: string } | null, user: { department_id?: string; semester_number?: number; section_name?: string } | null, db: DB | null): Placement {
  const deptId = profile?.departmentId ?? user?.department_id;
  const deptName = deptId && db ? db.departments.find(d => d.id === deptId)?.name : undefined;
  return { deptId, deptName, semNum: profile?.semesterNumber ?? user?.semester_number, sectionId: profile?.sectionId, sectionName: profile?.sectionName ?? user?.section_name };
}
function missingPlacementFields(p: Placement): string[] {
  const missing: string[] = [];
  if (!p.deptId && !p.deptName) missing.push('department');
  if (p.semNum === undefined || p.semNum === null) missing.push('semester');
  if (!p.sectionId && !p.sectionName) missing.push('section');
  return missing;
}
function entryMatchesPlacement(e: RoutineEntry, p: Placement, db: DB | null): boolean {
  if (p.deptId) {
    if (e.department_id) { if (e.department_id !== p.deptId) return false; }
    else if (p.deptName) { if (normalizeKey(e.department) !== normalizeKey(p.deptName)) return false; }
    else return false;
  }
  if (p.semNum !== undefined && p.semNum !== null) {
    if (e.semester_id && db) {
      const sem = db.semesters.find(s => s.id === e.semester_id);
      if (sem && sem.semester_number !== p.semNum) return false;
      if (!sem && String(e.semester) !== String(p.semNum)) return false;
    } else if (String(e.semester) !== String(p.semNum)) return false;
  }
  if (p.sectionId) {
    if (e.section_id) { if (e.section_id !== p.sectionId) return false; }
    else if (p.sectionName) { if (normalizeKey(e.section) !== normalizeKey(p.sectionName)) return false; }
    else return false;
  } else if (p.sectionName) {
    if (normalizeKey(e.section) !== normalizeKey(p.sectionName)) return false;
  }
  return true;
}

export default function StudentPage() {
  return <Shell><RequireAuth roles={['student','admin','teacher']}><StudentInner /></RequireAuth></Shell>;
}
function StudentInner() {
  const [db, setDb] = useState<DB | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const { user, profile } = useAuth();
  useEffect(() => {
    const local = loadDB(); setDb(local);
    refreshFromFirestore(local).then(setDb).catch((e) => setCloudError(e instanceof Error ? e.message : String(e)));
    getSettings().then(setSettings).catch(() => {});
  }, []);
  const entries = useMemo(() => db ? publishedEntries(db) : [], [db]);
  const placement = useMemo(() => placementFromAuth(profile, user, db), [profile, user, db]);
  const missing = useMemo(() => missingPlacementFields(placement), [placement]);
  // "Your schedule": entries matching ALL THREE placement fields (stable
  // ids when present, normalized exact-name fallback — never substring).
  const my = useMemo(
    () => (missing.length === 0 ? entries.filter(e => entryMatchesPlacement(e, placement, db)) : []),
    [entries, missing, placement, db],
  );
  const now = new Date();
  const today = campusDayName(now, settings.campusTimezone);
  const nowMin = minutesInCampusDay(settings, now);
  const todays = my.filter(e=>e.day===today).sort((a,b)=>timeToMinutes(a.start_time)-timeToMinutes(b.start_time));
  const next = todays.find(e=>timeToMinutes(e.start_time) > nowMin);
  const current = todays.find(e=>timeToMinutes(e.start_time) <= nowMin && nowMin < timeToMinutes(e.end_time));
  const cloudUnavailable = cloudError !== null || isCloudUnavailable();
  if (!db) return null;
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Welcome, {user?.full_name}</h1>
    <p className="text-sm text-slate-500">{new Intl.DateTimeFormat(undefined,{weekday:'long', year:'numeric', month:'long', day:'numeric', timeZone: settings.campusTimezone}).format(now)} · {campusTimeString(settings, now)} campus time{placement.deptName ? ` · ${placement.deptName}` : ''}{placement.semNum ? ` · Semester ${placement.semNum}` : ''}{placement.sectionName ? ` · Section ${placement.sectionName}` : ''}</p></div>
    {cloudUnavailable && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200" role="alert">Cloud data unavailable — changes are not saved{cloudError || lastCloudError ? `: ${cloudError || lastCloudError}` : ''}</div>}
    {missing.length > 0 && <Card className="p-5"><h2 className="font-semibold">Complete your profile to see your schedule</h2><p className="mt-1 text-sm text-slate-500">Your routine is matched to your placement. Missing: <b>{missing.join(', ')}</b>.</p><Link href="/profile" className="mt-3 inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Complete my profile →</Link></Card>}
    <div className="grid gap-4 sm:grid-cols-3">
      <StatCard label="Today's classes" value={todays.length} sub={today} />
      <StatCard label="Next class" value={next ? formatTime(next.start_time) : '—'} sub={next ? `${next.course_code} · ${next.course_name}` : current ? 'A class is in progress now' : 'No more classes today'} />
      <StatCard label="Classes this week" value={my.length} sub={`across ${settings.weekStart} – Friday`} />
    </div>
    {entries.length===0 ? <Card className="p-8 text-center"><h2 className="font-semibold">No routine published yet</h2><p className="mt-1 text-sm text-slate-500">Your university administrator has not published a routine yet. Check back after the next Excel upload.</p><Link href="/student/routine" className="mt-4 inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Browse routines</Link></Card> :
    missing.length > 0 ? <Card className="p-8 text-center"><h2 className="font-semibold">Your schedule is waiting on your profile</h2><p className="mt-1 text-sm text-slate-500">Set your department, semester and section on your profile page and your classes will appear here.</p><Link href="/student/routine" className="mt-4 inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Browse all routines</Link></Card> :
    <div><div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Today · {today} — Your schedule</h2><Link href="/student/routine" className="text-sm text-blue-600 underline">Full weekly routine →</Link></div><Timetable entries={my} showTodayOnly /></div>}
  </div>;
}
