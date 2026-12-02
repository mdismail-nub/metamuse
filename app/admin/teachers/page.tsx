'use client';
import { useEffect, useMemo, useState } from 'react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Badge, Button, Card, Input, Label, Select } from '@/components/ui';
import { listTeachers, saveTeacherProfile, decideTeacherVerification, listAuditLog, isCloudUnavailable, lastCloudError } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { AuditEntry, TeacherProfile, VerificationDecision } from '@/lib/types';

const EMPTY: TeacherProfile = {
  id: '', fullName: '', department: '', designation: '', email: '', phone: '',
  office: '', officeHours: '', coursesTaught: [], verificationStatus: 'pending', active: true,
};
const toneFor = (s: string) => s === 'approved' ? 'green' : s === 'pending' ? 'amber' : 'red' as const;

export default function AdminTeachersPage() {
  return <Shell><RequireAuth roles={['admin']}><Inner /></RequireAuth></Shell>;
}
function Inner() {
  const { user } = useAuth();
  const [teachers, setTeachers] = useState<TeacherProfile[] | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [form, setForm] = useState<TeacherProfile>(EMPTY);
  const [coursesText, setCoursesText] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [decidingId, setDecidingId] = useState<string | null>(null);

  const load = async () => {
    try { setTeachers(await listTeachers({ includeUnverified: true })); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    if (user) {
      try { setAudit(await listAuditLog(user.id, 50)); } catch { /* audit read is best-effort in the UI */ }
    }
  };
  useEffect(() => { void load(); }, [user]);
  const pending = useMemo(() => (teachers ?? []).filter(t => t.verificationStatus === 'pending'), [teachers]);
  const decided = useMemo(() => (teachers ?? []).filter(t => t.verificationStatus !== 'pending'), [teachers]);
  const verificationAudit = useMemo(
    () => audit.filter(a => a.action === 'teacher.verification.decide' || a.action === 'teacher.verification.request'),
    [audit],
  );
  const cloudUnavailable = isCloudUnavailable();

  const save = async () => {
    if (!user) return;
    setBusy(true); setError(''); setMsg('');
    try {
      // saveTeacherProfile never changes verificationStatus — decisions go
      // through decideTeacherVerification() below, so they are timestamped
      // and audited with the decider + reason.
      const saved = await saveTeacherProfile(
        { ...form, coursesTaught: coursesText.split(',').map(s => s.trim()).filter(Boolean) },
        user.id,
      );
      setMsg(`Teacher "${saved.fullName}" saved.`);
      setForm(EMPTY); setCoursesText('');
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const decide = async (teacher: TeacherProfile, decision: VerificationDecision) => {
    if (!user) return;
    setBusy(true); setDecidingId(teacher.id); setError(''); setMsg('');
    try {
      const updated = await decideTeacherVerification(teacher.id, decision, user.id, reason.trim() || undefined);
      setMsg(`"${updated.fullName}" → ${decision}${reason.trim() ? ` (reason: ${reason.trim()})` : ''}.`);
      setReason('');
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); setDecidingId(null); }
  };

  const edit = (t: TeacherProfile) => { setForm(t); setCoursesText(t.coursesTaught.join(', ')); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Teachers</h1><p className="text-sm text-slate-500">Create and edit teacher records, and review the verification queue. Verification decisions are timestamped, record who decided, and are written to the audit log. Teachers created from a routine upload start as pending and are never listed until approved.</p></div>
    {cloudUnavailable && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200" role="alert">Cloud data unavailable — changes are not saved{lastCloudError ? `: ${lastCloudError}` : ''}</div>}
    {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</div>}
    {msg && <p className="text-sm text-emerald-600">{msg}</p>}

    <Card className="space-y-4 p-5">
      <h2 className="font-semibold">{form.id ? 'Edit teacher' : 'Add a teacher'}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><Label>Full name *</Label><Input value={form.fullName} onChange={e=>setForm({...form, fullName: e.target.value})} placeholder="Dr. Ayesha Rahman" /></div>
        <div><Label>Email *</Label><Input value={form.email} onChange={e=>setForm({...form, email: e.target.value})} placeholder="ayesha@university.edu" /></div>
        <div><Label>Department</Label><Input value={form.department} onChange={e=>setForm({...form, department: e.target.value})} placeholder="CSE" /></div>
        <div><Label>Designation</Label><Input value={form.designation} onChange={e=>setForm({...form, designation: e.target.value})} placeholder="Lecturer" /></div>
        <div><Label>Office</Label><Input value={form.office} onChange={e=>setForm({...form, office: e.target.value})} placeholder="Room 204" /></div>
        <div><Label>Office hours</Label><Input value={form.officeHours} onChange={e=>setForm({...form, officeHours: e.target.value})} placeholder="Sun–Tue 10:00–12:00" /></div>
        <div><Label>Phone</Label><Input value={form.phone} onChange={e=>setForm({...form, phone: e.target.value})} placeholder="01XXXXXXXXX" /></div>
        <div><Label>Courses taught (comma-separated codes)</Label><Input value={coursesText} onChange={e=>setCoursesText(e.target.value)} placeholder="CSE301, CSE303" /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active} onChange={e=>setForm({...form, active: e.target.checked})} /> Active</label>
        <div><Label>Verification status (read-only here — use the queue below)</Label><Input value={form.verificationStatus} disabled /></div>
      </div>
      <div className="flex gap-2">
        <Button onClick={save} disabled={busy || !form.fullName.trim() || !form.email.trim()}>{form.id ? 'Save changes' : 'Add teacher'}</Button>
        {form.id && <Button variant="ghost" onClick={()=>{setForm(EMPTY); setCoursesText('');}}>Cancel edit</Button>}
      </div>
    </Card>

    <div>
      <h2 className="mb-3 text-lg font-semibold">Verification queue ({pending.length} pending)</h2>
      <div className="mb-3"><Label>Decision reason (recorded with every approve / reject / suspend / re-verify)</Label><Input value={reason} onChange={e=>setReason(e.target.value)} placeholder="e.g. Verified against faculty list" /></div>
      {teachers === null ? <div className="h-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
      : pending.length === 0 ? <Card className="p-5 text-sm text-slate-500">No pending verification requests.</Card>
      : <div className="grid gap-3 sm:grid-cols-2">{pending.map(t => (
        <Card key={t.id} className="p-5">
          <div className="flex items-start justify-between gap-2">
            <div><p className="font-semibold">{t.fullName}</p><p className="text-sm text-slate-500">{t.designation || 'Teacher'}{t.department ? ` · ${t.department}` : ''} · {t.email || 'no email'}</p>
            {t.notes && <p className="mt-1 text-xs text-slate-400">{t.notes}</p>}</div>
            <Badge tone="amber">pending</Badge>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button disabled={busy && decidingId === t.id} onClick={()=>void decide(t, 'approved')}>Approve</Button>
            <Button variant="outline" disabled={busy && decidingId === t.id} onClick={()=>void decide(t, 'rejected')}>Reject</Button>
            <Button variant="danger" disabled={busy && decidingId === t.id} onClick={()=>void decide(t, 'suspended')}>Suspend</Button>
            <Button variant="ghost" onClick={()=>edit(t)}>Edit</Button>
          </div>
        </Card>))}</div>}
    </div>

    <div>
      <h2 className="mb-3 text-lg font-semibold">All teachers ({decided.length} decided)</h2>
      {teachers === null ? <div className="h-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
      : decided.length === 0 ? <Card className="p-5 text-sm text-slate-500">No decided teachers yet.</Card>
      : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{decided.map(t => (
        <Card key={t.id} className="p-5">
          <div className="flex items-start justify-between gap-2">
            <div><p className="font-semibold">{t.fullName}</p><p className="text-sm text-slate-500">{t.designation || 'Teacher'}{t.department ? ` · ${t.department}` : ''}</p>
            <p className="mt-1 text-xs text-slate-400">
              {t.verifiedAt ? `Decided ${new Date(t.verifiedAt).toLocaleString()}` : 'No decision timestamp'}
              {t.verifiedBy ? ` · by ${t.verifiedBy}` : ''}
            </p></div>
            <Badge tone={toneFor(t.verificationStatus)}>{t.verificationStatus}</Badge>
          </div>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t.email || 'No email'}{t.coursesTaught.length ? ` · ${t.coursesTaught.join(', ')}` : ''}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="ghost" onClick={()=>edit(t)}>Edit</Button>
            {t.verificationStatus === 'rejected' || t.verificationStatus === 'suspended' ? (
              <Button variant="outline" disabled={busy && decidingId === t.id} onClick={()=>void decide(t, 'approved')}>Re-verify (approve)</Button>
            ) : null}
            {t.verificationStatus === 'approved' && <Button variant="danger" disabled={busy && decidingId === t.id} onClick={()=>void decide(t, 'suspended')}>Suspend</Button>}
          </div>
        </Card>))}</div>}
    </div>

    {verificationAudit.length > 0 && <Card className="p-5">
      <h2 className="font-semibold">Recent verification audit</h2>
      <ul className="mt-3 divide-y text-sm">{verificationAudit.slice(0, 10).map(a => (
        <li key={a.id} className="flex flex-wrap justify-between gap-2 py-2">
          <span><b>{a.action}</b> · {a.targetType} {a.targetId}{a.reason ? ` — ${a.reason}` : ''}{a.details ? ` (${JSON.stringify(a.details)})` : ''}</span>
          <span className="text-slate-500">{new Date(a.createdAt).toLocaleString()} · {a.actorUid}</span>
        </li>))}</ul>
    </Card>}
  </div>;
}
