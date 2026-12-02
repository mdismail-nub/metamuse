// Lost & found — validation (pure) + data functions (Firestore when
// configured, local-demo storage otherwise). Photos are validated here;
// upload/storage of the bytes is the caller's job (Storage workstream).
// No public contact details are ever exposed: claims go to a subcollection
// that only the owner/admin can read (see firestore.rules).
import {
  LostFoundPost, LostFoundStatus, LostFoundType, uid,
} from './types';
import { getDb } from './firebase';
import { assertAdminPermission, loadDB, logAudit, saveDB, stripUndefined } from './store';

export type ActorRef = string | { uid: string };
export function actorUid(actor: ActorRef): string {
  return typeof actor === 'string' ? actor : actor.uid;
}

export type LostFoundInput = Omit<LostFoundPost, 'id' | 'status' | 'ownerUid' | 'createdAt' | 'reportCount'> & {
  status?: LostFoundStatus;
};

export const LOST_FOUND_CATEGORIES = [
  'Electronics', 'Books & Notes', 'ID & Cards', 'Clothing', 'Bags', 'Keys', 'Other',
] as const;

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

export interface ImageFileInput {
  name: string;
  size: number;
  type: string;
  /** Raw bytes when available — magic-byte check runs only when supplied. */
  data?: ArrayBuffer | Uint8Array;
}

function bytesMatch(bytes: Uint8Array, sig: number[]): boolean {
  return sig.every((b, i) => bytes[i] === b);
}

function detectImageType(bytes: Uint8Array): string | null {
  if (bytesMatch(bytes, [0xFF, 0xD8, 0xFF])) return 'image/jpeg';
  if (bytesMatch(bytes, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])) return 'image/png';
  if (bytesMatch(bytes, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (bytesMatch(bytes, [0x52, 0x49, 0x46, 0x46])
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return null;
}

/** Validate an uploaded photo. JPEG/PNG/WebP/GIF only, max 5 MB. When raw
 *  bytes are supplied, the magic bytes must match the declared MIME type
 *  (a renamed .exe must not pass as a .jpg). */
export function validateImageFile(file: ImageFileInput): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!file || typeof file.size !== 'number') { errors.push('No file supplied.'); return { ok: false, errors }; }
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    errors.push(`Unsupported image type "${file.type || 'unknown'}". Allowed: JPEG, PNG, WebP, GIF.`);
  }
  if (file.size > MAX_PHOTO_BYTES) errors.push(`Image is larger than the 5 MB limit (${(file.size / 1024 / 1024).toFixed(1)} MB).`);
  if (file.size === 0) errors.push('Image file is empty.');
  if (file.data) {
    const bytes = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
    const detected = detectImageType(bytes);
    if (!detected) errors.push('File contents are not a recognised JPEG, PNG, WebP or GIF image.');
    else if (file.type && detected !== file.type) errors.push(`File contents are ${detected}, not ${file.type} — the extension/type may be spoofed.`);
  }
  return { ok: errors.length === 0, errors };
}

/** Pure validation of a lost/found post. Image checks are delegated to
 *  validateImageFile by the caller (the bytes are not part of the post). */
export function validateLostFoundPost(input: Partial<LostFoundInput>): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const req = (v: unknown, label: string) => {
    if (v === undefined || v === null || String(v).trim() === '') errors.push(`${label} is required.`);
  };
  req(input.title, 'Title');
  req(input.description, 'Description');
  req(input.category, 'Category');
  req(input.dateTime, 'Date & time');
  req(input.location, 'Location');
  if (input.title && String(input.title).trim().length > 120) errors.push('Title must be 120 characters or fewer.');
  if (input.description && String(input.description).trim().length > 2000) errors.push('Description must be 2000 characters or fewer.');
  if (input.type && input.type !== 'lost' && input.type !== 'found') errors.push('Type must be "lost" or "found".');
  if (input.dateTime && Number.isNaN(Date.parse(String(input.dateTime)))) errors.push('Date & time is not a valid date.');
  if (input.status && input.status !== 'open' && input.status !== 'resolved' && input.status !== 'removed') {
    errors.push('Status must be "open", "resolved" or "removed".');
  }
  return { ok: errors.length === 0, errors };
}

// ---- permissions ----
// Admin checks go through lib/store.ts `assertAdminPermission()` (which
// uses the profile-based checks in lib/permissions.ts). It throws on
// denial, so this wrapper just converts it to a boolean.
async function isAdmin(actor: ActorRef): Promise<boolean> {
  try {
    await assertAdminPermission(actor);
    return true;
  } catch {
    return false;
  }
}

async function assertOwnerOrAdmin(id: string, actor: ActorRef): Promise<LostFoundPost> {
  const post = await getLostFoundPost(id);
  if (!post) throw new Error(`Lost & found post "${id}" not found.`);
  if (post.ownerUid === actorUid(actor)) return post;
  if (await isAdmin(actor)) return post;
  throw new Error('Only the post owner or an admin can do this.');
}

function toPost(id: string, data: Record<string, unknown>): LostFoundPost {
  return {
    id,
    type: (data.type as LostFoundType) || 'lost',
    title: String(data.title ?? ''),
    description: String(data.description ?? ''),
    category: String(data.category ?? ''),
    dateTime: String(data.dateTime ?? ''),
    location: String(data.location ?? ''),
    photoUrl: data.photoUrl ? String(data.photoUrl) : undefined,
    photoName: data.photoName ? String(data.photoName) : undefined,
    status: (data.status as LostFoundStatus) || 'open',
    ownerUid: String(data.ownerUid ?? ''),
    ownerName: data.ownerName ? String(data.ownerName) : undefined,
    createdAt: String(data.createdAt ?? ''),
    reportCount: typeof data.reportCount === 'number' ? data.reportCount : 0,
  };
}

async function getLostFoundPost(id: string): Promise<LostFoundPost | null> {
  const fs = getDb();
  if (fs) {
    const { doc, getDoc } = await import('firebase/firestore');
    const snap = await getDoc(doc(fs, 'lost_found', id));
    return snap.exists() ? toPost(snap.id, snap.data()) : null;
  }
  return loadDB().lostFound.find(p => p.id === id) ?? null;
}

/** List posts, newest first. `status` filters; omitting it lists open posts. */
export async function listLostFound(status?: LostFoundStatus | 'all'): Promise<LostFoundPost[]> {
  const fs = getDb();
  if (!fs) {
    const all = [...loadDB().lostFound].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return status === 'all' ? all : all.filter(p => p.status === (status ?? 'open'));
  }
  const { collection, query, where, orderBy, getDocs } = await import('firebase/firestore');
  const base = collection(fs, 'lost_found');
  const q = status === 'all'
    ? query(base, orderBy('createdAt', 'desc'))
    : query(base, where('status', '==', status ?? 'open'), orderBy('createdAt', 'desc'));
  const snap = await getDocs(q);
  return snap.docs.map(d => toPost(d.id, d.data()));
}

export async function createLostFoundPost(input: LostFoundInput, actor: ActorRef): Promise<LostFoundPost> {
  const check = validateLostFoundPost(input);
  if (!check.ok) throw new Error(`Invalid lost & found post: ${check.errors.join(' ')}`);
  const post: LostFoundPost = {
    id: uid(),
    type: input.type,
    title: input.title.trim(),
    description: input.description.trim(),
    category: input.category.trim(),
    dateTime: input.dateTime,
    location: input.location.trim(),
    photoUrl: input.photoUrl,
    photoName: input.photoName,
    status: 'open',
    ownerUid: actorUid(actor),
    ownerName: undefined,
    createdAt: new Date().toISOString(),
    reportCount: 0,
  };
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    db.lostFound.unshift(post);
    saveDB(db);
    return post;
  }
  const { collection, addDoc } = await import('firebase/firestore');
  const { id: _postId, ...data } = post;
  void _postId;
  const ref = await addDoc(collection(fs, 'lost_found'), stripUndefined(data));
  return { ...post, id: ref.id };
}

export async function updateLostFoundPost(
  id: string, patch: Partial<LostFoundInput>, actor: ActorRef,
): Promise<LostFoundPost> {
  const existing = await assertOwnerOrAdmin(id, actor);
  const { id: _id, ownerUid: _owner, createdAt: _created, reportCount: _rc, ...safePatch } = patch as Record<string, unknown>;
  void _id; void _owner; void _created; void _rc;
  const merged = { ...existing, ...safePatch };
  const check = validateLostFoundPost(merged);
  if (!check.ok) throw new Error(`Invalid lost & found post: ${check.errors.join(' ')}`);
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    db.lostFound = db.lostFound.map(p => (p.id === id ? merged : p));
    saveDB(db);
    return merged;
  }
  const { doc, updateDoc } = await import('firebase/firestore');
  await updateDoc(doc(fs, 'lost_found', id), stripUndefined(safePatch as Record<string, unknown>));
  return merged;
}

async function setStatus(id: string, status: LostFoundStatus, actor: ActorRef, auditAction: string): Promise<LostFoundPost> {
  const existing = await assertOwnerOrAdmin(id, actor);
  const next = { ...existing, status };
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    db.lostFound = db.lostFound.map(p => (p.id === id ? next : p));
    saveDB(db);
  } else {
    const { doc, updateDoc } = await import('firebase/firestore');
    await updateDoc(doc(fs, 'lost_found', id), { status });
  }
  await logAudit(actorUid(actor), auditAction, 'lost_found', id);
  return next;
}

/** Mark a post resolved (owner or admin). */
export function resolveLostFoundPost(id: string, actor: ActorRef): Promise<LostFoundPost> {
  return setStatus(id, 'resolved', actor, 'lostfound.resolve');
}

/** Close a post (owner or admin). Same end state as resolve; kept as a
 *  separate entry point because the UI calls it "Close". */
export function closeLostFoundPost(id: string, actor: ActorRef): Promise<LostFoundPost> {
  return setStatus(id, 'resolved', actor, 'lostfound.close');
}

/** Soft-remove a post. Admin only; the doc stays for audit, status='removed'. */
export async function removeLostFoundPost(id: string, actor: ActorRef, reason?: string): Promise<LostFoundPost> {
  if (!(await isAdmin(actor))) throw new Error('Only an admin can remove a lost & found post.');
  const existing = await getLostFoundPost(id);
  if (!existing) throw new Error(`Lost & found post "${id}" not found.`);
  const next = { ...existing, status: 'removed' as LostFoundStatus };
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    db.lostFound = db.lostFound.map(p => (p.id === id ? next : p));
    saveDB(db);
  } else {
    const { doc, updateDoc } = await import('firebase/firestore');
    await updateDoc(doc(fs, 'lost_found', id), { status: 'removed' });
  }
  await logAudit(actorUid(actor), 'lostfound.remove', 'lost_found', id, reason);
  return next;
}

/** Report a post. Anyone signed in may report; reports are stored in a
 *  subcollection visible only to admins (see firestore.rules). */
export async function reportLostFoundPost(id: string, reporterUid: string, reason: string): Promise<void> {
  if (!reason.trim()) throw new Error('A reason is required to report a post.');
  const existing = await getLostFoundPost(id);
  if (!existing) throw new Error(`Lost & found post "${id}" not found.`);
  const fs = getDb();
  if (!fs) {
    const db = loadDB();
    db.lostFound = db.lostFound.map(p => (p.id === id ? { ...p, reportCount: (p.reportCount ?? 0) + 1 } : p));
    saveDB(db);
    await logAudit(reporterUid, 'lostfound.report', 'lost_found', id, reason);
    return;
  }
  const { collection, addDoc, doc, updateDoc, increment } = await import('firebase/firestore');
  await addDoc(collection(fs, 'lost_found', id, 'reports'), {
    reporterUid, reason: reason.trim(), createdAt: new Date().toISOString(),
  });
  await updateDoc(doc(fs, 'lost_found', id), { reportCount: increment(1) });
}

/** Claim a post ("this is mine" / "I found the owner"). The claim — and
 *  any contact detail in it — lives in a subcollection only the owner and
 *  admins can read; nothing about the claimer is published. */
export async function claimLostFoundPost(id: string, claimerUid: string, message: string): Promise<void> {
  if (!message.trim()) throw new Error('A message is required to claim a post.');
  const existing = await getLostFoundPost(id);
  if (!existing) throw new Error(`Lost & found post "${id}" not found.`);
  if (existing.status !== 'open') throw new Error('Only open posts can be claimed.');
  const fs = getDb();
  if (!fs) {
    // Local-demo has no claims subcollection: record the claim in the audit
    // trail so it is not silently lost.
    await logAudit(claimerUid, 'lostfound.claim', 'lost_found', id, undefined, { message: message.trim() });
    return;
  }
  const { collection, addDoc } = await import('firebase/firestore');
  await addDoc(collection(fs, 'lost_found', id, 'claims'), {
    claimerUid, message: message.trim(), status: 'pending', createdAt: new Date().toISOString(),
  });
}
