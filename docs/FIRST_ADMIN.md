# First Admin Bootstrap — MetaMuse

## The problem

Firestore security rules are deny-by-default and cannot run a query such as
"does any profile with role `admin` exist yet". So the app cannot prove from
inside the client that "I am the first admin". The bootstrap below works
around that honestly instead of pretending the rules can do it.

## How it works

1. **Owner creates the Firebase project** and enables Email/Password auth
   (the app already expects this; no credentials are stored anywhere in
   the repo — `.env.local` holds the web-app config and is gitignored).
2. **Owner seeds the allowlist in the Firebase console**
   (Firestore Database → `config` collection → document `admin_allowlist`):
   ```json
   { "emails": ["owner@university.edu"] }
   ```
   Client writes to this document are denied by `firestore.rules`
   (`allow write: if false`); only someone with console access can
   create or change it.
3. **Owner signs up in the app** with that exact email. The app
   (`lib/adminBootstrap.ts` → `bootstrapFirstAdmin()`) reads the
   allowlist — the rules allow that read **only** to an email listed in
   it, so a non-listed caller gets `permission-denied`, which the code
   treats as "not allowlisted" — and creates `profiles/{uid}` with
   `role: 'admin'`. The rules independently enforce the same thing:
   a profile create with `role: 'admin'` is allowed **only** when the
   caller's verified Auth email is on the allowlist, so editing the
   request in devtools cannot escalate a normal sign-up.
4. **Owner removes their email from the allowlist** (console) once the
   admin profile exists. The admin profile keeps working — the allowlist
   is only consulted at profile *creation* time.
5. **Later admins** are created by an existing admin changing a user's
   `role` in `profiles/{uid}` (admin-only update in the rules), never by
   self-sign-up.

## What a normal sign-up gets

- Role is always `'student'` (least privilege). Picking "admin" or
  "teacher" on the sign-up form is treated as a *request*, never a grant.
- A teacher sign-up also creates a `teachers/{uid}` document and a
  `teacher_verifications/{uid}` document, both with
  `verificationStatus` / `status` = `'pending'`. The teacher is **not**
  listable and **not** a verified teacher until an admin approves the
  verification request (`canVerifyTeachers` / `isVerifiedTeacher` in
  `lib/permissions.ts`). It can never be `'approved'` at sign-up.
- A user cannot change their own `role` or `verificationStatus`: the
  rules reject any self-update that changes those fields, and the app
  strips them from `updateProfile()` patches before writing.

## Why editing localStorage cannot bypass this

- The role is never read from `localStorage`. `lib/auth.tsx` keeps only
  a **display cache** (`metamuse_display_v1`: `{ uid, fullName, email }`)
  there, used to render a name while the Firestore profile loads. It
  carries no role, is overwritten whenever the Firestore profile
  differs, and is never consulted for any authorization decision.
- The trusted identity is the Firebase Auth user plus a **fresh**
  `profiles/{uid}` read on every auth-state change. `refreshProfile()`
  re-fetches it (not cached) before privileged actions.
- Even if someone forges a role in the UI, every write is re-checked by
  `firestore.rules` on the server (`isAdmin()` reads the profile
  document server-side). A forged admin sees admin buttons at most —
  every write is rejected.

## Role changes take effect on next profile load

Changing `role` / `verificationStatus` in Firestore does not push to a
signed-in client. The client picks it up on the next `onAuthStateChanged`
(sign-in / refresh) or when the app calls `refreshProfile()`. If an
admin suspends a user, that user keeps whatever UI they already have
open until their next profile load — but their **writes are rejected
immediately** by the rules, because `isAdmin()` / role checks read the
live profile document on every request.

## Rotating / removing the allowlist

- To add a first admin later: add their email to `config/admin_allowlist`
  in the console, have them sign up (or delete + recreate their profile
  as an admin would), then remove the email.
- To revoke the bootstrap path entirely: delete the
  `config/admin_allowlist` document. No new admin profiles can then be
  created by sign-up at all.

## Files involved

- `firestore.rules` — `isAllowlisted()`, profile-create rule, `config/admin_allowlist` (read: listed email only, write: never).
- `lib/adminBootstrap.ts` — `checkFirstAdminEligibility()`, `bootstrapFirstAdmin()`.
- `lib/permissions.ts` — `defaultRoleForSignup()`, `buildNewProfile()`, `buildTeacherSignupDocs()`.
- `lib/auth.tsx` — calls the bootstrap on sign-up / first sign-in.
