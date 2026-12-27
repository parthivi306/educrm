import { APPLICATION_STAGES, APPLICATION_STAGE_LABEL, EVIDENCE, SHARE_FIELDS, type ApplicationStage, type Evidence, type ShareField, type SharePermission } from '../../shared/domain.ts';
import type { Actor, Ctx, StaffActor } from '../context.ts';
import { newId } from '../kit/crypto.ts';
import { Refusal, badRequest, conflict } from '../kit/refusal.ts';
import { ensureAccepted } from './pipeline.ts';
import { addEvent, firstName, restage, touchStudent, type StudentRow } from './students.ts';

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

export function addApplication(ctx: Ctx, actor: StaffActor, student: StudentRow, programmeId: string): string {
  const programme = ctx.db.one<{ id: string; session: string; title: string; university: string }>('SELECT p.id, p.session, p.title, u.name AS university FROM programmes p JOIN universities u ON u.id = p.university_id WHERE p.id = ?', programmeId);
  if (!programme) throw badRequest('That programme is not in the list.', 'programme');
  const twin = ctx.db.one<{ id: string }>('SELECT id FROM applications WHERE student_id = ? AND programme_id = ? AND session = ?', student.id, programme.id, programme.session);
  if (twin) throw conflict(`${programme.university} is already on this student's list.`, 'exists', { applicationId: twin.id });
  ensureAccepted(ctx, actor, student);
  const now = ctx.now();
  const id = newId('ap');
  ctx.db.insert('applications', { id, student_id: student.id, programme_id: programme.id, session: programme.session, created_at: now, updated_at: now });
  addEvent(ctx, student.id, { kind: 'application', actor, data: { applicationId: id, university: programme.university, title: programme.title, to: 'shortlisted' } });
  touchStudent(ctx, student);
  return id;
}

/**
 * Progress on the university's own portal. It is separate from sharing: a student
 * may apply directly without letting us send anything.
 */
export function moveApplication(ctx: Ctx, actor: StaffActor, student: StudentRow, id: string, input: { version: number; stage: ApplicationStage; evidence: Evidence | null; reason: string | null }): void {
  const app = find(ctx, student, id);
  if (app.version !== input.version) throw conflict('Someone updated this application. Check the latest status, then try again.', 'changed');
  if (app.stage === input.stage) return;
  const needsProof = input.stage === 'submitted' || input.stage === 'enrolled' || input.stage === 'classes';
  if (needsProof && !input.evidence) throw badRequest('Say how you know, so the figure can be trusted.', 'evidence');
  if (input.stage === 'dropped' && !input.reason?.trim()) throw badRequest('Add a short reason.', 'reason');
  if (input.stage === 'classes' && app.stage !== 'enrolled') throw badRequest('Mark the enrolment first.', 'order');
  ctx.db.run('UPDATE applications SET stage = ?, evidence = ?, drop_reason = ?, updated_at = ?, version = version + 1 WHERE id = ?', input.stage, input.evidence, input.stage === 'dropped' ? input.reason : null, ctx.now(), id);
  addEvent(ctx, student.id, { kind: 'application', actor, data: { applicationId: id, university: app.university, title: app.title, from: app.stage, to: input.stage, evidence: input.evidence ? EVIDENCE[input.evidence] : null, reason: input.reason } });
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
  if (app.share_state !== 'agreed') {
    const refusal = new Refusal(403, 'share_not_agreed', `Not shared. ${firstName(student.name)} has not agreed to share details with ${app.university}.`, { applicationId: id, target: student.id, alert: 'share_block' });
    throw refusal;
  }
  const fields = JSON.parse(app.share_fields) as ShareField[];
  if (app.shared_at && app.share_changed_at && app.shared_at >= app.share_changed_at) throw conflict(`Already shared with ${app.university}.`, 'already_done');
  ctx.db.run('UPDATE applications SET shared_at = ?, version = version + 1 WHERE id = ?', ctx.now(), id);
  addEvent(ctx, student.id, { kind: 'share', actor, forStudent: true, data: { applicationId: id, university: app.university, state: 'shared', fields, recipient: 'Test receiver', permissionVersion: app.share_version } });
  ctx.audit(actor, 'share.send', 'allowed', { target: student.id, detail: { applicationId: id, permissionVersion: app.share_version, fields, recipient: 'test_receiver' } });
  touchStudent(ctx, student);
  return { fields };
}
