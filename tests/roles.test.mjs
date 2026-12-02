// MetaMuse role / permission tests — no network, no production Firebase.
//
// Runs against the pure logic in lib/permissions.ts.
// Node 24 strips types natively, so the .ts source is imported directly:
//   node tests/roles.test.mjs
// (No build step, no test framework dependency beyond node:test.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNewProfile,
  buildTeacherSignupDocs,
  canCreateLostFound,
  canEditLostFound,
  canEditTeacherProfile,
  canManageDepartments,
  canManageRooms,
  canManageUsers,
  canModerate,
  canPublish,
  canVerifyTeachers,
  canViewTeacherContact,
  defaultRoleForSignup,
  filterTeacherContact,
  filterTeacherForViewer,
  isAdmin,
  isVerifiedTeacher,
  assertAdmin,
  assertCanManageUsers,
  assertCanPublish,
  assertCanVerifyTeachers,
  assertVerifiedTeacher,
} from '../lib/permissions.ts';

const admin = { uid: 'u-admin', role: 'admin', email: 'admin@uni.edu' };
const student = { uid: 'u-student', role: 'student', email: 's@uni.edu' };
const pendingTeacher = {
  uid: 'u-teacher',
  role: 'student', // teacher sign-ups stay 'student' until approved
  verificationStatus: 'pending',
  email: 't@uni.edu',
};
const verifiedTeacher = {
  uid: 'u-teacher2',
  role: 'teacher',
  verificationStatus: 'approved',
  email: 't2@uni.edu',
};
const approvedTeacherDoc = {
  userId: 'u-teacher2',
  profileId: 'u-teacher2',
  fullName: 'Prof A',
  email: 't2@uni.edu',
  phone: '0123456789',
  officeHours: 'Sun 10-12',
  verificationStatus: 'approved',
};
const pendingTeacherDoc = {
  ...approvedTeacherDoc,
  userId: 'u-teacher',
  profileId: 'u-teacher',
  verificationStatus: 'pending',
};

// ---------------------------------------------------------------- sign-up defaults
test('defaultRoleForSignup is always student (least privilege)', () => {
  assert.equal(defaultRoleForSignup(), 'student');
});

test('teacher sign-up defaults to student + pending, never approved', () => {
  const profile = buildNewProfile({
    uid: 'u-new',
    email: 'new@uni.edu',
    fullName: 'New Teacher',
    requestedRole: 'teacher',
  });
  assert.equal(profile.role, 'student');
  assert.equal(profile.verificationStatus, 'pending');
  assert.notEqual(profile.verificationStatus, 'approved');

  const docs = buildTeacherSignupDocs({
    uid: 'u-new',
    fullName: 'New Teacher',
    email: 'new@uni.edu',
  });
  assert.equal(docs.teacher.verificationStatus, 'pending');
  assert.equal(docs.verification.status, 'pending');
});

test('requesting admin at sign-up is ignored without the allowlist', () => {
  const profile = buildNewProfile({
    uid: 'u-new',
    email: 'new@uni.edu',
    fullName: 'Sneaky',
    requestedRole: 'admin',
  });
  assert.equal(profile.role, 'student');
  assert.equal(profile.verificationStatus, undefined);
});

test('allowlisted admin bootstrap is the only path to role admin', () => {
  const profile = buildNewProfile(
    { uid: 'u-owner', email: 'owner@uni.edu', fullName: 'Owner' },
    { allowAdmin: true },
  );
  assert.equal(profile.role, 'admin');
});

test('plain student sign-up has no verification status', () => {
  const profile = buildNewProfile({
    uid: 'u-s',
    email: 's@uni.edu',
    fullName: 'Stu',
    requestedRole: 'student',
  });
  assert.equal(profile.role, 'student');
  assert.equal(profile.verificationStatus, undefined);
});

// ---------------------------------------------------------------- verified teacher
test('isVerifiedTeacher: only approved teachers count', () => {
  assert.equal(isVerifiedTeacher(verifiedTeacher), true);
  assert.equal(isVerifiedTeacher(pendingTeacher), false);
  assert.equal(isVerifiedTeacher(student), false);
  assert.equal(isVerifiedTeacher(admin), false);
  assert.equal(isVerifiedTeacher(null), false);
  assert.equal(isVerifiedTeacher(undefined), false);
});

test('unverified teacher is not listable to students or anonymous viewers', () => {
  assert.equal(filterTeacherForViewer(pendingTeacherDoc, student), null);
  assert.equal(filterTeacherForViewer(pendingTeacherDoc, null), null);
  assert.equal(filterTeacherForViewer(pendingTeacherDoc, verifiedTeacher), null);
  // ...but is visible to themself and to an admin.
  assert.deepEqual(filterTeacherForViewer(pendingTeacherDoc, pendingTeacher), pendingTeacherDoc);
  assert.deepEqual(filterTeacherForViewer(pendingTeacherDoc, admin), pendingTeacherDoc);
  // Approved teachers are listable to everyone.
  assert.deepEqual(filterTeacherForViewer(approvedTeacherDoc, null), approvedTeacherDoc);
  assert.deepEqual(filterTeacherForViewer(approvedTeacherDoc, student), approvedTeacherDoc);
});

// ---------------------------------------------------------------- admin-only actions
test('student / teacher cannot do admin actions; admin can', () => {
  for (const p of [student, pendingTeacher, verifiedTeacher, null, undefined]) {
    assert.equal(canPublish(p), false);
    assert.equal(canManageDepartments(p), false);
    assert.equal(canManageRooms(p), false);
    assert.equal(canVerifyTeachers(p), false);
    assert.equal(canModerate(p), false);
    assert.equal(canManageUsers(p), false);
    assert.equal(isAdmin(p), false);
  }
  assert.equal(canPublish(admin), true);
  assert.equal(canManageDepartments(admin), true);
  assert.equal(canManageRooms(admin), true);
  assert.equal(canVerifyTeachers(admin), true);
  assert.equal(canModerate(admin), true);
  assert.equal(canManageUsers(admin), true);
  assert.equal(isAdmin(admin), true);
});

test('assert* variants throw permission-denied on denial', () => {
  for (const fn of [assertAdmin, assertCanPublish, assertCanManageUsers]) {
    assert.throws(() => fn(student), /permission-denied/);
    assert.throws(() => fn(null), /permission-denied/);
  }
  assert.doesNotThrow(() => assertAdmin(admin));
  assert.doesNotThrow(() => assertCanPublish(admin));
  assert.doesNotThrow(() => assertCanManageUsers(admin));
});

test('self-verify is blocked: a teacher cannot approve themself', () => {
  assert.throws(() => assertCanVerifyTeachers(verifiedTeacher), /permission-denied/);
  assert.throws(() => assertCanVerifyTeachers(pendingTeacher), /permission-denied/);
  assert.throws(() => assertVerifiedTeacher(pendingTeacher), /permission-denied/);
});

test('a user cannot grant themself an admin role via any helper', () => {
  // There is no helper that turns a non-admin profile into an admin one:
  // buildNewProfile() ignores requestedRole 'admin' unless the caller
  // passes allowAdmin (which only the allowlist bootstrap may do).
  const forged = buildNewProfile({
    uid: student.uid,
    email: student.email,
    fullName: 'Stu',
    requestedRole: 'admin',
  });
  assert.equal(forged.role, 'student');
  assert.throws(() => assertCanManageUsers(student), /permission-denied/);
});

// ---------------------------------------------------------------- edit ownership
test('cannot edit another user’s data; owner and admin can', () => {
  // Teacher profiles
  assert.equal(canEditTeacherProfile(verifiedTeacher, verifiedTeacher.uid), true);
  assert.equal(canEditTeacherProfile(verifiedTeacher, 'u-someone-else'), false);
  assert.equal(canEditTeacherProfile(student, verifiedTeacher.uid), false);
  assert.equal(canEditTeacherProfile(admin, verifiedTeacher.uid), true);
  assert.equal(canEditTeacherProfile(null, verifiedTeacher.uid), false);
  // Pending teachers may edit their own directory entry (fields only —
  // verificationStatus is locked by the rules, not by this helper).
  assert.equal(canEditTeacherProfile({ ...pendingTeacher, role: 'teacher' }, pendingTeacher.uid), true);

  // Lost & found posts
  assert.equal(canEditLostFound(student, student.uid), true);
  assert.equal(canEditLostFound(student, 'u-other'), false);
  assert.equal(canEditLostFound(verifiedTeacher, student.uid), false);
  assert.equal(canEditLostFound(admin, student.uid), true);
  assert.equal(canEditLostFound(null, student.uid), false);
});

test('lost & found: any signed-in user can create, anonymous cannot', () => {
  assert.equal(canCreateLostFound(student), true);
  assert.equal(canCreateLostFound(verifiedTeacher), true);
  assert.equal(canCreateLostFound(admin), true);
  assert.equal(canCreateLostFound(null), false);
});

// ---------------------------------------------------------------- contact privacy
test('filterTeacherContact strips phone/email/officeHours when hidden', () => {
  const hidden = { teacherContactVisibility: 'hidden' };
  const stripped = filterTeacherContact(approvedTeacherDoc, student, hidden);
  assert.equal(stripped.phone, undefined);
  assert.equal(stripped.email, undefined);
  assert.equal(stripped.officeHours, undefined);
  assert.equal(stripped.fullName, 'Prof A'); // non-contact fields stay
  // Owner and admin always keep contact details, even when hidden.
  assert.equal(filterTeacherContact(approvedTeacherDoc, admin, hidden).phone, '0123456789');
  assert.equal(
    filterTeacherContact(approvedTeacherDoc, verifiedTeacher, hidden).phone,
    '0123456789',
  );
  // Input is never mutated.
  assert.equal(approvedTeacherDoc.phone, '0123456789');
});

test('filterTeacherContact default (students): signed-in sees, anonymous does not', () => {
  assert.equal(filterTeacherContact(approvedTeacherDoc, student, {}).phone, '0123456789');
  assert.equal(filterTeacherContact(approvedTeacherDoc, student).phone, '0123456789');
  assert.equal(filterTeacherContact(approvedTeacherDoc, null, {}).phone, undefined);
  // 'public' lets even anonymous viewers see contact details.
  assert.equal(
    filterTeacherContact(approvedTeacherDoc, null, { teacherContactVisibility: 'public' }).phone,
    '0123456789',
  );
  assert.equal(canViewTeacherContact(null, approvedTeacherDoc, { teacherContactVisibility: 'public' }), true);
  assert.equal(canViewTeacherContact(null, approvedTeacherDoc, { teacherContactVisibility: 'hidden' }), false);
});
