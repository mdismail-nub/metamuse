'use client';
import { useEffect, useState } from 'react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Button, Card, Input, Label, Select } from '@/components/ui';
import { isFirebaseConfigured } from '@/lib/firebase';
import { loadDB, saveDB, emptyDB, getCloudSettings, saveCloudSettings, isCloudUnavailable, lastCloudError } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { DAYS, DayName, Settings } from '@/lib/types';
import { DEFAULT_SETTINGS, coerceSettings } from '@/lib/settings';

export default function SettingsPage() {
  return <Shell><RequireAuth roles={['admin']}><Inner /></RequireAuth></Shell>;
}
function Inner() {
  const { user } = useAuth();
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [count, setCount] = useState(0);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [holidaysText, setHolidaysText] = useState('');
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setCount(loadDB().routines.length);
    getCloudSettings().then(s => { setSettings(s); setHolidaysText(s.holidays.join('\n')); setSettingsLoaded(true); }).catch(() => setSettingsLoaded(true));
  }, []);

  const exportLocalDb = () => {
    const db = loadDB();
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `metamuse-local-db-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    setMsg('Local database exported as JSON (this browser’s local copy only).');
  };

  const saveSettings = async () => {
    if (!user) return;
    setBusy(true); setMsg(''); setError('');
    try {
      const holidays = holidaysText.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
      const next = coerceSettings({ ...settings, holidays });
      const saved = await saveCloudSettings(next, user.id);
      setSettings(saved); setHolidaysText(saved.holidays.join('\n'));
      setMsg('Campus settings saved.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const cloudUnavailable = isCloudUnavailable();
  return <div className="max-w-xl space-y-6"><h1 className="text-2xl font-bold">Settings</h1>
    {cloudUnavailable && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200" role="alert">Cloud data unavailable — changes are not saved{lastCloudError ? `: ${lastCloudError}` : ''}</div>}
    {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</div>}
    {msg && <p className="text-sm text-emerald-600">{msg}</p>}
    <Card className="space-y-2 p-5"><h2 className="font-semibold">Data &amp; storage</h2>
      <p className="text-sm text-slate-500">Firebase: <b>{isFirebaseConfigured ? 'configured' : 'not configured'}</b> — {isFirebaseConfigured ? 'routines are synced to Firestore when published.' : 'the app stores data in this browser (localStorage). Set the NEXT_PUBLIC_FIREBASE_* vars in .env.local to enable Firebase.'}</p>
      <p className="text-sm text-slate-500">{count} routine version(s) stored locally.</p>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button variant="outline" onClick={exportLocalDb}>Export local DB (JSON)</Button>
        <Button variant="danger" onClick={()=>{ if (confirm('Delete all local MetaMuse data (routines, departments, teachers, users)? This cannot be undone.')) { saveDB(emptyDB); setMsg('Local data cleared.'); setCount(0); } }}>Clear all local data</Button>
      </div>
      <p className="text-xs text-slate-400">Export downloads this browser’s local database (the localStorage cache / local-demo store) as JSON. It does not export Firestore.</p>
    </Card>
    <Card className="space-y-4 p-5"><h2 className="font-semibold">Campus settings</h2>
      <p className="text-sm text-slate-500">Saved to Firestore (<code>config/settings</code>) — admin only. {!isFirebaseConfigured && 'Firebase is not configured in this browser, so saving will fail here; the form still shows the current defaults.'}</p>
      {!settingsLoaded ? <p className="text-sm text-slate-500">Loading settings…</p> : <>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Label>Week starts on</Label><Select value={settings.weekStart} onChange={e=>setSettings({...settings, weekStart: e.target.value as DayName})}><DaysOptions /></Select></div>
          <div><Label>Campus timezone (IANA)</Label><Input value={settings.campusTimezone} onChange={e=>setSettings({...settings, campusTimezone: e.target.value})} placeholder="Asia/Dhaka" /></div>
          <div><Label>Operating hours — start</Label><Input type="time" value={settings.operatingHours.start} onChange={e=>setSettings({...settings, operatingHours: {...settings.operatingHours, start: e.target.value}})} /></div>
          <div><Label>Operating hours — end</Label><Input type="time" value={settings.operatingHours.end} onChange={e=>setSettings({...settings, operatingHours: {...settings.operatingHours, end: e.target.value}})} /></div>
          <div><Label>Teacher contact visibility</Label><Select value={settings.teacherContactVisibility} onChange={e=>setSettings({...settings, teacherContactVisibility: e.target.value as Settings['teacherContactVisibility']})}><option value="public">Public — anyone</option><option value="students">Students — any signed-in user</option><option value="hidden">Hidden — owner / admin only</option></Select></div>
        </div>
        <div><Label>Holidays — one ISO date (YYYY-MM-DD) per line</Label><textarea className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900" rows={4} value={holidaysText} onChange={e=>setHolidaysText(e.target.value)} placeholder={'2026-12-16\n2026-12-25'} /></div>
        <Button onClick={saveSettings} disabled={busy}>Save campus settings</Button>
      </>}
    </Card>
    <Card className="space-y-2 p-5"><h2 className="font-semibold">About</h2><p className="text-sm text-slate-500">MetaMuse MVP 1.0.0 · Next.js 14 · Tailwind CSS · SheetJS · Firebase (Firestore + Auth). See README.md for deployment and the Excel format guide.</p></Card>
  </div>;
}
function DaysOptions() {
  return <>{DAYS.map(d => <option key={d} value={d}>{d}</option>)}</>;
}
