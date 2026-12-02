// Room availability — pure functions, no Firestore calls.
// The caller (lib/store.ts) supplies the rooms and the published entries.
// Time model: half-open intervals [start, end). A room is occupied when a
// published entry's interval contains `now`; at the exact end time the room
// is free unless another class starts at that same minute.
import { DayName, Room, RoutineEntry, Settings, timeToMinutes } from './types';
import { campusDayName, minutesInCampusDay, minutesToTime } from './settings';

export interface RoomFreeInfo {
  room: Room;
  /** "HH:MM" — if the room is free now, when the next class starts (or the
   *  operating-hours end if none); if occupied, when the current class ends. */
  freeUntil: string;
  /** The next class starting after now today, or null. */
  nextClass: RoutineEntry | null;
}

export interface RoomDayStatus {
  room: Room;
  /** Today's classes in this room, sorted by start time. */
  classes: RoutineEntry[];
  /** Free ranges within operating hours, as "HH:MM" pairs. */
  freeRanges: { start: string; end: string }[];
}

/** Does this entry occupy this room? Matches by room id, or by normalized
 *  classroom name when the entry has no roomId (legacy / Excel rows). */
export function entryOccupiesRoom(entry: RoutineEntry, room: Room): boolean {
  if (entry.roomId) return entry.roomId === room.id;
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  return norm(entry.classroom) === norm(room.name);
}

/** Entries for `room` on `dayName`, sorted by start time. */
export function entriesForRoomOnDay(
  room: Room, entries: RoutineEntry[], dayName: DayName | string,
): RoutineEntry[] {
  return entries
    .filter(e => e.day === dayName && entryOccupiesRoom(e, room))
    .sort((a, b) => timeToMinutes(a.start_time) - timeToMinutes(b.start_time));
}

/** Is `room` free at `nowMinutes` (minutes since midnight) on `dayName`?
 *  Half-open: occupied iff start <= now < end. */
export function isRoomFree(
  room: Room, entries: RoutineEntry[], nowMinutes: number, dayName: DayName | string,
): boolean {
  return !entriesForRoomOnDay(room, entries, dayName).some(e => {
    const start = timeToMinutes(e.start_time);
    const end = timeToMinutes(e.end_time);
    return start >= 0 && end > start && start <= nowMinutes && nowMinutes < end;
  });
}

/** The class occupying `room` at `nowMinutes` on `dayName`, if any. */
export function currentClass(
  room: Room, entries: RoutineEntry[], nowMinutes: number, dayName: DayName | string,
): RoutineEntry | null {
  return entriesForRoomOnDay(room, entries, dayName).find(e => {
    const start = timeToMinutes(e.start_time);
    const end = timeToMinutes(e.end_time);
    return start >= 0 && end > start && start <= nowMinutes && nowMinutes < end;
  }) ?? null;
}

/**
 * Availability of every active room at `now` (a Date, resolved in the
 * campus timezone from `settings`). Inactive rooms are excluded; rooms with
 * `listed: false` are still returned (they exist, just aren't advertised).
 */
export function freeRoomsAt(
  rooms: Room[], entries: RoutineEntry[], settings: Settings, now: Date = new Date(),
): RoomFreeInfo[] {
  const tz = settings.campusTimezone;
  const dayName = campusDayName(now, tz);
  const nowMinutes = minutesInCampusDay(settings, now);
  const opEnd = timeToMinutes(settings.operatingHours.end);
  return rooms
    .filter(r => r.active)
    .map(room => {
      const todays = entriesForRoomOnDay(room, entries, dayName);
      const current = currentClass(room, entries, nowMinutes, dayName);
      const nextClass = todays.find(e => timeToMinutes(e.start_time) > nowMinutes) ?? null;
      const freeUntil = current
        ? current.end_time
        : nextClass
          ? nextClass.start_time
          : minutesToTime(opEnd >= 0 ? opEnd : 18 * 60);
      return { room, freeUntil, nextClass };
    });
}

/** Per-room schedule for one day, with free ranges inside operating hours. */
export function roomStatusForDay(
  rooms: Room[], entries: RoutineEntry[], dayName: DayName | string, settings?: Settings,
): RoomDayStatus[] {
  const opStart = settings ? timeToMinutes(settings.operatingHours.start) : 8 * 60;
  const opEnd = settings ? timeToMinutes(settings.operatingHours.end) : 18 * 60;
  return rooms.map(room => {
    const classes = entriesForRoomOnDay(room, entries, dayName);
    const freeRanges: { start: string; end: string }[] = [];
    let cursor = opStart;
    for (const c of classes) {
      const start = timeToMinutes(c.start_time);
      const end = timeToMinutes(c.end_time);
      if (start > cursor) freeRanges.push({ start: minutesToTime(cursor), end: minutesToTime(start) });
      cursor = Math.max(cursor, end);
    }
    if (cursor < opEnd) freeRanges.push({ start: minutesToTime(cursor), end: minutesToTime(opEnd) });
    return { room, classes, freeRanges };
  });
}
