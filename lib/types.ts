export type Role = 'admin' | 'teacher' | 'student';
export type DayName = 'Saturday'|'Sunday'|'Monday'|'Tuesday'|'Wednesday'|'Thursday'|'Friday';
export const DAYS: DayName[] = ['Saturday','Sunday','Monday','Tuesday','Wednesday','Thursday','Friday'];
export interface Department { id: string; name: string; code: string; }
export interface Semester { id: string; department_id: string; semester_number: number; }
export interface Section { id: string; semester_id: string; section_name: string; }
export interface Course { id: string; course_code: string; course_name: string; department_id: string; }
export interface Teacher { id: string; profile_id?: string; full_name: string; email?: string; department_id?: string; }
export interface Profile { id: string; full_name: string; email: string; role: Role; department_id?: string; semester_number?: number; section_name?: string; }
export interface Routine { id: string; title: string; uploaded_file?: string; uploaded_by?: string; status: 'published'|'draft'|'archived'; version: number; created_at: string; entry_count: number; }
export interface RoutineEntry {
  id: string; routine_id: string; department: string; department_id?: string;
  semester: number | string; semester_id?: string; section: string; section_id?: string;
  course_code: string; course_name: string; course_id?: string;
  teacher: string; teacher_id?: string; classroom: string;
  day: DayName | string; start_time: string; end_time: string;
}
export interface ParsedRow extends Omit<RoutineEntry,'id'|'routine_id'> { _row: number; _sheet: string; _errors: string[]; }
export type AppField = 'department'|'semester'|'section'|'course_code'|'course_name'|'teacher'|'classroom'|'day'|'start_time'|'end_time';
export const FIELD_LABELS: Record<AppField,string> = {
  department:'Department', semester:'Semester', section:'Section', course_code:'Course Code',
  course_name:'Course Name', teacher:'Teacher', classroom:'Classroom', day:'Day',
  start_time:'Start Time', end_time:'End Time',
};
export function uid(): string { return Math.random().toString(36).slice(2,9) + Date.now().toString(36); }
export function courseColor(code: string): string {
  const palette = [
    'bg-blue-50 border-blue-200 dark:bg-blue-950/50 dark:border-blue-800',
    'bg-emerald-50 border-emerald-200 dark:bg-emerald-950/50 dark:border-emerald-800',
    'bg-amber-50 border-amber-200 dark:bg-amber-950/50 dark:border-amber-800',
    'bg-violet-50 border-violet-200 dark:bg-violet-950/50 dark:border-violet-800',
    'bg-rose-50 border-rose-200 dark:bg-rose-950/50 dark:border-rose-800',
    'bg-cyan-50 border-cyan-200 dark:bg-cyan-950/50 dark:border-cyan-800',
    'bg-indigo-50 border-indigo-200 dark:bg-indigo-950/50 dark:border-indigo-800',
  ];
  let h = 0; for (const c of code) h = (h*31 + c.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}
export function timeToMinutes(t: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(t||''); if(!m) return -1;
  return parseInt(m[1],10)*60 + parseInt(m[2],10);
}
export function todayDayName(): DayName {
  const d = new Date().getDay(); // 0 Sun .. 6 Sat
  return (['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][d]) as DayName;
}
