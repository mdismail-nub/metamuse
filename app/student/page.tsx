'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Shell, RequireAuth } from '@/components/Shell';
import { Card, StatCard } from '@/components/ui';
import { loadDB, DB, publishedEntries, refreshFromFirestore } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { todayDayName, timeToMinutes } from '@/lib/types';
import { formatTime } from '@/lib/excel';
import { Timetable } from '@/components/Timetable';

export default function StudentPage() {
  return <Shell><RequireAuth roles={['student','admin','teacher']}><StudentInner /></RequireAuth></Shell>;
}
function StudentInner() {
  const [db, setDb] = useState<DB | null>(null);
  const { user } = useAuth();
  useEffect(() => { const local = loadDB(); setDb(local); refreshFromFirestore(local).then(setDb).catch(() => {}); }, []);
  const entries = useMemo(() => db ? publishedEntries(db) : [], [db]);
  if (!db) return null;
  const today = todayDayName();
  const my = entries.filter(e => (!user?.department_id || true) && (!user?.section_name || e.section.toLowerCase()===user.section_name.toLowerCase()));
  const todays = my.filter(e=>e.day===today).sort((a,b)=>timeToMinutes(a.start_time)-timeToMinutes(b.start_time));
  const nowMin = new Date().getHours()*60 + new Date().getMinutes();
  const next = todays.find(e=>timeToMinutes(e.start_time) > nowMin);
  const current = todays.find(e=>timeToMinutes(e.start_time) <= nowMin && nowMin < timeToMinutes(e.end_time));
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Welcome, {user?.full_name}</h1>
    <p className="text-sm text-slate-500">{new Date().toLocaleDateString(undefined,{weekday:'long', year:'numeric', month:'long', day:'numeric'})}{user?.department_id ? ` · ${user.department_id}` : ''}{user?.semester_number ? ` · Semester ${user.semester_number}` : ''}{user?.section_name ? ` · Section ${user.section_name}` : ''}</p></div>
    <div className="grid gap-4 sm:grid-cols-3">
      <StatCard label="Today's classes" value={todays.length} sub={today} />
      <StatCard label="Next class" value={next ? formatTime(next.start_time) : '—'} sub={next ? `${next.course_code} · ${next.course_name}` : current ? 'A class is in progress now' : 'No more classes today'} />
      <StatCard label="Classes this week" value={my.length} sub="across Saturday – Friday" />
    </div>
    {entries.length===0 ? <Card className="p-8 text-center"><h2 className="font-semibold">No routine published yet</h2><p className="mt-1 text-sm text-slate-500">Your university administrator has not published a routine yet. Check back after the next Excel upload.</p><Link href="/student/routine" className="mt-4 inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Browse routines</Link></Card> :
    <div><div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Today · {today}</h2><Link href="/student/routine" className="text-sm text-blue-600 underline">Full weekly routine →</Link></div><Timetable entries={my} showTodayOnly /></div>}
  </div>;
}
