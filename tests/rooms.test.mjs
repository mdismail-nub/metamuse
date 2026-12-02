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
