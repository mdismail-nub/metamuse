'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Search, Users } from 'lucide-react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Badge, Button, Card, EmptyState, Input, Label, Select } from '@/components/ui';
import { listTeachers, getTeacherContact, isCloudUnavailable, lastCloudError } from '@/lib/store';
import { getSettings, DEFAULT_SETTINGS } from '@/lib/settings';
import { useAuth } from '@/lib/auth';
import { TeacherProfile, Settings, normalizeKey } from '@/lib/types';
import { filterTeacherContact, filterTeacherForViewer, type ProfileLike } from '@/lib/permissions';

export default function TeachersDirectoryPage() {
  return <Shell><RequireAuth roles={['student','admin','teacher']}><Inner /></RequireAuth></Shell>;
}

function Inner() {
  const { user, profile } = useAuth();
  const [teachers, setTeachers] = useState<TeacherProfile[] | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [course, setCourse] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedContact, setSelectedContact] = useState<{ email?: string; phone?: string; officeHours?: string } | null>(null);

  // Contact details live in teachers/{id}/contact/default (rules-gated
  // by teacherContactVisibility); load them only for the opened profile.
  useEffect(() => {
    if (!selectedId) { setSelectedContact(null); return; }
    let cancelled = false;
    getTeacherContact(selectedId).then(c => { if (!cancelled) setSelectedContact(c); }).catch(() => {});
    return () => { cancelled = true; };
  }, [selectedId]);

  // Viewer as a permissions ProfileLike, from the trusted profile.
  const viewer: ProfileLike | null = useMemo(() => {
    if (profile) return { uid: profile.uid, role: profile.role, verificationStatus: profile.verificationStatus };
    if (user) return { uid: user.id, role: user.role };
    return null;
  }, [profile, user]);

  useEffect(() => {
    listTeachers().then(setTeachers).catch((e) => setError(e instanceof Error ? e.message : String(e)));
    getSettings().then(setSettings).catch(() => {});
  }, []);

  // ONLY verified (approved) + active teachers are listed to students.
  // filterTeacherForViewer additionally hides unverified records from
  // non-owners/non-admins; contact fields are stripped per the
  // teacherContactVisibility setting via filterTeacherContact.
  const visible = useMemo(() => {
    if (!teachers) return [];
    return teachers
      .filter(t => t.verificationStatus === 'approved' && t.active)
      .map(t => filterTeacherForViewer(t, viewer))
      .filter((t): t is TeacherProfile => t !== null)
      .map(t => filterTeacherContact(t, viewer, settings));
  }, [teachers, viewer, settings]);

  const depts = useMemo(() => [...new Set(visible.map(t => t.department).filter(Boolean))].sort(), [visible]);
  const courses = useMemo(() => [...new Set(visible.flatMap(t => t.coursesTaught))].sort(), [visible]);
  const filtered = useMemo(() => visible.filter(t => {
    if (q && !normalizeKey(t.fullName).includes(normalizeKey(q))) return false;
    if (dept && t.department !== dept) return false;
    if (course && !t.coursesTaught.includes(course)) return false;
    return true;
  }), [visible, q, dept, course]);

  const selectedBase = selectedId ? visible.find(t => t.id === selectedId) ?? null : null;
  // Merge the rules-gated contact fields, then re-apply the visibility
  // filter so hidden contact never renders.
  const selected = useMemo(() => {
    if (!selectedBase) return null;
    return filterTeacherContact({ ...selectedBase, ...(selectedContact ?? {}) }, viewer, settings);
  }, [selectedBase, selectedContact, viewer, settings]);
  const cloudUnavailable = isCloudUnavailable();

  if (teachers === null && !error) {
    return <div className="space-y-3"><div className="h-8 w-48 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /><div className="h-40 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /></div>;
  }
  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Teachers</h1><p className="text-sm text-slate-500">Verified teachers only. Contact details are shown according to the campus contact-visibility setting ({settings.teacherContactVisibility}).</p></div>
    {cloudUnavailable && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200" role="alert">Cloud data unavailable — changes are not saved{lastCloudError ? `: ${lastCloudError}` : ''}</div>}
    {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</div>}
    <Card className="grid gap-4 p-5 sm:grid-cols-3">
      <div><Label>Search by name</Label><div className="relative"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><Input className="pl-9" value={q} onChange={e=>setQ(e.target.value)} placeholder="e.g. Ayesha Rahman" /></div></div>
      <div><Label>Department</Label><Select value={dept} onChange={e=>setDept(e.target.value)}><option value="">All departments</option>{depts.map(d=><option key={d} value={d}>{d}</option>)}</Select></div>
      <div><Label>Course</Label><Select value={course} onChange={e=>setCourse(e.target.value)}><option value="">All courses</option>{courses.map(c=><option key={c} value={c}>{c}</option>)}</Select></div>
    </Card>
    {teachers === null ? <div className="space-y-3" aria-busy="true"><div className="h-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /><div className="h-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /><p className="text-sm text-slate-500">Loading teachers…</p></div>
    : filtered.length === 0 ? <EmptyState icon={<Users className="h-10 w-10 text-slate-300" />} title="No verified teachers found" body="Try a different search or filter. Teachers appear here only after an admin verifies them." />
    : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{filtered.map(t => (
      <Card key={t.id} className="p-5">
        <div className="flex items-start justify-between gap-2">
          <div><p className="font-semibold">{t.fullName}</p><p className="text-sm text-slate-500">{t.designation || 'Teacher'}{t.department ? ` · ${t.department}` : ''}</p></div>
          <Badge tone="green">Verified</Badge>
        </div>
        {t.office && <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Office: {t.office}</p>}
        {t.coursesTaught.length > 0 && <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Courses: {t.coursesTaught.join(', ')}</p>}
        <Button variant="outline" className="mt-4" onClick={()=>setSelectedId(t.id)}>View profile</Button>
      </Card>))}</div>}
    {selected && (
      <Card className="p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">{selected.fullName}</h2>
            <p className="text-sm text-slate-500">{selected.designation || 'Teacher'}{selected.department ? ` · ${selected.department}` : ''}</p>
          </div>
          <div className="flex gap-2"><Badge tone="green">Verified</Badge><Button variant="ghost" onClick={()=>setSelectedId(null)}>Close</Button></div>
        </div>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Designation</dt><dd>{selected.designation || '—'}</dd></div>
          <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Department</dt><dd>{selected.department || '—'}</dd></div>
          <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Office</dt><dd>{selected.office || '—'}</dd></div>
          <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Office hours</dt><dd>{selected.officeHours || '—'}</dd></div>
          <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Courses taught</dt><dd>{selected.coursesTaught.length ? selected.coursesTaught.join(', ') : '—'}</dd></div>
          <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Official email</dt><dd>{selected.email || '—'}</dd></div>
          <div><dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Phone</dt><dd>{selected.phone || '—'}</dd></div>
        </dl>
        {!selected.email && !selected.phone && <p className="mt-3 text-xs text-slate-400">Contact details are hidden under the current contact-visibility setting ({settings.teacherContactVisibility}).</p>}
        <p className="mt-4 text-sm"><Link href="/student/free-rooms" className="text-blue-600 underline">Find a free room</Link>{' · '}<Link href="/lost-found" className="text-blue-600 underline">Lost &amp; Found</Link></p>
      </Card>
    )}
  </div>;
}
