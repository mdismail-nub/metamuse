// Live Firebase end-to-end test for MetaMuse (scripts/test-firebase.mjs).
// Reads config from .env.local, then:
//  1. unauthenticated read of `routines` (expect success, 0 docs)
//  2. unauthenticated write (expect permission-denied — rules enforced)
//  3. create a throwaway test user via Email/Password Auth
//  4. as that user, write a published routine + 1 entry
//  5. sign out and read the published routine back unauthenticated
//  6. clean up: delete the test docs and the test user
// Usage: node scripts/test-firebase.mjs
import { readFileSync } from 'node:fs';
import { initializeApp } from 'firebase/app';
import {
  getAuth, createUserWithEmailAndPassword, signOut, deleteUser,
} from 'firebase/auth';
import {
  getFirestore, collection, doc, setDoc, getDocs, getDoc, deleteDoc,
} from 'firebase/firestore';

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

let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failures++;
};

const routineId = `e2e-test-${Date.now()}`;
const testEmail = `metamuse-e2e-${Date.now()}@example.com`;
const testPassword = `Tmp-${Math.random().toString(36).slice(2)}!9x`;

try {
  // 1. Unauthenticated read of published routines (same query the app uses)
  const { query, where } = await import('firebase/firestore');
  const before = await getDocs(query(collection(db, 'routines'), where('status', '==', 'published')));
  check('unauthenticated read of published routines works', true, `${before.size} routine(s) already in Firestore`);

  // 2. Unauthenticated write must be denied by the rules
  try {
    await setDoc(doc(db, 'routines', 'e2e-unauth-write'), { title: 'should-fail', status: 'published' });
    check('unauthenticated write is denied', false, 'write unexpectedly succeeded');
  } catch (e) {
    check('unauthenticated write is denied', e.code === 'permission-denied', e.code);
  }

  // 3. Create throwaway test user
  const cred = await createUserWithEmailAndPassword(auth, testEmail, testPassword);
  check('Email/Password sign-up works', Boolean(cred.user.uid), `uid ${cred.user.uid.slice(0, 8)}…`);

  // 4. Publish a routine + entry as the signed-in user
  await setDoc(doc(db, 'routines', routineId), {
    title: 'E2E Test Routine', uploaded_file: 'sample-routine.xlsx',
    uploaded_by: cred.user.uid, status: 'published', version: 1,
    created_at: new Date().toISOString(), entry_count: 1,
  });
  await setDoc(doc(db, 'routines', routineId, 'entries', 'entry-1'), {
    department: 'CSE', semester: '3', section: 'A', course_code: 'CSE301',
    course_name: 'Database Management Systems', teacher: 'Dr. Ayesha Rahman',
    classroom: 'Room 301', day: 'Saturday', start_time: '09:00', end_time: '10:30',
  });
  check('signed-in publish of routine + entry works', true);

  // 5. Sign out, read the published routine back unauthenticated
  await signOut(auth);
  const snap = await getDoc(doc(db, 'routines', routineId));
  check('published routine readable without sign-in', snap.exists() && snap.data().title === 'E2E Test Routine');
  const entries = await getDocs(collection(db, 'routines', routineId, 'entries'));
  check('published entries readable without sign-in', entries.size === 1, `${entries.size} entr(ies)`);
} catch (e) {
  check('live test completed without unexpected error', false, `${e.code || ''} ${e.message}`);
  failures++;
} finally {
  // 6. Clean up WHILE SIGNED IN: delete test docs first, then the test user.
  // (Deletes after sign-out are denied by the rules, so order matters.)
  try {
    const { signInWithEmailAndPassword } = await import('firebase/auth');
    const cred = await signInWithEmailAndPassword(auth, testEmail, testPassword);
    await deleteDoc(doc(db, 'routines', routineId, 'entries', 'entry-1'));
    await deleteDoc(doc(db, 'routines', routineId));
    await deleteUser(cred.user);
    console.log('CLEANUP: test routine, entry and test user deleted');
  } catch (e) {
    console.log(`CLEANUP WARNING: could not fully clean up (${e.code || e.message}) — check Firestore/Auth console for ${testEmail} / ${routineId}`);
  }
}

console.log(failures === 0 ? 'ALL LIVE FIREBASE TESTS PASSED' : `${failures} LIVE TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
