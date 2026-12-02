'use client';
import { useEffect, useState } from 'react';
import { DoorOpen } from 'lucide-react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Badge, Button, Card, EmptyState, Input, Label, Select } from '@/components/ui';
import { listRooms, saveRoom, setRoomActive, isCloudUnavailable, lastCloudError } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { Room } from '@/lib/types';

const EMPTY: Room = { id: '', name: '', building: '', type: 'classroom', capacity: 30, active: true, listed: true };

export default function AdminRoomsPage() {
  return <Shell><RequireAuth roles={['admin']}><Inner /></RequireAuth></Shell>;
}
function Inner() {
  const { user } = useAuth();
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [form, setForm] = useState<Room>(EMPTY);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    try { setRooms(await listRooms()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { void load(); }, []);
  const save = async () => {
    if (!user) return;
    setBusy(true); setError(''); setMsg('');
    try {
      const saved = await saveRoom(form, user.id);
      setMsg(`Room "${saved.name}" saved.`);
      setForm(EMPTY);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const toggleActive = async (room: Room) => {
    if (!user) return;
    setBusy(true); setError('');
    try { await setRoomActive(room.id, !room.active, user.id); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const cloudUnavailable = isCloudUnavailable();
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Rooms</h1><p className="text-sm text-slate-500">Admin-managed room inventory. The free-room finder uses ONLY these rooms — never rooms guessed from a routine upload. Inactive rooms are excluded from availability; unlisted rooms exist but are not advertised to students.</p></div>
    {cloudUnavailable && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200" role="alert">Cloud data unavailable — changes are not saved{lastCloudError ? `: ${lastCloudError}` : ''}</div>}
    {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</div>}
    {msg && <p className="text-sm text-emerald-600">{msg}</p>}
    <Card className="space-y-4 p-5">
      <h2 className="font-semibold">{form.id ? 'Edit room' : 'Add a room'}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><Label>Room name</Label><Input value={form.name} onChange={e=>setForm({...form, name: e.target.value})} placeholder="Room 301" /></div>
        <div><Label>Building</Label><Input value={form.building} onChange={e=>setForm({...form, building: e.target.value})} placeholder="Main Building" /></div>
        <div><Label>Type</Label><Select value={form.type} onChange={e=>setForm({...form, type: e.target.value as Room['type']})}><option value="classroom">Classroom</option><option value="lab">Lab</option><option value="auditorium">Auditorium</option><option value="other">Other</option></Select></div>
        <div><Label>Capacity</Label><Input type="number" min={0} value={form.capacity} onChange={e=>setForm({...form, capacity: parseInt(e.target.value, 10) || 0})} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active} onChange={e=>setForm({...form, active: e.target.checked})} /> Active (inactive rooms are excluded from availability)</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.listed} onChange={e=>setForm({...form, listed: e.target.checked})} /> Listed (unlisted rooms are not advertised to students)</label>
      </div>
      <div className="flex gap-2">
        <Button onClick={save} disabled={busy || !form.name.trim() || !form.building.trim()}>{form.id ? 'Save changes' : 'Add room'}</Button>
        {form.id && <Button variant="ghost" onClick={()=>setForm(EMPTY)}>Cancel edit</Button>}
      </div>
    </Card>
    {rooms === null ? <div className="h-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
    : rooms.length === 0 ? <EmptyState icon={<DoorOpen className="h-10 w-10 text-slate-300" />} title="No rooms yet" body="Add the first room above. Routine uploads never create rooms." />
    : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{rooms.map(r => (
      <Card key={r.id} className="p-5">
        <div className="flex items-start justify-between gap-2">
          <div><p className="font-semibold">{r.name}</p><p className="text-sm text-slate-500">{r.building} · {r.type} · seats {r.capacity}</p></div>
          <Badge tone={r.active ? 'green' : 'red'}>{r.active ? 'Active' : 'Inactive'}</Badge>
        </div>
        <p className="mt-1 text-xs text-slate-400">{r.listed ? 'Listed to students' : 'Unlisted (not advertised)'}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" onClick={()=>setForm(r)}>Edit</Button>
          <Button variant="ghost" onClick={()=>void toggleActive(r)} disabled={busy}>{r.active ? 'Deactivate' : 'Activate'}</Button>
        </div>
      </Card>))}</div>}
    <p className="text-xs text-slate-400">Note: the store exposes no room delete — deactivate a room instead of deleting it, so past routine references to it stay resolvable. All room changes are written to the audit log.</p>
  </div>;
}
