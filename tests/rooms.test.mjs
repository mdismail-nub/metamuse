// Room availability tests — node:test + node:assert, no network, no Firebase.
// Loads the real lib/rooms.ts the same way tests/excel.test.mjs does:
// compile lib/rooms.ts + lib/settings.ts + lib/types.ts + lib/firebase.ts
// with the project's TypeScript to .tmp-rooms-test/ and import the JS.
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = path.join(root, '.tmp-rooms-test');
fs.rmSync(outDir, { recursive: true, force: true });
execSync(
  `npx tsc lib/rooms.ts lib/settings.ts lib/types.ts lib/firebase.ts --outDir ${outDir} --module commonjs --target es2020 --esModuleInterop --skipLibCheck --moduleResolution node`,
  { cwd: root, stdio: 'inherit' },
);
const rooms = await import(path.join(outDir, 'rooms.js'));
const settingsMod = await import(path.join(outDir, 'settings.js'));
const { isRoomFree, freeRoomsAt, currentClass, roomStatusForDay, entriesForRoomOnDay, entryOccupiesRoom } = rooms;
const { DEFAULT_SETTINGS, campusDayName, minutesInCampusDay } = settingsMod;

const settings = { ...DEFAULT_SETTINGS, holidays: [...DEFAULT_SETTINGS.holidays] };

const room301 = { id: 'room-301', name: 'Room 301', building: 'Main', type: 'classroom', capacity: 40, active: true, listed: true };
const lab1 = { id: 'room-lab1', name: 'Lab 1', building: 'Main', type: 'lab', capacity: 30, active: true, listed: true };
const unlisted = { id: 'room-999', name: 'Room 999', building: 'Annex', type: 'classroom', capacity: 10, active: true, listed: false };
const inactive = { id: 'room-old', name: 'Old Room', building: 'Annex', type: 'classroom', capacity: 10, active: false, listed: true };

// Saturday classes in Room 301: 09:00-10:30 and 10:45-12:15 (15-min gap).
// A Friday class in the same room: 09:00-10:30.
function entry(over = {}) {
  return {
    id: 'e1', routine_id: 'r1', department: 'CSE', semester: 3, section: 'A',
    course_code: 'CSE301', course_name: 'DBMS', teacher: 'Dr. Ayesha Rahman',
    classroom: 'Room 301', day: 'Saturday', start_time: '09:00', end_time: '10:30',
    roomId: 'room-301', ...over,
  };
}
const entries = [
  entry(),
  entry({ id: 'e2', course_code: 'CSE303', course_name: 'Data Structures', start_time: '10:45', end_time: '12:15' }),
  entry({ id: 'e3', course_code: 'EEE201', course_name: 'Circuit Theory', day: 'Friday', start_time: '09:00', end_time: '10:30' }),
];

// Friday 2026-12-04 09:00 and Saturday 2026-12-05 09:00 in Asia/Dhaka
// (UTC+6, so 03:00 UTC). Verified: 2026-12-04 is a Friday, 2026-12-05 a Saturday.
const fri0900 = new Date('2026-12-04T03:00:00Z');
const sat0900 = new Date('2026-12-05T03:00:00Z');
const sat1030 = new Date('2026-12-05T04:30:00Z');
const sat0930 = new Date('2026-12-05T03:30:00Z');
const sat1035 = new Date('2026-12-05T04:35:00Z');
const sat0700 = new Date('2026-12-05T01:00:00Z');
const sat1900 = new Date('2026-12-05T13:00:00Z');

test('campus day/time helpers resolve in Asia/Dhaka, not the host timezone', () => {
  assert.equal(campusDayName(sat0900, 'Asia/Dhaka'), 'Saturday');
  assert.equal(campusDayName(fri0900, 'Asia/Dhaka'), 'Friday');
  assert.equal(minutesInCampusDay(settings, sat0900), 9 * 60);
  assert.equal(minutesInCampusDay(settings, sat1030), 10 * 60 + 30);
  assert.equal(settings.weekStart, 'Saturday');
  assert.equal(settings.campusTimezone, 'Asia/Dhaka');
  assert.deepEqual(settings.operatingHours, { start: '08:00', end: '18:00' });
});

test('occupied at class start (half-open: start is inclusive)', () => {
  assert.equal(isRoomFree(room301, entries, 9 * 60, 'Saturday'), false);
  assert.equal(currentClass(room301, entries, 9 * 60, 'Saturday')?.course_code, 'CSE301');
});

test('occupied during a class', () => {
  assert.equal(isRoomFree(room301, entries, 9 * 60 + 30, 'Saturday'), false);
  assert.equal(minutesInCampusDay(settings, sat0930), 9 * 60 + 30);
  const info = freeRoomsAt([room301], entries, settings, sat0930);
  assert.equal(info.length, 1);
  assert.equal(info[0].freeUntil, '10:30', 'occupied room frees at the current class end');
});

test('free at the exact class end (half-open: end is exclusive)', () => {
  assert.equal(isRoomFree(room301, entries, 10 * 60 + 30, 'Saturday'), true);
  assert.equal(currentClass(room301, entries, 10 * 60 + 30, 'Saturday'), null);
  const info = freeRoomsAt([room301], entries, settings, sat1030);
  assert.equal(info[0].freeUntil, '10:45', 'free room frees until the next class starts');
  assert.equal(info[0].nextClass?.course_code, 'CSE303');
});

test('free in a gap between classes', () => {
  assert.equal(isRoomFree(room301, entries, 10 * 60 + 35, 'Saturday'), true);
  const info = freeRoomsAt([room301], entries, settings, sat1035);
  assert.equal(info[0].nextClass?.course_code, 'CSE303');
  assert.equal(info[0].freeUntil, '10:45');
});

test('outside operating hours: no class occupies the room', () => {
  assert.equal(isRoomFree(room301, entries, 7 * 60, 'Saturday'), true);
  assert.equal(isRoomFree(room301, entries, 19 * 60, 'Saturday'), true);
  assert.equal(minutesInCampusDay(settings, sat0700), 7 * 60);
  assert.equal(minutesInCampusDay(settings, sat1900), 19 * 60);
  // freeRanges are clipped to operating hours (08:00-18:00).
  const status = roomStatusForDay([room301], entries, 'Saturday', settings);
  assert.deepEqual(status[0].freeRanges, [
    { start: '08:00', end: '09:00' },
    { start: '10:30', end: '10:45' },
    { start: '12:15', end: '18:00' },
  ]);
});

test('week boundary Friday -> Saturday: same clock time, different day', () => {
  // Friday 09:00: the Friday class occupies Room 301.
  assert.equal(isRoomFree(room301, entries, 9 * 60, 'Friday'), false);
  assert.equal(currentClass(room301, entries, 9 * 60, 'Friday')?.course_code, 'EEE201');
  // Saturday 09:00: the Saturday class occupies it (a different class).
  assert.equal(isRoomFree(room301, entries, 9 * 60, 'Saturday'), false);
  assert.equal(currentClass(room301, entries, 9 * 60, 'Saturday')?.course_code, 'CSE301');
  // A room with no Friday class is free on Friday at the same time.
  assert.equal(isRoomFree(lab1, entries, 9 * 60, 'Friday'), true);
  // And on a day with no routine at all (e.g. no Thursday entries) it is free.
  assert.equal(isRoomFree(room301, entries, 9 * 60, 'Thursday'), true);
  // freeRoomsAt resolves the day from the Date in the campus timezone.
  const fri = freeRoomsAt([room301], entries, settings, fri0900);
  const sat = freeRoomsAt([room301], entries, settings, sat0900);
  assert.equal(fri[0].freeUntil, '10:30');
  assert.equal(sat[0].freeUntil, '10:30');
});

test('freeRoomsAt excludes inactive rooms; unlisted rooms are returned (not advertised)', () => {
  const all = freeRoomsAt([room301, lab1, unlisted, inactive], entries, settings, sat1035);
  assert.deepEqual(all.map(i => i.room.id).sort(), ['room-301', 'room-999', 'room-lab1']);
  assert.ok(!all.some(i => i.room.id === 'room-old'), 'inactive rooms are excluded');
  // The free-rooms page filters listed rooms for display; the helper keeps
  // unlisted ones so callers can decide (see app/student/free-rooms).
  assert.ok(all.some(i => i.room.id === 'room-999' && i.room.listed === false));
});

test('entryOccupiesRoom matches by roomId, or by normalised classroom name', () => {
  assert.equal(entryOccupiesRoom(entry(), room301), true);
  assert.equal(entryOccupiesRoom(entry({ roomId: undefined, classroom: 'room 301' }), room301), true);
  assert.equal(entryOccupiesRoom(entry({ roomId: undefined, classroom: 'Room 301' }), room301), true);
  assert.equal(entryOccupiesRoom(entry({ roomId: 'room-lab1' }), room301), false);
  assert.equal(entryOccupiesRoom(entry({ roomId: undefined, classroom: 'Lab 1' }), room301), false);
  assert.deepEqual(entriesForRoomOnDay(room301, entries, 'Saturday').map(e => e.id), ['e1', 'e2']);
  assert.deepEqual(entriesForRoomOnDay(room301, entries, 'Friday').map(e => e.id), ['e3']);
});

// Wednesday 2026-12-02 09:00, Saturday 2026-12-05 10:29 and 12:15 in
// Asia/Dhaka (UTC+6). Verified: 2026-12-02 is a Wednesday.
const wed0900 = new Date('2026-12-02T03:00:00Z');
const sat0859 = new Date('2026-12-05T02:59:00Z');
const sat1215 = new Date('2026-12-05T06:15:00Z');

// Back-to-back classes in Room 301: 09:00-10:30 then 10:30-12:00, no gap.
const backToBack = [
  entry(),
  entry({ id: 'e4', course_code: 'CSE305', course_name: 'Operating Systems', start_time: '10:30', end_time: '12:00' }),
];

test('a day with no classes at all (Wednesday): every active room is free all day', () => {
  assert.equal(campusDayName(wed0900, 'Asia/Dhaka'), 'Wednesday');
  assert.deepEqual(entriesForRoomOnDay(room301, entries, 'Wednesday'), []);
  assert.equal(isRoomFree(room301, entries, 9 * 60, 'Wednesday'), true);
  assert.equal(currentClass(room301, entries, 9 * 60, 'Wednesday'), null);
  const info = freeRoomsAt([room301, lab1], entries, settings, wed0900);
  assert.equal(info.length, 2);
  for (const i of info) {
    assert.equal(i.freeUntil, '18:00', 'no classes today: free until operating-hours end');
    assert.equal(i.nextClass, null, 'no classes today: no next class');
  }
  // The whole operating day is one free range.
  const status = roomStatusForDay([room301, lab1], entries, 'Wednesday', settings);
  for (const s of status) {
    assert.deepEqual(s.classes, []);
    assert.deepEqual(s.freeRanges, [{ start: '08:00', end: '18:00' }]);
  }
});

test('free at the exact end of the last class: freeUntil is the operating-hours end', () => {
  assert.equal(isRoomFree(room301, entries, 12 * 60 + 15, 'Saturday'), true);
  assert.equal(currentClass(room301, entries, 12 * 60 + 15, 'Saturday'), null);
  const info = freeRoomsAt([room301], entries, settings, sat1215);
  assert.equal(info[0].freeUntil, '18:00', 'last class ended: free until operating-hours end');
  assert.equal(info[0].nextClass, null, 'last class ended: no next class today');
  const status = roomStatusForDay([room301], entries, 'Saturday', settings);
  assert.deepEqual(status[0].freeRanges.at(-1), { start: '12:15', end: '18:00' });
});

test('back-to-back classes (end 10:30 / start 10:30): no gap at the boundary', () => {
  // Before the first class the room is free until it starts.
  assert.equal(isRoomFree(room301, backToBack, 8 * 60 + 59, 'Saturday'), true);
  const before = freeRoomsAt([room301], backToBack, settings, sat0859);
  assert.equal(before[0].freeUntil, '09:00');
  assert.equal(before[0].nextClass?.course_code, 'CSE301');
  // AT 10:30 the room is NOT free: half-open intervals make the start
  // inclusive, so the 10:30 class is already in session. (A "free at
  // 10:30" expectation would contradict [start, end) — the correct
  // boundary behaviour is: occupied by the class starting at 10:30.)
  assert.equal(isRoomFree(room301, backToBack, 10 * 60 + 30, 'Saturday'), false);
  assert.equal(currentClass(room301, backToBack, 10 * 60 + 30, 'Saturday')?.course_code, 'CSE305');
  const at = freeRoomsAt([room301], backToBack, settings, sat1030);
  assert.equal(at[0].freeUntil, '12:00', 'occupied room frees at the current class end');
  assert.equal(at[0].nextClass, null, 'no class starts after 10:30');
  // The day status has no free range at the boundary — only before the
  // first class and after the last.
  const status = roomStatusForDay([room301], backToBack, 'Saturday', settings);
  assert.deepEqual(status[0].freeRanges, [
    { start: '08:00', end: '09:00' },
    { start: '12:00', end: '18:00' },
  ]);
});
