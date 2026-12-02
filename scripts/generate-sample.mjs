// Generates public/sample-routine.xlsx — the downloadable sample template.
import XLSX from 'xlsx';
import { fileURLToPath } from 'url';
import path from 'path';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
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
ws['!cols'] = rows[0].map(() => ({ wch: 22 }));
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws, 'Routine');
const out = path.join(__dirname, '..', 'public', 'sample-routine.xlsx');
XLSX.writeFile(wb, out);
console.log(`Wrote ${out} (${rows.length - 1} data rows)`);
