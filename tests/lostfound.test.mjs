// Lost & found tests — node:test + node:assert, no network, no Firebase.
// Loads the real lib/lostfound.ts + lib/permissions.ts the same way
// tests/excel.test.mjs does: compile with the project's TypeScript to
// .tmp-lostfound-test/ and import the JS. lib/lostfound.ts pulls in
// lib/store.ts (local-demo path only here — Firebase is not configured in
// this process, so getDb() is null and no cloud call is ever made).
//
// A localStorage stub is installed BEFORE the dynamic import, so the
// local-demo store functions (create/list/close/remove/report/claim)
// operate on an in-memory DB instead of a browser.
//
// NOTE on enforcement in these tests: lib/store.ts documents that
// local-demo mode has no permission enforcement (assertAdminPermission
// returns when no profile exists). Ownership / moderation gates are
// therefore asserted through the pure helpers in lib/permissions.ts
// (canEditLostFound / canModerate), which are the same checks the UI and
// the cloud path use; the data functions are tested for their state
// transitions (create -> close/resolve -> removed, report counting).
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const outDir = path.join(root, '.tmp-lostfound-test');
fs.rmSync(outDir, { recursive: true, force: true });
execSync(
  `npx tsc lib/lostfound.ts lib/permissions.ts lib/store.ts lib/settings.ts lib/types.ts lib/firebase.ts lib/excel.ts --outDir ${outDir} --module commonjs --target es2020 --esModuleInterop --skipLibCheck --moduleResolution node`,
  { cwd: root, stdio: 'inherit' },
);

// ---- localStorage stub (must exist before the compiled store is imported)
const backing = new Map();
globalThis.localStorage = {
  getItem: (k) => (backing.has(k) ? backing.get(k) : null),
  setItem: (k, v) => { backing.set(k, String(v)); },
  removeItem: (k) => { backing.delete(k); },
  clear: () => { backing.clear(); },
};
globalThis.window = globalThis;

const lf = await import(path.join(outDir, 'lostfound.js'));
const perms = await import(path.join(outDir, 'permissions.js'));
const {
  validateLostFoundPost, validateImageFile, MAX_PHOTO_BYTES,
  createLostFoundPost, listLostFound, updateLostFoundPost,
  closeLostFoundPost, resolveLostFoundPost, removeLostFoundPost,
  reportLostFoundPost, claimLostFoundPost,
} = lf;
const { canEditLostFound, canModerate, canCreateLostFound } = perms;

const admin = { uid: 'u-admin', role: 'admin', email: 'admin@uni.edu' };
const owner = { uid: 'u-owner', role: 'student', email: 'owner@uni.edu' };
const otherStudent = { uid: 'u-other', role: 'student', email: 'other@uni.edu' };

function validPost(over = {}) {
  return {
    type: 'lost', title: 'Lost ID card', description: 'Blue lanyard, lost near the library.',
    category: 'ID & Cards', dateTime: '2026-12-01T09:00:00', location: 'Central Library',
    ...over,
  };
}
// Minimal magic-byte prefixes: JPEG, PNG, GIF, WebP (RIFF....WEBP).
const JPEG = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]);
const PNG = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
const EXE = new Uint8Array([0x4D, 0x5A, 0x90, 0x00, 0x03, 0x00]); // "MZ" — not an image

// ---- validation ----------------------------------------------------------
// Sequential: the data-flow tests below share one stubbed local store.
describe('lost & found', { concurrency: 1 }, () => {
test('validateLostFoundPost: a complete post passes; missing fields fail', () => {
  assert.deepEqual(validateLostFoundPost(validPost()), { ok: true, errors: [] });
  const missing = validateLostFoundPost({ title: 'x' });
  assert.equal(missing.ok, false);
  for (const label of ['Description', 'Category', 'Date & time', 'Location']) {
    assert.ok(missing.errors.some(e => e.includes(label)), label);
  }
  assert.equal(validateLostFoundPost(validPost({ type: 'stolen' })).ok, false);
  assert.equal(validateLostFoundPost(validPost({ dateTime: 'not-a-date' })).ok, false);
  assert.equal(validateLostFoundPost(validPost({ title: 'x'.repeat(121) })).ok, false);
  assert.equal(validateLostFoundPost(validPost({ status: 'resolved' })).ok, true);
  assert.equal(validateLostFoundPost(validPost({ status: 'deleted' })).ok, false);
});

test('validateImageFile: JPEG/PNG/WebP/GIF with matching magic bytes pass', () => {
  for (const [type, data] of [['image/jpeg', JPEG], ['image/png', PNG], ['image/gif', GIF], ['image/webp', WEBP]]) {
    const r = validateImageFile({ name: 'photo', size: 1024, type, data });
    assert.deepEqual(r, { ok: true, errors: [] }, type);
  }
  // Without raw bytes only the declared type + size are checked.
  assert.equal(validateImageFile({ name: 'photo.jpg', size: 1024, type: 'image/jpeg' }).ok, true);
  assert.equal(MAX_PHOTO_BYTES, 5 * 1024 * 1024);
});

test('validateImageFile: invalid type is rejected', () => {
  const r = validateImageFile({ name: 'doc.pdf', size: 1024, type: 'application/pdf' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => e.includes('Unsupported image type')));
  const svg = validateImageFile({ name: 'img.svg', size: 1024, type: 'image/svg+xml' });
  assert.equal(svg.ok, false);
});

test('validateImageFile: oversized image is rejected', () => {
  const r = validateImageFile({ name: 'big.jpg', size: MAX_PHOTO_BYTES + 1, type: 'image/jpeg' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some(e => e.includes('5 MB')));
  assert.equal(validateImageFile({ name: 'edge.jpg', size: MAX_PHOTO_BYTES, type: 'image/jpeg' }).ok, true);
  assert.equal(validateImageFile({ name: 'empty.jpg', size: 0, type: 'image/jpeg' }).ok, false);
});

test('validateImageFile: spoofed file (wrong magic bytes) is rejected', () => {
  // Declared JPEG, contents are an .exe.
  const exeAsJpg = validateImageFile({ name: 'photo.jpg', size: 1024, type: 'image/jpeg', data: EXE });
  assert.equal(exeAsJpg.ok, false);
  assert.ok(exeAsJpg.errors.some(e => e.includes('not a recognised')));
  // Declared JPEG, contents are actually PNG.
  const pngAsJpg = validateImageFile({ name: 'photo.jpg', size: 1024, type: 'image/jpeg', data: PNG });
  assert.equal(pngAsJpg.ok, false);
  assert.ok(pngAsJpg.errors.some(e => e.includes('spoofed')));
  // Declared PNG, contents are JPEG.
  assert.equal(validateImageFile({ name: 'p.png', size: 1024, type: 'image/png', data: JPEG }).ok, false);
});

// ---- permissions (pure helpers — the gate the UI and cloud path use) -----
test('ownership: a student cannot edit another student’s post; owner and admin can', () => {
  assert.equal(canEditLostFound(otherStudent, owner.uid), false);
  assert.equal(canEditLostFound(owner, owner.uid), true);
  assert.equal(canEditLostFound(admin, owner.uid), true);
  assert.equal(canEditLostFound(null, owner.uid), false);
  assert.equal(canCreateLostFound(owner), true);
  assert.equal(canCreateLostFound(null), false);
});

test('moderation: only an admin can moderate/remove', () => {
  assert.equal(canModerate(admin), true);
  assert.equal(canModerate(owner), false);
  assert.equal(canModerate(otherStudent), false);
  assert.equal(canModerate(null), false);
});

// ---- local-demo data flow (state transitions) ----------------------------
// ONE sequential test: the steps share a single stubbed local store, and
// node:test runs sibling tests concurrently, so splitting them would let
// one test's posts leak into another's list assertions.
test('local-demo data flow: create/list/edit/close/resolve/remove/report/claim', async () => {
  backing.clear();
  // Create + list (default view is open only).
  const post = await createLostFoundPost(validPost(), owner.uid);
  assert.equal(post.status, 'open');
  assert.equal(post.ownerUid, owner.uid);
  assert.equal(post.reportCount, 0);
  assert.ok(post.id);
  assert.ok(post.createdAt);
  assert.equal((await listLostFound()).length, 1);
  assert.equal((await listLostFound())[0].id, post.id);
  assert.deepEqual(await listLostFound('resolved'), []);
  assert.deepEqual((await listLostFound('all')).map(p => p.id), [post.id]);

  // Invalid posts are rejected, never stored.
  await assert.rejects(() => createLostFoundPost({ title: '' }, owner.uid), /Invalid lost & found post/);
  assert.equal((await listLostFound('all')).length, 1);

  // Owner edit.
  const updated = await updateLostFoundPost(post.id, { title: 'Lost ID card (updated)' }, owner.uid);
  assert.equal(updated.title, 'Lost ID card (updated)');
  assert.equal(updated.ownerUid, owner.uid);

  // Report increments the admin-queue signal; an empty reason is rejected.
  await reportLostFoundPost(post.id, otherStudent.uid, 'Looks like spam');
  assert.equal((await listLostFound('all'))[0].reportCount, 1);
  await reportLostFoundPost(post.id, admin.uid, 'Also reported');
  assert.equal((await listLostFound('all'))[0].reportCount, 2);
  await assert.rejects(() => reportLostFoundPost(post.id, otherStudent.uid, '   '), /reason is required/i);

  // Claim works while open; not after the post is closed.
  await claimLostFoundPost(post.id, otherStudent.uid, 'I think this is mine — black wallet, library desk.');
  const closed = await closeLostFoundPost(post.id, owner.uid);
  assert.equal(closed.status, 'resolved');
  assert.deepEqual(await listLostFound(), []);
  assert.equal((await listLostFound('resolved')).length, 1);
  await assert.rejects(
    () => claimLostFoundPost(post.id, otherStudent.uid, 'Too late'),
    /Only open posts can be claimed/,
  );
  await assert.rejects(() => claimLostFoundPost(post.id, otherStudent.uid, '   '), /message is required/i);

  // Resolve is the same end state via the other entry point.
  const post2 = await createLostFoundPost(validPost({ title: 'Found keys' }), owner.uid);
  assert.equal((await resolveLostFoundPost(post2.id, owner.uid)).status, 'resolved');

  // Admin remove hides the post from the open list but keeps it in history.
  const post3 = await createLostFoundPost(validPost({ title: 'Found umbrella' }), owner.uid);
  const removed = await removeLostFoundPost(post3.id, admin.uid, 'Inappropriate content');
  assert.equal(removed.status, 'removed');
  assert.deepEqual(await listLostFound(), []);
  assert.equal((await listLostFound('removed')).length, 1);
});

});
