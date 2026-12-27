import { APPLICATION_STAGES, CONSENT, PERMISSION_CHANNELS, type ApplicationStage, type Channel } from '../../shared/domain.ts';
import type { Ctx, StaffActor } from '../context.ts';
import { badRequest } from '../kit/refusal.ts';
import { acceptOffer, allocate } from './allocate.ts';
import { isGuestName } from './intake.ts';
import { reopenStudent } from './pipeline.ts';
import { addEvent, dropPlannedCall, permissionsOf, restage, setPermission, studentById, touchStudent, type StudentRow } from './students.ts';

export interface HeldMessage {
  channel: Extract<Channel, 'whatsapp' | 'sms' | 'email'>;
  text: string;
}
export interface Joined {
  studentId: string;
  /** Messages that waited because two records shared this number. There is one record now. */
  held: HeldMessage[];
}

/** A counsellor or team lead answers "is this the same person?" */
export function resolveSameNumber(ctx: Ctx, actor: StaffActor, review: { id: string; student_id: string; other_student_id: string }, same: boolean): Joined {
  if (ctx.db.run(`UPDATE reviews SET state = ?, decided_by = ?, decided_at = ? WHERE id = ? AND state = 'open'`, same ? 'same' : 'different', actor.id, ctx.now(), review.id) !== 1) throw badRequest('Someone already answered this.', 'already_done');
  ctx.audit(actor, 'student.identity', 'done', { target: review.student_id, detail: { same, other: review.other_student_id } });
  const from = studentById(ctx, review.student_id)!;
  const into = studentById(ctx, review.other_student_id)!;
  if (same) return { studentId: into.id, held: join(ctx, actor, from, into) };
  addEvent(ctx, from.id, { kind: 'join', actor, data: { same: false } });
  touchStudent(ctx, from);
  return { studentId: from.id, held: [] };
}

/**
 * Joins the newer record into the older one, all in one transaction.
 *
 * Everything said and planned moves across. Whatever the student refused on either
 * record stays refused. And because anybody can type somebody else's number into a
 * form, the browser that filled it in is given nothing: its page closes, its links
 * die, and the way back in is a one-time link sent to the number itself.
 */
function join(ctx: Ctx, actor: StaffActor, from: StudentRow, into: StudentRow): HeldMessage[] {
  const now = ctx.now();
  ctx.db.run(`UPDATE guests SET ended_at = ?, end_reason = 'joined' WHERE student_id = ? AND ended_at IS NULL`, ctx.real(), from.id);
  ctx.db.run('UPDATE invitations SET used_at = ? WHERE student_id = ? AND used_at IS NULL', ctx.real(), from.id);
  ctx.dropSockets((w) => w.kind === 'guest' && w.id === from.id, 'joined');

  joinContacts(ctx, from.id, into.id);
  joinPermissions(ctx, actor, from, into);
  joinApplications(ctx, from.id, into.id);
  for (const table of ['events', 'enquiries', 'suggestions', 'next_steps', 'outcomes', 'actions', 'calls', 'alerts']) ctx.db.run(`UPDATE ${table} SET student_id = ? WHERE student_id = ?`, into.id, from.id);
  if (permissionsOf(ctx, into.id).call?.state === 'withdrawn') dropPlannedCall(ctx, into.id);
  // Still one open next step and one suggestion: the earliest promise, and the latest request.
  ctx.db.run(`UPDATE next_steps SET state = 'replaced', closed_at = ?1 WHERE student_id = ?2 AND state = 'open' AND id <> (SELECT id FROM next_steps WHERE student_id = ?2 AND state = 'open' ORDER BY due_at, id LIMIT 1)`, now, into.id);
  ctx.db.run(`UPDATE suggestions SET state = 'replaced' WHERE student_id = ?1 AND state = 'open' AND id <> (SELECT id FROM suggestions WHERE student_id = ?1 AND state = 'open' ORDER BY event_id DESC LIMIT 1)`, into.id);

  ctx.db.run(`UPDATE offers SET state = 'released', decided_at = ? WHERE student_id = ? AND state IN ('offered','queued')`, now, from.id);
  ctx.unschedule('offer_expiry', from.id);
  // What is left of the newer record is a signpost. It holds no name, so there is only one record to correct or to delete.
  ctx.db.run(`UPDATE students SET merged_into = ?, name = '', university_pref = NULL, owner_id = NULL, cover_id = NULL, cover_until = NULL, waiting_since = NULL, version = version + 1 WHERE id = ?`, into.id, from.id);
  const earliest = (...times: Array<number | null>) => times.filter((t): t is number => t !== null).sort((a, b) => a - b)[0] ?? null;
  const unnamed = isGuestName(into.name);
  const unsure = into.course === 'unsure';
  ctx.db.run(
    `UPDATE students SET name = ?, language = ?, course = ?, university_pref = IFNULL(university_pref, ?), led_by = ?, team_id = ?, waiting_since = ?, last_in_at = ?, first_reply_at = ?, version = version + 1 WHERE id = ?`,
    unnamed ? from.name : into.name, unnamed ? from.language : into.language, unsure ? from.course : into.course, from.university_pref, into.led_by === 'unknown' ? from.led_by : into.led_by,
    unsure && !into.owner_id ? from.team_id : into.team_id, earliest(into.waiting_since, from.waiting_since), Math.max(into.last_in_at ?? 0, from.last_in_at ?? 0) || null, earliest(into.first_reply_at, from.first_reply_at), into.id);
  addEvent(ctx, into.id, { kind: 'join', actor, data: { same: true } });
  touchStudent(ctx, from);

  if (into.stage === 'closed') reopenStudent(ctx, actor, studentById(ctx, into.id)!, 'Enquired again');
  if (!studentById(ctx, into.id)!.owner_id) {
    allocate(ctx, into.id, from.owner_id ? { prefer: from.owner_id, preferWhy: 'Has the newer enquiry already' } : {});
    if (from.owner_id === actor.id) acceptOffer(ctx, into.id, actor.id);
  }
  ctx.db.run(`UPDATE next_steps SET owner_id = (SELECT owner_id FROM students WHERE id = ?1) WHERE student_id = ?1 AND state = 'open'`, into.id);
  restage(ctx, into.id, 'Joined with a newer enquiry');
  touchStudent(ctx, studentById(ctx, into.id)!);
  return joinReviews(ctx, actor, from.id, into.id);
}

/** The shared number stays as it is. Any other address came from the newer page, so it waits until the student confirms it. */
function joinContacts(ctx: Ctx, from: string, into: string): void {
  for (const c of ctx.db.all<{ ref: string; fingerprint: string; status: string }>('SELECT ref, fingerprint, status FROM contacts WHERE student_id = ?', from)) {
    const same = ctx.db.one<{ ref: string }>(`SELECT ref FROM contacts WHERE student_id = ? AND fingerprint = ? AND status = 'active'`, into, c.fingerprint);
    if (same) {
      ctx.db.run('UPDATE actions SET contact_ref = ? WHERE student_id = ? AND contact_ref = ?', same.ref, from, c.ref);
      ctx.db.run('DELETE FROM contacts WHERE ref = ?', c.ref);
    } else ctx.db.run('UPDATE contacts SET student_id = ?, status = ? WHERE ref = ?', into, c.status === 'retired' ? 'retired' : 'offered', c.ref);
  }
}

/** A "no" on either record wins. A channel the older record never asked about takes the answer from the newer form. */
function joinPermissions(ctx: Ctx, actor: StaffActor, from: StudentRow, into: StudentRow): void {
  const newer = permissionsOf(ctx, from.id);
  const older = permissionsOf(ctx, into.id);
  for (const channel of PERMISSION_CHANNELS) {
    if (newer[channel]?.state === 'withdrawn' && older[channel]?.state !== 'withdrawn') setPermission(ctx, actor, into, channel, false, 'joined_record', 0);
    else if (newer[channel]?.state === 'granted' && !older[channel]) setPermission(ctx, actor, into, channel, true, 'joined_record', CONSENT.version);
  }
}

interface AppRow {
  id: string;
  programme_id: string;
  session: string;
  stage: ApplicationStage;
  share_state: string;
}
const NO = ['declined', 'withdrawn'];
/** The same programme on both records becomes one application: the further progress, and the more careful sharing answer. */
function joinApplications(ctx: Ctx, from: string, into: string): void {
  const how = (stage: ApplicationStage) => APPLICATION_STAGES.indexOf(stage as (typeof APPLICATION_STAGES)[number]);
  for (const a of ctx.db.all<AppRow>('SELECT id, programme_id, session, stage, share_state FROM applications WHERE student_id = ?', from)) {
    const twin = ctx.db.one<AppRow>('SELECT id, programme_id, session, stage, share_state FROM applications WHERE student_id = ? AND programme_id = ? AND session = ?', into, a.programme_id, a.session);
    if (!twin) {
      ctx.db.run('UPDATE applications SET student_id = ? WHERE id = ?', into, a.id);
      continue;
    }
    const copy = (columns: string) => ctx.db.run(`UPDATE applications SET (${columns}) = (SELECT ${columns} FROM applications WHERE id = ?), version = version + 1 WHERE id = ?`, a.id, twin.id);
    if (how(a.stage) > how(twin.stage)) copy('stage, evidence, drop_reason, updated_at');
    if (!NO.includes(twin.share_state) && (NO.includes(a.share_state) || (twin.share_state === 'not_asked' && a.share_state !== 'not_asked'))) copy('share_state, share_fields, share_changed_at, shared_at');
  }
}

/** Other open questions about the newer record now concern the joined one. Some have answered themselves. */
function joinReviews(ctx: Ctx, actor: StaffActor, from: string, into: string): HeldMessage[] {
  ctx.db.run(`UPDATE reviews SET student_id = ? WHERE student_id = ? AND state = 'open'`, into, from);
  ctx.db.run(`UPDATE reviews SET other_student_id = ? WHERE other_student_id = ? AND state = 'open'`, into, from);
  const settled = ctx.db.all<{ kind: string; data: string }>(`SELECT kind, data FROM reviews WHERE state = 'open' AND student_id = ?1 AND other_student_id = ?1`, into);
  ctx.db.run(`UPDATE reviews SET state = 'same', data = '{}', decided_by = ?1, decided_at = ?2 WHERE state = 'open' AND student_id = ?3 AND other_student_id = ?3`, actor.id, ctx.now(), into);
  return settled.filter((r) => r.kind === 'shared_message').map((r) => JSON.parse(r.data) as HeldMessage);
}
