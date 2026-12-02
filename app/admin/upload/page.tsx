'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Trash2, UploadCloud } from 'lucide-react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Badge, Button, Card, EmptyState, Input, Label, Select } from '@/components/ui';
import { AppField, FIELD_LABELS, ParsedRow, uid } from '@/lib/types';
import { SheetParse, findConflicts, findDuplicates, formatTime, parseSheet, parseWorkbook, validateRows } from '@/lib/excel';
import { loadDB, publishRoutine, saveDB } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { formatBytes } from '@/lib/utils';

const MAX_MB = 10;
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

export default function UploadPage() {
  return <Shell><RequireAuth roles={['admin']}><UploadInner /></RequireAuth></Shell>;
}
function UploadInner() {
  const { user } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [wb, setWb] = useState<XLSX.WorkBook | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [parsed, setParsed] = useState<SheetParse | null>(null);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [mapping, setMapping] = useState<Record<number, string>>({});
  const [title, setTitle] = useState('');
  const [published, setPublished] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const loadFile = useCallback(async (f: File) => {
    setError(''); setPublished(''); setParsed(null); setRows([]); setWb(null);
    if (!/\.(xlsx|xls)$/i.test(f.name)) { setError('Only .xlsx or .xls files are supported.'); return; }
    if (f.size > MAX_MB*1024*1024) { setError(`File is larger than the ${MAX_MB} MB limit.`); return; }
    setFile(f); setStatus('Reading file…'); setProgress(30);
    try {
      const buf = await f.arrayBuffer();
      setProgress(60);
      const workbook = XLSX.read(buf, { type: 'array', cellDates: true });
      setWb(workbook); setProgress(85);
      const first = workbook.SheetNames[0];
      setSheetName(first);
      const p = parseSheet(workbook.Sheets[first], first);
      setParsed(p); setMapping(p.mapping); setRows(p.rows);
      setTitle(f.name.replace(/\.(xlsx|xls)$/i,'').replace(/[-_]/g,' ') + ' Routine');
      setStatus(`Parsed ${p.rows.length} rows from “${first}” (${p.layout} layout).`);
      setProgress(100);
    } catch (e) { setError('Could not read this workbook: ' + (e instanceof Error ? e.message : 'unknown error')); setStatus(''); }
  }, []);

  const onSheetChange = (name: string) => {
    if (!wb) return; setSheetName(name);
    const p = parseSheet(wb.Sheets[name], name);
    setParsed(p); setMapping(p.mapping); setRows(p.rows);
    setStatus(`Parsed ${p.rows.length} rows from “${name}” (${p.layout} layout).`);
  };
  const onMappingChange = (col: number, field: AppField | '' | '__time__') => {
    if (!wb || !parsed) return;
    const next = { ...mapping, [col]: field as AppField | '' };
    setMapping(next);
    const p = parseSheet(wb.Sheets[sheetName], sheetName, next as Record<number, AppField | ''>);
    setParsed(p); setRows(p.rows);
  };
  const { valid, invalid } = useMemo(() => validateRows(rows), [rows]);
  const duplicates = useMemo(() => findDuplicates(rows), [rows]);
  const conflicts = useMemo(() => findConflicts(rows), [rows]);
  const unmapped = parsed ? parsed.headers.filter((_, i) => !mapping[i] && mapping[i] !== '__time__') : [];

  const editCell = (idx: number, key: keyof ParsedRow, value: string) => {
    setRows(rs => rs.map((r, i) => {
      if (i !== idx) return r;
      const next = { ...r, [key]: value } as ParsedRow;
      next._errors = [];
      if (!next.course_code && !next.course_name) next._errors.push('Missing course code and course name');
      if (!next.day) next._errors.push('Missing or unrecognised day');
      if (!next.start_time) next._errors.push('Missing start time');
      if (!next.end_time) next._errors.push('Missing end time');
      return next;
    }));
  };
  const publish = async () => {
    if (invalid.length > 0) { setError(`There are ${invalid.length} invalid rows. Fix or delete them before publishing — or delete them and publish the ${valid.length} valid rows.`); return; }
    if (rows.length === 0) { setError('Nothing to publish — no rows were extracted.'); return; }
    const db = loadDB();
    await publishRoutine(db, title || 'Routine', file?.name || 'upload.xlsx', user?.email || 'admin', rows.map(({ _row, _sheet, _errors, ...r }) => r));
    setPublished(`Published “${title}” — ${rows.length} classes are now live for students. Version history is kept under Routine Management.`);
    setError('');
  };

  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Excel Upload</h1><p className="text-sm text-slate-500">Upload a routine workbook — MetaMuse extracts, validates and publishes it. Max {MAX_MB} MB, .xlsx / .xls only.</p></div>

    {/* Step 1 */}
    <Card className="p-5">
      <h2 className="font-semibold">Step 1 · Upload Excel</h2>
      <div onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault(); const f=e.dataTransfer.files?.[0]; if(f) loadFile(f);}}
        onClick={()=>inputRef.current?.click()}
        className="mt-3 flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-slate-300 px-6 py-10 text-center hover:border-blue-500 hover:bg-blue-50/50 dark:border-slate-700 dark:hover:bg-blue-950/30">
        <UploadCloud className="h-10 w-10 text-blue-600" />
        <p className="mt-3 font-medium">Drag &amp; drop your Excel file here, or click to browse</p>
        <p className="mt-1 text-xs text-slate-500">.xlsx or .xls · up to {MAX_MB} MB · multiple worksheets supported</p>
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

    {parsed && <>
      {/* Step 2 */}
      <Card className="p-5">
        <h2 className="font-semibold">Step 2 · Column mapping</h2>
        {wb && wb.SheetNames.length > 1 && <div className="mt-3 max-w-xs"><Label>Worksheet</Label><Select value={sheetName} onChange={e=>onSheetChange(e.target.value)}>{wb.SheetNames.map(s=><option key={s} value={s}>{s}</option>)}</Select></div>}
        <p className="mt-3 text-sm text-slate-500">Header row detected on row {parsed.headerRow+1} · Layout: <b>{parsed.layout}</b> · {parsed.headers.length} columns. Change any mapping below — the preview re-parses instantly.</p>
        {parsed.layout==='grid' ? <p className="mt-2 rounded-lg bg-blue-50 p-3 text-sm text-blue-800 dark:bg-blue-950/50 dark:text-blue-200">Grid timetable detected: columns are days and cells contain course details. No column mapping is needed for this layout.</p> :
        <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[640px] text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="py-2 pr-3">Excel column</th><th className="py-2">Application field</th></tr></thead><tbody>
          {parsed.headers.map((h, i) => <tr key={i} className="border-t border-slate-100 dark:border-slate-800"><td className="py-2 pr-3 font-medium">{h || `(Column ${i+1})`}</td><td className="py-2"><Select value={(mapping[i] as string) || ''} onChange={e=>onMappingChange(i, e.target.value as AppField | '')}><option value="">— Ignore —</option><option value="__time__">Time (range, e.g. 09:00-10:30)</option>{FIELDS.filter(Boolean).map(f=><option key={f} value={f}>{FIELD_LABELS[f as AppField]}</option>)}</Select></td></tr>)}
        </tbody></table></div>}
        {unmapped.length>0 && parsed.layout==='flat' && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">Unmapped columns (ignored): {unmapped.join(', ')}</p>}
        {parsed.unparseable.length>0 && <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"><b>{parsed.unparseable.length} unparseable row(s) were not silently dropped:</b><ul className="mt-1 list-disc pl-5">{parsed.unparseable.slice(0,5).map((u,i)=><li key={i}>Row {u.row}: {u.reason}</li>)}</ul></div>}
      </Card>

      {/* Step 3 */}
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Step 3 · Preview extracted data</h2>
          <div className="flex gap-2"><Badge tone="green">{valid.length} valid</Badge><Badge tone={invalid.length?'red':'slate'}>{invalid.length} invalid</Badge><Badge tone={duplicates.length?'amber':'slate'}>{duplicates.length} duplicates</Badge><Badge tone={conflicts.length?'amber':'slate'}>{conflicts.length} conflicts</Badge></div></div>
        {conflicts.length>0 && <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"><b>Conflicts detected:</b><ul className="mt-1 list-disc pl-5">{conflicts.slice(0,8).map((c,i)=><li key={i}>{c.message}</li>)}</ul></div>}
        {duplicates.length>0 && <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"><b>Duplicates:</b><ul className="mt-1 list-disc pl-5">{duplicates.slice(0,5).map((c,i)=><li key={i}>{c.message}</li>)}</ul></div>}
        {rows.length===0 ? <EmptyState title="No rows extracted" body="Check the column mapping above, or try the sample template. If your layout is unsupported, map the columns manually or use the sample as a guide." /> :
        <div className="mt-4 max-h-[480px] overflow-auto"><table className="w-full min-w-[900px] text-sm">
          <thead className="sticky top-0 bg-white dark:bg-slate-900"><tr className="text-left text-xs text-slate-500"><th className="py-2">Course</th><th>Teacher</th><th>Room</th><th>Day</th><th>Time</th><th>Dept / Sem / Sec</th><th></th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i} className={`border-t ${r._errors.length ? 'bg-red-50/70 dark:bg-red-950/30' : ''}`}>
            <td className="py-2 pr-2"><input className="w-20 rounded border bg-transparent px-1 py-0.5" value={r.course_code} onChange={e=>editCell(i,'course_code',e.target.value)} /><input className="mt-1 block w-44 rounded border bg-transparent px-1 py-0.5 text-xs" value={r.course_name} onChange={e=>editCell(i,'course_name',e.target.value)} /></td>
            <td className="py-2 pr-2"><input className="w-32 rounded border bg-transparent px-1 py-0.5" value={r.teacher} onChange={e=>editCell(i,'teacher',e.target.value)} /></td>
            <td className="py-2 pr-2"><input className="w-20 rounded border bg-transparent px-1 py-0.5" value={r.classroom} onChange={e=>editCell(i,'classroom',e.target.value)} /></td>
            <td className="py-2 pr-2"><input className="w-24 rounded border bg-transparent px-1 py-0.5" value={r.day} onChange={e=>editCell(i,'day',e.target.value)} /></td>
            <td className="py-2 pr-2 whitespace-nowrap text-xs">{formatTime(r.start_time)} – {formatTime(r.end_time)}</td>
            <td className="py-2 pr-2 text-xs">{r.department} / {r.semester} / {r.section}{r._errors.length>0 && <span className="mt-1 block text-red-600">{r._errors.join('; ')}</span>}</td>
            <td className="py-2"><button aria-label="Delete row" onClick={()=>setRows(rs=>rs.filter((_,j)=>j!==i))}><Trash2 className="h-4 w-4 text-red-500" /></button></td>
          </tr>)}</tbody>
        </table></div>}
      </Card>

      {/* Step 4 */}
      <Card className="p-5">
        <h2 className="font-semibold">Step 4 · Publish routine</h2>
        <div className="mt-3 max-w-md"><Label>Routine title</Label><Input value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. CSE Semester 3 Routine" /></div>
        <p className="mt-2 text-sm text-slate-500">Publishing saves {valid.length} valid class(es). Previous routines with the same title are archived (not deleted) so you can roll back. Invalid rows are never published without being fixed or removed.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={publish} disabled={rows.length===0}><CheckCircle2 className="h-4 w-4" /> Publish routine</Button>
          <Button variant="outline" onClick={()=>{ setRows(rs=>rs.filter(r=>r._errors.length===0)); setError(''); }}>Delete invalid rows &amp; keep valid</Button>
        </div>
        {published && <p className="mt-3 flex items-start gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{published}</p>}
      </Card>
    </>}
  </div>;
}
