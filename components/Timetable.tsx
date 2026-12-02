'use client';
import { Clock, MapPin, User } from 'lucide-react';
import { DAYS, RoutineEntry, courseColor, timeToMinutes } from '@/lib/types';
import { DEFAULT_SETTINGS, campusDayName, minutesInCampusDay } from '@/lib/settings';
import { formatTime } from '@/lib/excel';
import { Card } from './ui';

export function ClassCard({ e, highlight }: { e: RoutineEntry; highlight?: 'current'|'next' }) {
  return <div className={`rounded-lg border p-3 ${courseColor(e.course_code)}`}>
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs font-bold tracking-wide">{e.course_code}</span>
      {highlight && <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${highlight==='current'?'bg-emerald-600 text-white':'bg-blue-600 text-white'}`}>{highlight==='current'?'● NOW':'NEXT'}</span>}
    </div>
    <p className="mt-1 text-sm font-semibold leading-snug">{e.course_name}</p>
    <div className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
      <p className="flex items-center gap-1.5"><User className="h-3 w-3" />{e.teacher || '—'}</p>
      <p className="flex items-center gap-1.5"><MapPin className="h-3 w-3" />{e.classroom || '—'}</p>
      <p className="flex items-center gap-1.5"><Clock className="h-3 w-3" />{formatTime(e.start_time)} – {formatTime(e.end_time)}</p>
    </div>
  </div>;
}

export function Timetable({ entries, showTodayOnly=false, timezone }: { entries: RoutineEntry[]; showTodayOnly?: boolean; timezone?: string }) {
  // "Today" and "now" are resolved in the CAMPUS timezone, never the
  // browser's local timezone (see lib/settings.ts).
  const tz = timezone || DEFAULT_SETTINGS.campusTimezone;
  const now = new Date();
  const today = campusDayName(now, tz);
  const nowMin = minutesInCampusDay({ ...DEFAULT_SETTINGS, campusTimezone: tz }, now);
  const days = showTodayOnly ? [today] : DAYS;
  const currentId = (() => {
    const t = entries.find(e => e.day===today && timeToMinutes(e.start_time) <= nowMin && nowMin < timeToMinutes(e.end_time));
    return t?.id;
  })();
  const nextId = (() => {
    const t = entries.filter(e => e.day===today && timeToMinutes(e.start_time) > nowMin).sort((a,b)=>timeToMinutes(a.start_time)-timeToMinutes(b.start_time))[0];
    return t?.id;
  })();
  return <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
    {days.map(day => {
      const list = entries.filter(e=>e.day===day).sort((a,b)=>timeToMinutes(a.start_time)-timeToMinutes(b.start_time));
      return <Card key={day} className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-semibold">{day}</h3>
          {day===today && <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:bg-blue-900/50 dark:text-blue-200">Today</span>}
        </div>
        {list.length===0 ? <p className="rounded-lg bg-slate-50 py-6 text-center text-sm text-slate-400 dark:bg-slate-800/50">No classes</p> :
          <div className="space-y-3">{list.map(e=><ClassCard key={e.id} e={e} highlight={e.id===currentId?'current':e.id===nextId?'next':undefined} />)}</div>}
      </Card>;
    })}
  </div>;
}
