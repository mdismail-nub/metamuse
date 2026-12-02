'use client';
import { useEffect, useState } from 'react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Button, Card } from '@/components/ui';
import { isFirebaseConfigured } from '@/lib/firebase';
import { loadDB, saveDB, emptyDB } from '@/lib/store';

export default function SettingsPage() {
  return <Shell><RequireAuth><Inner /></RequireAuth></Shell>;
}
function Inner() {
  const [msg, setMsg] = useState('');
  const [count, setCount] = useState(0);
  useEffect(() => setCount(loadDB().routines.length), []);
  return <div className="max-w-xl space-y-6"><h1 className="text-2xl font-bold">Settings</h1>
    <Card className="space-y-2 p-5"><h2 className="font-semibold">Data &amp; storage</h2>
      <p className="text-sm text-slate-500">Firebase: <b>{isFirebaseConfigured ? 'configured' : 'not configured'}</b> — {isFirebaseConfigured ? 'routines are synced to Firestore when published.' : 'the app stores data in this browser (localStorage). Set the NEXT_PUBLIC_FIREBASE_* vars in .env.local to enable Firebase.'}</p>
      <p className="text-sm text-slate-500">{count} routine version(s) stored locally.</p>
      <Button variant="danger" onClick={()=>{ if (confirm('Delete all local MetaMuse data (routines, departments, teachers, users)? This cannot be undone.')) { saveDB(emptyDB); setMsg('Local data cleared.'); setCount(0); } }}>Clear all local data</Button>
      {msg && <p className="text-sm text-emerald-600">{msg}</p>}
    </Card>
    <Card className="space-y-2 p-5"><h2 className="font-semibold">About</h2><p className="text-sm text-slate-500">MetaMuse MVP 1.0.0 · Next.js 14 · Tailwind CSS · SheetJS · Firebase (Firestore + Auth). See README.md for deployment and the Excel format guide.</p></Card>
  </div>;
}
