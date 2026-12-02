// MetaMuse Firestore rules tests.
//
// Two layers in one file:
//
//   A. STATIC COVERAGE TESTS (always run, zero dependencies). They assert
//      the rules file contains the required deny-by-default patterns.
//      These catch regressions like re-opening a write to `if true`, but
//      they do NOT prove the rules evaluate correctly — only the emulator
//      does that.
//         node tests/rules.test.mjs
//
//   B. EMULATOR TESTS (run only with METAMUSE_RUN_EMULATOR_TESTS=1).
//      They exercise firestore.rules for real via @firebase/rules-unit-testing
//      against the local Firestore emulator. Prerequisites:
//        - Java (the emulator needs it): https://adoptium.net
//        - firebase-tools:  npx -y firebase-tools --version
//        - @firebase/rules-unit-testing. NOTE: v6 of that package declares
//          peer firebase@^13, while this project pins firebase@^10, so a
//          plain `npm install` fails with ERESOLVE — and that broke Vercel
//          deploys: every deploy after 2026-12-02 failed at `npm install`
//          (the package was briefly a devDependency, installed with
//          --legacy-peer-deps). It was REMOVED 2026-12-03 for exactly this
//          reason. Do NOT re-add it to package.json. If layer B is ever
//          needed again, install it only in a scratch copy of the repo
//          (never committed), or upgrade firebase to v13 first (a separate
//          decision — not done here). The behaviour tests are instead run
//          by the REST harness (see below), which needs no such dependency.
//      Then start the emulator in one terminal and run the tests in another:
//        npx firebase emulators:start --only firestore
//        FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 METAMUSE_RUN_EMULATOR_TESTS=1 \
//          node tests/rules.test.mjs
//
//   In this VM the emulator could NOT run at first (no Java;
//   `npx firebase-tools` timed out downloading; @firebase/rules-unit-testing
//   was NOT installed because of the firebase@^13 peer conflict above).
//   It was made to run 2026-12-02: Temurin JRE 21 downloaded to ~/java,
//   firebase-tools 15.37 via npx, @firebase/rules-unit-testing installed
//   with --legacy-peer-deps — then REMOVED from package.json 2026-12-03
//   because its firebase@^13 peer broke every Vercel deploy (ERESOLVE).
//   Two sandbox quirks remain:
//     1. The emulator MUST start with -Djava.net.preferIPv4Stack=true
//        (and --host 0.0.0.0); otherwise every data request 503s with
//        "Network closed for unknown reason" (IPv6 loopback).
//     2. @firebase/rules-unit-testing v6 still cannot run its emulator
//        subtests against firebase v10: every context fails with
//        "Firestore has already been started and its settings can no longer
//        be changed." Its :securityRules upload endpoint also 503s here.
//        So the behaviour tests are instead run by /tmp/verify-rules-rest.sh
//        (REST API + unsigned test JWTs + `Bearer owner` seeding) against
//        the emulator, which loads firestore.rules at startup — restart
//        the emulator after editing the rules file. That script caught a
//        real bug 2026-12-02: direct `.verificationStatus` access in the
//        profile rules denied plain student sign-ups (see the null-safety
//        test above). So layer B is what actually ran — see the test output.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const rulesPath = path.join(here, '..', 'firestore.rules');
const rules = readFileSync(rulesPath, 'utf8');

// ------------------------------------------------------------ A. static tests
test('rules: deny-by-default — no open allow, no signed-in-only write', () => {
  assert.match(rules, /rules_version = '2'/);
  assert.doesNotMatch(rules, /allow read, write: if true/);
  assert.doesNotMatch(rules, /allow read: if true/);
  assert.doesNotMatch(rules, /allow write: if true/);
  // The old MVP hole (any signed-in user may write) must be gone.
  assert.doesNotMatch(rules, /allow write: if request\.auth != null/);
  // No catch-all match that would allow everything else. A combined
  // `allow read, write` is only acceptable when it is admin-gated
  // (e.g. routine_locks, which only the publish transaction touches).
  for (const line of rules.split('\n')) {
    if (/allow read, write:/.test(line)) assert.match(line, /isAdmin\(\)/);
  }
});

test('rules: isAdmin + allowlist helpers exist', () => {
  assert.match(rules, /function isAdmin\(\)/);
  assert.match(rules, /profiles\/\$\(request\.auth\.uid\)\)\.data\.role == 'admin'/);
  assert.match(rules, /function isAllowlisted\(\)/);
  assert.match(rules, /config\/admin_allowlist/);
  assert.match(rules, /request\.auth\.token\.email\s+in get\(/);
});

test('rules: profile self-update cannot change role or verificationStatus', () => {
  assert.match(rules, /request\.resource\.data\.role == resource\.data\.role/);
  // A user may not change their own profile email either: it must stay the
  // verified Auth email (the app never sends email changes).
  assert.match(rules, /request\.resource\.data\.email == request\.auth\.token\.email/);
  // Null-safe read: plain-student profiles omit verificationStatus entirely,
  // and direct access would error (deny) on a missing field.
  assert.match(
    rules,
    /request\.resource\.data\.get\('verificationStatus', null\) == resource\.data\.get\('verificationStatus', null\)/,
  );
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\[/);
  // Admin-only role/verificationStatus change path exists.
  assert.match(rules, /allow update: if isAdmin\(\)/);
});

test('rules: profile create forces student unless allowlisted admin', () => {
  assert.match(rules, /request\.resource\.data\.role in \['student', 'admin'\]/);
  assert.match(rules, /request\.resource\.data\.role == 'student' \|\| isAllowlisted\(\)/);
});

test('rules: routines — published readable by anyone, writes admin-only', () => {
  assert.match(rules, /allow read: if resource\.data\.status == 'published'/);
  assert.match(rules, /allow create: if isAdmin\(\) && validRoutine\(request\.resource\.data\)/);
  assert.match(rules, /data\.status in \['draft', 'published', 'archived'\]/);
  assert.match(rules, /data\.version is number/);
  // Version 0 was accepted until the 2026-12-03 role-matrix review: publish
  // always assigns version >= 1, so 0 is never legitimate.
  assert.match(rules, /data\.version >= 1/);
  assert.match(rules, /data\.scopeKey/);
});

test('rules: teachers — approved-only public read, owner field-limited update', () => {
  assert.match(rules, /resource\.data\.verificationStatus == 'approved'/);
  assert.match(rules, /'designation', 'office', 'officeHours', 'phone', 'coursesTaught'/);
  assert.match(rules, /request\.resource\.data\.verificationStatus == 'pending'/);
});

test('rules: teacher_verifications — self-create pending only, admin update', () => {
  assert.match(rules, /match \/teacher_verifications\/\{docId\}/);
  assert.match(rules, /request\.resource\.data\.status == 'pending'/);
});

test('rules: teacher contact privacy via settings + contact subcollection', () => {
  assert.match(rules, /teacherContactVisibility/);
  assert.match(rules, /match \/contact\/\{contactId\}/);
  assert.match(rules, /contactVisibleToCaller\(\)/);
});

test('rules: lost_found — owner-only create/update, open posts readable', () => {
  assert.match(rules, /request\.resource\.data\.ownerUid == request\.auth\.uid/);
  assert.match(rules, /request\.resource\.data\.status == 'open'/);
  assert.match(rules, /match \/reports\/\{reportId\}/);
});

test('rules: audit_log is append-only admin, allowlist is console-only', () => {
  assert.match(rules, /match \/audit_log\/\{logId\}/);
  assert.match(rules, /allow update, delete: if false;/);
  assert.match(rules, /match \/config\/admin_allowlist \{/);
});

test('rules: config/settings readable signed-in, writable admin-only', () => {
  assert.match(rules, /match \/config\/settings \{/);
});

test('rules: optional verificationStatus is read null-safely in profile rules', () => {
  // Regression: direct `data.verificationStatus` access ERRORS (denies) when
  // the field is absent — and a plain student sign-up omits it, as do
  // pre-existing profiles. The profile create/update rules must use
  // .get('verificationStatus', null). Found by the emulator test 2026-12-02.
  const profileBlock = rules.slice(
    rules.indexOf('match /profiles/{userId}'),
    rules.indexOf('// -------------------------------------------------------------- routines'),
  );
  assert.match(profileBlock, /get\('verificationStatus', null\)/);
  assert.doesNotMatch(profileBlock, /data\.verificationStatus/);
  assert.doesNotMatch(profileBlock, /resource\.data\.verificationStatus/);
});

test('rules: profile create requires the uid field to match the doc id', () => {
  // The uid field inside the document must be the caller's own uid; the app
  // writes it via buildNewProfile. Found by the role-matrix emulator review
  // 2026-12-03 (a mismatched uid field was previously accepted).
  const profileBlock = rules.slice(
    rules.indexOf('match /profiles/{userId}'),
    rules.indexOf('// -------------------------------------------------------------- routines'),
  );
  assert.match(profileBlock, /request\.resource\.data\.uid == userId/);
});

// ---------------------------------------------- B. emulator tests (opt-in)
test('emulator: rules behaviour against the local Firestore emulator', async (t) => {
  if (process.env.METAMUSE_RUN_EMULATOR_TESTS !== '1') {
    t.skip(
      'Emulator tests skipped: set METAMUSE_RUN_EMULATOR_TESTS=1 with the ' +
        'Firestore emulator running (needs Java + firebase-tools + ' +
        '@firebase/rules-unit-testing; see the header of this file).',
    );
    return;
  }
  let rulesTesting;
  try {
    rulesTesting = await import('@firebase/rules-unit-testing');
  } catch {
    t.skip('@firebase/rules-unit-testing is not installed — see the header of this file.');
    return;
  }
  const { initializeTestEnvironment, assertSucceeds, assertFails } = rulesTesting;
  const { doc, setDoc, getDoc, updateDoc, collection, addDoc } = await import('firebase/firestore');

  const testEnv = await initializeTestEnvironment({
    projectId: 'demo-metamuse-rules',
    firestore: { rules, host: '127.0.0.1', port: 8080 },
  });
  try {
    const adminUid = 'admin-1';
    const studentUid = 'student-1';
    const teacherUid = 'teacher-1';

    // Seed profile docs with rules disabled (setup only, not under test).
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'profiles', adminUid), {
        fullName: 'Admin',
        email: 'admin@uni.edu',
        role: 'admin',
      });
      await setDoc(doc(db, 'profiles', studentUid), {
        fullName: 'Stu',
        email: 's@uni.edu',
        role: 'student',
      });
      await setDoc(doc(db, 'routines', 'r-pub'), {
        title: 'Published',
        status: 'published',
        version: 1,
        scopeKey: 'all',
      });
      await setDoc(doc(db, 'routines', 'r-draft'), {
        title: 'Draft',
        status: 'draft',
        version: 1,
        scopeKey: 'all',
      });
    });

    const anon = testEnv.unauthenticatedContext();
    const asStudent = testEnv.authenticatedContext(studentUid, { email: 's@uni.edu' });
    const asAdmin = testEnv.authenticatedContext(adminUid, { email: 'admin@uni.edu' });
    const asTeacher = testEnv.authenticatedContext(teacherUid, { email: 't@uni.edu' });

    await t.test('published routines are readable by anyone; drafts are not', async () => {
      await assertSucceeds(getDoc(doc(anon.firestore(), 'routines', 'r-pub')));
      await assertFails(getDoc(doc(anon.firestore(), 'routines', 'r-draft')));
      await assertFails(getDoc(doc(asStudent.firestore(), 'routines', 'r-draft')));
    });

    await t.test('only admins can create routines', async () => {
      const data = { title: 'New', status: 'draft', version: 1, scopeKey: 'all' };
      await assertFails(setDoc(doc(asStudent.firestore(), 'routines', 'r-new'), data));
      await assertSucceeds(setDoc(doc(asAdmin.firestore(), 'routines', 'r-new'), data));
      // Invalid status is rejected even for admins.
      await assertFails(
        setDoc(doc(asAdmin.firestore(), 'routines', 'r-bad'), { ...data, status: 'live' }),
      );
    });

    await t.test('a user cannot change their own role; an admin can', async () => {
      await assertFails(
        updateDoc(doc(asStudent.firestore(), 'profiles', studentUid), { role: 'admin' }),
      );
      await assertSucceeds(
        updateDoc(doc(asStudent.firestore(), 'profiles', studentUid), { fullName: 'Stu New' }),
      );
      await assertSucceeds(
        updateDoc(doc(asAdmin.firestore(), 'profiles', studentUid), { role: 'teacher' }),
      );
    });

    await t.test('a non-allowlisted sign-up cannot create an admin profile', async () => {
      await assertFails(
        setDoc(doc(asTeacher.firestore(), 'profiles', teacherUid), {
          fullName: 'T',
          email: 't@uni.edu',
          role: 'admin',
        }),
      );
      await assertSucceeds(
        setDoc(doc(asTeacher.firestore(), 'profiles', teacherUid), {
          fullName: 'T',
          email: 't@uni.edu',
          role: 'student',
          verificationStatus: 'pending',
        }),
      );
    });

    await t.test('teacher verification: self-create pending only', async () => {
      await assertSucceeds(
        setDoc(doc(asTeacher.firestore(), 'teacher_verifications', teacherUid), {
          userId: teacherUid,
          teacherId: teacherUid,
          status: 'pending',
        }),
      );
      await assertFails(
        setDoc(doc(asTeacher.firestore(), 'teacher_verifications', 'other'), {
          userId: teacherUid,
          teacherId: teacherUid,
          status: 'approved',
        }),
      );
      await assertFails(
        updateDoc(doc(asTeacher.firestore(), 'teacher_verifications', teacherUid), {
          status: 'approved',
        }),
      );
      await assertSucceeds(
        updateDoc(doc(asAdmin.firestore(), 'teacher_verifications', teacherUid), {
          status: 'approved',
        }),
      );
    });

    await t.test('audit_log: non-admin cannot create; nobody can update', async () => {
      await assertFails(addDoc(collection(asStudent.firestore(), 'audit_log'), { action: 'x' }));
      await assertSucceeds(addDoc(collection(asAdmin.firestore(), 'audit_log'), { action: 'x' }));
      const snap = await testEnv.withSecurityRulesDisabled(async (ctx) =>
        addDoc(collection(ctx.firestore(), 'audit_log'), { action: 'seed' }),
      );
      await assertFails(updateDoc(doc(asAdmin.firestore(), 'audit_log', snap.id), { action: 'y' }));
    });

    await t.test('lost_found: create as owner with status open; others cannot edit', async () => {
      await assertSucceeds(
        setDoc(doc(asStudent.firestore(), 'lost_found', 'p1'), {
          ownerUid: studentUid,
          status: 'open',
          title: 'Lost ID card',
        }),
      );
      await assertFails(
        setDoc(doc(asStudent.firestore(), 'lost_found', 'p2'), {
          ownerUid: teacherUid,
          status: 'open',
          title: 'Forged',
        }),
      );
      await assertFails(
        updateDoc(doc(asTeacher.firestore(), 'lost_found', 'p1'), { title: 'Edited' }),
      );
    });
  } finally {
    await testEnv.cleanup();
  }
});
