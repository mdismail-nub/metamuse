'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CalendarDays, GraduationCap, LayoutDashboard, LogOut, Menu, Moon, Settings, Sun, Upload, Users, BookOpen, Building2, DoorOpen, PackageSearch, X } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { getDataMode, isCloudUnavailable, lastCloudError, onCloudError } from '@/lib/store';
import { cn } from '@/lib/utils';

const NAV = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard, roles: ['admin','teacher','student'] },
  { href: '/student/routine', label: 'My Routine', icon: CalendarDays, roles: ['student','admin'] },
  { href: '/student/routine', label: 'Weekly Schedule', icon: BookOpen, roles: ['teacher'] },
  { href: '/teacher', label: 'My Classes', icon: BookOpen, roles: ['teacher'] },
  { href: '/teachers', label: 'Teachers', icon: Users, roles: ['student'] },
  { href: '/student/free-rooms', label: 'Free Rooms', icon: DoorOpen, roles: ['student'] },
  { href: '/lost-found', label: 'Lost & Found', icon: PackageSearch, roles: ['admin','teacher','student'] },
  { href: '/admin/departments', label: 'Departments', icon: Building2, roles: ['admin'] },
  { href: '/admin/teachers', label: 'Teachers', icon: Users, roles: ['admin'] },
  { href: '/admin/rooms', label: 'Rooms', icon: DoorOpen, roles: ['admin'] },
  { href: '/admin/routines', label: 'Routine Management', icon: CalendarDays, roles: ['admin'] },
  { href: '/admin/upload', label: 'Excel Upload', icon: Upload, roles: ['admin'] },
  { href: '/admin/users', label: 'User Management', icon: Users, roles: ['admin'] },
  { href: '/admin/settings', label: 'Settings', icon: Settings, roles: ['admin','teacher','student'] },
] as const;

const PUBLIC_NAV = [
  { href: '/student/routine', label: 'My Routine', icon: CalendarDays },
  { href: '/teachers', label: 'Teachers', icon: Users },
  { href: '/lost-found', label: 'Lost & Found', icon: PackageSearch },
  { href: '/login', label: 'Sign in', icon: LogOut },
] as const;

export function Shell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname(); const router = useRouter();
  const [dark, setDark] = useState(false); const [open, setOpen] = useState(false);
  // Cloud-error state: updated via the store's listener so the banner
  // appears as soon as any cloud operation fails (and clears on recovery).
  const [cloudError, setCloudError] = useState<string | null>(() => lastCloudError);
  const dataMode = getDataMode();
  useEffect(() => { setDark(document.documentElement.classList.contains('dark')); }, []);
  useEffect(() => onCloudError(setCloudError), []);
  const cloudUnavailable = isCloudUnavailable() || cloudError !== null;
  const toggleDark = () => { const next = !dark; setDark(next); document.documentElement.classList.toggle('dark', next); localStorage.setItem('metamuse-theme', next?'dark':'light'); };
  // While Firebase is still resolving the session, show skeleton nav —
  // never the signed-out public nav, which flashed on every reload
  // before auth resolved and then snapped to the signed-in view.
  const items = loading
    ? []
    : user
      ? NAV.filter(n => (n.roles as readonly string[]).includes(user.role))
      : PUBLIC_NAV;
  const sidebar = (
    <div className="flex h-full flex-col">
      <Link href="/" className="flex items-center gap-2 px-5 py-5">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white"><GraduationCap className="h-5 w-5" /></span>
        <span className="text-lg font-bold">MetaMuse</span>
      </Link>
      <nav className="flex-1 space-y-1 px-3">
        {loading ? (
          <div className="space-y-2" aria-busy="true">
            <div className="h-9 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
            <div className="h-9 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
            <div className="h-9 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
          </div>
        ) : items.map(n => (
          <Link key={n.href+n.label} href={n.href} onClick={()=>setOpen(false)}
            className={cn('flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition', pathname===n.href ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800')}>
            <n.icon className="h-4 w-4" />{n.label}
          </Link>
        ))}
      </nav>
      <div className="border-t border-slate-200 p-4 dark:border-slate-800">
        {loading ? (
          <div className="space-y-2" aria-busy="true">
            <div className="h-4 w-32 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
            <div className="h-3 w-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
          </div>
        ) : user ? (<>
          <p className="truncate text-sm font-medium">{user.full_name}</p>
          <p className="truncate text-xs text-slate-500">{user.email} · {user.role}</p>
          <button onClick={()=>{logout(); router.push('/login');}} className="mt-3 flex items-center gap-2 text-sm text-red-600 hover:underline"><LogOut className="h-4 w-4" />Sign out</button>
        </>) : (
          <Link href="/login" className="flex items-center gap-2 text-sm font-medium text-blue-600 hover:underline">Sign in to your account →</Link>
        )}
      </div>
    </div>
  );
  return <div className="flex min-h-screen">
    <aside className="no-print hidden w-64 shrink-0 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:block">{sidebar}</aside>
    {open && <div className="fixed inset-0 z-50 lg:hidden"><div className="absolute inset-0 bg-black/40" onClick={()=>setOpen(false)} /><aside className="absolute left-0 top-0 h-full w-64 bg-white dark:bg-slate-900">{sidebar}<button className="absolute right-3 top-5" onClick={()=>setOpen(false)}><X /></button></aside></div>}
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="no-print sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
        <button className="lg:hidden" onClick={()=>setOpen(true)} aria-label="Open menu"><Menu /></button>
        {loading ? <span className="h-4 w-16 animate-pulse rounded bg-slate-200 dark:bg-slate-800" aria-busy="true" />
        : user ? <Link href="/profile" className="text-sm font-medium hover:underline">Profile</Link> : <Link href="/login" className="text-sm font-medium hover:underline">Sign in</Link>}
        <button onClick={toggleDark} aria-label="Toggle theme" className="rounded-lg border border-slate-200 p-2 dark:border-slate-700">{dark?<Sun className="h-4 w-4"/>:<Moon className="h-4 w-4"/>}</button>
      </header>
      <main className="flex-1 p-4 sm:p-6 lg:p-8">
        {dataMode === 'local-demo' && (
          <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-200" role="status">
            Local demo mode — data stays in this browser
          </div>
        )}
        {dataMode !== 'local-demo' && cloudUnavailable && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200" role="alert">
            Cloud data unavailable — changes are not saved{cloudError ? `: ${cloudError}` : ''}
          </div>
        )}
        {children}
      </main>
    </div>
  </div>;
}
export function RequireAuth({ children, roles }: { children: React.ReactNode; roles?: string[] }) {
  const { user, loading } = useAuth(); const router = useRouter();
  // Wait for Firebase to actually resolve the session (loading) — never a
  // fixed timer. The old 100 ms timer fired before session restore +
  // profile load finished on cold navigation, bouncing signed-in users
  // to /login even though their session was valid.
  useEffect(() => { if (!loading && !user) router.replace('/login'); }, [loading, user, router]);
  // Gate ONLY on "no user yet": once a user exists, keep the children
  // mounted even when loading flips true again (e.g. refreshProfile()
  // during a profile save). Unmounting here used to wipe the page's local
  // state — including a just-set "Profile saved." message.
  if (!user) return <div className="space-y-3"><div className="h-8 w-48 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /><div className="h-40 animate-pulse rounded bg-slate-200 dark:bg-slate-800" /></div>;
  if (roles && !roles.includes(user.role)) return <div className="rounded-xl border p-8 text-center"><h2 className="font-semibold">Access restricted</h2><p className="mt-1 text-sm text-slate-500">This page is for {roles.join(' / ')} accounts. You are signed in as {user.role}.</p></div>;
  return <>{children}</>;
}
