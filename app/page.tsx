import Link from 'next/link';
import { ArrowRight, CalendarDays, CheckCircle2, FileSpreadsheet, GraduationCap, ShieldCheck, Upload, Users } from 'lucide-react';

const features = [
  { icon: Upload, title: 'Excel upload in seconds', body: 'Drag and drop a routine workbook. MetaMuse reads every sheet, detects headers and maps columns automatically.' },
  { icon: FileSpreadsheet, title: 'Flexible parsing', body: 'Flat rows or grid timetables, merged cells, blank-cell continuations and Excel serial times — handled, not silently dropped.' },
  { icon: CalendarDays, title: 'Personal timetables', body: 'Students pick department, semester and section and instantly see their Saturday-to-Friday routine.' },
  { icon: Users, title: 'Role-based dashboards', body: 'Separate views for administrators, teachers and students, with permissions enforced per role.' },
  { icon: ShieldCheck, title: 'Safe publishing', body: 'Preview, edit and validate before publishing. Every version is kept, so you can roll back any time.' },
  { icon: GraduationCap, title: 'Built for universities', body: 'Departments, semesters, sections, courses, teachers and rooms — modelled the way a real university works.' },
];
const steps = [
  { n: '1', title: 'Admin uploads Excel', body: 'One workbook with the semester routine.' },
  { n: '2', title: 'MetaMuse extracts it', body: 'Headers, days, times, teachers and rooms are parsed and checked for conflicts.' },
  { n: '3', title: 'Admin previews & publishes', body: 'Fix any row, then publish in one click.' },
  { n: '4', title: 'Students see their routine', body: 'No downloads, no spreadsheets — just their timetable.' },
];
export default function Landing() {
  return <div className="min-h-screen bg-white dark:bg-slate-950">
    <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
      <span className="flex items-center gap-2 text-lg font-bold"><span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white"><GraduationCap className="h-5 w-5" /></span>MetaMuse</span>
      <nav className="flex items-center gap-2 text-sm">
        <Link href="/about" className="rounded-lg px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800">About</Link>
        <Link href="/login" className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700">Administrator Login</Link>
      </nav>
    </header>
    <main className="mx-auto max-w-6xl px-6">
      <section className="py-16 text-center sm:py-24">
        <h1 className="mx-auto max-w-3xl text-4xl font-bold leading-tight tracking-tight sm:text-5xl">Your University Routine, Simplified.</h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-600 dark:text-slate-300">One platform for smarter class scheduling. Upload, organize, and access university routines effortlessly.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/student/routine" className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-6 py-3 font-medium text-white hover:bg-blue-700">Explore Routine <ArrowRight className="h-4 w-4" /></Link>
          <Link href="/login" className="rounded-lg border border-slate-300 px-6 py-3 font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">Administrator Login</Link>
        </div>
        <div className="mx-auto mt-14 max-w-4xl rounded-2xl border border-slate-200 bg-slate-50 p-4 text-left shadow-soft dark:border-slate-800 dark:bg-slate-900">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Dashboard preview · Student weekly routine</p>
          <div className="grid gap-3 sm:grid-cols-3">
            {[['Saturday','CSE 101 · DBMS','09:00 – 10:30 · Room 301'],['Sunday','CSE 203 · Algorithms','11:00 – 12:30 · Room 205'],['Monday','MAT 201 · Linear Algebra','09:00 – 10:30 · Room 102']].map(([d,c,t])=>(
              <div key={d} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800"><p className="text-xs font-semibold text-blue-600">{d}</p><p className="mt-1 text-sm font-semibold">{c}</p><p className="mt-1 text-xs text-slate-500">{t}</p></div>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">Live routines appear here once an administrator uploads and publishes an Excel workbook — MetaMuse never ships with hardcoded routines.</p>
        </div>
      </section>
      <section className="py-12"><h2 className="text-center text-2xl font-bold">How It Works</h2><div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{steps.map(s=><div key={s.n} className="rounded-xl border border-slate-200 p-5 dark:border-slate-800"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-600 text-sm font-bold text-white">{s.n}</span><h3 className="mt-3 font-semibold">{s.title}</h3><p className="mt-1 text-sm text-slate-500">{s.body}</p></div>)}</div></section>
      <section className="py-12"><h2 className="text-center text-2xl font-bold">Everything you need to run routines</h2><div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{features.map(f=><div key={f.title} className="rounded-xl border border-slate-200 p-5 dark:border-slate-800"><f.icon className="h-5 w-5 text-blue-600" /><h3 className="mt-3 font-semibold">{f.title}</h3><p className="mt-1 text-sm text-slate-500">{f.body}</p></div>)}</div></section>
      <section className="py-12"><h2 className="text-center text-2xl font-bold">Built for every role</h2><div className="mt-8 grid gap-4 md:grid-cols-3">
        {['Administrator','Teacher','Student'].map(r=>(<div key={r} className="rounded-xl border border-slate-200 p-5 dark:border-slate-800"><h3 className="font-semibold">{r}s</h3><p className="mt-2 text-sm text-slate-500">{r==='Administrator'?'Upload Excel routines, preview and validate them, publish versions and roll back when needed.':r==='Teacher'?'See your assigned classes, weekly teaching schedule and rooms — filtered by day, printable.':'Pick your department, semester and section and get your timetable instantly, with today and next-class highlights.'}</p></div>))}
      </div></section>
    </main>
    <footer className="border-t border-slate-200 py-8 text-center text-sm text-slate-500 dark:border-slate-800">MetaMuse · Smart University Routine Management Platform · <Link href="/about" className="underline">About</Link> · <Link href="/login" className="underline">Sign in</Link></footer>
  </div>;
}
