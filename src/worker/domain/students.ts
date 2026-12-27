import type { ApplicationStage, Channel, Language, PermissionChannel, Stage } from '../../shared/domain.ts';
import { APPLICATION_STAGES, PERMISSION_CHANNELS, STAGES } from '../../shared/domain.ts';
import { scopeFor, type Action } from '../../shared/policy.ts';
import { SYSTEM, type Actor, type Ctx, type StaffActor } from '../context.ts';
import { Refusal, notAvailable } from '../kit/refusal.ts';

export interface StudentRow {
  id: string;
  name: string;
  language: Language;
  course: string;
  university_pref: string | null;
  /** 'unknown' until someone asks, for a person who wrote in without the form. */
  led_by: 'self' | 'guardian' | 'unknown';
  stage: Stage;
  close_reason: string | null;
  closed_at: number | null;
  owner_id: string | null;
  team_id: string;
  cover_id: string | null;
  cover_until: number | null;
  accepted_at: number | null;
  queue_reason: string | null;
  source: string;
  created_at: number;
  last_in_at: number | null;
  last_out_at: number | null;
  waiting_since: number | null;
  first_reply_at: number | null;
  last_event_at: number;
  merged_into: string | null;
  version: number;
}

/** Students still being helped, named one by one so an index can find them without passing the closed ones. */
export const OPEN = `stage IN (${STAGES.map((stage) => `'${stage}'`).join(',')})`;

/**
 * The access rule, written once as SQL. A query that forgets it returns nothing useful.
 * A list gives its own condition, and gets the same rule as two index lookups. Then it never reads through everyone else's students.
 */
export function reach(actor: StaffActor, action: Action, now: number, list?: string, ...listArgs: string[]): { sql: string; args: Array<string | number> } {
  const scope = scopeFor(actor.role, action);
  if (scope === 'own') {
    const sql = list
      ? `s.id IN (SELECT id FROM students WHERE owner_id = ? AND merged_into IS NULL AND ${list} UNION ALL SELECT id FROM students WHERE cover_id = ? AND cover_until > ? AND ${list})`
      : '(s.owner_id = ? OR (s.cover_id = ? AND s.cover_until > ?))';
    return { sql, args: [actor.id, ...listArgs, actor.id, now, ...listArgs] };
  }
  if (scope === 'team' && actor.teamId) return { sql: `s.team_id = ?${list ? ` AND ${list}` : ''}`, args: [actor.teamId, ...listArgs] };
  throw new Refusal(403, 'not_allowed', "Your role can't do this.");
}

/** Missing and forbidden give the same answer. The refusal is logged either way. */
export function studentFor(ctx: Ctx, actor: StaffActor, action: Action, id: string): StudentRow {
  const allowed = reach(actor, action, ctx.now());
  const row = ctx.db.one<StudentRow>(`SELECT s.* FROM students s WHERE s.id = ? AND s.merged_into IS NULL AND ${allowed.sql}`, id, ...allowed.args);
  if (row) return row;
  // Someone who just handed this student over is told so, instead of "not available".
  const last = ctx.db.one<{ data: string }>(`SELECT data FROM events WHERE student_id = ? AND kind = 'assign' AND json_extract(data, '$.from') = ? ORDER BY id DESC LIMIT 1`, id, actor.id);
  if (last) throw new Refusal(404, 'moved', `Moved to ${(JSON.parse(last.data) as { toName: string }).toName}.`, { target: id });
  if (ctx.db.one(`SELECT 1 AS y FROM events WHERE student_id = ? AND kind = 'erased' LIMIT 1`, id)) throw new Refusal(410, 'erased', 'This student deleted their details.');
  const refusal = notAvailable();
  refusal.extra['target'] = id;
  refusal.extra['alert'] = 'outside_scope';
  throw refusal;
}

export function studentById(ctx: Ctx, id: string): StudentRow | null {
  return ctx.db.one<StudentRow>('SELECT * FROM students WHERE id = ?', id);
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export interface NewEvent {
  kind: string;
  channel?: Channel;
  direction?: 'in' | 'out';
  actor: Actor;
  body?: string;
  data?: Record<string, unknown>;
  actionId?: string;
  /** Whether the student's own page may show it. */
  forStudent?: boolean;
}

export function addEvent(ctx: Ctx, studentId: string, event: NewEvent): number {
  const at = ctx.now();
  ctx.db.insert('events', {
    student_id: studentId, at, kind: event.kind, channel: event.channel ?? null, direction: event.direction ?? null,
    actor_kind: event.actor.kind, actor_id: event.actor.id, body: event.body ?? null, data: JSON.stringify(event.data ?? {}),
    action_id: event.actionId ?? null, for_student: event.forStudent ? 1 : 0,
  });
  const id = ctx.db.one<{ id: number }>('SELECT last_insert_rowid() AS id')!.id;
  ctx.db.run('UPDATE students SET last_event_at = ? WHERE id = ?', at, studentId);
  ctx.touch(`student:${studentId}`);
  return id;
}
export function patchEvent(ctx: Ctx, eventId: number | null, patch: Record<string, unknown>): void {
  if (eventId === null) return;
  ctx.db.run('UPDATE events SET data = json_patch(data, ?) WHERE id = ?', JSON.stringify(patch), eventId);
}

/** Refresh the right screens after a student changed. */
export function touchStudent(ctx: Ctx, s: Pick<StudentRow, 'id' | 'owner_id' | 'cover_id' | 'team_id'>): void {
  ctx.touch(`student:${s.id}`, s.owner_id && `today:${s.owner_id}`, s.cover_id && `today:${s.cover_id}`, `team:${s.team_id}`, 'business');
}

// ── Stage: always recalculated from facts, never set by hand ──────────────────

export function restage(ctx: Ctx, studentId: string, because: string): Stage {
  const s = studentById(ctx, studentId)!;
  if (s.stage === 'closed') return 'closed';
  const applications = ctx.db.all<{ stage: ApplicationStage }>('SELECT stage FROM applications WHERE student_id = ?', studentId).map((a) => a.stage);
  const at = (from: (typeof APPLICATION_STAGES)[number]) => applications.some((x) => x !== 'dropped' && APPLICATION_STAGES.indexOf(x) >= APPLICATION_STAGES.indexOf(from));
  const next: Stage = at('enrolled')
    ? 'enrolled'
    : at('started')
      ? 'applying'
      : ctx.db.one('SELECT 1 AS y FROM outcomes WHERE student_id = ? LIMIT 1', studentId)
        ? 'counselled'
        : hasSpoken(ctx, studentId)
          ? 'contacted'
          : 'new';
  if (next !== s.stage) {
    ctx.db.run('UPDATE students SET stage = ?, reached = MAX(reached, ?), version = version + 1 WHERE id = ?', next, STAGES.indexOf(next as (typeof STAGES)[number]), studentId);
    addEvent(ctx, studentId, { kind: 'stage', actor: { kind: 'system', id: null }, data: { from: s.stage, to: next, because } });
    touchStudent(ctx, s);
  }
  return next;
}

/** A reply or a choice that came after a person wrote to the student, a connected call, or a visit. */
function hasSpoken(ctx: Ctx, studentId: string): boolean {
  return !!ctx.db.one(
    `SELECT 1 AS y FROM events e WHERE e.student_id = ?1 AND (
       (e.kind IN ('message','application') AND e.direction = 'in' AND EXISTS (SELECT 1 FROM events o WHERE o.student_id = ?1 AND o.id < e.id AND o.direction = 'out' AND o.actor_kind = 'staff'))
       OR (e.kind = 'call' AND json_extract(e.data, '$.connected') = 1)
       OR (e.kind = 'visit' AND e.actor_kind = 'staff')
     ) LIMIT 1`, studentId);
}

/** A person at the office answered. Clears the waiting mark and dates the first reply. */
export function markAnswered(ctx: Ctx, studentId: string): void {
  const now = ctx.now();
  ctx.db.run('UPDATE students SET waiting_since = NULL, last_out_at = ?, first_reply_at = IFNULL(first_reply_at, ?) WHERE id = ?', now, now, studentId);
}
export function markWaiting(ctx: Ctx, studentId: string): void {
  const now = ctx.now();
  ctx.db.run('UPDATE students SET waiting_since = IFNULL(waiting_since, ?), last_in_at = ? WHERE id = ?', now, now, studentId);
}

// ── Permission to contact ─────────────────────────────────────────────────────

export interface PermissionRow {
  channel: PermissionChannel;
  state: 'granted' | 'withdrawn';
  version: number;
  changed_at: number;
}
export function permissionsOf(ctx: Ctx, studentId: string): Record<PermissionChannel, PermissionRow | null> {
  const rows = ctx.db.all<PermissionRow>('SELECT channel, state, version, changed_at FROM permissions WHERE student_id = ?', studentId);
  return Object.fromEntries(PERMISSION_CHANNELS.map((c) => [c, rows.find((r) => r.channel === c) ?? null])) as Record<PermissionChannel, PermissionRow | null>;
}
/** Nobody is reminded to ring a student who said no to calls. The counsellor sees "no next step" and plans something else. */
export function dropPlannedCall(ctx: Ctx, studentId: string): void {
  if (ctx.db.run(`UPDATE next_steps SET state = 'cancelled', closed_at = ? WHERE student_id = ? AND state = 'open' AND kind = 'callback'`, ctx.now(), studentId))
    addEvent(ctx, studentId, { kind: 'step', actor: SYSTEM, data: { step: 'callback', state: 'cancelled', why: 'no_calls' } });
}
export function setPermission(ctx: Ctx, actor: Actor, student: StudentRow, channel: PermissionChannel, allow: boolean, source: string, wording: number): void {
  const before = permissionsOf(ctx, student.id)[channel];
  const state = allow ? 'granted' : 'withdrawn';
  if (before?.state === state) return;
  const version = (before?.version ?? 0) + 1;
  ctx.db.run(
    `INSERT INTO permissions (student_id, channel, state, version, wording_version, source, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (student_id, channel) DO UPDATE SET state = excluded.state, version = excluded.version, wording_version = excluded.wording_version, source = excluded.source, changed_at = excluded.changed_at`,
    student.id, channel, state, version, wording, source, ctx.now(),
  );
  addEvent(ctx, student.id, { kind: 'permission', actor, data: { channel, state, version, source } });
  if (channel === 'call' && !allow) dropPlannedCall(ctx, student.id);
  ctx.audit(actor, 'permission.change', 'done', { target: student.id, detail: { channel, state, version, source } });
  touchStudent(ctx, student);
}
