import { ReactNode, ButtonHTMLAttributes, InputHTMLAttributes, SelectHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-xl border border-slate-200 bg-white shadow-soft dark:border-slate-800 dark:bg-slate-900', className)}>{children}</div>;
}
export function Button({ className, variant='primary', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary'|'outline'|'ghost'|'danger' }) {
  const v = variant==='primary' ? 'bg-blue-600 text-white hover:bg-blue-700' : variant==='outline' ? 'border border-slate-300 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800' : variant==='danger' ? 'bg-red-600 text-white hover:bg-red-700' : 'hover:bg-slate-100 dark:hover:bg-slate-800';
  return <button {...p} className={cn('inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition disabled:opacity-50', v, className)} />;
}
export function Input(p: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cn('w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 dark:border-slate-700 dark:bg-slate-900 dark:focus:ring-blue-900', p.className)} />;
}
export function Select(p: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={cn('w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900', p.className)} />;
}
export function Label({ children }: { children: ReactNode }) { return <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">{children}</label>; }
export function Badge({ children, tone='slate' }: { children: ReactNode; tone?: 'slate'|'green'|'red'|'amber'|'blue' }) {
  const tones: Record<string,string> = { slate:'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200', green:'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200', red:'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200', amber:'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200', blue:'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200' };
  return <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium', tones[tone])}>{children}</span>;
}
export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body: string; action?: ReactNode }) {
  return <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 px-6 py-12 text-center dark:border-slate-700">
    {icon}<h3 className="mt-3 text-base font-semibold">{title}</h3><p className="mt-1 max-w-md text-sm text-slate-500">{body}</p>{action && <div className="mt-4">{action}</div>}
  </div>;
}
export function Skeleton({ className }: { className?: string }) { return <div className={cn('animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800', className)} />; }
export function StatCard({ label, value, sub, icon }: { label: string; value: string|number; sub?: string; icon?: ReactNode }) {
  return <Card className="p-5"><div className="flex items-start justify-between"><div><p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-3xl font-bold">{value}</p>{sub && <p className="mt-1 text-xs text-slate-500">{sub}</p>}</div>{icon}</div></Card>;
}
