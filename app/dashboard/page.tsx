'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
export default function DashboardRedirect() {
  const { user } = useAuth(); const router = useRouter();
  useEffect(() => {
    if (!user) { router.replace('/login'); return; }
    router.replace(user.role==='admin' ? '/admin' : user.role==='teacher' ? '/teacher' : '/student');
  }, [user, router]);
  return <div className="p-8 text-sm text-slate-500">Redirecting to your dashboard…</div>;
}
