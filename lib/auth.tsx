'use client';
/**
 * MetaMuse auth — trusted identity is Firebase Auth + profiles/{uid}.
 *
 * Rules of this module (enforced by firestore.rules server-side):
 * - The role NEVER comes from localStorage. localStorage holds only a
 *   non-authoritative *display* cache ({ uid, fullName, email }) used to
 *   render a name while the Firestore profile loads; it is overwritten
 *   whenever the Firestore profile differs, and it is never used for any
 *   authorization decision.
 * - The profile is loaded fresh from Firestore on every auth state change
 *   (onAuthStateChanged) and re-fetched — never served from a stale cache —
 *   by refreshProfile(), which privileged actions must call first.
 * - New sign-ups get role 'student' (least privilege). A teacher sign-up
 *   stays 'student' with verificationStatus 'pending' until an admin
 *   approves it. 'admin' is granted ONLY via the allowlist bootstrap
 *   (lib/adminBootstrap.ts) — never from a sign-up form field.
 * - Demo mode exists ONLY when Firebase is not configured. It is
 *   local-only, labelled as such in the UI by the login page, and exposed
 *   here as mode === 'local-demo' so the UI can say so.
 *
 * Compatibility: pages written against the old localStorage auth use
 * `user` as the legacy snake_case Profile (lib/types.ts). That shape is
 * still exposed, but it is DERIVED from the trusted Firestore profile —
 * never the other way round. `profile` is the trusted camelCase document.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { Profile, Role } from './types';
import { getAuthInstance, getDb, isFirebaseConfigured } from './firebase';
import { bootstrapFirstAdmin } from './adminBootstrap';

export type VerificationStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

/** Trusted profile document: profiles/{uid} (camelCase, per contract). */
export interface TrustedProfile {
  uid: string;
  fullName: string;
  email: string;
  role: Role;
  departmentId?: string;
  semesterNumber?: number;
  sectionId?: string;
  sectionName?: string;
  photoUrl?: string;
  verificationStatus?: VerificationStatus;
  createdAt?: string;
}

export type AuthMode = 'firebase' | 'local-demo';

interface AuthCtx {
  /** Legacy snake_case Profile, DERIVED from the trusted Firestore profile. */
  user: Profile | null;
  /** Trusted Firestore profile document (null until loaded / signed out). */
  profile: TrustedProfile | null;
  firebaseUser: FirebaseUser | null;
  loading: boolean;
  mode: AuthMode;
  cloudAvailable: boolean;
  login: {
    /** Legacy call used by app/login/page.tsx after a Firebase sign-in/sign-up. */
    (p: Profile): void;
    /** Email/password sign-in (preferred for new code). */
    (email: string, password: string): Promise<void>;
  };
  signUp: (
    email: string,
    password: string,
    fullName: string,
    opts?: { requestedRole?: Role },
  ) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  logout: () => void;
  updateProfile: (patch: Partial<Profile> & Partial<TrustedProfile>) => Promise<void>;
  refreshProfile: () => Promise<TrustedProfile | null>;
}

const Ctx = createContext<AuthCtx>({
  user: null,
  profile: null,
  firebaseUser: null,
  loading: true,
  mode: isFirebaseConfigured ? 'firebase' : 'local-demo',
  cloudAvailable: isFirebaseConfigured,
  login: (() => {}) as unknown as AuthCtx['login'],
  signUp: async () => {},
  signIn: async () => {},
  logout: () => {},
  updateProfile: async () => {},
  refreshProfile: async () => null,
});

/** Non-authoritative display cache ONLY. Never used for authorization. */
const DISPLAY_KEY = 'metamuse_display_v1';
interface DisplayCache { uid: string; fullName: string; email: string }

function readDisplayCache(): DisplayCache | null {
  try {
    const raw = localStorage.getItem(DISPLAY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DisplayCache;
    if (parsed && typeof parsed.uid === 'string') return parsed;
    return null;
  } catch {
    return null;
  }
}
function writeDisplayCache(p: { uid: string; fullName: string; email: string }): void {
  try {
    localStorage.setItem(DISPLAY_KEY, JSON.stringify({ uid: p.uid, fullName: p.fullName, email: p.email }));
  } catch { /* display cache is best-effort only */ }
}
function clearDisplayCache(): void {
  try { localStorage.removeItem(DISPLAY_KEY); } catch { /* ignore */ }
}

function toIso(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (value != null && typeof (value as { toDate?: unknown }).toDate === 'function') {
    try { return (value as { toDate: () => Date }).toDate().toISOString(); } catch { return undefined; }
  }
  return undefined;
}

/** Map the trusted Firestore profile to the legacy snake_case Profile shape. */
export function toLegacyProfile(p: TrustedProfile): Profile {
  return {
    id: p.uid,
    full_name: p.fullName,
    email: p.email,
    role: p.role,
    department_id: p.departmentId,
    semester_number: p.semesterNumber,
    section_name: p.sectionName,
  };
}

/** Least-privilege provisional identity, shown only until Firestore answers. */
function provisionalProfile(fbUser: FirebaseUser): Profile {
  const cached = readDisplayCache();
  const fullName =
    (cached && cached.uid === fbUser.uid ? cached.fullName : null) ||
    fbUser.displayName ||
    (fbUser.email ? fbUser.email.split('@')[0] : 'User');
  return { id: fbUser.uid, full_name: fullName, email: fbUser.email ?? '', role: 'student' };
}

async function fetchTrustedProfile(uid: string): Promise<TrustedProfile | null> {
  const db = getDb();
  if (!db) return null;
  const snap = await getDoc(doc(db, 'profiles', uid));
  if (!snap.exists()) return null;
  const d = snap.data();
  const role: Role = d.role === 'admin' || d.role === 'teacher' || d.role === 'student' ? d.role : 'student';
  const profile: TrustedProfile = {
    uid,
    fullName: typeof d.fullName === 'string' ? d.fullName : '',
    email: typeof d.email === 'string' ? d.email : '',
    role,
  };
  if (typeof d.departmentId === 'string') profile.departmentId = d.departmentId;
  if (typeof d.semesterNumber === 'number') profile.semesterNumber = d.semesterNumber;
  if (typeof d.sectionId === 'string') profile.sectionId = d.sectionId;
  if (typeof d.sectionName === 'string') profile.sectionName = d.sectionName;
  if (typeof d.photoUrl === 'string') profile.photoUrl = d.photoUrl;
  if (['pending', 'approved', 'rejected', 'suspended'].includes(d.verificationStatus)) {
    profile.verificationStatus = d.verificationStatus as VerificationStatus;
  }
  const createdAt = toIso(d.createdAt);
  if (createdAt) profile.createdAt = createdAt;
  return profile;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Profile | null>(null);
  const [profile, setProfile] = useState<TrustedProfile | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [loading, setLoading] = useState<boolean>(isFirebaseConfigured);
  const mode: AuthMode = isFirebaseConfigured ? 'firebase' : 'local-demo';
  const cloudAvailable = isFirebaseConfigured;
  // Guards the async profile load against a sign-out / user switch mid-flight.
  const loadToken = useRef(0);

  /** Apply a freshly fetched trusted profile (or clear it). */
  const applyProfile = (p: TrustedProfile | null, fbUser: FirebaseUser | null) => {
    setProfile(p);
    if (p) {
      setUser(toLegacyProfile(p));
      // Invalidate the display cache when Firestore disagrees with it.
      writeDisplayCache({ uid: p.uid, fullName: p.fullName, email: p.email });
    } else if (fbUser) {
      // Signed in, but no profile document yet (e.g. sign-up still creating
      // it): least-privilege provisional identity, never a stored role.
      setUser(provisionalProfile(fbUser));
    } else {
      setUser(null);
    }
  };

  /** Load the trusted profile fresh from Firestore for this Firebase user. */
  const loadProfileFor = async (fbUser: FirebaseUser): Promise<TrustedProfile | null> => {
    const token = ++loadToken.current;
    try {
      const p = await fetchTrustedProfile(fbUser.uid);
      if (token !== loadToken.current) return p; // superseded by a newer load
      applyProfile(p, fbUser);
      return p;
    } catch {
      if (token === loadToken.current) applyProfile(null, fbUser);
      return null;
    }
  };

  useEffect(() => {
    const auth = getAuthInstance();
    if (!auth) {
      // Local-demo mode only: no Firebase, no trusted identity.
      setLoading(false);
      return;
    }
    let unsubscribe: (() => void) | undefined;
    import('firebase/auth').then(({ onAuthStateChanged }) => {
      unsubscribe = onAuthStateChanged(auth, (fbUser) => {
        loadToken.current += 1;
        setFirebaseUser(fbUser);
        if (!fbUser) {
          setProfile(null);
          setUser(null);
          clearDisplayCache();
          setLoading(false);
          return;
        }
        // Provisional least-privilege identity immediately, so pages that
        // redirect on `user` do not bounce while Firestore loads.
        setUser(provisionalProfile(fbUser));
        void loadProfileFor(fbUser).then(async (p) => {
          if (!p) {
            // Self-heal: signed in but no profile doc (e.g. an interrupted
            // sign-up bootstrap) — create it once from the Auth user
            // instead of leaving a provisional identity whose placement
            // can never be saved.
            try {
              await ensureAndLoadProfile(fbUser, fbUser.displayName || fbUser.email || 'User');
            } catch { /* stays provisional; the profile page reports the failure */ }
          }
        }).finally(() => setLoading(false));
      });
    }).catch(() => setLoading(false));
    return () => { if (unsubscribe) unsubscribe(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Re-fetch the profile from Firestore (not cached) — call before privileged actions. */
  const refreshProfile = async (): Promise<TrustedProfile | null> => {
    const auth = getAuthInstance();
    const fbUser = auth?.currentUser ?? firebaseUser;
    if (!fbUser || !isFirebaseConfigured) return profile;
    setLoading(true);
    try {
      return await loadProfileFor(fbUser);
    } finally {
      setLoading(false);
    }
  };

  /** Ensure a profiles/{uid} document exists for a fresh sign-in/sign-up, then load it. */
  const ensureAndLoadProfile = async (
    fbUser: FirebaseUser,
    fullName: string,
    requestedRole?: Role,
  ): Promise<TrustedProfile | null> => {
    setLoading(true);
    try {
      // bootstrapFirstAdmin: allowlisted email -> admin, otherwise student;
      // teacher request -> teachers + teacher_verifications docs, 'pending'.
      // A requested 'admin' here is NEVER honoured without the allowlist.
      // Retry the bootstrap: live sign-ups showed it intermittently
      // failing on the first attempt (a fresh Firestore client still
      // establishing its connection), which left the user with a
      // provisional identity and no profile doc — and a placement that
      // could never be saved. The create is idempotent (an existing doc
      // is returned untouched), so retrying is safe.
      let lastErr: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await bootstrapFirstAdmin(
            { uid: fbUser.uid, email: fbUser.email },
            fullName || fbUser.email || 'User',
            { requestedRole },
          );
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          console.warn(`[auth] profile bootstrap attempt ${attempt + 1} failed`, err);
          if (attempt < 2) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        }
      }
      if (lastErr) {
        // Profile creation failed (e.g. rules rejected it): fall back to
        // loading whatever exists rather than trusting the caller's role.
        console.warn('[auth] profile bootstrap failed after retries, loading existing profile', lastErr);
      }
      return await loadProfileFor(fbUser);
    } finally {
      setLoading(false);
    }
  };

  const signInWithPassword = async (email: string, password: string): Promise<void> => {
    const auth = getAuthInstance();
    if (!auth) throw new Error('firebase-not-configured: sign-in needs Firebase');
    const { signInWithEmailAndPassword } = await import('firebase/auth');
    const cred = await signInWithEmailAndPassword(auth, email, password);
    setFirebaseUser(cred.user);
    setUser(provisionalProfile(cred.user));
    await loadProfileFor(cred.user);
  };

  const signUp: AuthCtx['signUp'] = async (email, password, fullName, opts) => {
    const auth = getAuthInstance();
    if (!auth) throw new Error('firebase-not-configured: sign-up needs Firebase');
    const { createUserWithEmailAndPassword } = await import('firebase/auth');
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    setFirebaseUser(cred.user);
    setUser(provisionalProfile(cred.user));
    await ensureAndLoadProfile(cred.user, fullName, opts?.requestedRole);
  };

  /**
   * Legacy login(profile) — kept for app/login/page.tsx, which signs in
   * with Firebase itself and then calls login(). The passed-in role is
   * treated as a *requested* role (sign-up intent) only and is NEVER
   * trusted: the profile is created/loaded from Firestore, and 'admin'
   * is granted only via the allowlist bootstrap.
   */
  const login = ((arg1: Profile | string, arg2?: string) => {
    if (typeof arg1 === 'string') {
      // login(email, password) overload.
      return signInWithPassword(arg1, arg2 ?? '');
    }
    const passed = arg1;
    if (!isFirebaseConfigured) {
      // Local-demo mode only: the demo profile is local-only by definition.
      const demo: Profile = { ...passed };
      setFirebaseUser(null);
      setProfile(null);
      setUser(demo);
      writeDisplayCache({ uid: demo.id, fullName: demo.full_name, email: demo.email });
      setLoading(false);
      return;
    }
    const auth = getAuthInstance();
    const fbUser = auth?.currentUser;
    if (!fbUser) {
      // No Firebase session behind this call: do not trust the passed
      // profile. The login page always signs in first, so this should not
      // happen in the normal flow.
      console.warn('[auth] login() called without a Firebase session; ignoring passed profile');
      return;
    }
    setFirebaseUser(fbUser);
    setUser(provisionalProfile(fbUser));
    void ensureAndLoadProfile(fbUser, passed.full_name || fbUser.email || 'User', passed.role);
  }) as AuthCtx['login'];

  const logout = () => {
    loadToken.current += 1;
    setUser(null);
    setProfile(null);
    setFirebaseUser(null);
    clearDisplayCache();
    setLoading(false);
    const auth = getAuthInstance();
    if (auth) {
      import('firebase/auth').then(({ signOut }) => signOut(auth).catch(() => {}));
    }
  };

  const updateProfile: AuthCtx['updateProfile'] = async (patch) => {
    if (!user) throw new Error('Not signed in.');
    // Strip anything that must never be set from the client like this.
    // Role / verificationStatus changes are admin-only (firestore.rules).
    const allowed: Partial<TrustedProfile> = {};
    const fullName = patch.fullName ?? patch.full_name;
    if (typeof fullName === 'string') allowed.fullName = fullName;
    const departmentId = patch.departmentId ?? patch.department_id;
    if (typeof departmentId === 'string') allowed.departmentId = departmentId;
    const semesterNumber = patch.semesterNumber ?? patch.semester_number;
    if (typeof semesterNumber === 'number') allowed.semesterNumber = semesterNumber;
    const sectionId = patch.sectionId;
    if (typeof sectionId === 'string') allowed.sectionId = sectionId;
    const sectionName = patch.sectionName ?? patch.section_name;
    if (typeof sectionName === 'string') allowed.sectionName = sectionName;
    if (typeof patch.photoUrl === 'string') allowed.photoUrl = patch.photoUrl;

    if (!isFirebaseConfigured) {
      // Local-demo: in-memory only.
      const next: Profile = { ...user, ...toLegacyProfile({ ...(profile ?? { uid: user.id, fullName: user.full_name, email: user.email, role: user.role }), ...allowed }) };
      setUser(next);
      if (profile) setProfile({ ...profile, ...allowed });
      writeDisplayCache({ uid: next.id, fullName: next.full_name, email: next.email });
      return;
    }
    const db = getDb();
    const fbUser = getAuthInstance()?.currentUser ?? firebaseUser;
    if (!db || !fbUser) throw new Error('Cloud data unavailable — please try again.');
    if (Object.keys(allowed).length === 0) return;
    // Optimistic local update, then the real write; on failure restore the
    // server truth AND reject, so callers never report a success that did
    // not happen (previously this was fire-and-forget: a failed write —
    // e.g. a missing profile doc — looked like a successful save).
    const next = { ...user, ...toLegacyProfile({ uid: fbUser.uid, fullName: allowed.fullName ?? user.full_name, email: user.email, role: user.role, ...allowed }) };
    setUser(next);
    try {
      await updateDoc(doc(db, 'profiles', fbUser.uid), { ...allowed });
      await refreshProfile();
    } catch (err) {
      console.warn('[auth] profile update rejected', err);
      await refreshProfile(); // restore the server truth on failure
      throw err;
    }
  };

  return (
    <Ctx.Provider
      value={{
        user,
        profile,
        firebaseUser,
        loading,
        mode,
        cloudAvailable,
        login,
        signUp,
        signIn: signInWithPassword,
        logout,
        updateProfile,
        refreshProfile,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useAuth() { return useContext(Ctx); }

/**
 * Local-demo login helper. LOCAL-ONLY: usable only when Firebase is NOT
 * configured (mode 'local-demo'). The returned profile must be labelled
 * "local demo" in the UI and is never a trusted identity — no Firestore
 * rules, roles, or server data will honour it.
 */
export function demoLogin(role: Role, name: string, email: string): Profile {
  return {
    id: `demo-${role}-${Date.now()}`,
    full_name: name || (role === 'admin' ? 'Administrator' : role === 'teacher' ? 'Teacher' : 'Student'),
    email,
    role,
  };
}
