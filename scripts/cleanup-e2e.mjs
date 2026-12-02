// Quick check: list routines in Firestore, and delete any e2e-test leftovers
// using a fresh throwaway signed-in user (then delete that user too).
import { readFileSync } from 'node:fs';
import { initializeApp } from 'firebase/app';
import { getAuth, createUserWithEmailAndPassword, deleteUser } from 'firebase/auth';
import { getFirestore, collection, query, where, getDocs, doc, deleteDoc } from 'firebase/firestore';

const env = {};
for (const line of readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n')) {
  const m = line.match(/^([^#=]+)=(.+)$/);
  if (m) env[m[1].trim()] = m[2].trim();
}
const app = initializeApp({
  apiKey: env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.NEXT_PUBLIC_FIREBASE_APP_ID,
});
const auth = getAuth(app);
const db = getFirestore(app);

const snap = await getDocs(query(collection(db, 'routines'), where('status', '==', 'published')));
console.log('routines in Firestore:', snap.docs.map((d) => d.id));
const leftovers = snap.docs.filter((d) => d.id.startsWith('e2e-test-'));
if (leftovers.length === 0) {
  console.log('No test leftovers — Firestore is clean.');
  process.exit(0);
}
const email = `metamuse-cleanup-${Date.now()}@example.com`;
const password = `Tmp-${Math.random().toString(36).slice(2)}!9x`;
const cred = await createUserWithEmailAndPassword(auth, email, password);
for (const d of leftovers) {
  const entries = await getDocs(collection(db, 'routines', d.id, 'entries'));
  for (const e of entries.docs) await deleteDoc(doc(db, 'routines', d.id, 'entries', e.id));
  await deleteDoc(doc(db, 'routines', d.id));
  console.log('Deleted leftover routine:', d.id);
}
await deleteUser(cred.user);
console.log('Cleanup user deleted. Firestore is clean.');
process.exit(0);
