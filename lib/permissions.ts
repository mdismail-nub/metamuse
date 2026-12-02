// MetaMuse authorization — pure functions, no I/O, no Firebase imports.
//
// The trusted identity is the Firebase Auth user + their profiles/{uid}
// Firestore document. These helpers decide what that identity may do.
// They NEVER read localStorage: any role that reaches them must already have
// come from a fresh Firestore profile load (see lib/auth.tsx).
// The Firestore rules in firestore.rules enforce the same decisions
// server-side; these helpers only gate the UI / client data layer.

export type Role = 'admin' | 'teacher' | 'student';
export type VerificationStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
export type TeacherContactVisibility = 'public' | 'students' | 'hidden';

/** Minimal shape of a trusted profile. Do NOT import lib/types.ts here. */
export interface ProfileLike {
  uid: string;
  role: Role;
  verificationStatus?: VerificationStatus;
  email?: string;
  fullName?: string;
  departmentId?: string;
  semesterNumber?: number;
  sectionId?: string;
  sectionName?: string;
  photoUrl?: string;
  createdAt?: string;
}

/** Input for creating a brand-new profile document. */
export interface NewProfileInput {
  uid: string;
  email: string;
  fullName: string;
  departmentId?: string;
  semesterNumber?: number;
  sectionId?: string;
  sectionName?: string;
  /** What the user asked to sign up as. NEVER granted directly — see below. */
  requestedRole?: Role;
}

// ---------------------------------------------------------------------------
// Role predicates
// ---------------------------------------------------------------------------

export function isAdmin(p: ProfileLike | null | undefined): boolean {
  return p != null && p.role === 'admin';
}

/** A teacher only counts as a teacher once an admin has approved them. */
export function isVerifiedTeacher(p: ProfileLike | null | undefined): boolean {
  return p != null && p.role === 'teacher' && p.verificationStatus === 'approved';
}

export function isPendingTeacher(p: ProfileLike | null | undefined): boolean {
  return p != null && p.role === 'student' && p.verificationStatus === 'pending';
}

// ---------------------------------------------------------------------------
// Capability checks — every one takes a trusted profile (or null).
// ---------------------------------------------------------------------------

/** Only admins publish / edit / delete routines. */
export function canPublish(p: ProfileLike | null | undefined): boolean {
  return isAdmin(p);
}

export function canManageDepartments(p: ProfileLike | null | undefined): boolean {
  return isAdmin(p);
}

export function canManageRooms(p: ProfileLike | null | undefined): boolean {
  return isAdmin(p);
}

export function canVerifyTeachers(p: ProfileLike | null | undefined): boolean {
  return isAdmin(p);
}

export function canModerate(p: ProfileLike | null | undefined): boolean {
  return isAdmin(p);
}

export function canManageUsers(p: ProfileLike | null | undefined): boolean {
  return isAdmin(p);
}

/** Any signed-in user may post to lost & found. */
export function canCreateLostFound(p: ProfileLike | null | undefined): boolean {
  return p != null;
}

/**
 * Who may edit a teacher's directory entry: an admin, or the teacher
 * themself (pending or approved — they may only ever edit the permitted
 * fields; verificationStatus is enforced by firestore.rules).
 */
export function canEditTeacherProfile(
  actor: ProfileLike | null | undefined,
  teacherUserId: string,
): boolean {
  if (actor == null) return false;
  if (isAdmin(actor)) return true;
  return actor.role === 'teacher' && actor.uid === teacherUserId;
}

/** A lost & found post may be edited/deleted by its owner or an admin. */
export function canEditLostFound(
  actor: ProfileLike | null | undefined,
  postOwnerUid: string,
): boolean {
  if (actor == null) return false;
  if (isAdmin(actor)) return true;
  return actor.uid === postOwnerUid;
}

// ---------------------------------------------------------------------------
// assert* variants — throw Error('permission-denied: ...') on denial.
// Call these immediately before a privileged action; the Firestore rules
// are the final authority, this is the client-side fast-fail.
// ---------------------------------------------------------------------------

function deny(what: string): never {
  throw new Error(`permission-denied: ${what}`);
}

export function assertAdmin(p: ProfileLike | null | undefined): void {
  if (!isAdmin(p)) deny('admin role required');
}

export function assertVerifiedTeacher(p: ProfileLike | null | undefined): void {
  if (!isVerifiedTeacher(p)) deny('verified teacher required');
}

export function assertCanPublish(p: ProfileLike | null | undefined): void {
  if (!canPublish(p)) deny('only admins can publish routines');
}

export function assertCanManageDepartments(p: ProfileLike | null | undefined): void {
  if (!canManageDepartments(p)) deny('only admins can manage departments');
}

export function assertCanManageRooms(p: ProfileLike | null | undefined): void {
  if (!canManageRooms(p)) deny('only admins can manage rooms');
}

export function assertCanVerifyTeachers(p: ProfileLike | null | undefined): void {
  if (!canVerifyTeachers(p)) deny('only admins can verify teachers');
}

export function assertCanModerate(p: ProfileLike | null | undefined): void {
  if (!canModerate(p)) deny('only admins can moderate');
}

export function assertCanManageUsers(p: ProfileLike | null | undefined): void {
  if (!canManageUsers(p)) deny('only admins can manage users');
}

export function assertCanCreateLostFound(p: ProfileLike | null | undefined): void {
  if (!canCreateLostFound(p)) deny('sign-in required to post to lost & found');
}

export function assertCanEditTeacherProfile(
  actor: ProfileLike | null | undefined,
  teacherUserId: string,
): void {
  if (!canEditTeacherProfile(actor, teacherUserId)) {
    deny('only the teacher themself or an admin can edit this teacher profile');
  }
}

export function assertCanEditLostFound(
  actor: ProfileLike | null | undefined,
  postOwnerUid: string,
): void {
  if (!canEditLostFound(actor, postOwnerUid)) {
    deny('only the post owner or an admin can edit this lost & found post');
  }
}

// ---------------------------------------------------------------------------
// Sign-up defaults (least privilege)
// ---------------------------------------------------------------------------

/**
 * The role every new sign-up gets: 'student'. Never 'admin' and never a
 * verified teacher — those are granted only by the admin-allowlist bootstrap
 * (lib/adminBootstrap.ts) or by an admin approving a verification request.
 */
export function defaultRoleForSignup(): Role {
  return 'student';
}

export interface NewProfile extends ProfileLike {
  fullName: string;
  email: string;
  createdAt: string;
}

/**
 * Build the profiles/{uid} document for a new sign-up.
 *
 * - role is ALWAYS 'student' unless `opts.allowAdmin` is true AND the email
 *   is on the admin allowlist (checked by the caller / rules) — in which
 *   case role is 'admin'.
 * - A teacher sign-up stays role 'student' with verificationStatus
 *   'pending'; the companion teachers + teacher_verifications documents are
 *   built by buildTeacherSignupDocs(). It is NEVER 'approved' at sign-up.
 * - A plain student sign-up has no verificationStatus.
 */
export function buildNewProfile(
  input: NewProfileInput,
  opts?: { allowAdmin?: boolean },
): NewProfile {
  const requestedTeacher = input.requestedRole === 'teacher';
  const isAllowlistedAdmin = opts?.allowAdmin === true;
  const role: Role = isAllowlistedAdmin ? 'admin' : 'student';
  const profile: NewProfile = {
    uid: input.uid,
    fullName: input.fullName,
    email: input.email,
    role,
    createdAt: new Date().toISOString(),
  };
  if (input.departmentId !== undefined) profile.departmentId = input.departmentId;
  if (input.semesterNumber !== undefined) profile.semesterNumber = input.semesterNumber;
  if (input.sectionId !== undefined) profile.sectionId = input.sectionId;
  if (input.sectionName !== undefined) profile.sectionName = input.sectionName;
  if (isAllowlistedAdmin) {
    profile.verificationStatus = 'approved';
  } else if (requestedTeacher) {
    profile.verificationStatus = 'pending';
  }
  return profile;
}

/** Minimal shape of a teacher directory record. */
export interface TeacherLike {
  userId?: string;
  profileId?: string;
  fullName?: string;
  email?: string;
  verificationStatus?: VerificationStatus;
  designation?: string;
  office?: string;
  officeHours?: string;
  phone?: string;
  coursesTaught?: string[];
}

/**
 * Build the companion documents for a teacher sign-up. Both are 'pending':
 * the teacher is NOT listable / NOT contactable as a teacher until an admin
 * approves the verification request.
 */
export function buildTeacherSignupDocs(input: {
  uid: string;
  fullName: string;
  email: string;
}): {
  teacher: TeacherLike & { userId: string; profileId: string; createdAt: string };
  verification: {
    userId: string;
    teacherId: string;
    status: 'pending';
    requestedAt: string;
  };
} {
  const now = new Date().toISOString();
  return {
    teacher: {
      userId: input.uid,
      profileId: input.uid,
      fullName: input.fullName,
      email: input.email,
      verificationStatus: 'pending',
      createdAt: now,
    },
    verification: {
      userId: input.uid,
      teacherId: input.uid,
      status: 'pending',
      requestedAt: now,
    },
  };
}

// ---------------------------------------------------------------------------
// Teacher visibility
// ---------------------------------------------------------------------------

/**
 * Is this teacher record listable to this viewer? Unverified (pending /
 * rejected / suspended) teachers are visible ONLY to themselves and admins.
 * A viewer with no profile (signed out) only ever sees approved teachers.
 */
export function filterTeacherForViewer(
  teacher: TeacherLike | null | undefined,
  viewer: ProfileLike | null | undefined,
): TeacherLike | null {
  if (teacher == null) return null;
  if (teacher.verificationStatus === 'approved') return teacher;
  if (viewer != null && isAdmin(viewer)) return teacher;
  const ownerId = teacher.userId ?? teacher.profileId;
  if (viewer != null && ownerId !== undefined && viewer.uid === ownerId) return teacher;
  return null;
}

/** Settings document shape for teacher contact visibility. */
export interface ContactVisibilitySettings {
  teacherContactVisibility?: TeacherContactVisibility;
}

export const DEFAULT_CONTACT_VISIBILITY: TeacherContactVisibility = 'students';

/**
 * May this viewer see a teacher's contact details (phone / email /
 * officeHours) under the given policy? Owners and admins always may.
 * 'public' = anyone, 'students' = any signed-in user (default),
 * 'hidden' = nobody except owner/admin.
 */
export function canViewTeacherContact(
  viewer: ProfileLike | null | undefined,
  teacher: TeacherLike | null | undefined,
  settings?: ContactVisibilitySettings | null,
): boolean {
  if (teacher != null) {
    const ownerId = teacher.userId ?? teacher.profileId;
    if (viewer != null && isAdmin(viewer)) return true;
    if (viewer != null && ownerId !== undefined && viewer.uid === ownerId) return true;
  }
  const visibility = settings?.teacherContactVisibility ?? DEFAULT_CONTACT_VISIBILITY;
  if (visibility === 'public') return true;
  if (visibility === 'students') return viewer != null;
  return false; // 'hidden'
}

/**
 * Strip phone / email / officeHours from a teacher record when the contact
 * policy says this viewer may not see them. Returns a shallow copy; the
 * input is never mutated. The data layer must call this before rendering
 * or returning teacher records to a viewer.
 */
export function filterTeacherContact<T extends TeacherLike>(
  teacher: T,
  viewer: ProfileLike | null | undefined,
  settings?: ContactVisibilitySettings | null,
): T {
  if (canViewTeacherContact(viewer, teacher, settings)) return teacher;
  const copy: Record<string, unknown> = { ...(teacher as unknown as Record<string, unknown>) };
  delete copy.phone;
  delete copy.email;
  delete copy.officeHours;
  return copy as T;
}
