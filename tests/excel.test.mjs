// Excel import hardening tests — node:test + node:assert.
// Loads the real lib/excel.ts the same way scripts/test-excel.mjs does:
// compile lib/excel.ts + lib/types.ts with the project's TypeScript to
// .tmp-excel-test/ and import the resulting JS. No extra dependencies.
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = path.join(root, '.tmp-excel-test');
fs.rmSync(outDir, { recursive: true, force: true });
execSync(`npx tsc lib/excel.ts lib/types.ts --outDir ${outDir} --module commonjs --target es2020 --esModuleInterop --skipLibCheck --moduleResolution node`, { cwd: root, stdio: 'inherit' });
const excel = await import(path.join(outDir, 'excel.js'));
const XLSX = (await import('xlsx')).default;
const {
  parseWorkbook, parseSheet, parseWorkbookFromArrayBuffer, validateWorkbookFile,
  selectSheets, parseTimeValue, parseTimeValueDetailed, parseTimeRange, parseGridCell,
  normalizeDay, normalizeHeader, detectHeaderRow, autoMapHeaders, expandMerged,
  findDuplicates, findConflicts, validateRows, validateRow,
  parseSheetNameHint, matchTeacherName, EXCEL_LIMITS,
} = excel;

function wbFromAoa(aoa, name = 'Routine') {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, name);
  return { wb, ws };
}
const FLAT = [
  ['Department', 'Semester', 'Section', 'Course Code', 'Course Title', 'Faculty', 'Room No', 'Day', 'Time'],
  ['CSE', '3', 'A', 'CSE301', 'Database Management Systems', 'Dr. Ayesha Rahman', 'Room 301', 'Saturday', '09:00-10:30'],
  ['CSE', '3', 'A', 'CSE303', 'Data Structures', 'Prof. Tanvir Hasan', 'Room 301', 'Saturday', '10:45-12:15'],
  ['EEE', '2', 'A', 'EEE201', 'Circuit Theory', 'Eng. Rahim Uddin', 'Room 104', 'Monday', '09:00 AM - 10:30 AM'],
];
function row(over = {}) {
  return {
    department: 'CSE', semester: '3', section: 'A', course_code: 'CSE301',
    course_name: 'Database Management Systems', teacher: 'Dr. Ayesha Rahman',
    classroom: 'Room 301', day: 'Saturday', start_time: '09:00', end_time: '10:30',
    _row: 2, _sheet: 'Routine', _errors: [], ...over,
  };
}

// --- flat + grid import -------------------------------------------------
test('flat import: headers, rows, times and _sheet/_row/source aliases', () => {
  const { wb } = wbFromAoa(FLAT);
  const parses = parseWorkbook(wb);
  assert.equal(parses.length, 1);
  assert.equal(parses[0].layout, 'flat');
  assert.equal(parses[0].needsMetadata, false);
  assert.equal(parses[0].rows.length, 3);
  const r = parses[0].rows[0];
  assert.equal(r.course_code, 'CSE301');
  assert.equal(r.day, 'Saturday');
  assert.equal(r.start_time, '09:00');
  assert.equal(r.end_time, '10:30');
  assert.equal(r._sheet, 'Routine');
  assert.equal(r._row, 2);
  assert.equal(r.worksheet, 'Routine');
  assert.equal(r.sourceRow, 2);
  assert.deepEqual(validateRows(parses[0].rows).invalid, []);
});

test('grid import: days as columns, cells parsed with day + time range', () => {
  const grid = [
    ['Time', 'Saturday', 'Sunday'],
    ['09:00-10:30', 'CSE301 - Database Management Systems - Dr. Ayesha Rahman - Room 301', ''],
    ['10:45-12:15', '', 'CSE303 - Data Structures - Prof. Tanvir Hasan - Room 301'],
  ];
  const { wb } = wbFromAoa(grid, 'CSE 3-1 A');
  const parses = parseWorkbook(wb);
  assert.equal(parses[0].layout, 'grid');
  assert.equal(parses[0].rows.length, 2);
  assert.equal(parses[0].rows[0].day, 'Saturday');
  assert.equal(parses[0].rows[0].start_time, '09:00');
  assert.equal(parses[0].rows[0].course_code, 'CSE301');
  assert.equal(parses[0].rows[1].day, 'Sunday');
  assert.equal(parses[0].rows[1]._sheet, 'CSE 3-1 A');
});

test('grid import without dept/semester/section: flagged, needsMetadata, never auto-filled', () => {
  const grid = [
    ['Time', 'Saturday'],
    ['09:00-10:30', 'CSE301 - Database Management Systems - Dr. Ayesha Rahman - Room 301'],
  ];
  const { wb } = wbFromAoa(grid);
  const p = parseWorkbook(wb)[0];
  assert.equal(p.needsMetadata, true);
  assert.equal(p.rows[0].department, '');
  assert.equal(p.rows[0].semester, '');
  assert.equal(p.rows[0].section, '');
  assert.ok(p.rows[0]._errors.some(e => e.includes('Missing department/semester/section — set a default before publishing')), p.rows[0]._errors.join('; '));
  // Applying a default clears it (what the UI does after admin confirmation).
  const fixed = { ...p.rows[0], department: 'CSE', semester: '3', section: 'A' };
  assert.deepEqual(validateRow(fixed), []);
});

test('parseSheetNameHint parses "CSE 3-1 A" as a suggestion only', () => {
  assert.deepEqual(parseSheetNameHint('CSE 3-1 A'), { department: 'CSE', semester: '3', section: 'A' });
  assert.deepEqual(parseSheetNameHint('EEE 2 B'), { department: 'EEE', semester: '2', section: 'B' });
  assert.deepEqual(parseSheetNameHint('Routine'), {});
});

test('multi-sheet: parseWorkbook returns one parse per sheet; selectSheets unions only selected', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(FLAT), 'Routine');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(FLAT.slice(0, 2)), 'Extra');
  const parses = parseWorkbook(wb);
  assert.equal(parses.length, 2);
  assert.deepEqual(selectSheets(parses, ['Extra']).map(s => s.sheet), ['Extra']);
  assert.equal(selectSheets(parses, ['Extra'])[0].rows.length, 1);
  assert.deepEqual(selectSheets(parses, []), []);
  assert.equal(selectSheets(parses, ['Routine', 'Extra']).reduce((n, s) => n + s.rows.length, 0), 4);
});

test('merged cells are expanded before parsing', () => {
  const aoa = [
    ['Department', 'Semester', 'Section', 'Course Code', 'Course Title', 'Faculty', 'Room No', 'Day', 'Time'],
    ['CSE', '3', 'A', 'CSE301', 'DBMS', 'Dr. X', 'Room 301', 'Saturday', '09:00-10:30'],
    ['', '', '', 'CSE303', 'DS', 'Prof. Y', 'Room 301', 'Saturday', '10:45-12:15'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Routine');
  const rows = parseWorkbook(wb)[0].rows;
  assert.equal(rows[1].department, 'CSE', 'merged department cell fills the row below');
});

test('blank continuation carries dept/semester/section/day only — never teacher/classroom', () => {
  const aoa = [
    ['Department', 'Semester', 'Section', 'Course Code', 'Course Title', 'Faculty', 'Room No', 'Day', 'Time'],
    ['CSE', '3', 'A', 'CSE301', 'DBMS', 'Dr. Ayesha Rahman', 'Room 301', 'Saturday', '09:00-10:30'],
    ['', '', '', 'CSE303', 'DS', '', '', '', '10:45-12:15'],
  ];
  const { wb } = wbFromAoa(aoa);
  const rows = parseWorkbook(wb)[0].rows;
  assert.equal(rows[1].department, 'CSE');
  assert.equal(rows[1].section, 'A');
  assert.equal(rows[1].day, 'Saturday');
  assert.equal(rows[1].teacher, '', 'teacher must NOT carry forward');
  assert.equal(rows[1].classroom, '', 'classroom must NOT carry forward');
  assert.ok(rows[1]._errors.some(e => e.includes('Missing teacher')));
});

test('unparseable rows go to unparseable, never silently dropped', () => {
  // Junk as the FIRST data row (so blank-continuation cannot fill its day).
  const aoa = [FLAT[0], ['', '', '', '', '', '', '', '', 'not-a-time-xyz'], ...FLAT.slice(1)];
  const { wb } = wbFromAoa(aoa);
  const p = parseWorkbook(wb)[0];
  assert.equal(p.rows.length, 3);
  assert.equal(p.unparseable.length, 1);
  assert.equal(p.unparseable[0].row, 2);
  assert.ok(p.unparseable[0].reason.length > 0);
  assert.ok(Array.isArray(p.unparseable[0].raw));
});

test('parseGridCell carries worksheet + sourceRow when supplied', () => {
  const cell = parseGridCell('CSE301 - DBMS - Dr. X - Room 301', 'Saturday', '09:00-10:30', 7, 'GridSheet');
  assert.ok(cell);
  assert.equal(cell._sheet, 'GridSheet');
  assert.equal(cell._row, 7);
  assert.equal(cell.worksheet, 'GridSheet');
  assert.equal(cell.sourceRow, 7);
});

// --- time parsing --------------------------------------------------------
test('Excel serials: 0.375 = 09:00; serials >= 1 are flagged (date part)', () => {
  assert.equal(parseTimeValue(0.375), '09:00');
  assert.equal(parseTimeValue(0.5), '12:00');
  assert.equal(parseTimeValue(0), '00:00');
  const d = parseTimeValueDetailed(1.375);
  assert.equal(d.value, '09:00', 'fractional part is exposed in detailed form');
  assert.ok(d.error, 'serial with a non-zero date part must be flagged');
  assert.equal(parseTimeValue(1.375), '', 'strict wrapper returns empty for a dated serial');
  assert.equal(parseTimeValue(-0.1), '');
  assert.ok(parseTimeValueDetailed(-0.1).error);
});

test('AM/PM rollover: 12:00 AM = 00:00, 12:00 PM = 12:00', () => {
  assert.equal(parseTimeValue('12:00 AM'), '00:00');
  assert.equal(parseTimeValue('12:00 PM'), '12:00');
  assert.equal(parseTimeValue('12:30 AM'), '00:30');
  assert.equal(parseTimeValue('12:30 PM'), '12:30');
  assert.equal(parseTimeValue('9:00 AM'), '09:00');
  assert.equal(parseTimeValue('9:00 PM'), '21:00');
  assert.equal(parseTimeValue('09:00 AM'), '09:00');
});

test('invalid times are rejected, never guessed: 25:00, 9:60, 13 PM', () => {
  assert.equal(parseTimeValue('25:00'), '');
  assert.equal(parseTimeValue('9:60'), '');
  assert.equal(parseTimeValue('13 PM'), '');
  assert.equal(parseTimeValue('24:00'), '');
  assert.equal(parseTimeValue('9:99'), '');
  assert.equal(parseTimeValue('abc'), '');
  for (const v of ['25:00', '9:60', '13 PM']) assert.ok(parseTimeValueDetailed(v).error, v);
});

test('missing-meridiem ambiguity is reported, not guessed', () => {
  assert.equal(parseTimeValue('9'), '');
  const d = parseTimeValueDetailed('9');
  assert.equal(d.ambiguous, true);
  assert.ok(d.error && /mbiguous/i.test(d.error));
  // A full HH:MM value is 24-hour time (as in the sample template), not ambiguous.
  assert.equal(parseTimeValue('09:00'), '09:00');
  assert.equal(parseTimeValueDetailed('09:00').ambiguous, undefined);
});

test('parseTimeRange: hyphen, en-dash, dot separator, AM/PM, single time is an error', () => {
  assert.deepEqual(parseTimeRange('9:00-10:30'), { start: '09:00', end: '10:30' });
  assert.deepEqual(parseTimeRange('09:00 AM - 10:30 AM'), { start: '09:00', end: '10:30' });
  assert.deepEqual(parseTimeRange('9.00–10.30'), { start: '09:00', end: '10:30' });
  assert.deepEqual(parseTimeRange('9:00 to 10:30'), { start: '09:00', end: '10:30' });
  const single = parseTimeRange('09:00');
  assert.equal(single.start, '09:00');
  assert.equal(single.end, '');
  assert.ok(single.error && /End time is missing/i.test(single.error));
  const serial = parseTimeRange(0.375);
  assert.equal(serial.start, '09:00');
  assert.ok(serial.error && /End time is missing/i.test(serial.error));
  assert.ok(parseTimeRange('25:00-26:00').error);
});

// --- validation ----------------------------------------------------------
test('validateRow: required fields, known days, semester 1–12, start < end', () => {
  assert.deepEqual(validateRow(row()), []);
  assert.ok(validateRow(row({ department: '' })).some(e => e.includes('Missing department')));
  assert.ok(validateRow(row({ semester: '13' })).some(e => e.includes('Semester must be a number between 1 and 12')));
  assert.ok(validateRow(row({ semester: 'abc' })).some(e => e.includes('Semester must be a number between 1 and 12')));
  assert.ok(validateRow(row({ semester: '0' })).some(e => e.includes('Semester must be a number between 1 and 12')));
  assert.ok(validateRow(row({ section: '' })).some(e => e.includes('Missing section')));
  assert.ok(validateRow(row({ course_code: '', course_name: '' })).some(e => e.includes('Missing course code')));
  assert.ok(validateRow(row({ teacher: '' })).some(e => e.includes('Missing teacher')));
  assert.ok(validateRow(row({ classroom: '' })).some(e => e.includes('Missing classroom')));
  assert.ok(validateRow(row({ day: 'Funday' })).some(e => e.includes('unrecognised day')));
  assert.ok(validateRow(row({ start_time: '', end_time: '' })).some(e => e.includes('start time')));
  // Reversed interval is an error, never silently fixed by adding 24h.
  assert.ok(validateRow(row({ start_time: '10:30', end_time: '09:00' })).some(e => e.includes('End time is not after start time')));
  assert.ok(validateRow(row({ start_time: '09:00', end_time: '09:00' })).some(e => e.includes('End time is not after start time')));
  // Midnight-crossing interval is likewise an error.
  assert.ok(validateRow(row({ start_time: '23:00', end_time: '01:00' })).some(e => e.includes('End time is not after start time')));
  // Errors include worksheet + row number.
  assert.ok(validateRow(row()).length === 0);
  assert.ok(validateRow(row({ teacher: '' }))[0].includes('Sheet "Routine" row 2'));
});

test('validateRows re-runs validation from scratch (no stale errors)', () => {
  const r = row({ teacher: '' });
  r._errors = ['stale error that must not survive'];
  const { invalid } = validateRows([r]);
  assert.equal(invalid.length, 1);
  assert.ok(!r._errors.some(e => e.includes('stale')));
  assert.ok(r._errors.some(e => e.includes('Missing teacher')));
  const fixed = { ...r, teacher: 'Dr. X' };
  assert.deepEqual(validateRows([fixed]).invalid, []);
});

// --- duplicates / conflicts ----------------------------------------------
test('duplicates: exact and case/whitespace variants are duplicates', () => {
  const a = row();
  const b = row({ department: ' cse ', course_code: 'cse301', _row: 3 });
  assert.equal(findDuplicates([a, b]).length, 1);
  assert.ok(findDuplicates([a, b])[0].message.includes('Routine'));
  assert.equal(findDuplicates([a, row({ course_code: 'CSE303', _row: 3 })]).length, 0);
});

test('adjacent classes (10:30 end / 10:30 start) are NOT an overlap (half-open)', () => {
  const a = row({ end_time: '10:30' });
  const b = row({ course_code: 'CSE303', start_time: '10:30', end_time: '12:00', _row: 3 });
  assert.deepEqual(findConflicts([a, b]), []);
});

test('section overlap only within same dept+semester+section; teacher/room across departments', () => {
  const a = row({ start_time: '09:00', end_time: '10:30' });
  const overlapping = row({ course_code: 'CSE303', start_time: '10:00', end_time: '11:00', _row: 3 });
  const conflicts = findConflicts([a, overlapping]);
  assert.ok(conflicts.some(c => c.type === 'overlap-section'));
  assert.ok(conflicts.some(c => c.type === 'overlap-teacher'));
  assert.ok(conflicts.some(c => c.type === 'overlap-room'));
  assert.ok(conflicts.every(c => c.message.includes('Routine')));
  assert.ok(conflicts.every(c => c.detail && c.detail.length === 2 && c.detail[0].row === 2));
  // Same section name but a different department: no section conflict.
  const otherDept = row({ department: 'EEE', course_code: 'EEE201', teacher: 'Other Teacher', classroom: 'Room 999', start_time: '10:00', end_time: '11:00', _row: 4 });
  assert.ok(!findConflicts([a, otherDept]).some(c => c.type === 'overlap-section'));
  // Same teacher in a different department still conflicts.
  const otherDeptSameTeacher = row({ department: 'EEE', course_code: 'EEE201', classroom: 'Room 999', start_time: '10:00', end_time: '11:00', _row: 4 });
  assert.ok(findConflicts([a, otherDeptSameTeacher]).some(c => c.type === 'overlap-teacher'));
  // Same room in a different department still conflicts.
  const otherDeptSameRoom = row({ department: 'EEE', course_code: 'EEE201', teacher: 'Other Teacher', start_time: '10:00', end_time: '11:00', _row: 4 });
  assert.ok(findConflicts([a, otherDeptSameRoom]).some(c => c.type === 'overlap-room'));
  // Different days never conflict.
  assert.deepEqual(findConflicts([a, row({ day: 'Sunday', start_time: '10:00', end_time: '11:00', _row: 3 })]).filter(c => c.type !== 'duplicate'), []);
});

test('room alias normalisation: "Room 301" vs "room 301" vs "room-301"', () => {
  const a = row({ classroom: 'Room 301', start_time: '09:00', end_time: '10:30' });
  const b = row({ course_code: 'CSE303', teacher: 'Prof. Y', classroom: 'room 301', start_time: '10:00', end_time: '11:00', _row: 3 });
  const c = row({ course_code: 'CSE305', teacher: 'Prof. Z', classroom: 'room-301', start_time: '10:00', end_time: '11:00', _row: 4 });
  assert.ok(findConflicts([a, b]).some(x => x.type === 'overlap-room'));
  assert.ok(findConflicts([a, c]).some(x => x.type === 'overlap-room'));
});

test('conflicts are capped at 100', () => {
  const rows = Array.from({ length: 30 }, (_, i) => row({ course_code: `CSE${300 + i}`, _row: i + 2 }));
  assert.ok(findConflicts(rows).length <= 100);
});

// --- preview edits ---------------------------------------------------------
test('preview edits: clearing a required value re-invalidates; bad time errors', () => {
  const rows = [row()];
  assert.deepEqual(validateRows(rows).invalid, []);
  rows[0] = { ...rows[0], teacher: '' };
  assert.ok(validateRows(rows).invalid.length === 1);
  rows[0] = { ...rows[0], teacher: 'Dr. X', start_time: '25:00' };
  const errs = validateRows(rows).invalid[0]._errors;
  assert.ok(errs.some(e => e.includes('Invalid start time')), errs.join('; '));
  rows[0] = { ...rows[0], start_time: '09:00', end_time: '08:00' };
  assert.ok(validateRows(rows).invalid[0]._errors.some(e => e.includes('End time is not after start time')));
});

// --- teacher matching ------------------------------------------------------
test('matchTeacherName: exact (titles ignored), ambiguous, none', () => {
  const teachers = [
    { id: 't1', fullName: 'Ayesha Rahman' },
    { id: 't2', fullName: 'Ayesha Rahman' },
    { id: 't3', fullName: 'Tanvir Hasan' },
  ];
  const exact = matchTeacherName('Dr. Ayesha Rahman', [{ id: 't1', fullName: 'Ayesha Rahman' }]);
  assert.equal(exact.status, 'exact');
  assert.deepEqual(exact.matches.map(m => m.id), ['t1']);
  assert.equal(matchTeacherName('Dr. Ayesha Rahman', teachers).status, 'ambiguous');
  assert.equal(matchTeacherName('Nobody Known', teachers).status, 'none');
  assert.equal(matchTeacherName('', teachers).status, 'none');
  // Last-name-only candidate is ambiguous (needs a human), not exact.
  assert.equal(matchTeacherName('Rahman', teachers).status, 'ambiguous');
});

// --- file / workbook limits -------------------------------------------------
test('validateWorkbookFile: extension, size, and renamed .txt content', () => {
  assert.equal(validateWorkbookFile({ size: 100, name: 'routine.xlsx' }).ok, true);
  assert.equal(validateWorkbookFile({ size: 100, name: 'notes.txt' }).ok, false);
  assert.equal(validateWorkbookFile({ size: EXCEL_LIMITS.maxBytes + 1, name: 'routine.xlsx' }).ok, false);
  // A .txt renamed to .xlsx: content check must fail it.
  const txt = new TextEncoder().encode('hello, this is not a workbook');
  assert.equal(validateWorkbookFile({ size: txt.length, name: 'fake.xlsx' }, txt).ok, false);
  // A real workbook's bytes pass the content check.
  const { wb } = wbFromAoa(FLAT);
  const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  assert.equal(validateWorkbookFile({ size: bytes.byteLength, name: 'real.xlsx' }, bytes).ok, true);
});

test('parseWorkbookFromArrayBuffer: corrupt / empty / oversized rejection', () => {
  const txt = new TextEncoder().encode('not a workbook at all');
  assert.throws(() => parseWorkbookFromArrayBuffer(txt, 'fake.xlsx'), /does not look like|corrupt|read/i);
  assert.throws(() => parseWorkbookFromArrayBuffer(new Uint8Array(0), 'empty.xlsx'), /empty/i);
  assert.throws(() => parseWorkbookFromArrayBuffer(new Uint8Array(EXCEL_LIMITS.maxBytes + 1), 'big.xlsx'), /larger than/i);
  assert.throws(() => parseWorkbookFromArrayBuffer(new TextEncoder().encode('x'), 'file.txt'), /Only \.xlsx/);
  const { wb } = wbFromAoa(FLAT);
  const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  assert.equal(parseWorkbookFromArrayBuffer(bytes, 'real.xlsx')[0].rows.length, 3);
});

test('parseWorkbook limits: >20 sheets and >20000 rows are rejected', () => {
  const wb = XLSX.utils.book_new();
  for (let i = 0; i < 21; i++) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(FLAT), `S${i}`);
  assert.throws(() => parseWorkbook(wb), /20/);
  const big = [FLAT[0]];
  for (let i = 0; i < 20001; i++) big.push(['CSE', '3', 'A', `CSE${300 + (i % 100)}`, 'Course', 'Teacher', 'Room 301', 'Saturday', '09:00-10:30']);
  const { wb: wb2 } = wbFromAoa(big);
  assert.throws(() => parseWorkbook(wb2), /20000/);
});

test('helpers still exported and sane: normalizeDay / normalizeHeader / detectHeaderRow', () => {
  assert.equal(normalizeDay('saturday'), 'Saturday');
  assert.equal(normalizeDay('Funday'), '');
  assert.equal(normalizeHeader('Course Code'), 'course code');
  assert.equal(detectHeaderRow([['Notes'], FLAT[0]]), 1);
  assert.equal(autoMapHeaders(FLAT[0])[0], 'department');
  assert.equal(EXCEL_LIMITS.maxBytes, 10 * 1024 * 1024);
  assert.equal(EXCEL_LIMITS.maxRows, 20000);
  assert.equal(EXCEL_LIMITS.maxSheets, 20);
});
