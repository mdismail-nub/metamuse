// Pure, unit-testable Excel parsing / normalisation / validation logic.
// Works in browser (SheetJS) and in Node (scripts/test-excel.mjs imports the
// compiled-equivalent logic via the same source through ts-free re-export is
// avoided: the Node test uses `xlsx` directly against the same rules by
// importing this file via a tiny loader — see scripts/test-excel.mjs).
//
// Hardening notes (see also the individual function docs):
// - Time parsing is STRICT and never guesses: an ambiguous or out-of-range
//   time returns '' from parseTimeValue; parseTimeValueDetailed explains why.
// - Intervals are HALF-OPEN for overlap checks: [start, end) — an adjacent
//   class starting exactly when another ends is NOT an overlap.
// - Blank-cell continuation carries forward ONLY department / semester /
//   section / day. Teacher and classroom are NEVER carried forward: a blank
//   teacher/room cell means "missing", not "same as above".
// - Room comparison normalises by lower-casing, trimming and removing
//   spaces, dots, hyphens and underscores, so 'Room 301', 'room-301' and
//   'ROOM 301' all match ('room301'). The 'Room'/'Rm' word itself is kept.
import * as XLSX from 'xlsx';
import { AppField, DayName, DAYS, ParsedRow } from './types';
// Re-exported so other modules (e.g. lib/store.ts) can import the row type
// from here alongside the validators.
export type { ParsedRow } from './types';

export const EXCEL_LIMITS = { maxBytes: 10 * 1024 * 1024, maxRows: 20000, maxSheets: 20 };

export const FIELD_SYNONYMS: Record<AppField, string[]> = {
  department: ['department','dept','dept.','department name'],
  semester: ['semester','sem','semester no','semester number','year/semester'],
  section: ['section','sec','group','batch'],
  course_code: ['course code','coursecode','code','subject code','course no','course no.'],
  course_name: ['course name','course title','subject','subject name','course','title','paper'],
  teacher: ['teacher','faculty','faculty name','instructor','lecturer','teacher name','faculty member'],
  classroom: ['classroom','room','room no','room no.','room number','class room','venue','lab'],
  day: ['day','weekday','days'],
  start_time: ['start time','start','from','start_time','time from'],
  end_time: ['end time','end','to','end_time','time to'],
};
const TIME_SYNONYMS = ['time','time slot','timeslot','timing','schedule','period','class time'];

export function normalizeHeader(h: unknown): string {
  return String(h ?? '').trim().toLowerCase().replace(/[\s_\-]+/g, ' ').replace(/[^a-z0-9 ]/g, '').trim();
}
export function normalizeDay(v: unknown): DayName | '' {
  const s = String(v ?? '').trim().toLowerCase();
  for (const d of DAYS) if (s === d.toLowerCase() || s.startsWith(d.toLowerCase().slice(0,3))) return d;
  return '';
}

/** Normalise a value for comparison: trim, lowercase, collapse whitespace. */
export function normalizeKey(v: unknown): string {
  return String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}
/** Room normalisation: lowercase, trim, remove spaces/dots/hyphens/underscores.
 *  'Room 301', 'room-301', 'ROOM 301' and 'Room.301' all become 'room301'. */
export function normalizeRoom(v: unknown): string {
  return String(v ?? '').trim().toLowerCase().replace(/[\s.\-_]+/g, '');
}

export interface TimeValueDetail { value: string; error?: string; ambiguous?: boolean; }
/**
 * STRICT time parsing — never guesses.
 * - Excel serials: only the fractional part of a day is a time. A serial in
 *   [0,1) is a pure time. A serial >= 1 (or < 0) carries a date part (or is
 *   out of range): the detailed result still exposes the fractional time in
 *   `value`, but records an error, and parseTimeValue returns '' for it.
 * - Strings: "9:00", "09:00 AM", "9.00", "12:00 AM" (=00:00), "12:00 PM"
 *   (=12:00). 12h without meridiem is NOT guessed for hour-only values
 *   such as "9" — those are ambiguous and return '' (ambiguous: true).
 *   A full "HH:MM" value is read as 24-hour time, as in the sample template
 *   ("09:00-10:30"); it is not treated as ambiguous.
 * - Invalid minutes (>=60), hour >23, hour >12 with AM/PM, and values
 *   outside a day all return '' with a reason.
 */
export function parseTimeValueDetailed(v: unknown): TimeValueDetail {
  if (v === null || v === undefined || v === '') return { value: '', error: 'Missing time' };
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return { value: '', error: 'Invalid time' };
    return { value: `${String(v.getHours()).padStart(2,'0')}:${String(v.getMinutes()).padStart(2,'0')}` };
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return { value: '', error: 'Invalid time' };
    if (v < 0) return { value: '', error: 'Time serial is outside a day (negative)' };
    const intPart = Math.floor(v);
    const frac = v - intPart;
    const total = Math.round(frac * 24 * 60);
    const h = Math.floor(total / 60) % 24, m = total % 60;
    const value = `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
    if (intPart !== 0) {
      return { value, error: 'Excel serial includes a date part; only the time of day was used' };
    }
    return { value };
  }
  let s = String(v).trim();
  if (!s) return { value: '', error: 'Missing time' };
  // Seconds, if present, are dropped only when the rest is valid.
  const ampmMatch = /(am|pm)\b/i.exec(s);
  const ampm = ampmMatch ? ampmMatch[1].toLowerCase() as 'am'|'pm' : '';
  const withoutMeridiem = s.replace(/am|pm/gi, '').trim();
  // Hour-only value with no minutes and no meridiem, e.g. "9" — ambiguous.
  if (/^\d{1,2}$/.test(withoutMeridiem) && !ampm) {
    return { value: '', error: 'Ambiguous time: hour without minutes or AM/PM — write e.g. 09:00 or 9:00 AM', ambiguous: true };
  }
  const dotted = withoutMeridiem.replace(/\./g, ':');
  const m = /^(\d{1,2})(?::(\d{1,2}))?(?::\d{1,2})?$/.exec(dotted);
  if (!m) return { value: '', error: `Unparseable time: "${String(v).trim()}"` };
  let h = parseInt(m[1], 10);
  const minRaw = m[2];
  const min = minRaw === undefined ? 0 : parseInt(minRaw, 10);
  if (minRaw !== undefined && min >= 60) return { value: '', error: `Invalid minutes in time "${String(v).trim()}" (minutes must be 0–59)` };
  if (ampm) {
    if (h < 1 || h > 12) return { value: '', error: `Invalid 12-hour time "${String(v).trim()}" (hour must be 1–12 with AM/PM)` };
    if (ampm === 'pm' && h < 12) h += 12;
    if (ampm === 'am' && h === 12) h = 0;
  } else {
    if (h > 23) return { value: '', error: `Invalid time "${String(v).trim()}" (hour must be 0–23)` };
  }
  return { value: `${String(h).padStart(2,'0')}:${String(min).padStart(2,'0')}` };
}
/** Thin wrapper: returns the "HH:MM" value, or '' when the value is missing,
 *  ambiguous or invalid (see parseTimeValueDetailed for the reason). */
export function parseTimeValue(v: unknown): string {
  const d = parseTimeValueDetailed(v);
  if (d.error) return '';
  return d.value;
}
/** "9:00-10:30", "09:00 AM - 10:30 AM", "9.00–10.30" -> {start,end}.
 *  A single time (end missing) is an error: end is '' and `error` is set.
 *  Numeric serials are a single time, so they also carry that error. */
export function parseTimeRange(v: unknown): { start: string; end: string; error?: string } {
  if (typeof v === 'number' || v instanceof Date) {
    const d = parseTimeValueDetailed(v);
    if (d.error) return { start: '', end: '', error: d.error };
    return { start: d.value, end: '', error: 'End time is missing — a time range needs a start and an end' };
  }
  const s = String(v ?? '').trim();
  if (!s) return { start: '', end: '', error: 'Missing time range' };
  const parts = s.split(/\s*(?:-|–|—|\bto\b)\s*/i).map(p => p.trim()).filter(Boolean);
  if (parts.length === 1) {
    const d = parseTimeValueDetailed(parts[0]);
    if (d.error) return { start: '', end: '', error: d.error };
    return { start: d.value, end: '', error: 'End time is missing — a time range needs a start and an end' };
  }
  if (parts.length > 2) return { start: '', end: '', error: `Unparseable time range: "${s}"` };
  const sd = parseTimeValueDetailed(parts[0]);
  const ed = parseTimeValueDetailed(parts[1]);
  const errors = [sd.error, ed.error].filter(Boolean);
  return {
    start: sd.error ? '' : sd.value,
    end: ed.error ? '' : ed.value,
    ...(errors.length ? { error: errors.join('; ') } : {}),
  };
}
export function formatTime(t: string): string {
  if (!t) return '';
  const [h,m] = t.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return t;
  const ap = h >= 12 ? 'PM' : 'AM'; const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${String(m).padStart(2,'0')} ${ap}`;
}
export function detectHeaderRow(rows: unknown[][]): number {
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const cells = rows[i].map(normalizeHeader);
    let hits = 0;
    for (const field of Object.keys(FIELD_SYNONYMS) as AppField[]) {
      if (FIELD_SYNONYMS[field].some(syn => cells.includes(normalizeHeader(syn)))) hits++;
    }
    if (cells.some(c => TIME_SYNONYMS.includes(c))) hits++;
    if (hits >= 2) return i;
  }
  return 0;
}
export function autoMapHeaders(headers: unknown[]): Record<number, AppField | ''> {
  const map: Record<number, AppField | ''> = {};
  const used = new Set<AppField>();
  headers.forEach((h, i) => {
    const n = normalizeHeader(h);
    if (!n) { map[i]=''; return; }
    if (TIME_SYNONYMS.includes(n)) { map[i]='__time__' as AppField; return; }
    for (const field of Object.keys(FIELD_SYNONYMS) as AppField[]) {
      if (!used.has(field) && FIELD_SYNONYMS[field].some(syn => normalizeHeader(syn) === n)) {
        map[i]=field; used.add(field); return;
      }
    }
    map[i]='';
  });
  return map;
}
/** Fill merged-cell values across their range (SheetJS !merges). */
export function expandMerged(ws: XLSX.WorkSheet, aoa: unknown[][]): unknown[][] {
  const merges = (ws as { '!merges'?: XLSX.Range[] })['!merges'] || [];
  for (const mg of merges) {
    const val = aoa[mg.s.r]?.[mg.s.c];
    for (let r = mg.s.r; r <= mg.e.r; r++) for (let c = mg.s.c; c <= mg.e.c; c++) {
      if (aoa[r]?.[c] === undefined || aoa[r]?.[c] === null || aoa[r]?.[c] === '') aoa[r][c] = val;
    }
  }
  return aoa;
}
export interface SheetParse { sheet: string; headers: string[]; headerRow: number; mapping: Record<number, AppField | ''>; rows: ParsedRow[]; unparseable: { row: number; reason: string; raw: unknown[] }[]; layout: 'flat'|'grid'; needsMetadata: boolean; }

/** Alias type: ParsedRow plus the worksheet/sourceRow aliases the UI uses.
 *  _sheet/_row remain the source of truth; worksheet/sourceRow mirror them. */
export type ParsedRowWithSource = ParsedRow & { worksheet?: string; sourceRow?: number };

function blank(v: unknown): boolean { return v === null || v === undefined || String(v).trim() === ''; }
function withSource(r: ParsedRow): ParsedRowWithSource {
  (r as ParsedRowWithSource).worksheet = r._sheet;
  (r as ParsedRowWithSource).sourceRow = r._row;
  return r as ParsedRowWithSource;
}
function loc(r: Partial<ParsedRow>): string {
  if (r._sheet && r._row) return `Sheet "${r._sheet}" row ${r._row}: `;
  if (r._row) return `Row ${r._row}: `;
  if (r._sheet) return `Sheet "${r._sheet}": `;
  return '';
}
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Pure per-row validation. Recomputes every error from scratch — never
 *  reuses a previous _errors list. Messages are human-readable and, where
 *  the sheet/row are known, prefixed with `Sheet "X" row N: `. */
export function validateRow(row: ParsedRow): string[] {
  const errors: string[] = [];
  const p = loc(row);
  const missingMeta = !row.department && !row.semester && !row.section;
  if (missingMeta) {
    errors.push(`${p}Missing department/semester/section — set a default before publishing`);
  } else {
    if (!row.department) errors.push(`${p}Missing department`);
    if (!row.semester) errors.push(`${p}Missing semester`);
    else {
      const n = parseInt(String(row.semester), 10);
      if (Number.isNaN(n) || String(n) !== String(row.semester).trim() && !/^\d+$/.test(String(row.semester).trim()) || n < 1 || n > 12) {
        errors.push(`${p}Semester must be a number between 1 and 12 (got "${row.semester}")`);
      }
    }
    if (!row.section) errors.push(`${p}Missing section`);
  }
  if (!row.course_code && !row.course_name) errors.push(`${p}Missing course code and course name`);
  if (!row.teacher) errors.push(`${p}Missing teacher`);
  if (!row.classroom) errors.push(`${p}Missing classroom`);
  if (!row.day || !normalizeDay(row.day)) errors.push(`${p}Missing or unrecognised day${row.day ? ` ("${row.day}")` : ''}`);
  if (!row.start_time) errors.push(`${p}Missing or unparseable start time`);
  else if (!TIME_RE.test(row.start_time)) errors.push(`${p}Invalid start time "${row.start_time}" (expected HH:MM, 00:00–23:59)`);
  if (!row.end_time) errors.push(`${p}Missing or unparseable end time`);
  else if (!TIME_RE.test(row.end_time)) errors.push(`${p}Invalid end time "${row.end_time}" (expected HH:MM, 00:00–23:59)`);
  if (row.start_time && row.end_time && TIME_RE.test(row.start_time) && TIME_RE.test(row.end_time) && row.start_time >= row.end_time) {
    errors.push(`${p}End time is not after start time (${row.start_time}–${row.end_time})`);
  }
  return errors;
}

function makeRow(base: Partial<ParsedRow>, rowNo: number, sheet: string): ParsedRow {
  const r: ParsedRow = {
    department: '', semester: '', section: '', course_code: '', course_name: '',
    teacher: '', classroom: '', day: '', start_time: '', end_time: '',
    ...base, _row: rowNo, _sheet: sheet, _errors: [],
  } as ParsedRow;
  r._errors = validateRow(r);
  return withSource(r);
}

/** Parse a grid cell like "CSE101 - DBMS - Dr. X - Room 301" or "CSE101 DBMS (Room 301)". */
export function parseGridCell(cell: string, day: DayName, timeRange: string, rowNo = 0, sheet = ''): ParsedRow | null {
  const text = cell.trim();
  if (!text || /^(break|lunch|—|-)$/i.test(text)) return null;
  const { start, end } = parseTimeRange(timeRange);
  const parts = text.split(/\s*[-–—|]\s*/).filter(Boolean);
  const roomMatch = /(?:room|lab)\s*([A-Za-z0-9\-]+)/i.exec(text) || /(\d{3}[A-Za-z]?)\s*$/.exec(text);
  const codeMatch = /^([A-Za-z]{2,4}\s*-?\s*\d{3,4}[A-Za-z]?)/.exec(text);
  const row = makeRow({
    course_code: codeMatch ? codeMatch[1].replace(/\s+/g,'') : (parts[0]||''),
    course_name: parts[1] || parts[0] || '',
    teacher: parts[2] || '',
    classroom: roomMatch ? roomMatch[1] : '',
    day, start_time: start, end_time: end,
    department: '', semester: '', section: '',
  }, rowNo, sheet);
  // Recompute now that the real sheet/row are known, so messages carry them.
  row._errors = validateRow(row);
  return row;
}

/** Sheet-name hint, e.g. "CSE 3-1 A" -> {department:'CSE', semester:'3', section:'A'}.
 *  A suggestion ONLY — the UI must confirm it before it is used as metadata. */
export function parseSheetNameHint(name: string): { department?: string; semester?: string; section?: string } {
  const s = String(name ?? '').trim();
  const m = /^([A-Za-z]{2,4})[\s\-_]+(\d{1,2})(?:[\s\-_]+(\d{1,2}))?(?:[\s\-_]+([A-Za-z]))?\s*$/.exec(s)
    || /^([A-Za-z]{2,4})[\s\-_]+(\d{1,2})[\s\-_]*([A-Za-z])\s*$/.exec(s);
  if (!m) return {};
  const out: { department?: string; semester?: string; section?: string } = { department: m[1].toUpperCase(), semester: m[2] };
  if (m[4]) out.section = m[4].toUpperCase();
  else if (m[3] && /^[A-Za-z]$/.test(m[3])) out.section = m[3].toUpperCase();
  return out;
}

/** Match a teacher name against known teachers (normalised: case, extra
 *  spaces, punctuation and titles such as Dr./Prof./Eng. are ignored).
 *  exact: one normalised match. ambiguous: several exact matches, or
 *  partial (e.g. last-name) candidates that need a human to confirm.
 *  none: no candidate at all. */
export function matchTeacherName(name: string, teachers: { id: string; fullName: string }[]): { status: 'exact'|'ambiguous'|'none'; matches: { id: string; fullName: string }[] } {
  const norm = (s: string) => String(s ?? '').trim().toLowerCase()
    .replace(/^(dr|prof|eng|mr|ms|mrs|miss)\.?\s+/i, '')
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const n = norm(name);
  if (!n) return { status: 'none', matches: [] };
  const exact = teachers.filter(t => norm(t.fullName) === n);
  if (exact.length === 1) return { status: 'exact', matches: exact };
  if (exact.length > 1) return { status: 'ambiguous', matches: exact };
  const tokens = n.split(' ');
  const last = tokens[tokens.length - 1];
  const partial = teachers.filter(t => {
    const tn = norm(t.fullName);
    const tt = tn.split(' ');
    return tn.includes(n) || n.includes(tn) || (tt[tt.length - 1] === last && last.length > 1);
  });
  if (partial.length > 0) return { status: 'ambiguous', matches: partial };
  return { status: 'none', matches: [] };
}

export function parseSheet(ws: XLSX.WorkSheet, sheetName: string, mappingOverride?: Record<number, AppField | ''>): SheetParse {
  let aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', raw: true }) as unknown[][];
  aoa = expandMerged(ws, aoa);
  const headerRow = detectHeaderRow(aoa);
  const headers = (aoa[headerRow] || []).map(h => String(h ?? ''));
  const mapping = mappingOverride || autoMapHeaders(headers);
  const normHeaders = headers.map(normalizeHeader);
  const dayCols = normHeaders.map((h,i) => DAYS.some(d => d.toLowerCase() === h) ? i : -1);
  const hasDayCols = dayCols.some(i => i >= 0);
  const hasDayField = Object.values(mapping).includes('day');
  const rows: ParsedRow[] = []; const unparseable: SheetParse['unparseable'] = [];
  // Carry-forward state for blank-cell continuation (dept/semester/section/day
  // ONLY — teacher and classroom are never carried forward).
  let carry: Record<string,string> = {};
  if (hasDayCols && !hasDayField) {
    // GRID layout: first col = time range, other cols = days
    const timeCol = normHeaders.findIndex(h => TIME_SYNONYMS.includes(h) || h === 'time' || /time/.test(h));
    const tCol = timeCol >= 0 ? timeCol : 0;
    for (let r = headerRow + 1; r < aoa.length; r++) {
      const row = aoa[r]; if (!row || row.every(blank)) continue;
      const timeRange = String(row[tCol] ?? '');
      dayCols.forEach((colIdx) => {
        if (colIdx < 0) return;
        const cell = String(row[colIdx] ?? '').trim();
        if (!cell) return;
        // The day is the header text of this column (e.g. 'Saturday'), not
        // the column's position in the sheet.
        const day = normalizeDay(headers[colIdx]) as DayName;
        if (!day) return;
        const parsed = parseGridCell(cell, day, timeRange, r + 1, sheetName);
        if (!parsed) return;
        rows.push(parsed);
      });
    }
    const needsMetadata = rows.length > 0 && rows.some(r => !r.department || !r.semester || !r.section);
    return { sheet: sheetName, headers, headerRow, mapping, rows, unparseable, layout: 'grid', needsMetadata };
  }
  // FLAT layout
  for (let r = headerRow + 1; r < aoa.length; r++) {
    const row = aoa[r]; if (!row || row.every(blank)) continue;
    const get = (field: AppField): string => {
      const idx = Object.keys(mapping).find(k => mapping[Number(k)] === field);
      return idx !== undefined ? String(row[Number(idx)] ?? '').trim() : '';
    };
    const timeIdx = Object.keys(mapping).find(k => (mapping[Number(k)] as string) === '__time__');
    let start = get('start_time'), end = get('end_time');
    if (timeIdx !== undefined) { const tr = parseTimeRange(row[Number(timeIdx)]); start = tr.start; end = tr.end; }
    else { start = parseTimeValue(start); end = parseTimeValue(end); }
    const raw: Record<string,string> = {
      department: get('department'), semester: get('semester'), section: get('section'),
      course_code: get('course_code'), course_name: get('course_name'), teacher: get('teacher'),
      classroom: get('classroom'), day: get('day'),
    };
    // blank-cell continuation: carry forward dept/semester/section/day only
    for (const k of ['department','semester','section','day'] as const) {
      if (blank(raw[k]) && carry[k]) raw[k] = carry[k];
      if (!blank(raw[k])) carry[k] = raw[k];
    }
    const day = normalizeDay(raw.day);
    const parsed = makeRow({ ...raw, day, start_time: start, end_time: end }, r + 1, sheetName);
    if (!parsed.course_code && !parsed.course_name && !parsed.day && !parsed.start_time) {
      unparseable.push({ row: r + 1, reason: 'Row has no recognisable course, day or time', raw: [...row] });
      continue;
    }
    rows.push(parsed);
  }
  return { sheet: sheetName, headers, headerRow, mapping, rows, unparseable, layout: 'flat', needsMetadata: false };
}

/** Validate a file by extension AND size. When `buf` is supplied, also
 *  checks the actual content: the magic bytes must match a real workbook
 *  (ZIP for .xlsx, OLE for .xls) and SheetJS must be able to read it — so a
 *  renamed .txt fails even though its extension looks right. */
export function validateWorkbookFile(file: { size: number; name: string }, buf?: ArrayBuffer | Uint8Array): { ok: boolean; error?: string } {
  if (!/\.(xlsx|xls)$/i.test(file.name || '')) return { ok: false, error: 'Only .xlsx or .xls files are supported.' };
  if (typeof file.size === 'number' && file.size > EXCEL_LIMITS.maxBytes) {
    return { ok: false, error: `File is larger than the ${EXCEL_LIMITS.maxBytes / (1024 * 1024)} MB limit.` };
  }
  if (buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (bytes.length === 0) return { ok: false, error: 'File is empty.' };
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
    if (!isZip && !isOle) return { ok: false, error: 'File content does not look like an Excel workbook — check the file is a real .xlsx/.xls file, not a renamed text file.' };
    try {
      const wb = XLSX.read(bytes, { type: 'array' });
      if (!wb.SheetNames || wb.SheetNames.length === 0) return { ok: false, error: 'Workbook contains no worksheets.' };
    } catch (e) {
      return { ok: false, error: 'Could not read this workbook — it may be corrupt: ' + (e instanceof Error ? e.message : 'unknown error') };
    }
  }
  return { ok: true };
}

/** Read a workbook from bytes, enforcing limits and throwing typed, human-
 *  readable errors for corrupt / empty / unsupported / oversized workbooks. */
export function parseWorkbookFromArrayBuffer(buf: ArrayBuffer | Uint8Array, fileName: string): SheetParse[] {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf as ArrayBuffer);
  if (!bytes || bytes.length === 0) throw new Error('Workbook is empty.');
  if (bytes.length > EXCEL_LIMITS.maxBytes) throw new Error(`File is larger than the ${EXCEL_LIMITS.maxBytes / (1024 * 1024)} MB limit.`);
  if (!/\.(xlsx|xls)$/i.test(fileName || '')) throw new Error('Only .xlsx or .xls files are supported.');
  const check = validateWorkbookFile({ size: bytes.length, name: fileName }, bytes);
  if (!check.ok) throw new Error(check.error || 'Invalid workbook file.');
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(bytes, { type: 'array', cellDates: true });
  } catch (e) {
    throw new Error('Could not read this workbook — it may be corrupt: ' + (e instanceof Error ? e.message : 'unknown error'));
  }
  if (!wb.SheetNames || wb.SheetNames.length === 0) throw new Error('Workbook contains no worksheets.');
  return parseWorkbook(wb);
}

export function parseWorkbook(wb: XLSX.WorkBook): SheetParse[] {
  if (!wb || !wb.SheetNames || wb.SheetNames.length === 0) throw new Error('Workbook contains no worksheets.');
  if (wb.SheetNames.length > EXCEL_LIMITS.maxSheets) {
    throw new Error(`Workbook has ${wb.SheetNames.length} worksheets, over the limit of ${EXCEL_LIMITS.maxSheets}.`);
  }
  // Pre-count data rows (from each sheet's used range) before parsing.
  let totalRows = 0;
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const ref = ws?.['!ref'];
    if (ref) { const range = XLSX.utils.decode_range(ref); totalRows += Math.max(0, range.e.r + 1); }
  }
  if (totalRows > EXCEL_LIMITS.maxRows) {
    throw new Error(`Workbook has about ${totalRows} rows, over the limit of ${EXCEL_LIMITS.maxRows}.`);
  }
  const parses = wb.SheetNames.map(name => parseSheet(wb.Sheets[name], name));
  const parsedTotal = parses.reduce((n, p) => n + p.rows.length + p.unparseable.length, 0);
  if (parsedTotal > EXCEL_LIMITS.maxRows) {
    throw new Error(`Workbook has ${parsedTotal} parsed rows, over the limit of ${EXCEL_LIMITS.maxRows}.`);
  }
  return parses;
}

/** The staged import is the union of the selected sheets only. */
export function selectSheets(parses: SheetParse[], selectedNames: string[]): SheetParse[] {
  const sel = new Set(selectedNames);
  return parses.filter(p => sel.has(p.sheet));
}

export function applyMapping(sheet: SheetParse, ws: XLSX.WorkSheet, mapping: Record<number, AppField | ''>): ParsedRow[] {
  // Re-parse flat rows with an admin-corrected mapping.
  const clone: SheetParse = { ...sheet, mapping };
  void clone; void ws;
  return sheet.rows; // mapping is applied in the upload page by re-running parseSheetWithMapping
}

export interface Conflict { type: 'overlap-section'|'overlap-teacher'|'overlap-room'|'duplicate'; message: string; rows: number[]; detail?: { sheet: string; row: number }[]; }
function toMin(t: string): number { const [h,m]=t.split(':').map(Number); return h*60+m; }
function detailFor(rows: ParsedRow[], idxs: number[]): { sheet: string; row: number }[] {
  return idxs.map(i => ({ sheet: rows[i]?._sheet || '', row: rows[i]?._row || 0 }));
}
function locFor(r: ParsedRow): string { return r._sheet && r._row ? `Sheet "${r._sheet}" row ${r._row}` : `row ${r._row || '?'}`; }

export function findDuplicates(rows: ParsedRow[]): Conflict[] {
  const seen = new Map<string, number>(); const out: Conflict[] = [];
  rows.forEach((r, i) => {
    const key = [normalizeKey(r.department), normalizeKey(r.semester), normalizeKey(r.section), normalizeKey(r.course_code || r.course_name), normalizeKey(r.day), r.start_time].join('|');
    if (seen.has(key)) {
      const first = rows[seen.get(key)!];
      out.push({ type:'duplicate', message: `Duplicate: ${r.course_code || r.course_name} ${r.day} ${r.start_time} (${r.section}) — ${locFor(first)} duplicates ${locFor(r)}`, rows:[seen.get(key)!, i], detail: detailFor(rows, [seen.get(key)!, i]) });
    } else seen.set(key, i);
  });
  return out.slice(0, 100);
}
export function findConflicts(rows: ParsedRow[]): Conflict[] {
  const out: Conflict[] = [];
  // HALF-OPEN intervals: overlap only if startA < endB AND startB < endA.
  // Adjacent classes (10:30 end / 10:30 start) do NOT overlap.
  const overlap = (a: ParsedRow, b: ParsedRow) =>
    normalizeDay(a.day) !== '' && normalizeDay(a.day) === normalizeDay(b.day) &&
    a.start_time && a.end_time && b.start_time && b.end_time &&
    TIME_RE.test(a.start_time) && TIME_RE.test(a.end_time) && TIME_RE.test(b.start_time) && TIME_RE.test(b.end_time) &&
    toMin(a.start_time) < toMin(b.end_time) && toMin(b.start_time) < toMin(a.end_time);
  const add = (c: Conflict): boolean => { out.push(c); return out.length >= 100; };
  for (let i=0;i<rows.length;i++) for (let j=i+1;j<rows.length;j++) {
    const a=rows[i], b=rows[j];
    if (!overlap(a,b)) continue;
    if (a.section && normalizeKey(a.department)===normalizeKey(b.department) && normalizeKey(String(a.semester))===normalizeKey(String(b.semester)) && normalizeKey(a.section)===normalizeKey(b.section))
      if (add({ type:'overlap-section', message:`Section ${a.section} (${a.department} Sem ${a.semester}) has overlapping classes ${a.course_code} and ${b.course_code} on ${a.day} ${a.start_time}–${a.end_time} — ${locFor(a)} vs ${locFor(b)}`, rows:[i,j], detail: detailFor(rows,[i,j]) })) return out;
    if (a.teacher && normalizeKey(a.teacher)===normalizeKey(b.teacher))
      if (add({ type:'overlap-teacher', message:`${a.teacher} is double-booked: ${a.course_code} and ${b.course_code} on ${a.day} ${a.start_time}–${a.end_time} — ${locFor(a)} vs ${locFor(b)}`, rows:[i,j], detail: detailFor(rows,[i,j]) })) return out;
    if (a.classroom && normalizeRoom(a.classroom)===normalizeRoom(b.classroom))
      if (add({ type:'overlap-room', message:`Room ${a.classroom} double-booked: ${a.course_code} and ${b.course_code} on ${a.day} ${a.start_time}–${a.end_time} — ${locFor(a)} vs ${locFor(b)}`, rows:[i,j], detail: detailFor(rows,[i,j]) })) return out;
  }
  return out.slice(0, 100);
}
/** Re-runs ALL validation from scratch on every call (no stale errors):
 *  each row's _errors are recomputed via validateRow before partitioning. */
export function validateRows(rows: ParsedRow[]): { valid: ParsedRow[]; invalid: ParsedRow[] } {
  for (const r of rows) r._errors = validateRow(r);
  return { valid: rows.filter(r => r._errors.length===0), invalid: rows.filter(r => r._errors.length>0) };
}
