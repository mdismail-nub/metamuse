'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen, Building2, CalendarDays, Upload, Users } from 'lucide-react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Card, StatCard, Badge } from '@/components/ui';
import { loadDB, DB, activeRoutine, publishedEntries } from '@/lib/store';
import { useAuth } from '@/lib/auth';

export default function AdminPage() {
  return <Shell><RequireAuth roles={['admin']}><AdminInner /></RequireAuth></Shell>;
}
function AdminInner() {
  const [db, setDb] = useState<DB | null>(null);
  const { user } = useAuth();
  useEffect(() => setDb(loadDB()), []);
  if (!db) return null;
  const active = activeRoutine(db);
  const entries = publishedEntries(db);
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Welcome back, {user?.full_name}</h1><p className="text-sm text-slate-500">Here is what is happening across MetaMuse today.</p></div>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard label="Students" value={db.profiles.filter(p=>p.role==='student').length} sub="registered accounts" icon={<Users className="h-5 w-5 text-blue-600" />} />
      <StatCard label="Teachers" value={db.teachers.length} sub="in the directory" icon={<BookOpen className="h-5 w-5 text-emerald-600" />} />
      <StatCard label="Departments" value={db.departments.length} sub="active departments" icon={<Building2 className="h-5 w-5 text-violet-600" />} />
      <StatCard label="Published classes" value={entries.length} sub={`${db.routines.filter(r=>r.status==='published').length} published routine(s)`} icon={<CalendarDays className="h-5 w-5 text-amber-600" />} />
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-5">
        <h2 className="font-semibold">Currently active routine</h2>
        {active ? <div className="mt-3 space-y-2 text-sm"><p className="font-medium">{active.title} <Badge tone="green">v{active.version} · Published</Badge></p><p className="text-slate-500">{active.entry_count} classes · Uploaded {new Date(active.created_at).toLocaleDateString()} · File: {active.uploaded_file || '—'}</p><Link href="/admin/routines" className="text-blue-600 underline">Manage routines</Link></div>
        : <div className="mt-3"><p className="text-sm text-slate-500">No routine published yet. Upload an Excel workbook to get started.</p><Link href="/admin/upload"><span className="mt-3 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white"><Upload className="h-4 w-4" />Upload Excel routine</span></Link></div>}
      </Card>
      <Card className="p-5">
        <h2 className="font-semibold">Recent activity</h2>
        {db.activity.length===0 ? <p className="mt-3 text-sm text-slate-500">No activity yet. Publishing a routine, adding a department or a teacher will appear here.</p> :
        <ul className="mt-3 space-y-2 text-sm">{db.activity.slice(0,8).map(a=><li key={a.id} className="flex justify-between gap-3"><span>{a.text}</span><span className="shrink-0 text-xs text-slate-400">{new Date(a.at).toLocaleString()}</span></li>)}</ul>}
      </Card>
    </div>
    <Card className="p-5"><h2 className="font-semibold">Quick actions</h2><div className="mt-3 flex flex-wrap gap-2">
      <Link href="/admin/upload" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Upload Excel</Link>
      <Link href="/admin/departments" className="rounded-lg border px-4 py-2 text-sm font-medium">Manage departments</Link>
      <Link href="/admin/teachers" className="rounded-lg border px-4 py-2 text-sm font-medium">Manage teachers</Link>
      <Link href="/student/routine" className="rounded-lg border px-4 py-2 text-sm font-medium">View student routine</Link>
    </div></Card>
  </div>;
}
