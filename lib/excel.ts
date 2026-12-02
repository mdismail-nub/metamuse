// Pure, unit-testable Excel parsing / normalisation / validation logic.
// Works in browser (SheetJS) and in Node (scripts/test-excel.mjs imports the
// compiled-equivalent logic via the same source through ts-free re-export is
// avoided: the Node test uses `xlsx` directly against the same rules by
// importing this file via a tiny loader — see scripts/test-excel.mjs).
import * as XLSX from 'xlsx';
import { AppField, DayName, DAYS, ParsedRow } from './types';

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
/** Parse "9:00", "09:00 AM", "9.00", Excel serial 0.375 (=09:00) to "09:00" (24h). */
export function parseTimeValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') { // Excel serial fraction of a day
    const total = Math.round(v * 24 * 60);
    const h = Math.floor(total / 60) % 24, m = total % 60;
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
  }
  let s = String(v).trim().replace(/\./g, ':');
  const ampm = /pm/i.test(s) ? 'pm' : /am/i.test(s) ? 'am' : '';
  s = s.replace(/am|pm/i,'').trim();
  const m = /^(\d{1,2})(?::(\d{1,2}))?\s*(?::\d{2})?$/.exec(s);
  if (!m) return '';
  let h = parseInt(m[1],10); const min = parseInt(m[2]||'0',10);
  if (ampm === 'pm' && h < 12) h += 12;
  if (ampm === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return '';
  return `${String(h).padStart(2,'0')}:${String(min).padStart(2,'0')}`;
}
/** "9:00-10:30", "09:00 AM - 10:30 AM", "9.00–10.30" -> {start,end} */
export function parseTimeRange(v: unknown): { start: string; end: string } {
  if (typeof v === 'number') return { start: parseTimeValue(v), end: '' };
  const s = String(v ?? '').trim();
  const parts = s.split(/\s*(?:-|–|—|to)\s*/);
  if (parts.length >= 2) return { start: parseTimeValue(parts[0]), end: parseTimeValue(parts[1]) };
  return { start: parseTimeValue(s), end: '' };
}
export function formatTime(t: string): string {
  if (!t) return '';
  const [h,m] = t.split(':').map(Number);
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
export interface SheetParse { sheet: string; headers: string[]; headerRow: number; mapping: Record<number, AppField | ''>; rows: ParsedRow[]; unparseable: { row: number; reason: string; raw: unknown[] }[]; layout: 'flat'|'grid'; }

function blank(v: unknown): boolean { return v === null || v === undefined || String(v).trim() === ''; }

function makeRow(base: Partial<ParsedRow>, rowNo: number, sheet: string): ParsedRow {
  const r: ParsedRow = {
    department: '', semester: '', section: '', course_code: '', course_name: '',
    teacher: '', classroom: '', day: '', start_time: '', end_time: '',
    ...base, _row: rowNo, _sheet: sheet, _errors: [],
  } as ParsedRow;
  if (!r.course_code && !r.course_name) r._errors.push('Missing course code and course name');
  if (!r.day) r._errors.push('Missing or unrecognised day');
  if (!r.start_time) r._errors.push('Missing or unparseable start time');
  if (!r.end_time) r._errors.push('Missing or unparseable end time');
  if (r.start_time && r.end_time && r.start_time >= r.end_time) r._errors.push('End time is not after start time');
  if (!r.section) r._errors.push('Missing section');
  if (!r.teacher) r._errors.push('Missing teacher');
  return r;
}

/** Parse a grid cell like "CSE101 - DBMS - Dr. X - Room 301" or "CSE101 DBMS (Room 301)". */
export function parseGridCell(cell: string, day: DayName, timeRange: string): ParsedRow | null {
  const text = cell.trim();
  if (!text || /^(break|lunch|—|-)$/i.test(text)) return null;
  const { start, end } = parseTimeRange(timeRange);
  const parts = text.split(/\s*[-–—|]\s*/).filter(Boolean);
  const roomMatch = /(?:room|lab)\s*([A-Za-z0-9\-]+)/i.exec(text) || /(\d{3}[A-Za-z]?)\s*$/.exec(text);
  const codeMatch = /^([A-Za-z]{2,4}\s*-?\s*\d{3,4}[A-Za-z]?)/.exec(text);
  return makeRow({
    course_code: codeMatch ? codeMatch[1].replace(/\s+/g,'') : (parts[0]||''),
    course_name: parts[1] || parts[0] || '',
    teacher: parts[2] || '',
    classroom: roomMatch ? roomMatch[1] : '',
    day, start_time: start, end_time: end,
    department: '', semester: '', section: '',
  }, 0, '');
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
  // Carry-forward state for blank-cell continuation
  let carry: Record<string,string> = {};
  if (hasDayCols && !hasDayField) {
    // GRID layout: first col = time range, other cols = days
    const timeCol = normHeaders.findIndex(h => TIME_SYNONYMS.includes(h) || h === 'time' || /time/.test(h));
    const tCol = timeCol >= 0 ? timeCol : 0;
    for (let r = headerRow + 1; r < aoa.length; r++) {
      const row = aoa[r]; if (!row || row.every(blank)) continue;
      const timeRange = String(row[tCol] ?? '');
      dayCols.forEach((colIdx, hdrIdx) => {
        if (colIdx < 0) return;
        const cell = String(row[colIdx] ?? '').trim();
        if (!cell) return;
        const day = DAYS[hdrIdx] as DayName;
        const parsed = parseGridCell(cell, day, timeRange);
        if (!parsed) return;
        parsed._row = r + 1; parsed._sheet = sheetName;
        // section/dept may be encoded in sheet name e.g. "CSE 3-1 A"
        rows.push(parsed);
      });
    }
    return { sheet: sheetName, headers, headerRow, mapping, rows, unparseable, layout: 'grid' };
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
    // blank-cell continuation: carry forward dept/semester/section/day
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
  return { sheet: sheetName, headers, headerRow, mapping, rows, unparseable, layout: 'flat' };
}

export function parseWorkbook(wb: XLSX.WorkBook): SheetParse[] {
  return wb.SheetNames.map(name => parseSheet(wb.Sheets[name], name));
}

export function applyMapping(sheet: SheetParse, ws: XLSX.WorkSheet, mapping: Record<number, AppField | ''>): ParsedRow[] {
  // Re-parse flat rows with an admin-corrected mapping.
  const clone: SheetParse = { ...sheet, mapping };
  void clone; void ws;
  return sheet.rows; // mapping is applied in the upload page by re-running parseSheetWithMapping
}

export interface Conflict { type: 'overlap-section'|'overlap-teacher'|'overlap-room'|'duplicate'; message: string; rows: number[]; }
export function findDuplicates(rows: ParsedRow[]): Conflict[] {
  const seen = new Map<string, number>(); const out: Conflict[] = [];
  rows.forEach((r, i) => {
    const key = [r.department, r.semester, r.section, r.course_code, r.day, r.start_time].join('|').toLowerCase();
    if (seen.has(key)) out.push({ type:'duplicate', message: `Duplicate of row ${seen.get(key)!+1}: ${r.course_code} ${r.day} ${r.start_time} (${r.section})`, rows:[seen.get(key)!, i] });
    else seen.set(key, i);
  });
  return out;
}
export function findConflicts(rows: ParsedRow[]): Conflict[] {
  const out: Conflict[] = [];
  const toMin = (t:string) => { const [h,m]=t.split(':').map(Number); return h*60+m; };
  const overlap = (a: ParsedRow, b: ParsedRow) => a.day===b.day && a.start_time && b.start_time && toMin(a.start_time) < toMin(b.end_time||'23:59') && toMin(b.start_time) < toMin(a.end_time||'23:59');
  for (let i=0;i<rows.length;i++) for (let j=i+1;j<rows.length;j++) {
    const a=rows[i], b=rows[j];
    if (!overlap(a,b)) continue;
    if (a.section && a.section===b.section && String(a.semester)===String(b.semester))
      out.push({ type:'overlap-section', message:`${a.section} has overlapping classes ${a.course_code} and ${b.course_code} on ${a.day} ${a.start_time}–${a.end_time}`, rows:[i,j] });
    if (a.teacher && a.teacher===b.teacher)
      out.push({ type:'overlap-teacher', message:`${a.teacher} is double-booked: ${a.course_code} and ${b.course_code} on ${a.day}`, rows:[i,j] });
    if (a.classroom && a.classroom===b.classroom)
      out.push({ type:'overlap-room', message:`Room ${a.classroom} double-booked: ${a.course_code} and ${b.course_code} on ${a.day}`, rows:[i,j] });
  }
  return out.slice(0, 50);
}
export function validateRows(rows: ParsedRow[]): { valid: ParsedRow[]; invalid: ParsedRow[] } {
  return { valid: rows.filter(r => r._errors.length===0), invalid: rows.filter(r => r._errors.length>0) };
}
