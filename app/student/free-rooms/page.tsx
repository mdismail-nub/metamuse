'use client';
import { useEffect, useMemo, useState } from 'react';
import { DoorOpen } from 'lucide-react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Badge, Card, EmptyState, Label, Select, Input } from '@/components/ui';
import { loadDB, DB, publishedEntries, refreshFromFirestore, listRooms, isCloudUnavailable, lastCloudError } from '@/lib/store';
import { getSettings, campusDayName, minutesInCampusDay, campusTimeString, isHoliday, DEFAULT_SETTINGS } from '@/lib/settings';
import { freeRoomsAt, isRoomFree, currentClass } from '@/lib/rooms';
import { Room, Settings, timeToMinutes } from '@/lib/types';

/** "YYYY-MM-DD" for `date` in the campus timezone. */
function campusIsoDate(settings: Settings, date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: settings.campusTimezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export default function FreeRoomsPage() {
  return <Shell><RequireAuth roles={['student','admin','teacher']}><Inner /></RequireAuth></Shell>;
}
function Inner() {
  const [db, setDb] = useState<DB | null>(null);
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [building, setBuilding] = useState('');
  const [type, setType] = useState('');
  const [minCapacity, setMinCapacity] = useState('');
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const local = loadDB(); setDb(local);
    refreshFromFirestore(local).then(setDb).catch((e) => setCloudError(e instanceof Error ? e.message : String(e)));
    listRooms().then(setRooms).catch((e) => setError(e instanceof Error ? e.message : String(e)));
    getSettings().then(setSettings).catch(() => {});
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const entries = useMemo(() => db ? publishedEntries(db) : [], [db]);
  const dayName = campusDayName(now, settings.campusTimezone);
  const nowMin = minutesInCampusDay(settings, now);
  const isoDate = campusIsoDate(settings, now);
  const holiday = isHoliday(settings, isoDate);
  const opStart = timeToMinutes(settings.operatingHours.start);
  const opEnd = timeToMinutes(settings.operatingHours.end);
  const outsideHours = nowMin < opStart || nowMin >= opEnd;
  const publishedVersions = useMemo(() => {
    if (!db) return [];
    return db.routines.filter(r => r.status === 'published').map(r => `${r.title} v${r.version}`);
  }, [db]);

  // Availability is computed ONLY from the admin-managed room inventory
  // (rooms collection) + published routine entries, via lib/rooms.ts.
  // Inventory is never inferred from one upload. Half-open intervals:
  // a room is free at the exact end of a class.
  const availability = useMemo(() => {
    if (!rooms) return [];
    return freeRoomsAt(rooms, entries, settings, now)
      .filter(info => info.room.listed) // exclude inactive (helper) + unlisted (here)
      .map(info => ({
        ...info,
        // Double-checked with the single-room predicate: never label a room
        // free while a published class is active there.
        free: isRoomFree(info.room, entries, nowMin, dayName),
        occupying: currentClass(info.room, entries, nowMin, dayName),
      }));
  }, [rooms, entries, settings, now, nowMin, dayName]);

  const buildings = useMemo(() => [...new Set((rooms ?? []).map(r => r.building).filter(Boolean))].sort(), [rooms]);
  const filtered = availability.filter(a => {
    if (building && a.room.building !== building) return false;
    if (type && a.room.type !== type) return false;
    if (minCapacity && a.room.capacity < parseInt(minCapacity, 10)) return false;
    return true;
  });
  const freeCount = filtered.filter(a => a.free).length;
  const cloudUnavailable = cloudError !== null || isCloudUnavailable();
  const loading = db === null || rooms === null;

  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Free Rooms</h1>
      <p className="text-sm text-slate-500">As of {dayName}, {campusTimeString(settings, now)} campus time ({settings.campusTimezone}){publishedVersions.length ? ` · Published routine: ${publishedVersions.join('; ')}` : ' · No routine published yet'}.</p>
      <p className="mt-1 text-sm text-slate-500">Availability is based on the published routine and does not reserve the room.</p>
    </div>
    {cloudUnavailable && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200" role="alert">Cloud data unavailable — changes are not saved{cloudError || lastCloudError ? `: ${cloudError || lastCloudError}` : ''}</div>}
    {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</div>}
    {holiday && <Card className="p-5"><h2 className="font-semibold">Holiday — {isoDate}</h2><p className="mt-1 text-sm text-slate-500">Today is a campus holiday, so no classes are scheduled. Rooms below are shown as free, but the campus may be closed — check with the administration before going.</p></Card>}
    {outsideHours && !holiday && <Card className="p-5"><h2 className="font-semibold">Outside operating hours</h2><p className="mt-1 text-sm text-slate-500">Campus operating hours are {settings.operatingHours.start}–{settings.operatingHours.end}. No classes are scheduled now; rooms are shown as free until {settings.operatingHours.end}.</p></Card>}
    <Card className="grid gap-4 p-5 sm:grid-cols-3">
      <div><Label>Building</Label><Select value={building} onChange={e=>setBuilding(e.target.value)}><option value="">All buildings</option>{buildings.map(b=><option key={b} value={b}>{b}</option>)}</Select></div>
      <div><Label>Room type</Label><Select value={type} onChange={e=>setType(e.target.value)}><option value="">All types</option><option value="classroom">Classroom</option><option value="lab">Lab</option><option value="auditorium">Auditorium</option><option value="other">Other</option></Select></div>
      <div><Label>Minimum capacity</Label><Input type="number" min={0} value={minCapacity} onChange={e=>setMinCapacity(e.target.value)} placeholder="e.g. 30" /></div>
    </Card>
    {loading ? <div className="space-y-3"><div className="h-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /><div className="h-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /></div>
    : rooms.length === 0 ? <EmptyState icon={<DoorOpen className="h-10 w-10 text-slate-300" />} title="No rooms in the inventory yet" body="An admin needs to add rooms in Admin → Rooms before availability can be shown. Rooms are never guessed from a routine upload." />
    : filtered.length === 0 ? <EmptyState title="No rooms match these filters" body="Try a different building, type or capacity." action={<button onClick={()=>{setBuilding('');setType('');setMinCapacity('');}} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white">Clear filters</button>} />
    : <>
      <p className="text-sm text-slate-500">{freeCount} of {filtered.length} room(s) free now · {entries.filter(e=>e.day===dayName).length} class(es) scheduled today{entries.length === 0 ? ' (no routine published — every room is shown free)' : ''}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{filtered.map(a => (
        <Card key={a.room.id} className="p-5">
          <div className="flex items-start justify-between gap-2">
            <div><p className="font-semibold">{a.room.name}</p><p className="text-sm text-slate-500">{a.room.building} · {a.room.type} · seats {a.room.capacity}</p></div>
            <Badge tone={a.free ? 'green' : 'red'}>{a.free ? 'Free' : 'Occupied'}</Badge>
          </div>
          {a.free
            ? <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Free until {a.freeUntil}{a.nextClass ? ` · next: ${a.nextClass.course_code} at ${a.nextClass.start_time}` : ' (end of operating hours)'}</p>
            : <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Occupied by {a.occupying?.course_code} {a.occupying?.course_name ? `— ${a.occupying.course_name}` : ''} until {a.freeUntil}</p>}
        </Card>))}
      </div>
    </>}
  </div>;
}
