'use client';
import { useEffect, useState } from 'react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Button, Card, Input, Label } from '@/components/ui';
import { loadDB, DB, saveDB, logActivity } from '@/lib/store';
import { uid } from '@/lib/types';

export default function DepartmentsPage() {
  return <Shell><RequireAuth roles={['admin']}><Inner /></RequireAuth></Shell>;
}
function Inner() {
  const [db, setDb] = useState<DB | null>(null);
  const [name, setName] = useState(''); const [code, setCode] = useState('');
  useEffect(() => setDb(loadDB()), []);
  if (!db) return null;
  const add = () => {
    if (!name.trim()) return;
    const next = { ...db, departments: [...db.departments, { id: uid(), name: name.trim(), code: code.trim().toUpperCase() || name.trim().slice(0,4).toUpperCase() }] };
    logActivity(next, `Added department "${name.trim()}"`); saveDB(next); setDb(next); setName(''); setCode('');
  };
  const remove = (id: string) => { const next = { ...db, departments: db.departments.filter(d=>d.id!==id) }; saveDB(next); setDb(next); };
  return <div className="space-y-6"><h1 className="text-2xl font-bold">Departments</h1>
    <p className="text-sm text-slate-500">Departments are also created automatically when an Excel routine is published. Add or remove them here.</p>
    <Card className="flex flex-wrap items-end gap-3 p-5"><div className="min-w-[200px] flex-1"><Label>Department name</Label><Input value={name} onChange={e=>setName(e.target.value)} placeholder="Computer Science & Engineering" /></div><div className="w-32"><Label>Code</Label><Input value={code} onChange={e=>setCode(e.target.value)} placeholder="CSE" /></div><Button onClick={add}>Add department</Button></Card>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{db.departments.length===0 && <p className="text-sm text-slate-500">No departments yet.</p>}{db.departments.map(d=>(
      <Card key={d.id} className="flex items-center justify-between p-4"><div><p className="font-semibold">{d.name}</p><p className="text-xs text-slate-500">{d.code} · {db.semesters.filter(s=>s.department_id===d.id).length} semester(s)</p></div><Button variant="ghost" onClick={()=>remove(d.id)}>Remove</Button></Card>))}</div>
  </div>;
}
