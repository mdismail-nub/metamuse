'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { GraduationCap } from 'lucide-react';
import { useAuth, demoLogin } from '@/lib/auth';
import { isFirebaseConfigured, getAuthInstance } from '@/lib/firebase';
import { Button, Card, Input, Label } from '@/components/ui';
import { Role } from '@/lib/types';
import { cn } from '@/lib/utils';

function friendlyAuthError(code: string): string {
  switch (code) {
    case 'auth/invalid-email': return 'That email address looks invalid.';
    case 'auth/user-not-found': return 'No account found for this email. Try creating an account instead.';
    case 'auth/wrong-password': return 'Wrong password — please try again.';
    case 'auth/invalid-credential': return 'Email or password is incorrect.';
    case 'auth/email-already-in-use': return 'An account with this email already exists — sign in instead.';
    case 'auth/weak-password': return 'Password should be at least 6 characters.';
    case 'auth/too-many-requests': return 'Too many attempts — please wait a moment and try again.';
    case 'auth/network-request-failed': return 'Network error — check your connection and try again.';
    default: return 'Sign-in failed. Please try again.';
  }
}

export default function Login() {
  const { login } = useAuth(); const router = useRouter();
  const [role, setRole] = useState<Role>('student');
  const [name, setName] = useState(''); const [email, setEmail] = useState('');
  const [password, setPassword] = useState(''); const [msg, setMsg] = useState('');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.includes('@')) { setMsg('Enter a valid email address.'); return; }
    if (isFirebaseConfigured) {
      if (password.length < 6) { setMsg('Password should be at least 6 characters.'); return; }
      setBusy(true); setMsg('');
      try {
        const { signInWithEmailAndPassword, createUserWithEmailAndPassword } = await import('firebase/auth');
        const auth = getAuthInstance()!;
        const cred = mode === 'signup'
          ? await createUserWithEmailAndPassword(auth, email, password)
          : await signInWithEmailAndPassword(auth, email, password);
        login({ id: cred.user.uid, full_name: name || cred.user.email || 'User', email, role });
        router.push('/dashboard');
      } catch (err: any) {
        setMsg(friendlyAuthError(err?.code || ''));
      } finally { setBusy(false); }
      return;
    }
    login(demoLogin(role, name, email));
    router.push('/dashboard');
  };
  return <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 dark:bg-slate-950">
    <Card className="w-full max-w-md p-8">
      <Link href="/" className="flex items-center gap-2 text-lg font-bold"><span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white"><GraduationCap className="h-5 w-5" /></span>MetaMuse</Link>
      <h1 className="mt-6 text-2xl font-bold">{isFirebaseConfigured && mode === 'signup' ? 'Create account' : 'Sign in'}</h1>
      <p className="mt-1 text-sm text-slate-500">{isFirebaseConfigured ? 'Firebase Auth is configured — sign in with your account.' : 'Demo sign-in (local). Configure Firebase in .env.local to enable real authentication.'}</p>
      <div className="mt-5 grid grid-cols-3 gap-2">
        {(['admin','teacher','student'] as Role[]).map(r => (
          <button key={r} type="button" onClick={()=>setRole(r)} className={cn('rounded-lg border px-3 py-2 text-sm font-medium capitalize', role===r ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950' : 'border-slate-300 dark:border-slate-700')}>{r}</button>
        ))}
      </div>
      <form onSubmit={submit} className="mt-5 space-y-4">
        <div><Label>Full name</Label><Input value={name} onChange={e=>setName(e.target.value)} placeholder="Your name" required={mode==='signup'} /></div>
        <div><Label>Email</Label><Input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@university.edu" required /></div>
        {isFirebaseConfigured && <div><Label>Password</Label><Input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="••••••••" required /></div>}
        {msg && <p className="text-sm text-red-600">{msg}</p>}
        <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Please wait…' : isFirebaseConfigured && mode === 'signup' ? `Create account as ${role}` : `Sign in as ${role}`}</Button>
      </form>
      {isFirebaseConfigured && <p className="mt-4 text-center text-sm text-slate-500">
        {mode === 'signin' ? <>No account yet? <button type="button" className="text-blue-600 underline" onClick={()=>{setMode('signup'); setMsg('');}}>Create one</button></> : <>Already have an account? <button type="button" className="text-blue-600 underline" onClick={()=>{setMode('signin'); setMsg('');}}>Sign in</button></>}
      </p>}
      <p className="mt-4 text-center text-xs text-slate-500">New here? <Link href="/" className="underline">Explore the routine first</Link> — no account needed to browse published routines.</p>
    </Card>
  </div>;
}
