'use client';
import { useEffect, useMemo, useState } from 'react';
import { PackageSearch, Flag, MessageCircle } from 'lucide-react';
import { Shell, RequireAuth } from '@/components/Shell';
import { Badge, Button, Card, EmptyState, Input, Label, Select } from '@/components/ui';
import {
  listLostFound, createLostFoundPost, updateLostFoundPost, closeLostFoundPost,
  resolveLostFoundPost, removeLostFoundPost, reportLostFoundPost, claimLostFoundPost,
  validateImageFile, LOST_FOUND_CATEGORIES, MAX_PHOTO_BYTES,
} from '@/lib/lostfound';
import { isFirebaseConfigured } from '@/lib/firebase';
import { isCloudUnavailable, lastCloudError } from '@/lib/store';
import { useAuth } from '@/lib/auth';
import { LostFoundPost, LostFoundStatus } from '@/lib/types';
import { canEditLostFound, canModerate } from '@/lib/permissions';

// Photo storage choice: this codebase has NO Firebase Storage usage (no
// firebase/storage import anywhere; lib/firebase.ts only configures
// Firestore + Auth, and lib/lostfound.ts documents that upload/storage of
// the bytes is the caller's job). No Storage bucket is configured for
// uploads, so validated images are stored as data URLs on the post
// (validateImageFile: JPEG/PNG/WebP/GIF, magic-byte checked, max 5 MB).
// In Firebase mode a data URL must also fit inside a Firestore document
// (1 MiB limit), so cloud posts cap the data URL at ~700 KB and ask for a
// smaller image; local-demo mode allows the full 5 MB. If a Storage bucket
// is wired up later, replace the data-URL step with a Storage upload and
// store the download URL in photoUrl instead.
const CLOUD_PHOTO_DATA_URL_LIMIT = 700_000;

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the image file.'));
    reader.readAsDataURL(file);
  });
}

export default function LostFoundPage() {
  return <Shell><RequireAuth><Inner /></RequireAuth></Shell>;
}
function Inner() {
  const { user, profile } = useAuth();
  const [posts, setPosts] = useState<LostFoundPost[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [typeFilter, setTypeFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  // Create form
  const [type, setType] = useState<'lost'|'found'>('lost');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<string>(LOST_FOUND_CATEGORIES[0]);
  const [dateTime, setDateTime] = useState('');
  const [location, setLocation] = useState('');
  const [photo, setPhoto] = useState<{ dataUrl: string; name: string } | null>(null);
  const [photoError, setPhotoError] = useState('');
  // Per-post UI state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [reportId, setReportId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [claimId, setClaimId] = useState<string | null>(null);
  const [claimMessage, setClaimMessage] = useState('');
  const [adminReason, setAdminReason] = useState('');

  const isAdmin = profile?.role === 'admin' || user?.role === 'admin';
  const viewer = profile ? { uid: profile.uid, role: profile.role } : user ? { uid: user.id, role: user.role } : null;
  const cloudUnavailable = isCloudUnavailable();

  const load = async (history: boolean) => {
    try {
      setPosts(await listLostFound(history ? 'all' : 'open'));
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { void load(showHistory); }, [showHistory]);

  const filtered = useMemo(() => (posts ?? []).filter(p => {
    if (typeFilter && p.type !== typeFilter) return false;
    if (categoryFilter && p.category !== categoryFilter) return false;
    if (q && !(p.title + ' ' + p.description + ' ' + p.location).toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  }), [posts, typeFilter, categoryFilter, q]);
  const reported = useMemo(() => (posts ?? []).filter(p => (p.reportCount ?? 0) > 0), [posts]);

  const onPhoto = async (file: File | undefined) => {
    setPhoto(null); setPhotoError('');
    if (!file) return;
    const buf = await file.arrayBuffer();
    const check = validateImageFile({ name: file.name, size: file.size, type: file.type, data: buf });
    if (!check.ok) { setPhotoError(check.errors.join(' ')); return; }
    const dataUrl = await fileToDataUrl(file);
    if (isFirebaseConfigured && dataUrl.length > CLOUD_PHOTO_DATA_URL_LIMIT) {
      setPhotoError(`Image is too large to store without a Storage bucket (about ${(dataUrl.length / 1024).toFixed(0)} KB as a data URL). Please use a smaller image (under ~500 KB) — or ask an admin to configure Firebase Storage.`);
      return;
    }
    setPhoto({ dataUrl, name: file.name });
  };

  const create = async () => {
    if (!user) return;
    setBusy(true); setMsg(''); setError('');
    try {
      await createLostFoundPost({
        type, title, description, category, dateTime, location,
        photoUrl: photo?.dataUrl, photoName: photo?.name,
      }, user.id);
      setTitle(''); setDescription(''); setDateTime(''); setLocation(''); setPhoto(null);
      setMsg('Your post was published.');
      await load(showHistory);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const saveEdit = async (post: LostFoundPost) => {
    if (!user) return;
    setBusy(true); setError('');
    try {
      await updateLostFoundPost(post.id, { title: editTitle, description: editDescription }, user.id);
      setEditingId(null); setMsg('Post updated.');
      await load(showHistory);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const act = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true); setError(''); setMsg('');
    try { await fn(); setMsg(okMsg); await load(showHistory); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Lost &amp; Found</h1><p className="text-sm text-slate-500">Lost something, or found something that isn&apos;t yours? Post it here. No phone numbers are shown publicly — claims go through a private claim request to the owner.</p></div>
    {cloudUnavailable && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200" role="alert">Cloud data unavailable — changes are not saved{lastCloudError ? `: ${lastCloudError}` : ''}</div>}
    {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</div>}
    {msg && <p className="text-sm text-emerald-600">{msg}</p>}

    <Card className="space-y-4 p-5">
      <h2 className="font-semibold">Post a lost or found item</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><Label>Type</Label><Select value={type} onChange={e=>setType(e.target.value as 'lost'|'found')}><option value="lost">Lost</option><option value="found">Found</option></Select></div>
        <div><Label>Category</Label><Select value={category} onChange={e=>setCategory(e.target.value)}>{LOST_FOUND_CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}</Select></div>
        <div className="sm:col-span-2"><Label>Title</Label><Input value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. Lost ID card" maxLength={120} /></div>
        <div className="sm:col-span-2"><Label>Description</Label><textarea className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900" rows={3} value={description} onChange={e=>setDescription(e.target.value)} placeholder="Colour, brand, distinguishing marks…" maxLength={2000} /></div>
        <div><Label>Date &amp; time</Label><Input type="datetime-local" value={dateTime} onChange={e=>setDateTime(e.target.value)} /></div>
        <div><Label>Campus location</Label><Input value={location} onChange={e=>setLocation(e.target.value)} placeholder="e.g. Central Library, 2nd floor" /></div>
        <div className="sm:col-span-2"><Label>Photo (optional — JPEG, PNG, WebP or GIF, max {MAX_PHOTO_BYTES / (1024*1024)} MB, checked against spoofed files)</Label>
          <Input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={e=>void onPhoto(e.target.files?.[0])} />
          {photoError && <p className="mt-1 text-sm text-red-600">{photoError}</p>}
          {photo && <p className="mt-1 text-sm text-emerald-600">Photo attached: {photo.name}</p>}
        </div>
      </div>
      <Button onClick={create} disabled={busy || !title.trim() || !description.trim() || !dateTime || !location.trim()}>Publish post</Button>
    </Card>

    {isAdmin && reported.length > 0 && <Card className="border-amber-200 bg-amber-50 p-5 dark:border-amber-900 dark:bg-amber-950/30">
      <h2 className="font-semibold">Moderation queue — reported posts</h2>
      <ul className="mt-2 space-y-1 text-sm">{reported.map(p => <li key={p.id}>“{p.title}” — {p.reportCount} report(s) · status {p.status}</li>)}</ul>
    </Card>}

    <div className="flex flex-wrap items-center gap-3">
      <div className="flex gap-2">
        <button onClick={()=>setShowHistory(false)} className={`rounded-lg px-4 py-2 text-sm font-medium ${!showHistory?'bg-blue-600 text-white':'border'}`}>Open only</button>
        <button onClick={()=>setShowHistory(true)} className={`rounded-lg px-4 py-2 text-sm font-medium ${showHistory?'bg-blue-600 text-white':'border'}`}>History (all)</button>
      </div>
      <Select className="w-auto" value={typeFilter} onChange={e=>setTypeFilter(e.target.value)}><option value="">Lost + Found</option><option value="lost">Lost</option><option value="found">Found</option></Select>
      <Select className="w-auto" value={categoryFilter} onChange={e=>setCategoryFilter(e.target.value)}><option value="">All categories</option>{LOST_FOUND_CATEGORIES.map(c=><option key={c} value={c}>{c}</option>)}</Select>
      <Input className="w-56" value={q} onChange={e=>setQ(e.target.value)} placeholder="Search title, description, place…" />
      <span className="text-sm text-slate-500">{filtered.length} post(s)</span>
    </div>

    {posts === null ? <div className="space-y-3"><div className="h-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /><div className="h-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /></div>
    : filtered.length === 0 ? <EmptyState icon={<PackageSearch className="h-10 w-10 text-slate-300" />} title={showHistory ? 'No posts yet' : 'Nothing lost or found right now'} body={showHistory ? 'No lost & found posts have been created yet.' : 'There are no open lost & found posts. Post one above if you lost or found something.'} />
    : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{filtered.map(p => {
      const mine = viewer !== null && p.ownerUid === viewer.uid;
      const canEdit = viewer !== null && canEditLostFound(viewer, p.ownerUid);
      const statusTone: Record<LostFoundStatus, 'green'|'slate'|'red'> = { open: 'green', resolved: 'slate', removed: 'red' };
      return <Card key={p.id} className="flex flex-col p-5">
        {p.photoUrl && <img src={p.photoUrl} alt={p.title} className="mb-3 max-h-48 w-full rounded-lg object-cover" />}
        <div className="flex items-start justify-between gap-2">
          <div><p className="font-semibold">{p.title}</p><p className="text-xs text-slate-500">{p.type === 'lost' ? 'Lost' : 'Found'} · {p.category} · {p.location}</p></div>
          <Badge tone={statusTone[p.status]}>{p.status}</Badge>
        </div>
        <p className="mt-2 flex-1 text-sm text-slate-600 dark:text-slate-300">{p.description}</p>
        <p className="mt-2 text-xs text-slate-400">{new Date(p.dateTime).toLocaleString()} · posted {new Date(p.createdAt).toLocaleDateString()}{(p.reportCount ?? 0) > 0 ? ` · ${p.reportCount} report(s)` : ''}</p>
        {editingId === p.id ? (
          <div className="mt-3 space-y-2">
            <Input value={editTitle} onChange={e=>setEditTitle(e.target.value)} />
            <textarea className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900" rows={3} value={editDescription} onChange={e=>setEditDescription(e.target.value)} />
            <div className="flex gap-2"><Button onClick={()=>void saveEdit(p)} disabled={busy}>Save</Button><Button variant="ghost" onClick={()=>setEditingId(null)}>Cancel</Button></div>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {p.status === 'open' && <Button variant="outline" onClick={()=>{setClaimId(p.id); setClaimMessage('');}}><MessageCircle className="h-4 w-4" /> Claim / contact owner</Button>}
            {canEdit && <Button variant="ghost" onClick={()=>{setEditingId(p.id); setEditTitle(p.title); setEditDescription(p.description);}}>Edit</Button>}
            {canEdit && p.status === 'open' && <Button variant="ghost" onClick={()=>void act(() => closeLostFoundPost(p.id, user!.id), 'Post closed.')}>Close</Button>}
            {canEdit && p.status === 'open' && <Button variant="ghost" onClick={()=>void act(() => resolveLostFoundPost(p.id, user!.id), 'Post marked resolved.')}>Resolve</Button>}
            {isAdmin && p.status !== 'removed' && <Button variant="danger" onClick={()=>void act(() => removeLostFoundPost(p.id, user!.id, adminReason || 'Removed by admin'), 'Post removed.')}>Remove</Button>}
            {p.status !== 'removed' && <Button variant="ghost" onClick={()=>{setReportId(p.id); setReportReason('');}}><Flag className="h-4 w-4" /> Report</Button>}
            {mine && <span className="self-center text-xs text-slate-400">Your post</span>}
          </div>
        )}
        {reportId === p.id && <div className="mt-3 space-y-2"><Input value={reportReason} onChange={e=>setReportReason(e.target.value)} placeholder="Why is this inappropriate?" /><div className="flex gap-2"><Button variant="outline" disabled={!reportReason.trim() || busy} onClick={()=>void act(() => reportLostFoundPost(p.id, user!.id, reportReason), 'Reported — an admin will review it.').then(()=>setReportId(null))}>Send report</Button><Button variant="ghost" onClick={()=>setReportId(null)}>Cancel</Button></div></div>}
        {claimId === p.id && <div className="mt-3 space-y-2"><p className="text-xs text-slate-500">Your message goes privately to the post owner — no contact details are published.</p><textarea className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900" rows={2} value={claimMessage} onChange={e=>setClaimMessage(e.target.value)} placeholder="Describe the item so the owner can confirm it’s yours…" /><div className="flex gap-2"><Button variant="outline" disabled={!claimMessage.trim() || busy} onClick={()=>void act(() => claimLostFoundPost(p.id, user!.id, claimMessage), 'Claim request sent to the owner.').then(()=>setClaimId(null))}>Send claim request</Button><Button variant="ghost" onClick={()=>setClaimId(null)}>Cancel</Button></div></div>}
        {isAdmin && p.status !== 'removed' && <div className="mt-3"><Input value={adminReason} onChange={e=>setAdminReason(e.target.value)} placeholder="Removal reason (recorded in the audit log)" /></div>}
      </Card>;
    })}</div>}
  </div>;
}
