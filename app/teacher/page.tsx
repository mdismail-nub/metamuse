'use client';
import { useEffect, useMemo, useState } from 'react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Button, Card } from '@/components/ui';
import { loadDB, DB, publishedEntries, refreshFromFirestore } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { DAYS } from '@/lib/types';
import { Timetable } from '@/components/Timetable';

export default function TeacherPage() {
  return <Shell><RequireAuth roles={['teacher','admin']}><TeacherInner /></RequireAuth></Shell>;
}
function TeacherInner() {
  const [db, setDb] = useState<DB | null>(null);
  const [day, setDay] = useState<string>('All');
  const { user } = useAuth();
  useEffect(() => { const local = loadDB(); setDb(local); refreshFromFirestore(local).then(setDb).catch(() => {}); }, []);
  const entries = useMemo(() => {
    if (!db) return [];
    const all = publishedEntries(db);
    if (user?.role==='admin') return all;
    return all.filter(e => e.teacher.toLowerCase().includes((user?.full_name||'').toLowerCase()) || (user?.full_name||'').toLowerCase().includes(e.teacher.toLowerCase()));
  }, [db, user]);
  const filtered = day==='All' ? entries : entries.filter(e=>e.day===day);
  if (!db) return null;
  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-bold">My teaching schedule</h1><p className="text-sm text-slate-500">{user?.full_name} · {entries.length} assigned classes this week</p></div>
      <Button variant="outline" onClick={()=>window.print()} className="no-print">Print routine</Button>
    </div>
    {entries.length===0 ? <Card className="p-8 text-center"><h2 className="font-semibold">No classes assigned yet</h2><p className="mt-1 text-sm text-slate-500">No published routine lists you as a teacher. If your name appears in the uploaded Excel file, it will show here automatically.</p></Card> : <>
      <div className="no-print flex flex-wrap gap-2">{['All', ...DAYS].map(d=><button key={d} onClick={()=>setDay(d)} className={`rounded-full border px-3 py-1.5 text-sm ${day===d?'bg-blue-600 text-white border-blue-600':'border-slate-300 dark:border-slate-700'}`}>{d}</button>)}</div>
      <Timetable entries={filtered} />
      <Card className="p-5"><h2 className="font-semibold">My classes</h2><ul className="mt-3 divide-y text-sm">{[...new Map(entries.map(e=>[e.course_code,e])).values()].map(e=><li key={e.course_code} className="flex justify-between py-2"><span><b>{e.course_code}</b> — {e.course_name}</span><span className="text-slate-500">{e.section} · {e.classroom}</span></li>)}</ul></Card>
    </>}
  </div>;
}
