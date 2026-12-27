import { hideContacts } from '../../shared/contacts.ts';
import { COURSES, type CourseId, type Language, type PermissionChannel } from '../../shared/domain.ts';
import { guessCourse, guessLanguage } from '../../shared/firstMessage.ts';
import type { Ctx, StaffActor } from '../context.ts';
import { invite, receiveFromStudent } from '../gateway/gateway.ts';
import { newId, newToken, sameText } from '../kit/crypto.ts';
import { badRequest, conflict } from '../kit/refusal.ts';
import { receiveEnquiry } from './intake.ts';
import { studentById } from './students.ts';

/**
 * A form on the office's own website. Its server hands over each enquiry with a key.
 * That key can add an enquiry and do nothing else: no answer ever holds a name, a number or a list.
 */
interface FormRow {
  id: string;
  label: string;
  verifier: string;
  consent_text: string;
  channels: string;
  created_at: number;
  closed_at: number | null;
  received: number;
  last_at: number | null;
}

export function connectForm(ctx: Ctx, actor: StaffActor, input: { label: string; consent: string; channels: PermissionChannel[] }): { id: string; key: string } {
  const channels = [...new Set(input.channels)];
  if (!channels.length) throw badRequest('Choose what the sentence allows.', 'channels');
  const id = newId('wf');
  const secret = newToken();
  ctx.db.insert('forms', { id, label: input.label, verifier: ctx.keys.verifier(secret), consent_text: input.consent, channels: JSON.stringify(channels), created_by: actor.id, created_at: ctx.now() });
  ctx.audit(actor, 'form.connect', 'done', { target: id, detail: { form: input.label, channels } });
  ctx.touch('devices');
  return { id, key: `${id}.${secret}` };
}

export function closeForm(ctx: Ctx, actor: StaffActor, id: string): void {
  if (ctx.db.run('UPDATE forms SET closed_at = ? WHERE id = ? AND closed_at IS NULL', ctx.now(), id) !== 1) throw conflict('This form is switched off already.', 'already_done');
  ctx.audit(actor, 'form.close', 'done', { target: id });
  ctx.touch('devices');
}

export const formList = (ctx: Ctx) =>
  ctx.db.all<FormRow>('SELECT * FROM forms ORDER BY closed_at IS NOT NULL, created_at DESC LIMIT 40').map((f) => ({ id: f.id, label: f.label, channels: JSON.parse(f.channels) as PermissionChannel[], createdAt: f.created_at, closedAt: f.closed_at, received: f.received, lastAt: f.last_at }));

/** The form behind "Authorization: Bearer <key>", if the key is right and still switched on. */
export function formFor(ctx: Ctx, authorization: string | null): FormRow | null {
  const [, id, secret] = /^Bearer (wf_[0-9a-z]{16})\.([\w-]{43})$/.exec(authorization ?? '') ?? [];
  const form = id ? ctx.db.one<FormRow>('SELECT * FROM forms WHERE id = ? AND closed_at IS NULL', id) : null;
  return form && sameText(form.verifier, ctx.keys.verifier(secret!)) ? form : null;
}

export interface Lead {
  id: string;
  name: string;
  mobile: string;
  course: string;
  university: string;
  language: string;
  guardian: boolean;
  message: string;
  source: string;
  campaign: string | null;
}
const LINK_MINUTES = 30;
/** Marks a link that goes to the very person who just filled in the form. */
export const OWN_ENQUIRY = 'own_enquiry';

export function saveLead(ctx: Ctx, form: FormRow, lead: Lead): { ok: true; saved: 'new' | 'already'; link?: string; linkMinutes?: number } {
  // A website that never got our answer sends the same enquiry again. Its id is kept only as a fingerprint, because some use the email address.
  const submissionId = `form:${ctx.keys.fingerprint(`${form.id}:${lead.id}`)}`;
  if (ctx.db.one('SELECT 1 AS y FROM enquiries WHERE submission_id = ?', submissionId)) return { ok: true, saved: 'already' };
  const typed = lead.course.trim().toLowerCase();
  const course: CourseId = typed in COURSES ? (typed as CourseId) : guessCourse(lead.course);
  const language: Language = /^(hi|hindi|हिंदी|हिन्दी)$/i.test(lead.language) ? 'hi' : /^(en|english)$/i.test(lead.language) ? 'en' : guessLanguage(lead.message);
  const { studentId } = receiveEnquiry(
    ctx,
    { submissionId, name: lead.name, mobile: lead.mobile, course, university: hideContacts(lead.university).text || null, language, ledBy: lead.guardian ? 'guardian' : 'self', source: lead.source || 'website', campaign: lead.campaign },
    null,
    // A course we don't know stays readable, so the counsellor can ask about it.
    { id: form.id, consent: form.consent_text, channels: JSON.parse(form.channels) as PermissionChannel[], asked: course === 'unsure' && typed && typed !== 'unsure' ? hideContacts(lead.course).text : null },
  );
  if (lead.message) receiveFromStudent(ctx, studentById(ctx, studentId)!, 'chat', lead.message, { kind: 'guest', id: studentId, gid: '', fromEvent: 0 });
  ctx.db.run('UPDATE forms SET received = received + 1, last_at = ? WHERE id = ?', ctx.now(), form.id);
  ctx.touch('devices');
  return { ok: true, saved: 'new', link: invite(ctx, studentId, form.id, OWN_ENQUIRY), linkMinutes: LINK_MINUTES };
}
