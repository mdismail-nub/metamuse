export type Role = 'admin' | 'teacher' | 'student';
export type DayName = 'Saturday'|'Sunday'|'Monday'|'Tuesday'|'Wednesday'|'Thursday'|'Friday';
export const DAYS: DayName[] = ['Saturday','Sunday','Monday','Tuesday','Wednesday','Thursday','Friday'];
export interface Department { id: string; name: string; code: string; }
export interface Semester { id: string; department_id: string; semester_number: number; }
export interface Section { id: string; semester_id: string; section_name: string; }
export interface Course { id: string; course_code: string; course_name: string; department_id: string; }
export interface Teacher { id: string; profile_id?: string; full_name: string; email?: string; department_id?: string; }
export interface Profile { id: string; full_name: string; email: string; role: Role; department_id?: string; semester_number?: number; section_name?: string; }
export interface Routine {
  id: string; title: string; uploaded_file?: string; uploaded_by?: string;
  status: 'published'|'draft'|'archived'; version: number; created_at: string; entry_count: number;
  /** Normalized `dept|sem|section` key. Exactly one published routine per scope. */
  scopeKey?: string;
  /** UID (or email in local-demo mode) of the publisher. */
  publishedBy?: string;
  publishedAt?: string;
  /** Worksheet names the rows came from. */
  sheetNames?: string[];
}
export interface RoutineEntry {
  id: string; routine_id: string; department: string; department_id?: string;
  semester: number | string; semester_id?: string; section: string; section_id?: string;
  course_code: string; course_name: string; course_id?: string;
  teacher: string; teacher_id?: string; classroom: string;
  day: DayName | string; start_time: string; end_time: string;
  /** Worksheet the row was parsed from (when known). */
  worksheet?: string;
  /** 1-based source row number in that worksheet (when known). */
  sourceRow?: number;
  /** Room id when the classroom resolves to a managed room. */
  roomId?: string;
}

/** A managed physical room / lab (collection `rooms`). */
export interface Room {
  id: string; name: string; building: string;
  type: 'classroom' | 'lab' | 'auditorium' | 'other';
  capacity: number; active: boolean; listed: boolean;
}

export type VerificationStatus = 'pending' | 'approved' | 'rejected' | 'suspended';
export type VerificationDecision = 'approved' | 'rejected' | 'suspended';

/** A teacher's verified profile (collection `teachers`). Distinct from the
 *  legacy `Teacher` taxonomy record (a bare name from an Excel upload). */
export interface TeacherProfile {
  id: string; userId?: string; fullName: string; department: string;
  designation: string; email: string; phone?: string; office: string;
  officeHours: string; coursesTaught: string[];
  verificationStatus: VerificationStatus;
  verifiedAt?: string; verifiedBy?: string;
  active: boolean; notes?: string;
}

export type LostFoundType = 'lost' | 'found';
export type LostFoundStatus = 'open' | 'resolved' | 'removed';
export interface LostFoundPost {
  id: string; type: LostFoundType; title: string; description: string;
  category: string; dateTime: string; location: string;
  photoUrl?: string; photoName?: string;
  status: LostFoundStatus; ownerUid: string; ownerName?: string;
  createdAt: string; reportCount?: number;
}

export interface Settings {
  weekStart: DayName; campusTimezone: string;
  operatingHours: { start: string; end: string };
  holidays: string[]; // ISO dates YYYY-MM-DD
  teacherContactVisibility: 'public' | 'students' | 'hidden';
}

/** One audit-log entry (collection `audit_log`). */
export interface AuditEntry {
  id: string; actorUid: string; action: string;
  targetType: string; targetId: string;
  reason?: string; details?: Record<string, unknown>;
  createdAt: string;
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

/** Trim, lowercase, and collapse runs of whitespace to a single space. */
export function normalizeKey(s: string): string {
  return String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Scope key for one department/semester/section: `dept|sem|section`, with
 * each part normalized. Exactly one routine may be `published` per scope.
 * Empty parts are kept empty (e.g. `cse|3|`), so callers can detect them.
 */
export function scopeKeyFor(department: string, semester: string | number, section: string): string {
  return [normalizeKey(department), normalizeKey(String(semester ?? '')), normalizeKey(section)].join('|');
}
