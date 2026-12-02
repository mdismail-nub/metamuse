// First-admin bootstrap (allowlist model).
//
// Firestore security rules cannot query for "no admin profile exists yet",
// so there is no purely client-side way to prove "I am the first admin".
// The bootstrap therefore works like this (see docs/FIRST_ADMIN.md):
//
//   1. The project owner seeds config/admin_allowlist = { emails: [...] }
//      in the Firebase console (never from the app — client writes to that
//      doc are denied by firestore.rules).
//   2. A listed email signs up in the app. checkFirstAdminEligibility()
//      reads the allowlist (rules allow that read ONLY to a listed email)
//      and reports whether this email may claim admin.
//   3. bootstrapFirstAdmin() creates profiles/{uid} with role 'admin'
//      when allowlisted, otherwise role 'student' (least privilege).
//      The rules allow an admin-role profile create ONLY when the email is
//      on the allowlist, so a non-listed user cannot escalate by editing
//      the request — the server rejects it.
//   4. The owner then removes the email from the allowlist.
//
// No credentials live in this file. Only Firestore reads/writes that
// firestore.rules already allows are used here.

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { getDb } from './firebase';
import { buildNewProfile, buildTeacherSignupDocs } from './permissions';
import type { Role } from './permissions';

export interface FirstAdminEligibility {
  /** True only when this email is on config/admin_allowlist. */
  eligible: boolean;
  allowlisted: boolean;
  /** True when a profiles/{uid} document already exists for this user. */
  profileExists: boolean;
  reason: string;
}

export interface BootstrapResult {
  uid: string;
  email: string;
  role: Role;
  /** True when the profile document was newly created by this call. */
  created: boolean;
  /** True when the admin role came from the allowlist. */
  viaAllowlist: boolean;
}

export interface FirebaseUserLike {
  uid: string;
  email: string | null;
}

const ALLOWLIST_PATH = 'config/admin_allowlist' as const;

/**
 * Read config/admin_allowlist and report whether `email` may claim the
 * first-admin role. Returns { eligible: false } (rather than throwing) when
 * the allowlist doc is missing, unreadable, or does not contain the email.
 * A permission-denied read here is itself the answer: the rules only let a
 * listed email read the doc, so a denied read means "not allowlisted".
 */
export async function checkFirstAdminEligibility(
  user: FirebaseUserLike,
): Promise<FirstAdminEligibility> {
  const db = getDb();
  if (!db) {
    return {
      eligible: false,
      allowlisted: false,
      profileExists: false,
      reason: 'firebase-not-configured',
    };
  }
  const email = (user.email ?? '').toLowerCase();
  if (!email) {
    return {
      eligible: false,
      allowlisted: false,
      profileExists: false,
      reason: 'no-email-on-auth-user',
    };
  }
  // Own profile: readable by the owner under firestore.rules.
  let profileExists = false;
  try {
    const snap = await getDoc(doc(db, 'profiles', user.uid));
    profileExists = snap.exists();
  } catch {
    profileExists = false;
  }
  if (profileExists) {
    return {
      eligible: false,
      allowlisted: false,
      profileExists: true,
      reason: 'profile-already-exists',
    };
  }
  try {
    const snap = await getDoc(doc(db, ALLOWLIST_PATH));
    if (!snap.exists()) {
      return {
        eligible: false,
        allowlisted: false,
        profileExists: false,
        reason: 'allowlist-not-seeded',
      };
    }
    const emails = snap.data().emails;
    const allowlisted =
      Array.isArray(emails) &&
      emails.some((e) => typeof e === 'string' && e.toLowerCase() === email);
    return {
      eligible: allowlisted,
      allowlisted,
      profileExists: false,
      reason: allowlisted ? 'email-on-admin-allowlist' : 'email-not-on-allowlist',
    };
  } catch {
    // Read denied (or offline): not allowlisted as far as the rules allow.
    return {
      eligible: false,
      allowlisted: false,
      profileExists: false,
      reason: 'allowlist-read-denied',
    };
  }
}

/**
 * Create the profiles/{uid} document for a freshly signed-up user.
 * Allowlisted emails get role 'admin'; everyone else gets role 'student'
 * (least privilege). A teacher sign-up ALSO creates the teachers +
 * teacher_verifications documents with verificationStatus 'pending'
 * (never approved) — the admin still has to approve them.
 *
 * If the profile already exists, it is returned untouched (roles are never
 * overwritten by a later sign-in) and `created` is false.
 */
export async function bootstrapFirstAdmin(
  user: FirebaseUserLike,
  fullName: string,
  opts?: { requestedRole?: Role },
): Promise<BootstrapResult> {
  const db = getDb();
  if (!db) throw new Error('firebase-not-configured: cannot bootstrap admin');
  const email = user.email ?? '';
  if (!email) throw new Error('bootstrap-failed: auth user has no email');

  const existing = await getDoc(doc(db, 'profiles', user.uid));
  if (existing.exists()) {
    const data = existing.data();
    return {
      uid: user.uid,
      email,
      role: (data.role as Role) ?? 'student',
      created: false,
      viaAllowlist: false,
    };
  }

  const eligibility = await checkFirstAdminEligibility(user);
  const profile = buildNewProfile(
    {
      uid: user.uid,
      email,
      fullName: fullName || email,
      requestedRole: opts?.requestedRole,
    },
    { allowAdmin: eligibility.eligible },
  );
  const { uid: _uid, ...profileFields } = profile;
  await setDoc(doc(db, 'profiles', user.uid), profileFields);

  if (opts?.requestedRole === 'teacher' && !eligibility.eligible) {
    const docs = buildTeacherSignupDocs({
      uid: user.uid,
      fullName: profile.fullName,
      email,
    });
    await setDoc(doc(db, 'teachers', user.uid), docs.teacher);
    await setDoc(doc(db, 'teacher_verifications', user.uid), docs.verification);
  }

  return {
    uid: user.uid,
    email,
    role: profile.role,
    created: true,
    viaAllowlist: eligibility.eligible,
  };
}

/** Backwards-friendly alias: the same flow, named for what it does. */
export const ensureProfileForNewUser = bootstrapFirstAdmin;
