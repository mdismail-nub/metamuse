// Parses public/sample-routine.xlsx through the real lib/excel.ts parser
// (compiled on the fly with the project's TypeScript) and asserts rows > 0.
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const sample = path.join(root, 'public', 'sample-routine.xlsx');
if (!fs.existsSync(sample)) { console.error('FAIL: sample file missing — run npm run generate:sample first'); process.exit(1); }
const outDir = path.join(root, '.tmp-excel-test'); // inside project so `xlsx` resolves from node_modules
fs.rmSync(outDir, { recursive: true, force: true });
execSync(`npx tsc lib/excel.ts lib/types.ts --outDir ${outDir} --module commonjs --target es2020 --esModuleInterop --skipLibCheck --moduleResolution node`, { cwd: root, stdio: 'inherit' });
const { parseWorkbook, findDuplicates, findConflicts, validateRows, parseTimeRange, normalizeDay } = await import(path.join(outDir, 'excel.js'));
const XLSX = (await import('xlsx')).default;
const wb = XLSX.readFile(sample);
const sheets = parseWorkbook(wb);
console.log('Sheets parsed:', sheets.map(s => `${s.sheet} (${s.layout}, ${s.rows.length} rows)`).join(', '));
const rows = sheets.flatMap(s => s.rows);
console.log('Total extracted rows:', rows.length);
console.log('Sample row:', JSON.stringify(rows[0], null, 2));
const { valid, invalid } = validateRows(rows);
console.log(`Valid: ${valid.length}, Invalid: ${invalid.length}, Duplicates: ${findDuplicates(rows).length}, Conflicts: ${findConflicts(rows).length}`);
console.log('Time range "09:00 AM - 10:30 AM" ->', JSON.stringify(parseTimeRange('09:00 AM - 10:30 AM')));
console.log('Day "saturday" ->', normalizeDay('saturday'));
const assert = (cond, msg) => { if (!cond) { console.error('FAIL:', msg); process.exit(1); } };
assert(rows.length > 0, 'expected > 0 extracted rows');
assert(rows.length === 6, `expected 6 rows, got ${rows.length}`);
assert(valid.length === 6, `expected 6 valid rows, got ${valid.length}`);
assert(rows.some(r => r.course_code === 'CSE301' && r.day === 'Saturday' && r.start_time === '09:00'), 'CSE301 Saturday 09:00 missing');
assert(rows.some(r => r.course_code === 'EEE201' && r.start_time === '09:00' && r.end_time === '10:30'), 'EEE201 AM/PM time parsing failed');
assert(findDuplicates(rows).length === 0, 'unexpected duplicates');
console.log('PASS: sample workbook parses correctly through lib/excel.ts');
