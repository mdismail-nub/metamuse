'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Trash2, UploadCloud } from 'lucide-react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Badge, Button, Card, EmptyState, Input, Label, Select } from '@/components/ui';
import { AppField, FIELD_LABELS, ParsedRow, Teacher, uid } from '@/lib/types';
import {
  EXCEL_LIMITS, SheetParse, findConflicts, findDuplicates, formatTime, matchTeacherName,
  normalizeDay, parseSheet, parseSheetNameHint, parseWorkbookFromArrayBuffer, selectSheets,
  validateRow, validateRows, validateWorkbookFile,
} from '@/lib/excel';
import { loadDB, publishRoutine, saveDB } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { formatBytes } from '@/lib/utils';

const FIELDS: (AppField | '')[] = ['', 'department','semester','section','course_code','course_name','teacher','classroom','day','start_time','end_time'];

function downloadSample() {
  const rows = [
    ['Department','Semester','Section','Course Code','Course Title','Faculty','Room No','Day','Time'],
    ['CSE','3','A','CSE301','Database Management Systems','Dr. Ayesha Rahman','Room 301','Saturday','09:00-10:30'],
    ['CSE','3','A','CSE303','Data Structures','Prof. Tanvir Hasan','Room 301','Saturday','10:45-12:15'],
    ['CSE','3','A','MAT301','Linear Algebra','Dr. Nusrat Jahan','Room 205','Sunday','09:00-10:30'],
    ['CSE','3','A','CSE305','Operating Systems','Dr. Ayesha Rahman','Room 301','Sunday','11:00-12:30'],
    ['CSE','3','B','CSE301','Database Management Systems','Dr. Ayesha Rahman','Room 302','Saturday','11:00-12:30'],
    ['EEE','2','A','EEE201','Circuit Theory','Eng. Rahim Uddin','Room 104','Monday','09:00 AM - 10:30 AM'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Routine');
  XLSX.writeFile(wb, 'sample-routine.xlsx');
}

type SheetMeta = { department: string; semester: string; section: string };
type TeacherDecision = { mode: 'matched' | 'pending' | 'unresolved'; teacherId?: string; teacherName?: string };

/** Union of the selected sheets' rows, with per-sheet metadata defaults
 *  applied only where a row is missing dept/semester/section, then fully
 *  re-validated from scratch. */
function buildRows(parses: SheetParse[], selected: string[], meta: Record<string, SheetMeta>): ParsedRow[] {
  const out: ParsedRow[] = [];
  for (const p of selectSheets(parses, selected)) {
    const m = meta[p.sheet];
    for (const r of p.rows) {
      const next: ParsedRow = { ...r, _errors: [] };
      if (m) {
        if (!next.department) next.department = m.department;
        if (!next.semester) next.semester = m.semester;
        if (!next.section) next.section = m.section;
      }
      out.push(next);
    }
  }
  validateRows(out);
  return out;
}

export default function UploadPage() {
  return <Shell><RequireAuth roles={['admin']}><UploadInner /></RequireAuth></Shell>;
}
function UploadInner() {
  const { user } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [wb, setWb] = useState<XLSX.WorkBook | null>(null);
  const [parses, setParses] = useState<SheetParse[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [mappings, setMappings] = useState<Record<string, Record<number, AppField | ''>>>({});
  const [sheetMeta, setSheetMeta] = useState<Record<string, SheetMeta>>({});
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [teacherDecisions, setTeacherDecisions] = useState<Record<string, TeacherDecision>>({});
  const [teachers] = useState<Teacher[]>(() => { try { return loadDB().teachers; } catch { return []; } });
  const [title, setTitle] = useState('');
  const [published, setPublished] = useState('');
  const [error, setError] = useState('');
  const [publishError, setPublishError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const loadFile = useCallback(async (f: File) => {
    setError(''); setPublishError(''); setPublished(''); setParses([]); setSelected([]); setRows([]); setWb(null); setSheetMeta({}); setTeacherDecisions({}); setMappings({});
    const basic = validateWorkbookFile(f);
    if (!basic.ok) { setError(basic.error || 'Invalid file.'); return; }
    setFile(f); setStatus('Reading file…'); setProgress(30);
    try {
      const buf = await f.arrayBuffer();
      setProgress(60);
      const content = validateWorkbookFile(f, buf);
      if (!content.ok) { setError(content.error || 'Invalid file.'); setStatus(''); setProgress(0); return; }
      const parsed = parseWorkbookFromArrayBuffer(buf, f.name);
      const workbook = XLSX.read(buf, { type: 'array', cellDates: true });
      setWb(workbook);
      setParses(parsed);
      const names = parsed.map(p => p.sheet);
      setSelected(names); // all sheets selected by default
      const nextMappings: Record<string, Record<number, AppField | ''>> = {};
      const nextMeta: Record<string, SheetMeta> = {};
      for (const p of parsed) {
        nextMappings[p.sheet] = p.mapping;
        if (p.needsMetadata) {
          const hint = parseSheetNameHint(p.sheet);
          nextMeta[p.sheet] = { department: hint.department || '', semester: hint.semester || '', section: hint.section || '' };
        }
      }
      setMappings(nextMappings);
      setSheetMeta(nextMeta);
      setRows(buildRows(parsed, names, nextMeta));
      setTitle(f.name.replace(/\.(xlsx|xls)$/i,'').replace(/[-_]/g,' ') + ' Routine');
      setStatus(`Parsed ${parsed.reduce((n, p) => n + p.rows.length, 0)} rows from ${parsed.length} worksheet(s).`);
      setProgress(100);
    } catch (e) { setError('Could not read this workbook: ' + (e instanceof Error ? e.message : 'unknown error')); setStatus(''); setProgress(0); }
  }, []);

  const rebuild = useCallback((nextParses: SheetParse[], nextSelected: string[], nextMeta: Record<string, SheetMeta>) => {
    setRows(buildRows(nextParses, nextSelected, nextMeta));
  }, []);

  const toggleSheet = (name: string) => {
    const next = selected.includes(name) ? selected.filter(s => s !== name) : [...selected, name];
    setSelected(next);
    rebuild(parses, next, sheetMeta);
  };
  const onMetaChange = (sheet: string, key: keyof SheetMeta, value: string) => {
    const next = { ...sheetMeta, [sheet]: { ...(sheetMeta[sheet] || { department: '', semester: '', section: '' }), [key]: value } };
    setSheetMeta(next);
    rebuild(parses, selected, next);
  };
  const onMappingChange = (sheet: string, col: number, field: AppField | '' | '__time__') => {
    if (!wb) return;
    const next = { ...(mappings[sheet] || {}), [col]: field as AppField | '' };
    setMappings(prev => ({ ...prev, [sheet]: next }));
    const p = parseSheet(wb.Sheets[sheet], sheet, next as Record<number, AppField | ''>);
    const nextParses = parses.map(x => x.sheet === sheet ? p : x);
    setParses(nextParses);
    rebuild(nextParses, selected, sheetMeta);
  };

  // Validation is RECALCULATED on every render from the current edited rows.
  const { valid, invalid } = useMemo(() => validateRows(rows), [rows]);
  const duplicates = useMemo(() => findDuplicates(rows), [rows]);
  const conflicts = useMemo(() => findConflicts(rows), [rows]);
  const selectedParses = useMemo(() => selectSheets(parses, selected), [parses, selected]);
  const unparseable = useMemo(() => selectedParses.flatMap(p => p.unparseable.map(u => ({ sheet: p.sheet, ...u }))), [selectedParses]);

  // Sheets whose grid rows still lack metadata defaults.
  const metaIncomplete = useMemo(() => selectedParses.filter(p => p.needsMetadata).filter(p => {
    const m = sheetMeta[p.sheet];
    return !m || !m.department.trim() || !m.semester.trim() || !m.section.trim();
  }), [selectedParses, sheetMeta]);

  // --- Teacher-matching review ---
  const teacherNames = useMemo(() => Array.from(new Set(rows.map(r => r.teacher).filter(Boolean))), [rows]);
  const teacherList = useMemo(() => teachers.map(t => ({ id: t.id, fullName: t.full_name })), [teachers]);
  const teacherReview = useMemo(() => teacherNames.map(name => {
    const decision = teacherDecisions[name];
    if (decision) return { name, ...decision };
    const match = matchTeacherName(name, teacherList);
    if (match.status === 'exact') return { name, mode: 'matched' as const, teacherId: match.matches[0].id, teacherName: match.matches[0].fullName };
    return { name, mode: 'unresolved' as const, match };
  }), [teacherNames, teacherDecisions, teacherList]);
  const unresolvedTeachers = teacherReview.filter(t => t.mode === 'unresolved');

  const setTeacherDecision = (name: string, value: string) => {
    if (value === '') { setTeacherDecisions(prev => ({ ...prev, [name]: { mode: 'unresolved' } })); return; }
    if (value === 'pending') { setTeacherDecisions(prev => ({ ...prev, [name]: { mode: 'pending' } })); return; }
    const t = teachers.find(x => x.id === value);
    if (t) setTeacherDecisions(prev => ({ ...prev, [name]: { mode: 'matched', teacherId: t.id, teacherName: t.full_name } }));
  };
  // Teacher names as they will be published (matched names use the existing
  // teacher's canonical name; pending names stay as written, unverified).
  const publishRows = useMemo(() => rows.map(r => {
    const d = teacherDecisions[r.teacher];
    if (d?.mode === 'matched' && d.teacherName) return { ...r, teacher: d.teacherName };
    const auto = teacherReview.find(t => t.name === r.teacher);
    if (!d && auto?.mode === 'matched' && auto.teacherName) return { ...r, teacher: auto.teacherName };
    return r;
  }), [rows, teacherDecisions, teacherReview]);

  const blockingReasons: string[] = [];
  if (rows.length === 0) blockingReasons.push('No rows extracted');
  if (invalid.length > 0) blockingReasons.push(`${invalid.length} invalid row(s) — fix or delete them`);
  if (duplicates.length > 0) blockingReasons.push(`${duplicates.length} duplicate(s)`);
  if (conflicts.length > 0) blockingReasons.push(`${conflicts.length} conflict(s) (overlapping classes)`);
  if (metaIncomplete.length > 0) blockingReasons.push(`Metadata defaults missing for: ${metaIncomplete.map(p => p.sheet).join(', ')}`);
  if (unresolvedTeachers.length > 0) blockingReasons.push(`${unresolvedTeachers.length} teacher(s) need a review decision (map to an existing teacher or keep as pending)`);
  const publishBlocked = blockingReasons.length > 0;

  const editCell = (idx: number, key: keyof ParsedRow, value: string) => {
    let v = value;
    if (key === 'day') { const d = normalizeDay(value); if (d) v = d; }
    setRows(rs => rs.map((r, i) => {
      if (i !== idx) return r;
      const next = { ...r, [key]: v } as ParsedRow;
      // Re-validate this row from scratch on every edit; the useMemo
      // validations above re-run for the whole table on each change too.
      next._errors = validateRow(next);
      return next;
    }));
  };
  const publish = async () => {
    setPublishError('');
    if (publishBlocked) { setError('Cannot publish yet: ' + blockingReasons.join('; ') + '.'); return; }
    if (rows.length === 0) { setError('Nothing to publish — no rows were extracted.'); return; }
    try {
      const db = loadDB();
      // Keep the worksheet/sourceRow aliases: the store rebuilds _sheet/_row
      // from them for its own re-validation, and records them on entries.
      // Only the internal _row/_sheet/_errors fields are stripped.
      await publishRoutine(db, title || 'Routine', file?.name || 'upload.xlsx', user?.email || 'admin', publishRows.map(({ _row, _sheet, _errors, ...r }) => r));
      setPublished(`Published “${title}” — ${publishRows.length} classes are now live for students. Version history is kept under Routine Management.`);
      setError('');
    } catch (e) {
      // Publish failed: the previous published routine is left untouched —
      // publishRoutine archives the old version only as part of a successful
      // publish, so a throw here means nothing was replaced.
      const msg = e instanceof Error ? e.message : 'unknown error';
      setPublishError(`Publish failed: ${msg}. Nothing was published — the previous published routine is still live. Fix the problem and try again.`);
      setError('');
    }
  };

  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Excel Upload</h1><p className="text-sm text-slate-500">Upload a routine workbook — MetaMuse extracts, validates and publishes it. Max {EXCEL_LIMITS.maxBytes / (1024 * 1024)} MB, .xlsx / .xls only. File contents are checked, not just the extension.</p></div>

    {/* Step 1 */}
    <Card className="p-5">
      <h2 className="font-semibold">Step 1 · Upload Excel</h2>
      <div onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault(); const f=e.dataTransfer.files?.[0]; if(f) loadFile(f);}}
        onClick={()=>inputRef.current?.click()}
        className="mt-3 flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-slate-300 px-6 py-10 text-center hover:border-blue-500 hover:bg-blue-50/50 dark:border-slate-700 dark:hover:bg-blue-950/30">
        <UploadCloud className="h-10 w-10 text-blue-600" />
        <p className="mt-3 font-medium">Drag &amp; drop your Excel file here, or click to browse</p>
        <p className="mt-1 text-xs text-slate-500">.xlsx or .xls · up to {EXCEL_LIMITS.maxBytes / (1024 * 1024)} MB · up to {EXCEL_LIMITS.maxSheets} sheets · up to {EXCEL_LIMITS.maxRows.toLocaleString()} rows · multiple worksheets supported</p>
        <input ref={inputRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={e=>{const f=e.target.files?.[0]; if(f) loadFile(f);}} />
      </div>
      {file && <div className="mt-4 rounded-lg bg-slate-50 p-4 text-sm dark:bg-slate-800/60">
        <p><b>{file.name}</b> · {formatBytes(file.size)} · {file.name.split('.').pop()?.toUpperCase()}</p>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"><div className="h-full bg-blue-600 transition-all" style={{ width: `${progress}%` }} /></div>
        <p className="mt-2 text-slate-500">{status || 'Ready'}</p>
      </div>}
      {error && <p className="mt-3 flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-200"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="outline" onClick={downloadSample}><Download className="h-4 w-4" /> Download sample template (.xlsx)</Button>
        <span className="self-center text-xs text-slate-500">The sample uses the flat-row layout. A grid timetable (days as columns) is also supported.</span>
      </div>
    </Card>

    {parses.length > 0 && <>
      {/* Step 2 — sheet picker + metadata defaults */}
      <Card className="p-5">
        <h2 className="font-semibold">Step 2 · Choose worksheets</h2>
        <p className="mt-1 text-sm text-slate-500">Only included sheets are staged for import. All sheets are included by default — uncheck any you do not want published.</p>
        <div className="mt-3 space-y-2">
          {parses.map(p => {
            const included = selected.includes(p.sheet);
            return <label key={p.sheet} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
              <input type="checkbox" checked={included} onChange={() => toggleSheet(p.sheet)} className="h-4 w-4" />
              <span className="font-medium">{p.sheet}</span>
              <Badge tone={included ? 'green' : 'slate'}>{included ? 'Included' : 'Excluded'}</Badge>
              <Badge tone="slate">{p.layout} layout</Badge>
              <span className="text-slate-500">{p.rows.length} row(s){p.unparseable.length > 0 ? ` · ${p.unparseable.length} unparseable` : ''}</span>
              {p.needsMetadata && <Badge tone="amber">Needs metadata defaults</Badge>}
            </label>;
          })}
        </div>
        {selectedParses.some(p => p.needsMetadata) && <div className="mt-4 space-y-3">
          <h3 className="font-medium">Metadata defaults for grid sheets</h3>
          <p className="text-sm text-slate-500">Grid timetables do not carry department / semester / section, so those rows cannot be published without defaults. Sheet-name hints (e.g. “CSE 3-1 A”) are pre-filled as a suggestion only — confirm or correct them here. Defaults fill only rows that are missing that field; they are never auto-applied silently.</p>
          {selectedParses.filter(p => p.needsMetadata).map(p => {
            const hint = parseSheetNameHint(p.sheet);
            const m = sheetMeta[p.sheet] || { department: '', semester: '', section: '' };
            return <div key={p.sheet} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
              <p className="text-sm font-medium">{p.sheet}{hint.department ? <span className="ml-2 font-normal text-slate-500">Suggested from sheet name: {hint.department}{hint.semester ? ` · Sem ${hint.semester}` : ''}{hint.section ? ` · Sec ${hint.section}` : ''}</span> : null}</p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                <div><Label>Department *</Label><Input value={m.department} onChange={e=>onMetaChange(p.sheet,'department',e.target.value)} placeholder="e.g. CSE" /></div>
                <div><Label>Semester (1–12) *</Label><Input value={m.semester} onChange={e=>onMetaChange(p.sheet,'semester',e.target.value)} placeholder="e.g. 3" /></div>
                <div><Label>Section *</Label><Input value={m.section} onChange={e=>onMetaChange(p.sheet,'section',e.target.value)} placeholder="e.g. A" /></div>
              </div>
            </div>;
          })}
        </div>}
        {unparseable.length > 0 && <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"><b>{unparseable.length} unparseable row(s) were not silently dropped:</b><ul className="mt-1 list-disc pl-5">{unparseable.slice(0,5).map((u,i)=><li key={i}>Sheet “{u.sheet}” row {u.row}: {u.reason}</li>)}</ul></div>}
      </Card>

      {/* Step 3 — column mapping (flat sheets) */}
      {selectedParses.some(p => p.layout === 'flat') && <Card className="p-5">
        <h2 className="font-semibold">Step 3 · Column mapping</h2>
        <p className="mt-1 text-sm text-slate-500">Change any mapping below — the preview re-parses instantly. Grid sheets need no column mapping.</p>
        {selectedParses.filter(p => p.layout === 'flat').map(p => <div key={p.sheet} className="mt-4">
          <p className="text-sm font-medium">Worksheet “{p.sheet}” — header row {p.headerRow + 1} · {p.headers.length} columns</p>
          <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="py-2 pr-3">Excel column</th><th className="py-2">Application field</th></tr></thead><tbody>
            {p.headers.map((h, i) => <tr key={i} className="border-t border-slate-100 dark:border-slate-800"><td className="py-2 pr-3 font-medium">{h || `(Column ${i+1})`}</td><td className="py-2"><Select value={(mappings[p.sheet]?.[i] as string) || ''} onChange={e=>onMappingChange(p.sheet, i, e.target.value as AppField | '')}><option value="">— Ignore —</option><option value="__time__">Time (range, e.g. 09:00-10:30)</option>{FIELDS.filter(Boolean).map(f=><option key={f} value={f}>{FIELD_LABELS[f as AppField]}</option>)}</Select></td></tr>)}
          </tbody></table></div>
        </div>)}
      </Card>}

      {/* Step 4 — preview */}
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Step 4 · Preview extracted data</h2>
          <div className="flex gap-2"><Badge tone="green">{valid.length} valid</Badge><Badge tone={invalid.length?'red':'slate'}>{invalid.length} invalid</Badge><Badge tone={duplicates.length?'amber':'slate'}>{duplicates.length} duplicates</Badge><Badge tone={conflicts.length?'amber':'slate'}>{conflicts.length} conflicts</Badge></div></div>
        <p className="mt-1 text-sm text-slate-500">Edits re-validate immediately — validation, duplicates and conflicts are recalculated on every change. Duplicates and overlaps block publishing.</p>
        {conflicts.length>0 && <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"><b>Conflicts detected:</b><ul className="mt-1 list-disc pl-5">{conflicts.slice(0,8).map((c,i)=><li key={i}>{c.message}</li>)}</ul></div>}
        {duplicates.length>0 && <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"><b>Duplicates:</b><ul className="mt-1 list-disc pl-5">{duplicates.slice(0,5).map((c,i)=><li key={i}>{c.message}</li>)}</ul></div>}
        {rows.length===0 ? <EmptyState title="No rows extracted" body="Check the sheet selection and column mapping above, or try the sample template. If your layout is unsupported, map the columns manually or use the sample as a guide." /> :
        <div className="mt-4 max-h-[480px] overflow-auto"><table className="w-full min-w-[980px] text-sm">
          <thead className="sticky top-0 bg-white dark:bg-slate-900"><tr className="text-left text-xs text-slate-500"><th className="py-2">Course</th><th>Teacher</th><th>Room</th><th>Day</th><th>Start</th><th>End</th><th>Dept / Sem / Sec</th><th>Sheet / Row</th><th></th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i} className={`border-t ${r._errors.length ? 'bg-red-50/70 dark:bg-red-950/30' : ''}`}>
            <td className="py-2 pr-2"><input className="w-20 rounded border bg-transparent px-1 py-0.5" value={r.course_code} onChange={e=>editCell(i,'course_code',e.target.value)} /><input className="mt-1 block w-44 rounded border bg-transparent px-1 py-0.5 text-xs" value={r.course_name} onChange={e=>editCell(i,'course_name',e.target.value)} /></td>
            <td className="py-2 pr-2"><input className="w-32 rounded border bg-transparent px-1 py-0.5" value={r.teacher} onChange={e=>editCell(i,'teacher',e.target.value)} /></td>
            <td className="py-2 pr-2"><input className="w-20 rounded border bg-transparent px-1 py-0.5" value={r.classroom} onChange={e=>editCell(i,'classroom',e.target.value)} /></td>
            <td className="py-2 pr-2"><input className="w-24 rounded border bg-transparent px-1 py-0.5" value={r.day} onChange={e=>editCell(i,'day',e.target.value)} /></td>
            <td className="py-2 pr-2"><input className="w-16 rounded border bg-transparent px-1 py-0.5" value={r.start_time} onChange={e=>editCell(i,'start_time',e.target.value)} /><span className="block text-xs text-slate-500">{formatTime(r.start_time)}</span></td>
            <td className="py-2 pr-2"><input className="w-16 rounded border bg-transparent px-1 py-0.5" value={r.end_time} onChange={e=>editCell(i,'end_time',e.target.value)} /><span className="block text-xs text-slate-500">{formatTime(r.end_time)}</span></td>
            <td className="py-2 pr-2 text-xs"><span className="flex gap-1"><input className="w-14 rounded border bg-transparent px-1 py-0.5" value={r.department} onChange={e=>editCell(i,'department',e.target.value)} /><input className="w-10 rounded border bg-transparent px-1 py-0.5" value={r.semester} onChange={e=>editCell(i,'semester',e.target.value)} /><input className="w-10 rounded border bg-transparent px-1 py-0.5" value={r.section} onChange={e=>editCell(i,'section',e.target.value)} /></span>{r._errors.length>0 && <span className="mt-1 block text-red-600">{r._errors.join('; ')}</span>}</td>
            <td className="py-2 pr-2 whitespace-nowrap text-xs text-slate-500">{r._sheet} · row {r._row}</td>
            <td className="py-2"><button aria-label="Delete row" onClick={()=>setRows(rs=>rs.filter((_,j)=>j!==i))}><Trash2 className="h-4 w-4 text-red-500" /></button></td>
          </tr>)}</tbody>
        </table></div>}
      </Card>

      {/* Step 5 — teacher review */}
      <Card className="p-5">
        <h2 className="font-semibold">Step 5 · Teacher matching review</h2>
        <p className="mt-1 text-sm text-slate-500">Exact matches are auto-matched. Ambiguous or unknown names need your decision: map to an existing teacher, or keep as pending / unverified. No teacher is ever auto-created as verified.</p>
        {teachers.length === 0 && <p className="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">No teachers are in the system yet — every name below will be kept as pending / unverified unless you add teachers first.</p>}
        {teacherReview.length === 0 ? <p className="mt-2 text-sm text-slate-500">No teachers in the extracted rows.</p> :
        <div className="mt-3 space-y-2">{teacherReview.map(t => {
          const match = (t as { match?: ReturnType<typeof matchTeacherName> }).match;
          return <div key={t.name} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
            <span className="font-medium">{t.name}</span>
            <Badge tone={t.mode === 'matched' ? 'green' : t.mode === 'pending' ? 'amber' : 'red'}>{t.mode === 'matched' ? `Matched: ${t.teacherName}` : t.mode === 'pending' ? 'Pending / unverified' : 'Needs decision'}</Badge>
            {t.mode === 'unresolved' && match && match.matches.length > 0 && <span className="text-xs text-slate-500">Possible match(es): {match.matches.map(m => m.fullName).join(', ')}</span>}
            <Select value={t.mode === 'matched' ? (t.teacherId || '') : t.mode === 'pending' ? 'pending' : ''} onChange={e=>setTeacherDecision(t.name, e.target.value)} className="max-w-xs">
              <option value="">— Choose —</option>
              {teachers.map(x => <option key={x.id} value={x.id}>{x.full_name}</option>)}
              <option value="pending">Keep as pending / unverified</option>
            </Select>
          </div>;
        })}</div>}
      </Card>

      {/* Step 6 — publish */}
      <Card className="p-5">
        <h2 className="font-semibold">Step 6 · Publish routine</h2>
        <div className="mt-3 max-w-md"><Label>Routine title</Label><Input value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. CSE Semester 3 Routine" /></div>
        <p className="mt-2 text-sm text-slate-500">Publishing saves {valid.length} valid class(es) from the included sheets. Previous routines with the same title are archived (not deleted) so you can roll back. Invalid rows are never published without being fixed or removed.</p>
        {publishBlocked && <div className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-200"><b>Publishing is blocked:</b><ul className="mt-1 list-disc pl-5">{blockingReasons.map((r, i) => <li key={i}>{r}</li>)}</ul></div>}
        {publishError && <p className="mt-3 flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/50 dark:text-red-200"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{publishError}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={publish} disabled={publishBlocked}><CheckCircle2 className="h-4 w-4" /> Publish routine</Button>
          <Button variant="outline" onClick={()=>{ setRows(rs=>rs.filter(r=>r._errors.length===0)); setError(''); }}>Delete invalid rows &amp; keep valid</Button>
        </div>
        {published && <p className="mt-3 flex items-start gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{published}</p>}
      </Card>
    </>}
  </div>;
}
