import { APPLICATION_STAGES, APPLICATION_STAGE_LABEL, EVIDENCE, SHARE_FIELDS, isUndecided, type ApplicationStage, type Evidence, type ShareField, type SharePermission } from '../../shared/domain.ts';
import type { Actor, Ctx, GuestActor, StaffActor } from '../context.ts';
import { newId } from '../kit/crypto.ts';
import { Refusal, badRequest, conflict } from '../kit/refusal.ts';
import { ensureAccepted, reopenStudent } from './pipeline.ts';
import { addEvent, firstName, markWaiting, restage, touchStudent, type StudentRow } from './students.ts';

export interface ApplicationRow {
  id: string;
  student_id: string;
  programme_id: string;
  session: string;
  stage: ApplicationStage;
  evidence: Evidence | null;
  drop_reason: string | null;
  updated_at: number;
  version: number;
  share_state: SharePermission;
  share_fields: string;
  share_version: number;
  share_changed_at: number | null;
  shared_at: number | null;
  university: string;
  title: string;
}
const SELECT = `SELECT a.*, u.name AS university, p.title FROM applications a JOIN programmes p ON p.id = a.programme_id JOIN universities u ON u.id = p.university_id`;

export const applicationsOf = (ctx: Ctx, studentId: string) => ctx.db.all<ApplicationRow>(`${SELECT} WHERE a.student_id = ? ORDER BY a.created_at`, studentId);

function find(ctx: Ctx, student: StudentRow, id: string): ApplicationRow {
  const row = ctx.db.one<ApplicationRow>(`${SELECT} WHERE a.id = ? AND a.student_id = ?`, id, student.id);
  if (!row) throw new Refusal(404, 'not_available', "This application isn't available to you.");
  return row;
}

interface Listed { id: string; session: string; title: string; university: string }
const listed = (ctx: Ctx, programmeId: string) => ctx.db.one<Listed>('SELECT p.id, p.session, p.title, u.name AS university FROM programmes p JOIN universities u ON u.id = p.university_id WHERE p.id = ? AND p.closed_at IS NULL', programmeId);
const twinOf = (ctx: Ctx, student: StudentRow, p: Listed) => ctx.db.one<{ id: string; stage: ApplicationStage }>('SELECT id, stage FROM applications WHERE student_id = ? AND programme_id = ? AND session = ?', student.id, p.id, p.session);
function shortlist(ctx: Ctx, student: StudentRow, p: Listed): string {
  const now = ctx.now();
  const id = newId('ap');
  ctx.db.insert('applications', { id, student_id: student.id, programme_id: p.id, session: p.session, created_at: now, updated_at: now });
  return id;
}

export function addApplication(ctx: Ctx, actor: StaffActor, student: StudentRow, programmeId: string): string {
  const programme = listed(ctx, programmeId);
  if (!programme) throw badRequest('That programme is not in the list.', 'programme');
  const twin = twinOf(ctx, student, programme);
  if (twin) throw conflict(`${programme.university} is already on this student's list.`, 'exists', { applicationId: twin.id });
  ensureAccepted(ctx, actor, student);
  const id = shortlist(ctx, student, programme);
  addEvent(ctx, student.id, { kind: 'application', actor, data: { applicationId: id, university: programme.university, title: programme.title, to: 'shortlisted' } });
  touchStudent(ctx, student);
  return id;
}

/** Applications the student picked on their own page. */
export const pickedBy = (ctx: Ctx, studentId: string) =>
  new Set(ctx.db.all<{ id: string }>(`SELECT json_extract(data, '$.applicationId') AS id FROM events WHERE student_id = ? AND kind = 'application' AND direction = 'in'`, studentId).map((e) => e.id));

/** The student taps one of the programmes we sent. It joins the shortlist, and the counsellor sees that a reply is due. */
export function pickProgramme(ctx: Ctx, actor: GuestActor, student: StudentRow, programmeId: string): void {
  // Only something this very page has shown.
  const sent = ctx.db.all<{ data: string }>(`SELECT data FROM events WHERE student_id = ? AND id > ? AND kind = 'card'`, student.id, actor.fromEvent).some((e) => (JSON.parse(e.data) as { programmes: Array<{ id: string }> }).programmes.some((p) => p.id === programmeId));
  const programme = sent ? listed(ctx, programmeId) : undefined;
  if (!programme) throw new Refusal(404, 'not_available', "This programme isn't available any more. Ask your counsellor.");
  const twin = twinOf(ctx, student, programme);
  if (twin && pickedBy(ctx, student.id).has(twin.id) && twin.stage !== 'dropped') return;
  if (student.stage === 'closed') reopenStudent(ctx, { kind: 'system', id: null }, student, 'The student chose a programme');
  if (twin?.stage === 'dropped') ctx.db.run(`UPDATE applications SET stage = 'shortlisted', drop_reason = NULL, updated_at = ?, version = version + 1 WHERE id = ?`, ctx.now(), twin.id);
  const id = twin?.id ?? shortlist(ctx, student, programme);
  addEvent(ctx, student.id, { kind: 'application', channel: 'chat', direction: 'in', actor, forStudent: true, body: `Chose ${programme.university}`, data: { applicationId: id, programmeId, university: programme.university, title: programme.title, to: 'shortlisted' } });
  markWaiting(ctx, student.id);
  restage(ctx, student.id, 'The student chose a programme');
  ctx.audit(actor, 'application.pick', 'done', { target: student.id, detail: { applicationId: id } });
  touchStudent(ctx, student);
}

interface Progress {
  stage: ApplicationStage;
  evidence: Evidence | null;
  reason: string | null;
}
function saveProgress(ctx: Ctx, actor: StaffActor, app: ApplicationRow, { stage, evidence, reason }: Progress): void {
  // Nobody needs an answer about sharing any more, so the student's page stops asking.
  const unasked = stage === 'dropped' && app.share_state === 'pending';
  ctx.db.run('UPDATE applications SET stage = ?, evidence = ?, drop_reason = ?, updated_at = ?, share_state = ?, share_version = ?, version = version + 1 WHERE id = ?',
    stage, evidence, stage === 'dropped' ? reason : null, ctx.now(), unasked ? 'not_asked' : app.share_state, app.share_version + (unasked ? 1 : 0), app.id);
  addEvent(ctx, app.student_id, { kind: 'application', actor, data: { applicationId: app.id, university: app.university, title: app.title, from: app.stage, to: stage, evidence: evidence ? EVIDENCE[evidence] : null, reason } });
}

/**
 * Progress on the university's own portal. It is separate from sharing: a student
 * may apply directly without letting us send anything.
 */
export function moveApplication(ctx: Ctx, actor: StaffActor, student: StudentRow, id: string, input: Progress & { version: number; others: 'keep' | 'drop' }): void {
  const app = find(ctx, student, id);
  if (app.version !== input.version) throw conflict('Someone updated this application. Check the latest status, then try again.', 'changed');
  if (app.stage === input.stage) return;
  const needsProof = input.stage === 'submitted' || input.stage === 'enrolled' || input.stage === 'classes';
  if (needsProof && !input.evidence) throw badRequest('Say how you know, so the figure can be trusted.', 'evidence');
  if (input.stage === 'dropped' && !input.reason?.trim()) throw badRequest('Add a short reason.', 'reason');
  if (input.stage === 'classes' && app.stage !== 'enrolled') throw badRequest('Mark the enrolment first.', 'order');
  saveProgress(ctx, actor, app, input);
  // The counsellor was just asked about these. Nothing closes by itself.
  if (input.stage === 'enrolled' && input.others === 'drop')
    for (const other of applicationsOf(ctx, student.id))
      if (other.id !== id && isUndecided(other.stage)) saveProgress(ctx, actor, other, { stage: 'dropped', evidence: null, reason: `Enrolled at ${app.university}` });
  restage(ctx, student.id, `${app.university}: ${APPLICATION_STAGE_LABEL[input.stage]}`);
  ctx.audit(actor, 'application.move', 'done', { target: student.id, detail: { applicationId: id, to: input.stage } });
  touchStudent(ctx, student);
}
export const isActiveStage = (stage: ApplicationStage) => stage !== 'dropped' && APPLICATION_STAGES.includes(stage);

// ── Permission to share, for one university at a time ─────────────────────────

export function askToShare(ctx: Ctx, actor: StaffActor, student: StudentRow, id: string, fields: ShareField[]): void {
  const app = find(ctx, student, id);
  if (app.stage === 'dropped') throw conflict('This application is no longer active.', 'closed');
  const list = (Object.keys(SHARE_FIELDS) as ShareField[]).filter((f) => fields.includes(f));
  if (!list.length) throw badRequest('Choose at least one detail to share.', 'fields');
  if (app.share_state === 'agreed' && app.share_fields === JSON.stringify(list)) throw conflict(`${firstName(student.name)} already agreed to this.`, 'already_done');
  // A different field list is a new question, so an earlier yes no longer counts.
  ctx.db.run(`UPDATE applications SET share_state = 'pending', share_fields = ?, share_version = share_version + 1, share_changed_at = ?, version = version + 1 WHERE id = ?`, JSON.stringify(list), ctx.now(), id);
  addEvent(ctx, student.id, { kind: 'share', actor, forStudent: true, data: { applicationId: id, university: app.university, state: 'pending', fields: list } });
  ctx.audit(actor, 'share.ask', 'done', { target: student.id, detail: { applicationId: id, fields: list } });
  touchStudent(ctx, student);
}

/** Only the student's own private page can call this. */
export function decideShare(ctx: Ctx, actor: Actor, student: StudentRow, id: string, input: { agree: boolean; version: number }): void {
  const app = find(ctx, student, id);
  if (app.share_version !== input.version) throw conflict('The request changed. Please read it again.', 'changed');
  const next: SharePermission = input.agree ? 'agreed' : app.share_state === 'agreed' ? 'withdrawn' : 'declined';
  if (app.share_state === next) return;
  ctx.db.run('UPDATE applications SET share_state = ?, share_version = share_version + 1, share_changed_at = ?, version = version + 1 WHERE id = ?', next, ctx.now(), id);
  addEvent(ctx, student.id, { kind: 'share', actor, forStudent: true, data: { applicationId: id, university: app.university, state: next, fields: JSON.parse(app.share_fields) as string[] } });
  if (next === 'withdrawn' && app.shared_at) {
    // What was already sent can't be called back by a switch, so a person has to follow it up.
    addEvent(ctx, student.id, { kind: 'share', actor: { kind: 'system', id: null }, data: { applicationId: id, university: app.university, state: 'follow_up' } });
  }
  ctx.audit(actor, 'share.decide', 'done', { target: student.id, detail: { applicationId: id, state: next } });
  touchStudent(ctx, student);
}

/** The permission is read here, at the moment of sharing, not when the button was drawn. */
export function shareApplication(ctx: Ctx, actor: StaffActor, student: StudentRow, id: string): { fields: ShareField[] } {
  const app = find(ctx, student, id);
  if (app.stage === 'dropped') throw conflict('This application is no longer active.', 'closed');
  if (app.share_state !== 'agreed') {
    const refusal = new Refusal(403, 'share_not_agreed', `Not shared. ${firstName(student.name)} has not agreed to share details with ${app.university}.`, { applicationId: id, target: student.id, alert: 'share_block' });
    throw refusal;
  }
  const fields = JSON.parse(app.share_fields) as ShareField[];
  if (app.shared_at && app.share_changed_at && app.shared_at >= app.share_changed_at) throw conflict(`Already shared with ${app.university}.`, 'already_done');
  // Nothing may be marked as shared that no university received.
  if (!ctx.isDemo) throw conflict(`${app.university} has no connection to this office yet, so nothing was sent.`, 'channel_off');
  ctx.db.run('UPDATE applications SET shared_at = ?, version = version + 1 WHERE id = ?', ctx.now(), id);
  addEvent(ctx, student.id, { kind: 'share', actor, forStudent: true, data: { applicationId: id, university: app.university, state: 'shared', fields, recipient: 'Test receiver', permissionVersion: app.share_version } });
  ctx.audit(actor, 'share.send', 'allowed', { target: student.id, detail: { applicationId: id, permissionVersion: app.share_version, fields, recipient: 'test_receiver' } });
  touchStudent(ctx, student);
  return { fields };
}
