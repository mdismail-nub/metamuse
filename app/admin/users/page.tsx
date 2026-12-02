'use client';
import { useEffect, useState } from 'react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Badge, Button, Card, Select } from '@/components/ui';
import { loadDB, DB, saveDB, logActivity } from '@/lib/store';
import { Role } from '@/lib/types';

export default function UsersPage() {
  return <Shell><RequireAuth roles={['admin']}><Inner /></RequireAuth></Shell>;
}
function Inner() {
  const [db, setDb] = useState<DB | null>(null);
  useEffect(() => setDb(loadDB()), []);
  if (!db) return null;
  const changeRole = (email: string, role: Role) => { const next = { ...db, profiles: db.profiles.map(p=>p.email===email?{...p, role}:p) }; logActivity(next, `Changed role of ${email} to ${role}`); saveDB(next); setDb(next); };
  const remove = (email: string) => { const next = { ...db, profiles: db.profiles.filter(p=>p.email!==email) }; saveDB(next); setDb(next); };
  return <div className="space-y-6"><h1 className="text-2xl font-bold">User Management</h1>
    <p className="text-sm text-slate-500">Accounts created by signing in appear here. Change a user&apos;s role to grant or revoke access — only administrators can upload and publish routines.</p>
    {db.profiles.length===0 ? <Card className="p-8 text-center text-sm text-slate-500">No users yet. Accounts appear here after their first sign-in.</Card> :
    <div className="space-y-3">{db.profiles.map(p=>(
      <Card key={p.email} className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div><p className="font-semibold">{p.full_name}</p><p className="text-xs text-slate-500">{p.email}</p></div>
        <div className="flex items-center gap-2"><Badge tone={p.role==='admin'?'blue':p.role==='teacher'?'green':'slate'}>{p.role}</Badge>
        <Select value={p.role} onChange={e=>changeRole(p.email, e.target.value as Role)} className="w-32"><option value="admin">admin</option><option value="teacher">teacher</option><option value="student">student</option></Select>
        <Button variant="ghost" onClick={()=>remove(p.email)}>Remove</Button></div>
      </Card>))}</div>}
  </div>;
}
