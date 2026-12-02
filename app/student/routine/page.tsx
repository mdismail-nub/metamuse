'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, Printer } from 'lucide-react';
import { Shell } from '@/components/Shell';
import { Button, Card, EmptyState, Label, Select } from '@/components/ui';
import { loadDB, DB, publishedEntries, refreshFromFirestore } from '@/lib/store';
import { Timetable } from '@/components/Timetable';

export default function StudentRoutinePage() {
  const [db, setDb] = useState<DB | null>(null);
  const [dept, setDept] = useState(''); const [sem, setSem] = useState(''); const [sec, setSec] = useState('');
  const [view, setView] = useState<'week'|'today'>('week');
  useEffect(() => { const local = loadDB(); setDb(local); refreshFromFirestore(local).then(setDb).catch(() => {}); }, []);
  const entries = useMemo(() => db ? publishedEntries(db) : [], [db]);
  const depts = useMemo(() => [...new Set(entries.map(e=>e.department).filter(Boolean))], [entries]);
  const sems = useMemo(() => [...new Set(entries.filter(e=>!dept||e.department===dept).map(e=>String(e.semester)))], [entries, dept]);
  const secs = useMemo(() => [...new Set(entries.filter(e=>(!dept||e.department===dept)&&(!sem||String(e.semester)===sem)).map(e=>e.section).filter(Boolean))], [entries, dept, sem]);
  const filtered = entries.filter(e=>(!dept||e.department===dept)&&(!sem||String(e.semester)===sem)&&(!sec||e.section===sec));
  const showAll = !dept && !sem && !sec;
  return <Shell><div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-bold">My Routine</h1><p className="text-sm text-slate-500">Select your department, semester and section to see your weekly timetable.</p></div>
      <Button variant="outline" onClick={()=>window.print()} className="no-print"><Printer className="h-4 w-4" /> Print / PDF</Button>
    </div>
    <Card className="no-print grid gap-4 p-5 sm:grid-cols-3">
      <div><Label>Department</Label><Select value={dept} onChange={e=>{setDept(e.target.value); setSem(''); setSec('');}}><option value="">All departments</option>{depts.map(d=><option key={d} value={d}>{d}</option>)}</Select></div>
      <div><Label>Semester</Label><Select value={sem} onChange={e=>{setSem(e.target.value); setSec('');}}><option value="">All semesters</option>{sems.map(s=><option key={s} value={s}>Semester {s}</option>)}</Select></div>
      <div><Label>Section</Label><Select value={sec} onChange={e=>setSec(e.target.value)}><option value="">All sections</option>{secs.map(s=><option key={s} value={s}>{s}</option>)}</Select></div>
    </Card>
    <div className="no-print flex gap-2">
      <button onClick={()=>setView('week')} className={`rounded-lg px-4 py-2 text-sm font-medium ${view==='week'?'bg-blue-600 text-white':'border'}`}>Full week</button>
      <button onClick={()=>setView('today')} className={`rounded-lg px-4 py-2 text-sm font-medium ${view==='today'?'bg-blue-600 text-white':'border'}`}>Today only</button>
      <span className="self-center text-sm text-slate-500">{filtered.length} classes {showAll ? 'published' : 'matching your selection'}</span>
    </div>
    {entries.length===0 ? <EmptyState icon={<CalendarDays className="h-10 w-10 text-slate-300" />} title="No routine published yet" body="An administrator needs to upload and publish an Excel routine first. Once published, it will appear here instantly." action={<Link href="/admin/upload" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Go to Excel Upload</Link>} />
    : filtered.length===0 ? <EmptyState title="No classes match this selection" body="Try a different department, semester or section — or clear the filters to see all published classes." action={<button onClick={()=>{setDept('');setSem('');setSec('');}} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Clear filters</button>} />
    : <Timetable entries={filtered} showTodayOnly={view==='today'} />}
    <p className="text-xs text-slate-400">Tip: use Print / PDF (Ctrl+P) to save this timetable as a PDF.</p>
  </div></Shell>;
}
