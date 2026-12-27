import { chooseCounsellor, type Candidate } from '../../shared/allocation.ts';
import { ACCEPT_MINUTES, COURSES, WAIT_TARGET_MINUTES, type Language } from '../../shared/domain.ts';
import { MINUTE, addWorkingTime } from '../../shared/time.ts';
import { SYSTEM, type Ctx, type Job } from '../context.ts';
import { newId } from '../kit/crypto.ts';
import { OPEN, addEvent, studentById, touchStudent, type StudentRow } from './students.ts';

interface StaffLoad {
  id: string;
  name: string;
  languages: string;
  capacity: number;
  on_shift: number;
  away_until: number | null;
  last_assigned_at: number;
  in_use: number;
}

export function teamLoads(ctx: Ctx, teamId: string): StaffLoad[] {
  return ctx.db.all<StaffLoad>(
    `SELECT p.id, p.name, p.languages, p.capacity, p.on_shift, p.away_until, p.last_assigned_at,
       (SELECT COUNT(*) FROM students s WHERE s.owner_id = p.id AND s.${OPEN} AND s.merged_into IS NULL) AS in_use
     FROM staff p WHERE p.team_id = ? AND p.role = 'counsellor' AND p.status = 'active' ORDER BY p.name`, teamId);
}
const available = (row: StaffLoad, now: number) => row.on_shift === 1 && (row.away_until === null || row.away_until <= now);

/** Courses after graduation and after 12th are handled by different teams. */
export function teamForCourse(ctx: Ctx, course: string): string {
  const level = COURSES[course as keyof typeof COURSES]?.level;
  const team = level ? ctx.db.one<{ id: string }>('SELECT id FROM teams WHERE level = ?', level) : null;
  if (team) return team.id;
  // "Not sure yet" goes to whichever team has more room.
  return ctx.db.one<{ id: string }>(
    `SELECT t.id FROM teams t ORDER BY (SELECT COUNT(*) FROM students s WHERE s.team_id = t.id AND s.${OPEN} AND s.merged_into IS NULL) * 1.0 /
       MAX(1, (SELECT SUM(capacity) FROM staff p WHERE p.team_id = t.id AND p.role = 'counsellor' AND p.on_shift = 1)) LIMIT 1`)!.id;
}

export interface Preference {
  prefer?: string | null;
  preferWhy?: string;
}
export function choose(ctx: Ctx, student: StudentRow, options: Preference = {}) {
  const now = ctx.now();
  const offered = new Set(ctx.db.all<{ staff_id: string }>(`SELECT staff_id FROM offers WHERE student_id = ? AND state = 'expired' AND staff_id IS NOT NULL`, student.id).map((o) => o.staff_id));
  const candidates: Candidate[] = teamLoads(ctx, student.team_id).map((r) => ({
    id: r.id, name: r.name, languages: JSON.parse(r.languages) as Language[], capacity: r.capacity,
    // The student being placed must not count against the person holding them.
    inUse: r.in_use - (student.owner_id === r.id ? 1 : 0), onShift: available(r, now), lastAssignedAt: r.last_assigned_at,
  }));
  const preferred = options.prefer ? candidates.find((c) => c.id === options.prefer && c.onShift && c.languages.includes(student.language) && c.inUse < c.capacity && !offered.has(c.id)) : undefined;
  const choice = offered.size >= 2 ? { pick: null, summary: 'Offered to two people and not accepted in time', considered: [] } : chooseCounsellor(candidates, student.language, offered);
  return { pick: preferred ?? choice.pick, summary: preferred ? (options.preferWhy ?? 'Already helps this student') : choice.summary, considered: preferred ? [] : choice.considered };
}

/**
 * Offers the student to one counsellor. The place is taken in the same
 * transaction, so two enquiries at the same moment can't fill one last place.
 */
export function allocate(ctx: Ctx, studentId: string, options: Preference = {}): void {
  const student = studentById(ctx, studentId)!;
  const now = ctx.now();
  const { pick, summary, considered } = choose(ctx, student, options);

  ctx.unschedule('offer_expiry', studentId);
  if (!pick) {
    ctx.db.run('UPDATE students SET owner_id = NULL, accepted_at = NULL, queue_reason = ?, version = version + 1 WHERE id = ?', summary, studentId);
    ctx.db.insert('offers', { id: newId('of'), student_id: studentId, staff_id: null, state: 'queued', summary, detail: JSON.stringify(considered), created_at: now, expires_at: addWorkingTime(now, WAIT_TARGET_MINUTES * MINUTE) });
    addEvent(ctx, studentId, { kind: 'assign', actor: SYSTEM, data: { to: null, summary } });
  } else {
    const expires = addWorkingTime(now, ACCEPT_MINUTES * MINUTE);
    ctx.db.run('UPDATE students SET owner_id = ?, accepted_at = NULL, queue_reason = NULL, version = version + 1 WHERE id = ?', pick.id, studentId);
    ctx.db.run('UPDATE staff SET last_assigned_at = ? WHERE id = ?', now, pick.id);
    ctx.db.insert('offers', { id: newId('of'), student_id: studentId, staff_id: pick.id, state: 'offered', summary, detail: JSON.stringify(considered), created_at: now, expires_at: expires });
    ctx.schedule('offer_expiry', studentId, expires);
    addEvent(ctx, studentId, { kind: 'assign', actor: SYSTEM, data: { to: pick.id, toName: pick.name, summary } });
  }
  ctx.audit(SYSTEM, 'student.allocate', 'done', { target: studentId, detail: { to: pick?.id ?? null, summary } });
  touchStudent(ctx, { ...student, owner_id: pick?.id ?? null });
  if (student.owner_id && student.owner_id !== pick?.id) ctx.touch(`today:${student.owner_id}`);
}

/** A fresh search, for a new team or a returning student. Offers that ran out earlier no longer rule anyone out. */
export function allocateAfresh(ctx: Ctx, studentId: string): void {
  ctx.db.run(`UPDATE offers SET state = 'released', decided_at = IFNULL(decided_at, ?) WHERE student_id = ? AND state IN ('offered','queued','expired')`, ctx.now(), studentId);
  allocate(ctx, studentId);
}

/** A place opened up: someone came on shift, or a student moved on. The longest wait goes first. */
export function serveQueue(ctx: Ctx, teamId: string): void {
  const queue = ctx.db.all<StudentRow>(`SELECT * FROM students WHERE team_id = ? AND owner_id IS NULL AND ${OPEN} AND merged_into IS NULL ORDER BY IFNULL(waiting_since, created_at)`, teamId);
  for (const s of queue) if (choose(ctx, s).pick) allocate(ctx, s.id);
}

/** Runs when nobody accepted in time. A late "accept" can no longer win, because the offer is closed here. */
export function onOfferExpiry(ctx: Ctx, job: Job): void {
  const changed = ctx.db.run(`UPDATE offers SET state = 'expired', decided_at = ? WHERE student_id = ? AND state = 'offered'`, ctx.now(), job.ref);
  if (changed) allocate(ctx, job.ref);
}

export function acceptOffer(ctx: Ctx, studentId: string, staffId: string): boolean {
  const now = ctx.now();
  const won = ctx.db.run(`UPDATE offers SET state = 'accepted', decided_at = ? WHERE student_id = ? AND staff_id = ? AND state = 'offered'`, now, studentId, staffId);
  if (!won) return false;
  ctx.db.run('UPDATE students SET accepted_at = ?, version = version + 1 WHERE id = ?', now, studentId);
  ctx.unschedule('offer_expiry', studentId);
  return true;
}
