'use client';
import { useEffect, useState } from 'react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Button, Card, Input, Label } from '@/components/ui';
import { loadDB, DB, saveDB, logActivity } from '@/lib/store';
import { uid } from '@/lib/types';

export default function TeachersPage() {
  return <Shell><RequireAuth roles={['admin']}><Inner /></RequireAuth></Shell>;
}
function Inner() {
  const [db, setDb] = useState<DB | null>(null);
  const [name, setName] = useState(''); const [email, setEmail] = useState('');
  useEffect(() => setDb(loadDB()), []);
  if (!db) return null;
  const add = () => { if (!name.trim()) return; const next = { ...db, teachers: [...db.teachers, { id: uid(), full_name: name.trim(), email: email.trim() }] }; logActivity(next, `Added teacher "${name.trim()}"`); saveDB(next); setDb(next); setName(''); setEmail(''); };
  const remove = (id: string) => { const next = { ...db, teachers: db.teachers.filter(t=>t.id!==id) }; saveDB(next); setDb(next); };
  return <div className="space-y-6"><h1 className="text-2xl font-bold">Teachers</h1>
    <p className="text-sm text-slate-500">Teachers are also created automatically from published routines. Add or remove them here.</p>
    <Card className="flex flex-wrap items-end gap-3 p-5"><div className="min-w-[200px] flex-1"><Label>Full name</Label><Input value={name} onChange={e=>setName(e.target.value)} placeholder="Dr. Ayesha Rahman" /></div><div className="min-w-[200px] flex-1"><Label>Email</Label><Input value={email} onChange={e=>setEmail(e.target.value)} placeholder="ayesha@university.edu" /></div><Button onClick={add}>Add teacher</Button></Card>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{db.teachers.length===0 && <p className="text-sm text-slate-500">No teachers yet.</p>}{db.teachers.map(t=>(
      <Card key={t.id} className="flex items-center justify-between p-4"><div><p className="font-semibold">{t.full_name}</p><p className="text-xs text-slate-500">{t.email || 'No email'} · {db.entries.filter(e=>e.teacher===t.full_name).length} class(es)</p></div><Button variant="ghost" onClick={()=>remove(t.id)}>Remove</Button></Card>))}</div>
  </div>;
}
