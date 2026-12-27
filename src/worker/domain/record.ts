import type { Considered } from '../../shared/allocation.ts';
import { STAGES, WAIT_TARGET_MINUTES } from '../../shared/domain.ts';
import { MINUTE, istStartOfDay, DAY } from '../../shared/time.ts';
import type { Ctx, StaffActor } from '../context.ts';
import { Refusal } from '../kit/refusal.ts';
import { applicationsOf, pickedBy } from './applications.ts';
import { OPEN, permissionsOf, reach, studentFor, type StudentRow } from './students.ts';
import { contactFor, whatsappOpenUntil } from '../gateway/gateway.ts';

const staffNames = (ctx: Ctx) => new Map(ctx.db.all<{ id: string; name: string }>('SELECT id, name FROM staff').map((p) => [p.id, p.name]));

/**
 * An overview that reads many rows may rest this long before live messages make it read them again.
 * Left open for eight hours it then costs about a quarter of a million rows at most. A small office never notices.
 */
export const restAfter = (rows: number) => (rows < 300 ? 0 : Math.min(15 * MINUTE, rows * 120));

// ── Every view is logged ──────────────────────────────────────────────────────

interface Viewing {
  current: string | null;
  lastAt: number;
  listed: Map<string, number>;
}
const viewing = new Map<string, Viewing>();
/** When each person opened records lately. Counted per person, so a second tab or signing in again doesn't start afresh. */
const opened = new Map<string, number[]>();
const REOPEN_AFTER = 5 * MINUTE;
const PACE_WINDOW = 5 * MINUTE;
const PACE_LIMIT = 40;

function viewOf(sid: string): Viewing {
  let v = viewing.get(sid);
  if (!v) {
    if (viewing.size > 500) viewing.clear();
    viewing.set(sid, (v = { current: null, lastAt: 0, listed: new Map() }));
  }
  return v;
}

/**
 * Opening a record writes one row. A live refresh of the record already on screen
 * does not, but leaving and coming back does.
 */
export function logOpen(ctx: Ctx, actor: StaffActor, studentId: string): void {
  const v = viewOf(actor.sid);
  const now = ctx.real();
  if (v.current === studentId && now - v.lastAt < REOPEN_AFTER) {
    v.lastAt = now;
    return;
  }
  const person = `${ctx.id}:${actor.id}`;
  const lately = (opened.get(person) ?? []).filter((at) => now - at < PACE_WINDOW);
  // The next one is refused, not only reported.
  if (lately.length >= PACE_LIMIT) throw new Refusal(429, 'slow_down', 'Too many records opened in a short time. Your manager can see this. Try again in a few minutes.', { alert: 'rapid_viewing', target: studentId });
  ctx.audit(actor, 'student.view', 'allowed', { target: studentId });
  ctx.after(() => {
    if (opened.size > 500) opened.clear();
    opened.set(person, [...lately, now]);
    v.current = studentId;
    v.lastAt = now;
  });
}

/** A list writes one row naming every student shown, and only when it shows someone new. */
export function logList(ctx: Ctx, actor: StaffActor, where: string, ids: string[]): void {
  const v = viewOf(actor.sid);
  const now = ctx.real();
  if (ids.every((id) => (v.listed.get(id) ?? 0) > now)) return;
  ctx.audit(actor, 'student.list', 'allowed', { detail: { where, students: ids } });
  ctx.after(() => {
    for (const id of ids) v.listed.set(id, now + 15 * MINUTE);
  });
}

// ── Today ─────────────────────────────────────────────────────────────────────

export type Bucket = 'offer' | 'waiting' | 'overdue' | 'today' | 'none' | 'later';

interface TodayRow extends StudentRow {
  step_kind: string | null;
  step_note: string | null;
  step_due: number | null;
  step_missed: number | null;
  offer_expires: number | null;
  last_kind: string | null;
  last_channel: string | null;
  last_direction: string | null;
  last_body: string | null;
}

export function todayFor(ctx: Ctx, actor: StaffActor) {
  const now = ctx.now();
  const allowed = reach(actor, 'today.read', now, OPEN);
  const rows = ctx.db.all<TodayRow>(
    `SELECT s.*, n.kind AS step_kind, n.note AS step_note, n.due_at AS step_due, n.missed AS step_missed,
       CASE WHEN s.accepted_at IS NULL THEN (SELECT expires_at FROM offers o WHERE o.student_id = s.id AND o.state = 'offered' LIMIT 1) END AS offer_expires,
       e.kind AS last_kind, e.channel AS last_channel, e.direction AS last_direction, e.body AS last_body
     FROM students s
     LEFT JOIN next_steps n ON n.student_id = s.id AND n.state = 'open'
     LEFT JOIN events e ON e.id = (SELECT MAX(id) FROM events x WHERE x.student_id = s.id AND (x.kind IN ('message','call','visit','enquiry','note','outcome') OR (x.kind = 'application' AND x.direction = 'in')) AND (s.waiting_since IS NULL OR x.direction = 'in'))
     WHERE s.${OPEN} AND s.merged_into IS NULL AND ${allowed.sql}`, ...allowed.args);
  const names = staffNames(ctx);
  const endOfDay = istStartOfDay(now) + DAY;
  const people = rows.map((s) => {
    const bucket: Bucket = !s.accepted_at && s.owner_id === actor.id && s.offer_expires
      ? 'offer'
      : s.waiting_since
        ? 'waiting'
        : s.step_due === null
          ? s.stage === 'enrolled' ? 'later' : 'none'
          : s.step_due < now
            ? 'overdue'
            : s.step_due < endOfDay
              ? 'today'
              : 'later';
    return {
      id: s.id, name: s.name, language: s.language, course: s.course, stage: s.stage, bucket,
      since: s.waiting_since, due: s.step_due, step: s.step_kind, note: s.step_note, missed: s.step_missed ?? 0,
      offerExpires: s.offer_expires, covering: s.owner_id && s.owner_id !== actor.id ? (names.get(s.owner_id) ?? null) : null,
      last: s.last_kind ? { kind: s.last_kind, channel: s.last_channel, direction: s.last_direction, text: (s.last_body ?? '').slice(0, 90) } : null,
    };
  });
  const rank: Record<Bucket, number> = { offer: 0, waiting: 1, overdue: 2, today: 3, none: 4, later: 5 };
  people.sort((a, b) => rank[a.bucket] - rank[b.bucket] || (a.bucket === 'waiting' ? (a.since ?? 0) - (b.since ?? 0) : (a.offerExpires ?? a.due ?? Infinity) - (b.offerExpires ?? b.due ?? Infinity)) || (a.since ?? 0) - (b.since ?? 0) || (a.id < b.id ? -1 : 1));
  logList(ctx, actor, 'today', people.map((p) => p.id));
  return { now, people, reviews: reviewsFor(ctx, actor) };
}

export function reviewsFor(ctx: Ctx, actor: StaffActor) {
  const allowed = reach(actor, 'student.identity', ctx.now());
  return ctx.db
    .all<{ id: string; kind: string; student_id: string; other_student_id: string | null; data: string; name: string; other_name: string | null; created_at: number }>(
      `SELECT r.*, s.name, o.name AS other_name FROM reviews r JOIN students s ON s.id = r.student_id LEFT JOIN students o ON o.id = r.other_student_id
       WHERE r.state = 'open' AND ${allowed.sql} ORDER BY r.created_at`, ...allowed.args)
    .map((r) => ({ id: r.id, kind: r.kind, studentId: r.student_id, name: r.name, otherId: r.other_student_id, otherName: r.other_name, ...(JSON.parse(r.data) as { channel?: string; text?: string }), at: r.created_at }));
}

// ── One student ───────────────────────────────────────────────────────────────

const PAGE = 60;

export function readStudent(ctx: Ctx, actor: StaffActor, id: string, before: number | null) {
  const s = studentFor(ctx, actor, 'student.read', id);
  logOpen(ctx, actor, s.id);
  const now = ctx.now();
  const events = ctx.db.all<{ id: number; at: number; kind: string; channel: string | null; direction: string | null; actor_kind: string; actor_id: string | null; actor_name: string | null; body: string | null; data: string; action_id: string | null }>(
    `SELECT e.id, e.at, e.kind, e.channel, e.direction, e.actor_kind, e.actor_id, p.name AS actor_name, e.body, e.data, e.action_id
     FROM events e LEFT JOIN staff p ON p.id = e.actor_id AND e.actor_kind = 'staff'
     WHERE e.student_id = ? AND e.id < ? ORDER BY e.id DESC LIMIT ?`, id, before ?? Number.MAX_SAFE_INTEGER, PAGE + 1);
  const more = events.length > PAGE;
  const timeline = events.slice(0, PAGE).reverse().map((e) => ({
    id: e.id, at: e.at, kind: e.kind, channel: e.channel, direction: e.direction, by: e.actor_kind, byId: e.actor_id, byName: e.actor_name, body: e.body, data: JSON.parse(e.data) as Record<string, unknown>, actionId: e.action_id,
  }));
  if (before !== null) return { timeline, more };

  const own = s.owner_id === actor.id || (s.cover_id === actor.id && (s.cover_until ?? 0) > now);
  const permissions = permissionsOf(ctx, id);
  const picked = pickedBy(ctx, id);
  const phone = contactFor(ctx, id, 'whatsapp');
  const email = contactFor(ctx, id, 'email');
  const offer = ctx.db.one<{ state: string; summary: string; expires_at: number | null; detail: string }>('SELECT state, summary, expires_at, detail FROM offers WHERE student_id = ? ORDER BY created_at DESC, id DESC LIMIT 1', id);
  const suggestion = ctx.db.one<{ id: string; event_id: number; data: string }>(`SELECT id, event_id, data FROM suggestions WHERE student_id = ? AND state = 'open' ORDER BY created_at DESC LIMIT 1`, id);
  const outcome = ctx.db.one<{ course: string; budget: string; session: string; summary: string; created_at: number; by_name: string }>('SELECT o.course, o.budget, o.session, o.summary, o.created_at, p.name AS by_name FROM outcomes o JOIN staff p ON p.id = o.staff_id WHERE o.student_id = ? ORDER BY o.created_at DESC LIMIT 1', id);
  const names = staffNames(ctx);
  const agreed = ctx.db.one<{ text: string; at: number; version: number }>('SELECT consent_text AS text, created_at AS at, consent_version AS version FROM enquiries WHERE student_id = ? ORDER BY created_at DESC LIMIT 1', id);
  return {
    now,
    student: {
      id: s.id, name: s.name, language: s.language, course: s.course, universityPref: s.university_pref, ledBy: s.led_by, stage: s.stage, closeReason: s.close_reason,
      source: s.source, createdAt: s.created_at, waitingSince: s.waiting_since, version: s.version, teamId: s.team_id, teamLevel: ctx.db.one<{ level: string }>('SELECT level FROM teams WHERE id = ?', s.team_id)?.level ?? '',
      owner: s.owner_id ? { id: s.owner_id, name: names.get(s.owner_id) ?? '' } : null,
      cover: s.cover_id && (s.cover_until ?? 0) > now ? { id: s.cover_id, name: names.get(s.cover_id) ?? '', until: s.cover_until } : null,
      accepted: !!s.accepted_at, queueReason: s.queue_reason, own,
    },
    offer: offer ? { state: offer.state, summary: offer.summary, expiresAt: offer.expires_at, considered: JSON.parse(offer.detail) as Considered[] } : null,
    contacts: { phone: phone?.masked ?? null, email: email?.masked ?? null, offered: ctx.db.all<{ kind: string; masked: string }>(`SELECT kind, masked FROM contacts WHERE student_id = ? AND status = 'offered'`, id) },
    permissions: Object.fromEntries(Object.entries(permissions).map(([k, v]) => [k, v ? { allowed: v.state === 'granted', at: v.changed_at } : null])),
    agreed: agreed?.version ? { text: agreed.text, at: agreed.at } : null,
    whatsappOpenUntil: whatsappOpenUntil(ctx, id),
    online: ctx.studentOnline(id),
    step: ctx.db.one<{ id: string; kind: string; note: string; due_at: number; missed: number }>(`SELECT id, kind, note, due_at, missed FROM next_steps WHERE student_id = ? AND state = 'open' LIMIT 1`, id),
    outcome,
    applications: applicationsOf(ctx, id).map((a) => ({
      id: a.id, university: a.university, title: a.title, session: a.session, stage: a.stage, evidence: a.evidence, dropReason: a.drop_reason, version: a.version,
      share: a.share_state, shareFields: JSON.parse(a.share_fields) as string[], shareAt: a.share_changed_at, sharedAt: a.shared_at, programmeId: a.programme_id, picked: picked.has(a.id),
    })),
    suggestion: suggestion ? { id: suggestion.id, eventId: suggestion.event_id, ...(JSON.parse(suggestion.data) as Record<string, unknown>) } : null,
    call: ctx.db.one<{ id: string; kind: string; state: string; transport: string; connected_at: number | null; staff_id: string }>(`SELECT id, kind, state, transport, connected_at, staff_id FROM calls WHERE student_id = ? AND state <> 'ended' LIMIT 1`, id),
    timeline,
    more,
  };
}

/** One column of the board shows this many. The rest are a click away, in the list. */
const COLUMN = 30;
/** Everybody still being helped, by stage. In each column whoever needs somebody first comes first. */
export function pipelineFor(ctx: Ctx, actor: StaffActor) {
  const allowed = reach(actor, 'student.list', ctx.now(), OPEN);
  const before = ctx.db.rowsRead;
  const rows = ctx.db.all<StudentRow & { step_kind: string | null; step_due: number | null }>(
    `SELECT s.*, n.kind AS step_kind, n.due_at AS step_due FROM students s LEFT JOIN next_steps n ON n.student_id = s.id AND n.state = 'open' WHERE s.merged_into IS NULL AND ${allowed.sql}`, ...allowed.args);
  const rest = restAfter(ctx.db.rowsRead - before);
  const names = staffNames(ctx);
  const late = (at: number | null) => at ?? Number.MAX_SAFE_INTEGER;
  rows.sort((a, b) => late(a.waiting_since) - late(b.waiting_since) || late(a.step_due) - late(b.step_due) || b.last_event_at - a.last_event_at);
  const stages = STAGES.map((stage) => {
    const here = rows.filter((s) => s.stage === stage);
    return { stage, count: here.length, students: here.slice(0, COLUMN).map((s) => ({ id: s.id, name: s.name, course: s.course, language: s.language, owner: names.get(s.owner_id ?? '') ?? null, waitingSince: s.waiting_since, step: s.step_kind, due: s.step_due })) };
  });
  logList(ctx, actor, 'pipeline', stages.flatMap((c) => c.students.map((s) => s.id)));
  return { now: ctx.now(), rest, stages };
}

/** Open students, or everyone a search or a stage finds, closed records of earlier years included. */
export function listStudents(ctx: Ctx, actor: StaffActor, filter: { q: string; stage: string }) {
  const q = filter.q.trim().toLowerCase().slice(0, 60).replace(/[%_\\]/g, (c) => `\\${c}`);
  const wanted: string[] = [];
  const args: string[] = [];
  if (filter.stage) { wanted.push('stage = ?'); args.push(filter.stage); }
  if (q) { wanted.push(`LOWER(name) LIKE '%' || ? || '%' ESCAPE '\\'`); args.push(q); }
  const allowed = reach(actor, 'student.list', ctx.now(), wanted.join(' AND ') || OPEN, ...args);
  const before = ctx.db.rowsRead;
  const rows = ctx.db.all<StudentRow>(`SELECT s.* FROM students s WHERE s.merged_into IS NULL AND ${allowed.sql} ORDER BY s.last_event_at DESC LIMIT 50`, ...allowed.args);
  const names = staffNames(ctx);
  logList(ctx, actor, 'search', rows.map((r) => r.id));
  return { now: ctx.now(), rest: restAfter(ctx.db.rowsRead - before), students: rows.map((s) => ({ id: s.id, name: s.name, course: s.course, language: s.language, stage: s.stage, owner: names.get(s.owner_id ?? '') ?? null, lastAt: s.last_event_at, waitingSince: s.waiting_since })) };
}

export const isLate = (ctx: Ctx, since: number | null) => since !== null && ctx.now() - since > WAIT_TARGET_MINUTES * MINUTE;
