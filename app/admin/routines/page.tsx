'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { History, Upload } from 'lucide-react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Badge, Button, Card, EmptyState } from '@/components/ui';
import { loadDB, DB, saveDB, logActivity } from '@/lib/store';
import { formatDate } from '@/lib/utils';

export default function RoutinesPage() {
  return <Shell><RequireAuth roles={['admin']}><Inner /></RequireAuth></Shell>;
}
function Inner() {
  const [db, setDb] = useState<DB | null>(null);
  useEffect(() => setDb(loadDB()), []);
  const refresh = (next: DB) => { saveDB(next); setDb({ ...next }); };
  if (!db) return null;
  const setStatus = (id: string, status: 'published'|'draft'|'archived') => {
    const next = { ...db, routines: db.routines.map(r => r.id===id ? { ...r, status } : r) };
    if (status==='published') next.routines = next.routines.map(r => r.id===id ? r : (r.title===db.routines.find(x=>x.id===id)?.title && r.status==='published' ? { ...r, status:'archived' } : r));
    logActivity(next, `${status==='published'?'Published (rollback)':status==='archived'?'Archived':'Unpublished'} routine "${db.routines.find(r=>r.id===id)?.title}"`);
    refresh(next);
  };
  const replace = (id: string) => { if (confirm('Replace this routine with a newer upload? You will be taken to the upload page; the old version stays archived for rollback.')) window.location.href='/admin/upload'; };
  return <div className="space-y-6">
    <div className="flex items-center justify-between"><div><h1 className="text-2xl font-bold">Routine Management</h1><p className="text-sm text-slate-500">Publish, unpublish, replace and roll back routine versions.</p></div><Link href="/admin/upload" className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white"><Upload className="h-4 w-4" />Upload new</Link></div>
    {db.routines.length===0 ? <EmptyState icon={<History className="h-10 w-10 text-slate-300" />} title="No routines yet" body="Upload an Excel workbook to create your first routine version." action={<Link href="/admin/upload" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Upload Excel</Link>} /> :
    <div className="space-y-3">{db.routines.map(r => (
      <Card key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div><p className="font-semibold">{r.title} <Badge tone={r.status==='published'?'green':r.status==='archived'?'slate':'amber'}>{r.status} · v{r.version}</Badge></p>
        <p className="mt-1 text-sm text-slate-500">{r.entry_count} classes · {formatDate(r.created_at)} · {r.uploaded_file || '—'} · by {r.uploaded_by || 'admin'}</p></div>
        <div className="flex flex-wrap gap-2">
          {r.status!=='published' && <Button onClick={()=>setStatus(r.id,'published')}>Publish / Roll back to this version</Button>}
          {r.status==='published' && <Button variant="outline" onClick={()=>setStatus(r.id,'archived')}>Unpublish</Button>}
          <Button variant="outline" onClick={()=>replace(r.id)}>Replace with newer version</Button>
        </div>
      </Card>))}</div>}
  </div>;
}
