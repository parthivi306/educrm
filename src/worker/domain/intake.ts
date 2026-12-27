import { CONSENT, COURSES, LANGUAGES, PERMISSION_CHANNELS, type Language } from '../../shared/domain.ts';
import { hideContacts, maskEmail, maskPhone, normaliseIndianMobile } from '../../shared/contacts.ts';
import { HOUR, MINUTE } from '../../shared/time.ts';
import type { Actor, Ctx, GuestActor } from '../context.ts';
import { newId, newToken, randomId } from '../kit/crypto.ts';
import { badRequest } from '../kit/refusal.ts';
import { allocate, teamForCourse } from './allocate.ts';
import { addEvent, firstName, markWaiting, studentById, touchStudent, type StudentRow } from './students.ts';

export interface EnquiryInput {
  submissionId: string;
  name: string;
  mobile: string;
  course: keyof typeof COURSES;
  university: string | null;
  language: Language;
  ledBy: 'self' | 'guardian';
  source: string;
  campaign: string | null;
}

export function saveContact(ctx: Ctx, studentId: string, kind: 'phone' | 'email', value: string, status: 'active' | 'offered' = 'active'): string {
  const ref = newId('ct');
  ctx.db.insert('contacts', {
    ref, student_id: studentId, kind, sealed: ctx.keys.seal(value, ref), masked: kind === 'phone' ? maskPhone(value) : maskEmail(value),
    fingerprint: ctx.keys.fingerprint(value), status, created_at: ctx.now(),
  });
  return ref;
}

export function openGuest(ctx: Ctx, studentId: string, options: { hours?: number; proven?: boolean } = {}): { gid: string; token: string; hours: number } {
  const gid = randomId(10);
  const token = newToken();
  const now = ctx.real();
  const hours = options.hours ?? 12;
  const from = ctx.db.one<{ id: number | null }>('SELECT MAX(id) AS id FROM events WHERE student_id = ?', studentId)?.id ?? 0;
  ctx.db.insert('guests', { gid, verifier: ctx.keys.verifier(token), student_id: studentId, proven: options.proven === false ? 0 : 1, from_event: from, created_at: now, expires_at: now + hours * HOUR });
  return { gid, token, hours };
}

/**
 * One door for the website form, the desk QR code and the kiosk.
 *
 * A matching number only suggests the same person. Families share phones, so the
 * enquiry becomes its own record and a counsellor decides. The visitor is told
 * nothing either way and never sees an earlier conversation.
 */
export function receiveEnquiry(ctx: Ctx, input: EnquiryInput, guest: GuestActor | null): { studentId: string; guest: { gid: string; token: string; hours: number } | null } {
  const mobile = normaliseIndianMobile(input.mobile);
  if (!mobile) throw badRequest('Enter a 10-digit Indian mobile number.', 'mobile');
  const name = input.name.replace(/\s+/g, ' ').trim();
  if (name.length < 2 || hideContacts(name).hidden.length) throw badRequest('Enter a full name.', 'name');
  const now = ctx.now();
  const print = ctx.keys.fingerprint(mobile);

  const repeat = ctx.db.one<{ student_id: string; created_at: number }>('SELECT student_id, created_at FROM enquiries WHERE submission_id = ?', input.submissionId);
  if (repeat) {
    const samePhone = ctx.db.one('SELECT 1 AS y FROM contacts WHERE student_id = ? AND fingerprint = ?', repeat.student_id, print);
    if (!samePhone || now - repeat.created_at > 10 * MINUTE) throw badRequest('This form was already sent. Please open it again.', 'already_sent');
    return { studentId: repeat.student_id, guest: openGuest(ctx, repeat.student_id) };
  }

  // Someone returning through their own private session is already known.
  const known = guest?.proven ? studentById(ctx, guest.id) : null;
  if (known && !known.merged_into) {
    addEnquiry(ctx, known.id, input, { kind: 'guest', id: known.id, gid: guest!.gid, proven: true, fromEvent: 0 });
    markWaiting(ctx, known.id);
    touchStudent(ctx, known);
    return { studentId: known.id, guest: null };
  }

  const twin = ctx.db.one<StudentRow>(
    `SELECT s.* FROM contacts c JOIN students s ON s.id = c.student_id WHERE c.fingerprint = ? AND c.status = 'active' AND s.merged_into IS NULL ORDER BY s.last_event_at DESC LIMIT 1`, print);
  const id = newId('st');
  const teamId = twin && input.course === 'unsure' ? twin.team_id : teamForCourse(ctx, input.course);
  ctx.db.insert('students', {
    id, name, language: input.language, course: input.course, university_pref: input.university, led_by: input.ledBy, team_id: teamId,
    source: input.source, created_at: now, last_in_at: now, waiting_since: now, last_event_at: now,
  });
  saveContact(ctx, id, 'phone', mobile);
  for (const channel of PERMISSION_CHANNELS)
    ctx.db.insert('permissions', { student_id: id, channel, state: 'granted', version: 1, wording_version: CONSENT.version, source: 'enquiry_form', changed_at: now });
  const session = openGuest(ctx, id);
  addEnquiry(ctx, id, input, { kind: 'guest', id, gid: session.gid, proven: true, fromEvent: 0 });
  if (twin) ctx.db.insert('reviews', { id: newId('rv'), kind: 'same_number', student_id: id, other_student_id: twin.id, team_id: teamId, created_at: now });
  allocate(ctx, id, twin?.owner_id && twin.team_id === teamId ? { prefer: twin.owner_id, preferWhy: 'Same number as a student you already help' } : {});
  return { studentId: id, guest: session };
}

function addEnquiry(ctx: Ctx, studentId: string, input: EnquiryInput, actor: Actor): void {
  const id = newId('en');
  ctx.db.insert('enquiries', {
    id, submission_id: input.submissionId, student_id: studentId, course: input.course, university_pref: input.university, source: input.source,
    campaign: input.campaign, consent_version: CONSENT.version, consent_text: CONSENT[input.language], created_at: ctx.now(),
  });
  addEvent(ctx, studentId, {
    kind: input.source === 'walk_in' ? 'visit' : 'enquiry', channel: input.source === 'walk_in' ? 'visit' : 'chat', direction: 'in', actor,
    data: { course: input.course, university: input.university, language: LANGUAGES[input.language], source: input.source, ledBy: input.ledBy },
  });
  ctx.audit(actor, 'enquiry.receive', 'done', { target: studentId, detail: { source: input.source, consentVersion: CONSENT.version } });
}

/** A counsellor or team lead answers "is this the same person?" */
export function resolveSameNumber(ctx: Ctx, actor: Actor, review: { id: string; student_id: string; other_student_id: string }, same: boolean): string {
  const now = ctx.now();
  if (ctx.db.run(`UPDATE reviews SET state = ?, decided_by = ?, decided_at = ? WHERE id = ? AND state = 'open'`, same ? 'same' : 'different', actor.id, now, review.id) !== 1) throw badRequest('Someone already answered this.', 'already_done');
  ctx.audit(actor, 'student.identity', 'done', { target: review.student_id, detail: { same, other: review.other_student_id } });
  const from = studentById(ctx, review.student_id)!;
  const into = studentById(ctx, review.other_student_id)!;
  if (!same) {
    addEvent(ctx, from.id, { kind: 'note', actor, body: 'Checked: a different person who shares this phone number.' });
    touchStudent(ctx, from);
    return from.id;
  }
  for (const table of ['events', 'enquiries', 'guests', 'suggestions', 'next_steps']) ctx.db.run(`UPDATE ${table} SET student_id = ? WHERE student_id = ?`, into.id, from.id);
  // The older record's choices stand. A new form must not quietly restore a withdrawn channel.
  ctx.db.run('DELETE FROM permissions WHERE student_id = ?', from.id);
  ctx.db.run(`UPDATE contacts SET status = 'retired' WHERE student_id = ?`, from.id);
  ctx.db.run(`UPDATE offers SET state = 'released', decided_at = ? WHERE student_id = ? AND state = 'offered'`, now, from.id);
  ctx.unschedule('offer_expiry', from.id);
  ctx.db.run('UPDATE students SET merged_into = ?, owner_id = NULL, version = version + 1 WHERE id = ?', into.id, from.id);
  ctx.db.run('UPDATE students SET waiting_since = IFNULL(waiting_since, ?), last_in_at = ?, version = version + 1 WHERE id = ?', from.waiting_since, from.last_in_at, into.id);
  addEvent(ctx, into.id, { kind: 'note', actor, body: `New enquiry joined to this record: same person, confirmed with ${firstName(into.name)}.` });
  touchStudent(ctx, from);
  touchStudent(ctx, into);
  return into.id;
}
