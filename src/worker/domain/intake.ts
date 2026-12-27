import { CONSENT, COURSES, LANGUAGES, PERMISSION_CHANNELS, type Channel, type Language, type PermissionChannel } from '../../shared/domain.ts';
import { hideContacts, maskEmail, maskPhone, normaliseIndianMobile } from '../../shared/contacts.ts';
import { guessCourse, guessLanguage, readName } from '../../shared/firstMessage.ts';
import { HOUR, MINUTE } from '../../shared/time.ts';
import { SYSTEM, type Actor, type Ctx, type GuestActor } from '../context.ts';
import { newId, newToken, randomId } from '../kit/crypto.ts';
import { badRequest } from '../kit/refusal.ts';
import { allocate, teamForCourse } from './allocate.ts';
import { addEvent, markWaiting, studentById, touchStudent, type StudentRow } from './students.ts';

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
/** The office's own website asked for consent in its own words, so those words are kept, and only the channels they name are allowed. */
export interface OutsideForm {
  id: string;
  consent: string;
  channels: PermissionChannel[];
  /** The course as the visitor wrote it, when it isn't one we know. */
  asked: string | null;
}

export function saveContact(ctx: Ctx, studentId: string, kind: 'phone' | 'email', value: string, status: 'active' | 'offered' = 'active'): string {
  const ref = newId('ct');
  ctx.db.insert('contacts', {
    ref, student_id: studentId, kind, sealed: ctx.keys.seal(value, ref), masked: kind === 'phone' ? maskPhone(value) : maskEmail(value),
    fingerprint: ctx.keys.fingerprint(value), status, created_at: ctx.now(),
  });
  return ref;
}

const GUEST_HOURS = 12;
/** A private page shows what is said from now on. Only the visitor whose own form made the record sees it from the start. */
export function openGuest(ctx: Ctx, studentId: string, fromStart = false): { gid: string; token: string; hours: number } {
  const gid = randomId(10);
  const token = newToken();
  const now = ctx.real();
  const from = fromStart ? 0 : (ctx.db.one<{ id: number | null }>('SELECT MAX(id) AS id FROM events WHERE student_id = ?', studentId)?.id ?? 0);
  ctx.db.insert('guests', { gid, verifier: ctx.keys.verifier(token), student_id: studentId, from_event: from, created_at: now, expires_at: now + GUEST_HOURS * HOUR });
  return { gid, token, hours: GUEST_HOURS };
}

// ── The form: website, desk code and desk tablet ──────────────────────────────

/**
 * A matching number only suggests the same person. Families share phones, so the
 * enquiry becomes its own record and a counsellor decides. The visitor is told
 * nothing either way and never sees an earlier conversation.
 */
export function receiveEnquiry(ctx: Ctx, input: EnquiryInput, guest: GuestActor | null, form: OutsideForm | null = null): { studentId: string; guest: { gid: string; token: string; hours: number } | null } {
  const mobile = normaliseIndianMobile(input.mobile, ctx.isDemo);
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
  const known = guest ? studentById(ctx, guest.id) : null;
  if (known && !known.merged_into) {
    addEnquiry(ctx, known.id, input, guest!);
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
  for (const channel of form?.channels ?? PERMISSION_CHANNELS)
    ctx.db.insert('permissions', { student_id: id, channel, state: 'granted', version: 1, wording_version: form ? OUTSIDE_WORDING : CONSENT.version, source: form ? 'website_form' : 'enquiry_form', changed_at: now });
  const session = form ? null : openGuest(ctx, id);
  addEnquiry(ctx, id, input, { kind: 'guest', id, gid: session?.gid ?? '', fromEvent: 0 }, form);
  if (twin) ctx.db.insert('reviews', { id: newId('rv'), kind: 'same_number', student_id: id, other_student_id: twin.id, team_id: teamId, created_at: now });
  allocate(ctx, id, twin?.owner_id && twin.team_id === teamId ? { prefer: twin.owner_id, preferWhy: 'Same number as a student you already help' } : {});
  return { studentId: id, guest: session };
}

/** Our own wordings are numbered from 2. The text itself is stored with every enquiry. */
const OUTSIDE_WORDING = 1;
function addEnquiry(ctx: Ctx, studentId: string, input: EnquiryInput, actor: Actor, form: OutsideForm | null = null): void {
  const wording = form ? OUTSIDE_WORDING : CONSENT.version;
  ctx.db.insert('enquiries', {
    id: newId('en'), submission_id: input.submissionId, student_id: studentId, course: input.course, university_pref: input.university, source: input.source,
    campaign: input.campaign, consent_version: wording, consent_text: form?.consent ?? CONSENT[input.language], created_at: ctx.now(),
  });
  addEvent(ctx, studentId, {
    kind: input.source === 'walk_in' ? 'visit' : 'enquiry', channel: input.source === 'walk_in' ? 'visit' : 'chat', direction: 'in', actor, forStudent: true,
    data: { course: input.course, university: input.university, language: LANGUAGES[input.language], source: input.source, ledBy: input.ledBy, ...(form?.asked ? { asked: form.asked } : {}) },
  });
  ctx.audit(actor, 'enquiry.receive', 'done', { target: studentId, detail: { source: input.source, consentVersion: wording, ...(form ? { form: form.id } : {}) } });
}

// ── Someone who simply writes in ──────────────────────────────────────────────

export interface FirstMessage {
  id: string;
  channel: Extract<Channel, 'whatsapp' | 'sms' | 'email'>;
  /** Already normalised. */
  address: string;
  name: string | null;
  text: string;
}
/** More than this in an hour is a flood, not a busy day. The rest are logged and not stored. */
const FIRST_MESSAGES_PER_HOUR = 60;
const ROBOT = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounces?|notifications?|newsletter)\b/i;

/**
 * An unknown number or address writes first. It becomes an enquiry like any other,
 * but they agreed to nothing beyond this conversation: we may answer on the channel
 * they chose, and every other channel stays off until they allow it themselves.
 */
export function receiveFirstMessage(ctx: Ctx, actor: Actor, m: FirstMessage): StudentRow | null {
  const now = ctx.now();
  const lately = ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM enquiries WHERE consent_version = 0 AND created_at > ?', now - HOUR)!.n;
  if (lately >= FIRST_MESSAGES_PER_HOUR || ROBOT.test(m.address)) return null;
  const course = guessCourse(m.text);
  const language = guessLanguage(m.text);
  const teamId = teamForCourse(ctx, course);
  const id = newId('st');
  ctx.db.insert('students', {
    id, name: readName(m.name) ?? guestName(ctx, m.address), language, course, led_by: 'unknown', team_id: teamId,
    source: m.channel, created_at: now, last_in_at: now, waiting_since: now, last_event_at: now,
  });
  saveContact(ctx, id, m.channel === 'email' ? 'email' : 'phone', m.address);
  ctx.db.insert('permissions', { student_id: id, channel: m.channel, state: 'granted', version: 1, wording_version: 0, source: 'wrote_first', changed_at: now });
  ctx.db.insert('enquiries', {
    id: newId('en'), submission_id: `first:${m.id}`, student_id: id, course, source: m.channel, consent_version: 0, consent_text: 'Wrote to the office first. No form was filled in.', created_at: now,
  });
  addEvent(ctx, id, { kind: 'first', channel: m.channel, actor: SYSTEM });
  ctx.audit(actor, 'enquiry.receive', 'done', { target: id, detail: { source: m.channel, consentVersion: 0 } });
  allocate(ctx, id);
  return studentById(ctx, id);
}

/** "Guest 274" until somebody learns the real name. The digits only tell two guests apart. */
function guestName(ctx: Ctx, address: string): string {
  const mark = [...ctx.keys.fingerprint(address)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 900, 7);
  return `Guest ${100 + mark}`;
}
export const isGuestName = (name: string) => /^Guest \d{3}$/.test(name);
