import { WAIT_TARGET_MINUTES, type Language } from '../../shared/domain.ts';
import { DAY, HOUR, MINUTE, workingTimeBetween } from '../../shared/time.ts';
import type { Ctx, StaffActor } from '../context.ts';
import { badRequest, conflict } from '../kit/refusal.ts';
import { allocateAfresh, choose, serveQueue, teamLoads } from './allocate.ts';
import { logList, restAfter, reviewsFor } from './record.ts';
import { OPEN, addEvent, firstName, patchEvent, touchStudent, type StudentRow } from './students.ts';

interface FloorRow extends StudentRow {
  step_due: number | null;
  step_missed: number | null;
}
export type Trouble = 'unassigned' | 'left' | 'waiting' | 'overdue' | 'missed' | 'held';

/** The team lead's question is "who is stuck, and who can take them?" */
export function teamFloor(ctx: Ctx, actor: StaffActor) {
  const now = ctx.now();
  const before = ctx.db.rowsRead;
  const teamId = actor.teamId!;
  const rows = ctx.db.all<FloorRow>(
    `SELECT s.*, n.due_at AS step_due, n.missed AS step_missed FROM students s
     LEFT JOIN next_steps n ON n.student_id = s.id AND n.state = 'open' WHERE s.team_id = ? AND s.${OPEN} AND s.merged_into IS NULL`, teamId);
  const staff = new Map(ctx.db.all<{ id: string; name: string; status: string }>('SELECT id, name, status FROM staff').map((p) => [p.id, p]));
  const held = new Set(ctx.db.all<{ student_id: string }>(`SELECT DISTINCT student_id FROM actions WHERE state = 'held'`).map((r) => r.student_id));
  const stuck = rows
    .map((s) => {
      const wait = s.waiting_since ? workingTimeBetween(s.waiting_since, now) : 0;
      const trouble: Trouble | null = !s.owner_id
        ? 'unassigned'
        : staff.get(s.owner_id)?.status !== 'active'
          ? 'left'
          : wait > WAIT_TARGET_MINUTES * MINUTE
            ? 'waiting'
            : (s.step_missed ?? 0) >= 3
              ? 'missed'
              : s.step_due !== null && now - s.step_due > HOUR
                ? 'overdue'
                : held.has(s.id)
                  ? 'held'
                  : null;
      return { id: s.id, name: s.name, course: s.course, language: s.language as Language, stage: s.stage, ownerId: s.owner_id, owner: staff.get(s.owner_id ?? '')?.name ?? null, trouble, why: s.queue_reason, wait, due: s.step_due, missed: s.step_missed ?? 0, version: s.version, since: s.waiting_since ?? s.created_at };
    })
    .filter((s) => s.trouble);
  const order: Trouble[] = ['unassigned', 'left', 'waiting', 'missed', 'overdue', 'held'];
  stuck.sort((a, b) => order.indexOf(a.trouble!) - order.indexOf(b.trouble!) || b.wait - a.wait || a.since - b.since);

  const people = ctx.db.all<{ id: string; name: string; languages: string; capacity: number; on_shift: number; away_until: number | null }>(
    `SELECT id, name, languages, capacity, on_shift, away_until FROM staff WHERE team_id = ? AND role = 'counsellor' AND status = 'active' ORDER BY name`, teamId).map((p) => {
    const mine = rows.filter((r) => r.owner_id === p.id);
    return {
      id: p.id, name: p.name, languages: JSON.parse(p.languages) as Language[], capacity: p.capacity, inUse: mine.length,
      onShift: p.on_shift === 1, awayUntil: p.away_until && p.away_until > now ? p.away_until : null,
      waiting: mine.filter((r) => r.waiting_since).length, overdue: mine.filter((r) => r.step_due !== null && r.step_due < now).length,
    };
  });
  logList(ctx, actor, 'team', stuck.map((s) => s.id));
  return { now, team: ctx.db.one<{ name: string }>('SELECT name FROM teams WHERE id = ?', teamId)?.name ?? '', stuck, people, reviews: reviewsFor(ctx, actor), open: rows.length, rest: restAfter(ctx.db.rowsRead - before) };
}

/** The last week of new enquiries: where each came from, who was asked, why, and how fast somebody answered. */
export function newEnquiries(ctx: Ctx, actor: StaffActor) {
  const now = ctx.now();
  const rows = ctx.db.all<StudentRow & { owner: string | null; offer: string | null; summary: string | null; expires_at: number | null; decided_at: number | null; offered_at: number | null; tries: number }>(
    `SELECT s.*, p.name AS owner, o.state AS offer, o.summary, o.expires_at, o.decided_at, o.created_at AS offered_at, (SELECT COUNT(*) FROM offers x WHERE x.student_id = s.id AND x.state = 'expired') AS tries
     FROM students s LEFT JOIN staff p ON p.id = s.owner_id LEFT JOIN offers o ON o.id = (SELECT id FROM offers x WHERE x.student_id = s.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1)
     WHERE s.created_at > ? AND s.team_id = ? AND s.merged_into IS NULL ORDER BY s.created_at DESC LIMIT 60`, now - 7 * DAY, actor.teamId);
  logList(ctx, actor, 'enquiries', rows.map((s) => s.id));
  return {
    now, team: ctx.db.one<{ name: string }>('SELECT name FROM teams WHERE id = ?', actor.teamId)?.name ?? '',
    enquiries: rows.map((s) => ({
      id: s.id, name: s.name, course: s.course, language: s.language, source: s.source, at: s.created_at, owner: s.owner, why: s.owner_id ? s.summary : (s.queue_reason ?? s.summary),
      state: !s.owner_id ? 'nobody' : s.accepted_at ? 'accepted' : 'offered', until: s.offer === 'offered' ? s.expires_at : null, tries: s.tries,
      accepted: s.offer === 'accepted' && s.decided_at && s.offered_at ? s.decided_at - s.offered_at : null, reply: s.first_reply_at ? workingTimeBetween(s.created_at, s.first_reply_at) : null, open: s.stage !== 'closed',
    })),
  };
}

/**
 * One transaction moves the student, the next step and any scheduled messages.
 * The previous person's very next request fails, even if their screen has not
 * heard about it yet.
 */
export function reassign(ctx: Ctx, actor: StaffActor, student: StudentRow, toId: string, note: string, version: number): void {
  if (student.version !== version) throw conflict('This student changed a moment ago. Check the latest details, then try again.', 'changed');
  if (student.stage === 'closed') throw conflict('This student is closed.', 'closed');
  const to = ctx.db.one<{ id: string; name: string; role: string; team_id: string; status: string; capacity: number; on_shift: number; away_until: number | null }>('SELECT * FROM staff WHERE id = ?', toId);
  const taking = to?.id === actor.id;
  if (!to || to.team_id !== student.team_id || to.status !== 'active' || (to.role !== 'counsellor' && !taking)) throw badRequest('Choose someone in your team.', 'person');
  if (student.owner_id === to.id) throw conflict(`${to.name} already has this student.`, 'already_done');
  if (!taking) {
    if (!to.on_shift || (to.away_until ?? 0) > ctx.now()) throw badRequest(`${to.name} is not on shift.`, 'off_shift');
    const load = teamLoads(ctx, student.team_id).find((p) => p.id === to.id);
    if (load && load.in_use >= load.capacity) throw badRequest(`${to.name} has no places left.`, 'full');
  }
  const now = ctx.now();
  const from = student.owner_id ? ctx.db.one<{ id: string; name: string }>('SELECT id, name FROM staff WHERE id = ?', student.owner_id) : null;
  ctx.db.run(`UPDATE offers SET state = 'released', decided_at = ? WHERE student_id = ? AND state IN ('offered','queued')`, now, student.id);
  ctx.unschedule('offer_expiry', student.id);
  ctx.db.run('UPDATE students SET owner_id = ?, accepted_at = ?, cover_id = NULL, cover_until = NULL, queue_reason = NULL, version = version + 1 WHERE id = ?', to.id, now, student.id);
  ctx.db.run('UPDATE staff SET last_assigned_at = ? WHERE id = ?', now, to.id);
  ctx.db.run(`UPDATE next_steps SET owner_id = ? WHERE student_id = ? AND state = 'open'`, to.id, student.id);
  const held = holdMessages(ctx, student.id);
  addEvent(ctx, student.id, { kind: 'assign', actor, body: note, data: { from: from?.id ?? null, fromName: from?.name ?? null, to: to.id, toName: to.name, held } });
  ctx.audit(actor, taking ? 'student.takeover' : 'student.reassign', 'done', { target: student.id, detail: { from: from?.id ?? null, to: to.id, messagesHeld: held } });
  touchStudent(ctx, { ...student, owner_id: to.id });
  if (from) ctx.touch(`today:${from.id}`);
  serveQueue(ctx, student.team_id);
}

/** Somebody left. Each student goes to a colleague who speaks the language and has room, and the timeline says why. */
export function shareOut(ctx: Ctx, actor: StaffActor, fromId: string): { moved: number; left: number } {
  const from = ctx.db.one<{ name: string; status: string }>(`SELECT name, status FROM staff WHERE id = ? AND team_id = ? AND role = 'counsellor'`, fromId, actor.teamId);
  if (!from) throw badRequest('Choose someone in your team.', 'person');
  if (from.status === 'active') throw badRequest(`${from.name} still has an account. Arrange cover instead.`, 'active');
  const theirs = ctx.db.all<StudentRow>(`SELECT * FROM students WHERE owner_id = ? AND ${OPEN} AND merged_into IS NULL ORDER BY waiting_since IS NULL, waiting_since, created_at`, fromId);
  let moved = 0;
  for (const s of theirs) {
    const { pick, summary } = choose(ctx, s);
    if (!pick) continue;
    reassign(ctx, actor, s, pick.id, `${firstName(from.name)} left. ${summary}`, s.version);
    moved++;
  }
  return { moved, left: theirs.length - moved };
}

/** Scheduled messages wait for whoever helps the student next. Nothing goes out in a name that no longer applies. */
function holdMessages(ctx: Ctx, studentId: string): number {
  const pending = ctx.db.all<{ id: string; event_id: number }>(`SELECT id, event_id FROM actions WHERE student_id = ? AND state = 'queued'`, studentId);
  for (const p of pending) {
    ctx.db.run(`UPDATE actions SET state = 'held', reason = 'The student moved to someone else' WHERE id = ?`, p.id);
    ctx.unschedule('dispatch', p.id);
    patchEvent(ctx, p.event_id, { state: 'held', reason: 'The student moved to someone else' });
  }
  return pending.length;
}

/** The course belongs to another team. That team's own allocation decides who takes the student. */
export function passToTeam(ctx: Ctx, actor: StaffActor, student: StudentRow, teamId: string): void {
  if (student.stage === 'closed') throw conflict('This student is closed.', 'closed');
  const team = ctx.db.one<{ name: string }>('SELECT name FROM teams WHERE id = ?', teamId);
  if (!team || teamId === student.team_id) throw badRequest('Choose another team.', 'team');
  const held = holdMessages(ctx, student.id);
  ctx.db.run('UPDATE students SET team_id = ?, owner_id = NULL, accepted_at = NULL, cover_id = NULL, cover_until = NULL, version = version + 1 WHERE id = ?', teamId, student.id);
  addEvent(ctx, student.id, { kind: 'assign', actor, data: { from: student.owner_id, toName: `the ${team.name} team`, team: team.name, held } });
  ctx.audit(actor, 'student.pass', 'done', { target: student.id, detail: { from: student.owner_id, team: teamId, messagesHeld: held } });
  touchStudent(ctx, student);
  allocateAfresh(ctx, student.id);
  ctx.db.run(`UPDATE next_steps SET owner_id = (SELECT owner_id FROM students WHERE id = ?1) WHERE student_id = ?1 AND state = 'open'`, student.id);
  serveQueue(ctx, student.team_id);
}

export function setShift(ctx: Ctx, actor: StaffActor, staffId: string, input: { onShift: boolean; awayUntil: number | null }): void {
  const p = ctx.db.one<{ id: string; name: string }>(`SELECT id, name FROM staff WHERE id = ? AND team_id = ? AND role = 'counsellor'`, staffId, actor.teamId);
  if (!p) throw badRequest('Choose someone in your team.', 'person');
  if (input.awayUntil !== null && input.awayUntil <= ctx.now()) throw badRequest('Choose a return time in the future.', 'past');
  ctx.db.run('UPDATE staff SET on_shift = ?, away_until = ? WHERE id = ?', input.onShift ? 1 : 0, input.awayUntil, p.id);
  if (input.onShift && input.awayUntil === null) {
    const back = ctx.db.all<StudentRow>('SELECT * FROM students WHERE owner_id = ? AND cover_id IS NOT NULL', p.id);
    for (const s of back) {
      ctx.db.run('UPDATE students SET cover_id = NULL, cover_until = NULL, version = version + 1 WHERE id = ?', s.id);
      ctx.touch(`today:${s.cover_id}`);
    }
  }
  ctx.audit(actor, 'shift.change', 'done', { target: p.id, detail: { onShift: input.onShift, awayUntil: input.awayUntil } });
  ctx.touch(`team:${actor.teamId}`, `today:${p.id}`);
  if (input.onShift && input.awayUntil === null) serveQueue(ctx, actor.teamId!);
}

/** Students an absent counsellor still owns, so the lead chooses who covers which. */
export function coverStudents(ctx: Ctx, actor: StaffActor, fromId: string, toId: string, until: number): number {
  const inTeam = (id: string) => ctx.db.one<{ name: string; languages: string }>(`SELECT name, languages FROM staff WHERE id = ? AND team_id = ? AND role = 'counsellor' AND status = 'active'`, id, actor.teamId);
  const from = inTeam(fromId);
  const to = inTeam(toId);
  if (!from || !to || fromId === toId) throw badRequest('Choose two different people in your team.', 'person');
  if (until <= ctx.now()) throw badRequest('Choose a return time in the future.', 'past');
  const speaks = JSON.parse(to.languages) as Language[];
  const rows = ctx.db.all<StudentRow>(`SELECT * FROM students WHERE owner_id = ? AND ${OPEN} AND merged_into IS NULL`, fromId).filter((s) => speaks.includes(s.language));
  for (const s of rows) {
    ctx.db.run('UPDATE students SET cover_id = ?, cover_until = ?, version = version + 1 WHERE id = ?', toId, until, s.id);
    addEvent(ctx, s.id, { kind: 'assign', actor, data: { cover: toId, coverName: to.name, until, ownerName: from.name } });
  }
  ctx.audit(actor, 'student.cover', 'done', { target: toId, detail: { from: fromId, students: rows.map((r) => r.id), until } });
  ctx.touch(`team:${actor.teamId}`, `today:${fromId}`, `today:${toId}`);
  return rows.length;
}
