// Campus settings (Firestore doc `config/settings` when Firebase is
// configured, otherwise the defaults below). All times/days are resolved in
// the campus timezone — never the browser's local timezone.
import { DayName, DAYS, Settings } from './types';
import { getDb } from './firebase';

export const DEFAULT_SETTINGS: Settings = {
  weekStart: 'Saturday',
  campusTimezone: 'Asia/Dhaka',
  operatingHours: { start: '08:00', end: '18:00' },
  holidays: [],
  teacherContactVisibility: 'students',
};

export const SETTINGS_DOC_PATH = 'config/settings';

/** Merge a partial / stored settings object onto the defaults, discarding
 *  values of the wrong shape so a corrupt doc can never break the app. */
export function coerceSettings(raw: unknown): Settings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings>;
  const weekStart: DayName = DAYS.includes(s.weekStart as DayName) ? (s.weekStart as DayName) : DEFAULT_SETTINGS.weekStart;
  const campusTimezone = typeof s.campusTimezone === 'string' && s.campusTimezone.trim()
    ? s.campusTimezone.trim() : DEFAULT_SETTINGS.campusTimezone;
  const hhmm = (v: unknown, fallback: string) =>
    typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : fallback;
  const operatingHours = {
    start: hhmm(s.operatingHours?.start, DEFAULT_SETTINGS.operatingHours.start),
    end: hhmm(s.operatingHours?.end, DEFAULT_SETTINGS.operatingHours.end),
  };
  const holidays = Array.isArray(s.holidays)
    ? s.holidays.filter((h): h is string => typeof h === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h))
    : [];
  const teacherContactVisibility =
    s.teacherContactVisibility === 'public' || s.teacherContactVisibility === 'students' || s.teacherContactVisibility === 'hidden'
      ? s.teacherContactVisibility : DEFAULT_SETTINGS.teacherContactVisibility;
  return { weekStart, campusTimezone, operatingHours, holidays, teacherContactVisibility };
}

export function isHoliday(settings: Settings, isoDate: string): boolean {
  return settings.holidays.includes(isoDate);
}

/**
 * Read settings from Firestore (`config/settings`) when Firebase is
 * configured; otherwise return the defaults. Never throws for a missing doc
 * or a read error — callers get usable defaults and the error is logged.
 * (Admin writes go through `saveCloudSettings` in lib/store.ts, which
 * enforces the admin permission; this module does not enforce roles.)
 */
export async function getSettings(): Promise<Settings> {
  const fs = getDb();
  if (!fs) return { ...DEFAULT_SETTINGS, holidays: [...DEFAULT_SETTINGS.holidays] };
  try {
    const { doc, getDoc } = await import('firebase/firestore');
    const snap = await getDoc(doc(fs, 'config', 'settings'));
    if (!snap.exists()) return { ...DEFAULT_SETTINGS, holidays: [...DEFAULT_SETTINGS.holidays] };
    return coerceSettings(snap.data());
  } catch (e) {
    console.error('[settings] failed to read config/settings, using defaults:', e);
    return { ...DEFAULT_SETTINGS, holidays: [...DEFAULT_SETTINGS.holidays] };
  }
}

/** Persist settings to Firestore (`config/settings`). Throws when Firebase
 *  is not configured or the write fails — callers must surface the error. */
export async function saveSettings(settings: Settings): Promise<Settings> {
  const next = coerceSettings(settings);
  const fs = getDb();
  if (!fs) throw new Error('Firebase is not configured — settings cannot be saved to the cloud.');
  const { doc, setDoc } = await import('firebase/firestore');
  await setDoc(doc(fs, 'config', 'settings'), { ...next, updatedAt: new Date().toISOString() }, { merge: true });
  return next;
}

/** The current instant. A `Date` is timezone-agnostic; the campus timezone
 *  only matters when deriving the day name / minutes from it (below). */
export function campusNow(_settings?: Settings): Date {
  return new Date();
}

const WEEKDAY_FORMAT = (tz: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' });

/** Day name (Saturday…Friday) of `date` in the given IANA timezone. */
export function campusDayName(date: Date, tz: string): DayName {
  const name = WEEKDAY_FORMAT(tz).format(date);
  return (DAYS.includes(name as DayName) ? name : 'Saturday') as DayName;
}

const TIME_FORMAT = (tz: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });

/** Minutes since midnight in the campus timezone (0–1439). */
export function minutesInCampusDay(settings: Settings, date: Date = new Date()): number {
  const parts = TIME_FORMAT(settings.campusTimezone).formatToParts(date);
  const hour = Number(parts.find(p => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find(p => p.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

/** "HH:MM" for a minutes-since-midnight value. */
export function minutesToTime(minutes: number): string {
  const m = Math.max(0, Math.min(24 * 60, Math.round(minutes)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** "HH:MM" wall-clock time of `date` in the campus timezone. */
export function campusTimeString(settings: Settings, date: Date = new Date()): string {
  return minutesToTime(minutesInCampusDay(settings, date));
}
