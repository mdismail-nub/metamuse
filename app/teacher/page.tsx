'use client';
import { useEffect, useMemo, useState } from 'react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Badge, Button, Card, Input, Label } from '@/components/ui';
import { loadDB, DB, publishedEntries, refreshFromFirestore, getTeacherByUserId, getTeacherContact, getTeacher, saveTeacherProfile, requestTeacherVerification, isCloudUnavailable, lastCloudError } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { DAYS, TeacherProfile, normalizeKey } from '@/lib/types';
import { Timetable } from '@/components/Timetable';
import { matchTeacherName } from '@/lib/excel';

export default function TeacherPage() {
  return <Shell><RequireAuth roles={['teacher','admin']}><TeacherInner /></RequireAuth></Shell>;
}
function TeacherInner() {
  const [db, setDb] = useState<DB | null>(null);
  const [day, setDay] = useState<string>('All');
  const [myTeacher, setMyTeacher] = useState<TeacherProfile | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // Own directory fields (permitted fields only — never role/verificationStatus).
  const [designation, setDesignation] = useState('');
  const [office, setOffice] = useState('');
  const [officeHours, setOfficeHours] = useState('');
  const [phone, setPhone] = useState('');
  const [courses, setCourses] = useState('');
  const { user, profile } = useAuth();
  useEffect(() => {
    const local = loadDB(); setDb(local);
    refreshFromFirestore(local).then(setDb).catch((e) => setCloudError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(() => {
    if (!user) return;
    getTeacherByUserId(user.id).then(async (mine) => {
      setMyTeacher(mine);
      if (mine) {
        setDesignation(mine.designation || ''); setOffice(mine.office || '');
        setCourses(mine.coursesTaught.join(', '));
        const contact = await getTeacherContact(mine.id);
        setOfficeHours(contact?.officeHours || ''); setPhone(contact?.phone || '');
      }
    }).catch(() => {});
  }, [user]);

  const entries = useMemo(() => {
    if (!db) return [];
    const all = publishedEntries(db);
    if (user?.role==='admin') return all;
    // Own classes: stable teacherId match first (entries carry teacher_id
    // from ensureTaxonomy); fall back to the shared name matcher, which
    // normalises titles/case — never a raw substring check.
    const myId = myTeacher?.id;
    const known = db.teacherProfiles.map(t => ({ id: t.id, fullName: t.fullName }));
    return all.filter(e => {
      if (myId && e.teacher_id === myId) return true;
      if (e.teacher_id && myId) return false;
      const match = matchTeacherName(e.teacher, known.length ? known : [{ id: myId ?? '', fullName: user?.full_name ?? '' }]);
      if (match.status === 'exact') return match.matches.some(m => m.id === myId || normalizeKey(m.fullName) === normalizeKey(user?.full_name ?? ''));
      return normalizeKey(e.teacher) === normalizeKey(user?.full_name ?? '');
    });
  }, [db, user, myTeacher]);
  const filtered = day==='All' ? entries : entries.filter(e=>e.day===day);
  const verificationStatus = profile?.verificationStatus ?? myTeacher?.verificationStatus;
  const canRequest = !!user && verificationStatus !== 'approved';
  const cloudUnavailable = cloudError !== null || isCloudUnavailable();

  const requestVerification = async () => {
    if (!user) return;
    setBusy(true); setMsg(''); setErr('');
    try {
      await requestTeacherVerification(user.id, user.id);
      setMsg('Verification requested. An admin will review it.');
      const refreshed = await getTeacher(myTeacher?.id ?? '');
      if (refreshed) setMyTeacher(refreshed);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const saveOwnFields = async () => {
    if (!user || !myTeacher) { setErr('No teacher directory record exists for you yet — ask an admin to create one, or request verification first.'); return; }
    setBusy(true); setMsg(''); setErr('');
    try {
      const saved = await saveTeacherProfile({
        ...myTeacher,
        designation: designation.trim(), office: office.trim(), officeHours: officeHours.trim(),
        phone: phone.trim() || undefined,
        coursesTaught: courses.split(',').map(s => s.trim()).filter(Boolean),
      }, user.id);
      setMyTeacher(saved); setMsg('Your directory details were saved.');
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  if (!db) return null;
  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-bold">My teaching schedule</h1><p className="text-sm text-slate-500">{user?.full_name} · {entries.length} assigned classes this week</p></div>
      <Button variant="outline" onClick={()=>window.print()} className="no-print">Print routine</Button>
    </div>
    {cloudUnavailable && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200" role="alert">Cloud data unavailable — changes are not saved{cloudError || lastCloudError ? `: ${cloudError || lastCloudError}` : ''}</div>}

    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">Verification status</h2>
          <p className="mt-1 flex items-center gap-2 text-sm text-slate-500">
            {verificationStatus ? <Badge tone={verificationStatus === 'approved' ? 'green' : verificationStatus === 'pending' ? 'amber' : 'red'}>{verificationStatus}</Badge> : 'No verification record yet'}
            {myTeacher?.verifiedAt && <span>· verified {new Date(myTeacher.verifiedAt).toLocaleDateString()}</span>}
            {myTeacher?.verifiedBy && <span>· by {myTeacher.verifiedBy}</span>}
          </p>
          {verificationStatus === 'approved'
            ? <p className="mt-1 text-sm text-slate-500">You are listed in the student teacher directory.</p>
            : <p className="mt-1 text-sm text-slate-500">You are not listed in the student directory until an admin approves your verification. Classes you teach still appear in your schedule below.</p>}
        </div>
        {canRequest && <Button onClick={requestVerification} disabled={busy}>{verificationStatus === 'pending' ? 'Re-request verification' : 'Request verification'}</Button>}
      </div>
      {msg && <p className="mt-3 text-sm text-emerald-600">{msg}</p>}
      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
    </Card>

    {myTeacher && <Card className="space-y-4 p-5">
      <h2 className="font-semibold">My directory details</h2>
      <p className="text-sm text-slate-500">These fields appear in the student teacher directory once you are verified. Role and verification status cannot be edited here.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><Label>Designation</Label><Input value={designation} onChange={e=>setDesignation(e.target.value)} placeholder="Lecturer" /></div>
        <div><Label>Office</Label><Input value={office} onChange={e=>setOffice(e.target.value)} placeholder="Room 204" /></div>
        <div><Label>Office hours</Label><Input value={officeHours} onChange={e=>setOfficeHours(e.target.value)} placeholder="Sun–Tue 10:00–12:00" /></div>
        <div><Label>Phone (shown per contact-visibility setting)</Label><Input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="01XXXXXXXXX" /></div>
      </div>
      <div><Label>Courses taught (comma-separated course codes)</Label><Input value={courses} onChange={e=>setCourses(e.target.value)} placeholder="CSE301, CSE303" /></div>
      <Button onClick={saveOwnFields} disabled={busy}>Save directory details</Button>
    </Card>}

    {entries.length===0 ? <Card className="p-8 text-center"><h2 className="font-semibold">No classes assigned yet</h2><p className="mt-1 text-sm text-slate-500">No published routine lists you as a teacher. If your name appears in the uploaded Excel file, it will show here automatically.</p></Card> : <>
      <div className="no-print flex flex-wrap gap-2">{['All', ...DAYS].map(d=><button key={d} onClick={()=>setDay(d)} className={`rounded-full border px-3 py-1.5 text-sm ${day===d?'bg-blue-600 text-white border-blue-600':'border-slate-300 dark:border-slate-700'}`}>{d}</button>)}</div>
      <Timetable entries={filtered} />
      <Card className="p-5"><h2 className="font-semibold">My classes</h2><ul className="mt-3 divide-y text-sm">{[...new Map(entries.map(e=>[e.course_code,e])).values()].map(e=><li key={e.course_code} className="flex justify-between py-2"><span><b>{e.course_code}</b> — {e.course_name}</span><span className="text-slate-500">{e.section} · {e.classroom}</span></li>)}</ul></Card>
    </>}
  </div>;
}
