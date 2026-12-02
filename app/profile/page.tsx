'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Button, Card, Input, Label, Select } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { loadDB, DB, saveOwnProfile, getTeacherByUserId, getTeacherContact, saveTeacherProfile } from '@/lib/store';
import { TeacherProfile } from '@/lib/types';

export default function ProfilePage() {
  return <Shell><RequireAuth><ProfileInner /></RequireAuth></Shell>;
}
function ProfileInner() {
  const { user, profile, updateProfile, loading } = useAuth();
  const [db, setDb] = useState<DB | null>(null);
  const [name, setName] = useState(user?.full_name || '');
  const [deptId, setDeptId] = useState(profile?.departmentId ?? user?.department_id ?? '');
  const [semNum, setSemNum] = useState<string>(profile?.semesterNumber !== undefined ? String(profile.semesterNumber) : user?.semester_number !== undefined ? String(user.semester_number) : '');
  const [sectionName, setSectionName] = useState(profile?.sectionName ?? user?.section_name ?? '');
  // The auth profile loads asynchronously AFTER this component mounts, so
  // the initial state above is usually built from the provisional identity
  // (no placement) and would otherwise stay empty forever — the form
  // showed blank placement even though the dashboard (reading the live
  // profile) showed CSE / 3 / A. Sync each field from the loaded profile,
  // but never overwrite a field the user has already edited.
  const editedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!profile && !user) return;
    if (!editedRef.current.has('name')) setName(profile?.fullName ?? user?.full_name ?? '');
    if (!editedRef.current.has('deptId')) setDeptId(profile?.departmentId ?? user?.department_id ?? '');
    if (!editedRef.current.has('semNum')) setSemNum(profile?.semesterNumber !== undefined ? String(profile.semesterNumber) : user?.semester_number !== undefined ? String(user.semester_number) : '');
    if (!editedRef.current.has('sectionName')) setSectionName(profile?.sectionName ?? user?.section_name ?? '');
  }, [profile, user]);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  // Teacher directory fields (permitted fields only).
  const [myTeacher, setMyTeacher] = useState<TeacherProfile | null>(null);
  const [designation, setDesignation] = useState('');
  const [office, setOffice] = useState('');
  const [officeHours, setOfficeHours] = useState('');
  const [phone, setPhone] = useState('');
  const [courses, setCourses] = useState('');
  const [teacherBusy, setTeacherBusy] = useState(false);
  useEffect(() => { setDb(loadDB()); }, []);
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
  const isStudent = (profile?.role ?? user?.role) === 'student';
  const isTeacher = (profile?.role ?? user?.role) === 'teacher';
  const sections = useMemo(() => {
    if (!db || !deptId || !semNum) return [];
    const sem = db.semesters.find(s => s.department_id === deptId && s.semester_number === parseInt(semNum, 10));
    if (!sem) return [];
    return db.sections.filter(s => s.semester_id === sem.id);
  }, [db, deptId, semNum]);
  const missingPlacement = isStudent ? [
    ...(!deptId ? ['department'] : []),
    ...(!semNum ? ['semester'] : []),
    ...(!sectionName ? ['section'] : []),
  ] : [];
  if (!user) return null;

  const savePlacement = async () => {
    setError(''); setMsg(''); setSaved(false);
    const sectionId = sections.find(s => s.section_name === sectionName)?.id;
    const patch = {
      departmentId: deptId || undefined,
      semesterNumber: semNum ? parseInt(semNum, 10) : undefined,
      sectionId,
      sectionName: sectionName || undefined,
    };
    // updateProfile() updates the auth context + Firestore doc (allowed
    // fields only — role / verificationStatus are stripped there and by
    // the rules). saveOwnProfile() additionally persists the same patch
    // to the local-demo store when a profile doc exists there.
    // Both are awaited: a failed write must surface as an error, never
    // as "Profile saved." (the old code swallowed a missing profile doc
    // as success, so placement silently never persisted).
    const attempt = async () => {
      await updateProfile({ full_name: name, ...patch });
      await saveOwnProfile(user.id, { full_name: name, ...patch });
    };
    try {
      await attempt();
    } catch (e) {
      // Self-heal: a signed-in user whose profile doc was never created
      // at sign-up (e.g. an interrupted bootstrap) gets it recreated
      // once, then the save is retried. Anything else is a real error.
      if (e instanceof Error && /not.?found|no document/i.test(e.message)) {
        try {
          const { ensureProfileForNewUser } = await import('@/lib/adminBootstrap');
          await ensureProfileForNewUser({ uid: user.id, email: user.email }, name || user.email);
          await attempt();
        } catch (e2) {
          setError(e2 instanceof Error ? e2.message : String(e2));
          return;
        }
      } else {
        setError(e instanceof Error ? e.message : String(e));
        return;
      }
    }
    setSaved(true); setMsg('Profile saved.');
  };

  const saveTeacherFields = async () => {
    if (!user || !myTeacher) return;
    setTeacherBusy(true); setError(''); setMsg('');
    try {
      const saved = await saveTeacherProfile({
        ...myTeacher,
        designation: designation.trim(), office: office.trim(), officeHours: officeHours.trim(),
        phone: phone.trim() || undefined,
        coursesTaught: courses.split(',').map(s => s.trim()).filter(Boolean),
      }, user.id);
      setMyTeacher(saved); setMsg('Teacher details saved.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setTeacherBusy(false); }
  };

  return <div className="max-w-xl space-y-6"><h1 className="text-2xl font-bold">Profile</h1>
    {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</div>}
    {msg && <p className="text-sm text-emerald-600">{msg}</p>}
    <Card className="space-y-4 p-5">
      <div><Label>Full name</Label><Input value={name} onChange={e=>{editedRef.current.add('name'); setName(e.target.value);}} /></div>
      <div><Label>Email</Label><Input value={user.email} disabled /></div>
      <div><Label>Role</Label><Input value={user.role} disabled /></div>
      {profile?.verificationStatus && <div><Label>Verification status</Label><Input value={profile.verificationStatus} disabled /></div>}
      <p className="text-xs text-slate-400">Role and verification status can only be changed by an admin — they are never editable here.</p>

      {isStudent && <>
        <h2 className="pt-2 font-semibold">My placement</h2>
        {missingPlacement.length > 0 && !loading && <p className="text-sm text-amber-700 dark:text-amber-300">Complete your placement to see your schedule. Missing: <b>{missingPlacement.join(', ')}</b>.</p>}
        <div><Label>Department</Label>
          <Select value={deptId} onChange={e=>{editedRef.current.add('deptId'); editedRef.current.add('sectionName'); setDeptId(e.target.value); setSectionName('');}}>
            <option value="">Select department…</option>
            {(db?.departments ?? []).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
          {db && db.departments.length === 0 && <p className="mt-1 text-xs text-slate-400">No departments in the local taxonomy yet — they are created when a routine is published.</p>}
        </div>
        <div><Label>Semester</Label><Input type="number" min={1} max={12} value={semNum} onChange={e=>{editedRef.current.add('semNum'); setSemNum(e.target.value);}} placeholder="e.g. 3" /></div>
        <div><Label>Section</Label>
          {sections.length > 0
            ? <Select value={sectionName} onChange={e=>{editedRef.current.add('sectionName'); setSectionName(e.target.value);}}><option value="">Select section…</option>{sections.map(s=><option key={s.id} value={s.section_name}>{s.section_name}</option>)}</Select>
            : <Input value={sectionName} onChange={e=>{editedRef.current.add('sectionName'); setSectionName(e.target.value);}} placeholder="e.g. A" />}
        </div>
      </>}

      {saved && <p className="text-sm text-emerald-600">Profile updated.</p>}
      <Button onClick={()=>void savePlacement()}>Save changes</Button>
    </Card>

    {isTeacher && myTeacher && <Card className="space-y-4 p-5">
      <h2 className="font-semibold">Teacher directory details</h2>
      <p className="text-sm text-slate-500">Shown in the student directory once you are verified. Verification status: <b>{myTeacher.verificationStatus}</b> (admin-only).</p>
      <div><Label>Designation</Label><Input value={designation} onChange={e=>setDesignation(e.target.value)} placeholder="Lecturer" /></div>
      <div><Label>Office</Label><Input value={office} onChange={e=>setOffice(e.target.value)} placeholder="Room 204" /></div>
      <div><Label>Office hours</Label><Input value={officeHours} onChange={e=>setOfficeHours(e.target.value)} placeholder="Sun–Tue 10:00–12:00" /></div>
      <div><Label>Phone</Label><Input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="01XXXXXXXXX" /></div>
      <div><Label>Courses taught (comma-separated codes)</Label><Input value={courses} onChange={e=>setCourses(e.target.value)} placeholder="CSE301, CSE303" /></div>
      <Button onClick={()=>void saveTeacherFields()} disabled={teacherBusy}>Save teacher details</Button>
    </Card>}
    {isTeacher && !myTeacher && <Card className="p-5"><p className="text-sm text-slate-500">No teacher directory record exists for you yet. Request verification from the <a className="text-blue-600 underline" href="/teacher">teacher page</a> and an admin will create/review it.</p></Card>}
  </div>;
}
