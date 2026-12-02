import Link from 'next/link';
export default function About() {
  return <div className="mx-auto max-w-3xl px-6 py-16">
    <h1 className="text-3xl font-bold">About MetaMuse</h1>
    <p className="mt-4 leading-relaxed text-slate-600 dark:text-slate-300">MetaMuse is a smart university routine management platform. Administrators upload one Excel workbook containing class schedules; MetaMuse extracts, organises and publishes the routines so students and teachers can see exactly the timetable that applies to them — by department, semester and section.</p>
    <p className="mt-4 leading-relaxed text-slate-600 dark:text-slate-300">The MVP focuses on the core workflow: Excel upload and parsing, preview and validation, publishing with version history, and personalised student and teacher dashboards. It runs without a database locally (data is stored in the browser) and connects to Firebase — Firestore and Firebase Auth — when credentials are configured.</p>
    <h2 className="mt-8 text-xl font-semibold">What it does</h2>
    <ul className="mt-3 list-disc space-y-2 pl-6 text-slate-600 dark:text-slate-300">
      <li>Parses flat-row and grid timetables, merged cells, multiple worksheets and common time formats.</li>
      <li>Detects duplicates, overlapping classes, double-booked teachers and rooms before publishing.</li>
      <li>Keeps every published version so an administrator can roll back.</li>
      <li>Shows today&apos;s classes, the current and next class, and a printable Saturday-to-Friday timetable.</li>
    </ul>
    <div className="mt-8 flex gap-3"><Link href="/login" className="rounded-lg bg-blue-600 px-5 py-2.5 font-medium text-white">Sign in</Link><Link href="/" className="rounded-lg border px-5 py-2.5 font-medium">Back home</Link></div>
  </div>;
}
