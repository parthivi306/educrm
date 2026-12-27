import { hideContacts, normaliseEmail, normaliseIndianMobile } from '../../shared/contacts.ts';
import { CHANNELS, COURSES, TEMPLATES, type Channel, type PermissionChannel, type SendState, type TemplateId } from '../../shared/domain.ts';
import { DAY, MINUTE, fullDate } from '../../shared/time.ts';
import { SYSTEM, type Actor, type Ctx, type Job, type StaffActor } from '../context.ts';
import { receiveFirstMessage, saveContact } from '../domain/intake.ts';
import { cleanText, ensureAccepted, isStopWord, reopenStudent, suggestFrom } from '../domain/pipeline.ts';
import { addEvent, firstName, markAnswered, markWaiting, patchEvent, permissionsOf, restage, setPermission, studentById, touchStudent, type StudentRow } from '../domain/students.ts';
import { newId, newToken } from '../kit/crypto.ts';
import { badRequest, conflict } from '../kit/refusal.ts';
import { onLineReport } from './calls.ts';
import { connected, fetchReceivedEmail, providerFor, readCallback, type Provider, type ProviderReport, type SendResult } from './providers.ts';

export interface ActionRow {
  id: string;
  client_id: string | null;
  student_id: string;
  staff_id: string;
  channel: Channel;
  contact_ref: string | null;
  template: TemplateId | null;
  body: string;
  state: SendState;
  reason: string | null;
  due_at: number;
  created_at: number;
  permission_version: number | null;
  transport: string | null;
  provider_ref: string | null;
  lookups: number;
  provider_calls: number;
  sent_at: number | null;
  settled_at: number | null;
  event_id: number | null;
}

export interface MessageInput {
  clientId: string;
  channel: 'chat' | 'whatsapp' | 'sms' | 'email';
  body: string;
  template: TemplateId | null;
  /** Office time. Null sends now. */
  sendAt: number | null;
}

// ── Before anything goes out ──────────────────────────────────────────────────

export function contactFor(ctx: Ctx, studentId: string, channel: Channel): { ref: string; masked: string } | null {
  const kind = channel === 'email' ? 'email' : 'phone';
  return ctx.db.one(`SELECT ref, masked FROM contacts WHERE student_id = ? AND kind = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`, studentId, kind);
}

/** WhatsApp allows free text only within 24 hours of the student's last WhatsApp message. */
export function whatsappOpenUntil(ctx: Ctx, studentId: string): number | null {
  const last = ctx.db.one<{ at: number }>(`SELECT at FROM events WHERE student_id = ? AND channel = 'whatsapp' AND direction = 'in' ORDER BY id DESC LIMIT 1`, studentId);
  return last && last.at + DAY > ctx.now() ? last.at + DAY : null;
}

function fillTemplate(ctx: Ctx, student: StudentRow, template: TemplateId, input: MessageInput): string {
  const programme = ctx.db.one<{ title: string }>(
    `SELECT p.title FROM applications a JOIN programmes p ON p.id = a.programme_id WHERE a.student_id = ? AND a.stage <> 'dropped' ORDER BY a.updated_at DESC LIMIT 1`, student.id)?.title;
  const step = ctx.db.one<{ due_at: number }>(`SELECT due_at FROM next_steps WHERE student_id = ? AND state = 'open'`, student.id)?.due_at;
  return TEMPLATES[template].text
    .replace('{name}', firstName(student.name))
    .replace('{programme}', programme ?? COURSES[student.course as keyof typeof COURSES]?.label ?? 'your programme')
    .replace('{date}', fullDate(template === 'callback_confirm' && step ? step : (input.sendAt ?? ctx.now()) + 3 * DAY));
}

/**
 * The one way out, for every text channel. The message is saved with its place on
 * the timeline first; sending is a separate step that checks permission again.
 */
export function queueMessage(ctx: Ctx, actor: StaffActor, student: StudentRow, input: MessageInput): { actionId: string; state: SendState } {
  const repeat = ctx.db.one<ActionRow>('SELECT * FROM actions WHERE client_id = ?', input.clientId);
  if (repeat) return { actionId: repeat.id, state: repeat.state };
  if (student.stage === 'closed') throw conflict('This student is closed. Reopen the record first.', 'closed');

  const body = input.template ? fillTemplate(ctx, student, input.template, input) : cleanText(ctx, actor, input.body);
  const now = ctx.now();
  const due = input.sendAt ?? now;
  if (due < now - MINUTE) throw badRequest('Choose a time that has not passed.', 'past');
  if (due > now + 90 * DAY) throw badRequest('Choose a time within 90 days.', 'too_far');

  let contact: { ref: string } | null = null;
  let version: number | null = null;
  if (!connected(ctx.env, ctx.isDemo, input.channel)) throw badRequest(`No ${CHANNELS[input.channel]} account is connected yet.`, 'channel_off');
  if (input.channel !== 'chat') {
    const permission = permissionsOf(ctx, student.id)[input.channel];
    if (permission?.state !== 'granted') throw badRequest(`${firstName(student.name)} has not agreed to ${CHANNELS[input.channel]}. Choose a channel they agreed to.`, 'no_permission');
    contact = contactFor(ctx, student.id, input.channel);
    if (!contact) throw badRequest(`${firstName(student.name)} has not shared ${input.channel === 'email' ? 'an email address' : 'a phone number'} yet.`, 'no_contact');
    version = permission.version;
    if (input.channel === 'sms' && !input.template) throw badRequest('SMS in India must use a registered template. Pick one of the templates.', 'template_needed');
    if (input.channel === 'whatsapp' && !input.template && !whatsappOpenUntil(ctx, student.id)) throw badRequest('More than 24 hours have passed since their last WhatsApp message. Pick an approved template.', 'template_needed');
  } else if (due > now) throw badRequest('Web chat is sent right away. Choose WhatsApp, SMS or email to schedule.', 'chat_now');

  ensureAccepted(ctx, actor, student);
  const id = newId('ac');
  const chat = input.channel === 'chat';
  const state: SendState = chat ? 'saved' : 'queued';
  const eventId = addEvent(ctx, student.id, {
    kind: 'message', channel: input.channel, direction: 'out', actor, body, actionId: id, forStudent: chat,
    data: { state: chat || due > now ? state : 'sending', dueAt: due > now ? due : null, template: input.template },
  });
  ctx.db.insert('actions', {
    id, client_id: input.clientId, student_id: student.id, staff_id: actor.id, channel: input.channel, contact_ref: contact?.ref ?? null, template: input.template,
    body, state, due_at: due, created_at: now, permission_version: version, log_from: ctx.lastEntry(), transport: chat ? 'live' : null, event_id: eventId, ...(chat ? { sent_at: now } : {}),
  });
  if (!chat) ctx.schedule('dispatch', id, due);
  // A link to the private page is no answer to what the student asked.
  if (due <= now && input.template !== 'open_link') markAnswered(ctx, student.id);
  restage(ctx, student.id, 'Reply received');
  touchStudent(ctx, student);
  return { actionId: id, state };
}

// ── The moment of sending ─────────────────────────────────────────────────────

function settle(ctx: Ctx, action: Pick<ActionRow, 'id' | 'event_id' | 'student_id'>, state: SendState, reason: string | null, extra: Record<string, unknown> = {}, ref: string | null = null): void {
  if (ref) ctx.db.run('UPDATE actions SET state = ?, reason = ?, settled_at = ?, provider_ref = ? WHERE id = ?', state, reason, ctx.now(), ref, action.id);
  else ctx.db.run('UPDATE actions SET state = ?, reason = ?, settled_at = ? WHERE id = ?', state, reason, ctx.now(), action.id);
  patchEvent(ctx, action.event_id, { state, reason, ...extra });
  // Only the open timeline shows this. The queues stay as they are.
  ctx.touch(`student:${action.student_id}`);
}

/** Every condition is read again here. What was true when the message was written is not enough. */
function mayStillSend(ctx: Ctx, action: ActionRow, student: StudentRow): { ok: true } | { ok: false; state: 'blocked' | 'held' | 'cancelled'; reason: string; code: string } {
  if (student.stage === 'closed') return { ok: false, state: 'cancelled', reason: 'Student closed', code: 'student_closed' };
  if (!connected(ctx.env, ctx.isDemo, action.channel)) return { ok: false, state: 'blocked', reason: `No ${CHANNELS[action.channel]} account is connected`, code: 'channel_off' };
  const permission = permissionsOf(ctx, student.id)[action.channel as PermissionChannel];
  if (permission?.state !== 'granted') return { ok: false, state: 'blocked', reason: 'Permission withdrawn', code: 'permission_withdrawn' };
  const covers = student.owner_id === action.staff_id || (student.cover_id === action.staff_id && (student.cover_until ?? 0) > ctx.now());
  if (!covers) return { ok: false, state: 'held', reason: 'The student moved to someone else', code: 'reassigned' };
  if (ctx.db.one<{ status: string }>('SELECT status FROM staff WHERE id = ?', action.staff_id)?.status !== 'active') return { ok: false, state: 'held', reason: 'The sender’s account is off', code: 'sender_off' };
  if (!ctx.db.one(`SELECT 1 AS y FROM contacts WHERE ref = ? AND student_id = ? AND status = 'active'`, action.contact_ref, student.id)) return { ok: false, state: 'held', reason: 'That contact is no longer current', code: 'contact_changed' };
  return { ok: true };
}

export function onDispatch(ctx: Ctx, job: Job): void | (() => Promise<void>) {
  const action = ctx.db.one<ActionRow>(`SELECT * FROM actions WHERE id = ? AND state = 'queued'`, job.ref);
  if (!action) return;
  const student = studentById(ctx, action.student_id)!;
  const verdict = mayStillSend(ctx, action, student);
  if (!verdict.ok) {
    // Refused before the contact is decrypted and before any provider is involved.
    settle(ctx, action, verdict.state, verdict.reason);
    ctx.audit(SYSTEM, 'message.dispatch', 'refused', { target: student.id, reason: verdict.code, detail: { actionId: action.id, channel: action.channel, contactLookups: 0, providerCalls: 0 } });
    if (verdict.code === 'permission_withdrawn') ctx.alert('consent_block', { staffId: action.staff_id, studentId: student.id, actionId: action.id });
    return;
  }
  let out: Outgoing | null;
  try {
    out = prepare(ctx, action);
  } catch (error) {
    console.error('message not prepared', error instanceof Error ? error.message : 'unknown');
    return settle(ctx, action, 'failed', 'This contact could not be read');
  }
  if (!out) {
    settle(ctx, action, 'blocked', 'Only the contacts in the pilot receive messages for now');
    return ctx.audit(SYSTEM, 'message.dispatch', 'refused', { target: student.id, reason: 'not_in_pilot', detail: { actionId: action.id, channel: action.channel, providerCalls: 0 } });
  }
  const { provider } = out;
  ctx.db.run(`UPDATE actions SET state = 'sending', sent_at = ?, lookups = lookups + 1, provider_calls = provider_calls + 1, transport = ? WHERE id = ?`, ctx.now(), provider.transport, action.id);
  ctx.audit(SYSTEM, 'message.dispatch', 'allowed', { target: student.id, detail: { actionId: action.id, channel: action.channel, permissionVersion: permissionsOf(ctx, student.id)[action.channel as PermissionChannel]!.version } });
  // If this object stops mid-send, the job below marks the message unknown. It is never sent twice.
  ctx.schedule('send_lost', action.id, ctx.real() + MINUTE, { real: true });
  const ready = out;
  return () => handOver(ctx, action, ready);
}

interface Outgoing {
  to: string;
  text: string;
  provider: Provider;
}
/**
 * The only place where a phone number or email is decrypted for a message. It runs in the
 * same transaction as the permission check, so nothing can change between the two.
 */
function prepare(ctx: Ctx, action: ActionRow): Outgoing | null {
  const { sealed } = ctx.db.one<{ sealed: string }>('SELECT sealed FROM contacts WHERE ref = ?', action.contact_ref)!;
  const to = ctx.keys.open(sealed, action.contact_ref!);
  const provider = providerFor(ctx.env, ctx.isDemo, action.channel, to);
  if (!provider) return null;
  // A private link is created here, so it exists only in the message to the student.
  const text = action.body.includes('{link}') ? action.body.replace('{link}', invite(ctx, action.student_id, action.staff_id)) : action.body;
  return { to, text, provider };
}

async function handOver(ctx: Ctx, action: ActionRow, { to, text, provider }: Outgoing): Promise<void> {
  const result: SendResult = await provider.send(ctx, { actionId: action.id, channel: action.channel, to, subject: 'Your enquiry with EduCRM', text });
  ctx.commit(() => {
    ctx.unschedule('send_lost', action.id);
    const ref = 'ref' in result ? (result.ref ?? null) : null;
    // A fast callback may already have confirmed delivery.
    if (ctx.db.one<{ state: string }>('SELECT state FROM actions WHERE id = ?', action.id)?.state !== 'sending') {
      if (ref) ctx.db.run('UPDATE actions SET provider_ref = ? WHERE id = ?', ref, action.id);
      return;
    }
    settle(ctx, action, result.state, result.state === 'accepted' ? null : result.reason, { transport: provider.transport }, ref);
    ctx.audit({ kind: 'provider', id: provider.name }, 'message.handover', 'done', { target: action.student_id, detail: { actionId: action.id, result: result.state } });
  });
}

export function onSendLost(ctx: Ctx, job: Job): void {
  const action = ctx.db.one<ActionRow>(`SELECT * FROM actions WHERE id = ? AND state = 'sending'`, job.ref);
  if (action) settle(ctx, action, 'unknown', 'The result was not received');
}

export function invite(ctx: Ctx, studentId: string, issuedBy: string, purpose = 'chat'): string {
  const token = newToken();
  ctx.db.insert('invitations', { verifier: ctx.keys.verifier(token), student_id: studentId, purpose, issued_by: issuedBy, expires_at: ctx.real() + 30 * MINUTE });
  // The token sits after "#", so it never reaches a server log or a referrer.
  return `${ctx.env.STUDENT_ORIGIN}/i/${ctx.id}#${token}`;
}

/**
 * Sends a one-time link to the phone itself, on the first channel the student
 * allows. Whoever holds that phone gets in, and nobody else.
 */
export function sendPrivateLink(ctx: Ctx, actor: StaffActor, student: StudentRow): 'whatsapp' | 'sms' | null {
  const allowed = permissionsOf(ctx, student.id);
  const channel = (['whatsapp', 'sms'] as const).find((c) => connected(ctx.env, ctx.isDemo, c) && allowed[c]?.state === 'granted' && contactFor(ctx, student.id, c));
  if (channel) queueMessage(ctx, actor, student, { clientId: newId('ln'), channel, body: '', template: 'open_link', sendAt: null });
  return channel ?? null;
}

export function cancelAction(ctx: Ctx, actor: StaffActor, student: StudentRow, actionId: string): void {
  const action = ctx.db.one<ActionRow>(`SELECT * FROM actions WHERE id = ? AND student_id = ? AND state IN ('queued','held')`, actionId, student.id);
  if (!action) throw conflict('This message can no longer be cancelled.', 'too_late');
  ctx.unschedule('dispatch', action.id);
  settle(ctx, action, 'cancelled', `Cancelled by ${firstName(actor.name)}`);
  ctx.audit(actor, 'message.cancel', 'done', { target: student.id, detail: { actionId } });
}

/** A held message is reviewed by the new owner, who then becomes its sender. */
export function releaseAction(ctx: Ctx, actor: StaffActor, student: StudentRow, actionId: string): void {
  const action = ctx.db.one<ActionRow>(`SELECT * FROM actions WHERE id = ? AND student_id = ? AND state = 'held'`, actionId, student.id);
  if (!action) throw conflict('This message is not waiting for review.', 'too_late');
  const due = Math.max(ctx.now(), action.due_at);
  ctx.db.run(`UPDATE actions SET state = 'queued', staff_id = ?, reason = NULL, due_at = ?, settled_at = NULL WHERE id = ?`, actor.id, due, action.id);
  patchEvent(ctx, action.event_id, { state: 'queued', reason: null, dueAt: due });
  ctx.unschedule('dispatch', action.id);
  ctx.schedule('dispatch', action.id, due);
  ctx.audit(actor, 'message.release', 'done', { target: student.id, detail: { actionId } });
  touchStudent(ctx, student);
}

// ── What comes back ───────────────────────────────────────────────────────────

/** One entrance for provider callbacks. Unsigned or altered ones are dropped and logged. */
export async function handleCallback(ctx: Ctx, provider: string, url: string, headers: Headers, raw: string): Promise<number> {
  const reports = readCallback(ctx, provider, url, headers, raw);
  if (!reports) {
    ctx.commit(() => ctx.audit({ kind: 'provider', id: provider.slice(0, 20) }, 'callback.receive', 'refused', { reason: 'bad_signature' }));
    return 403;
  }
  for (const report of reports) {
    if (report.type === 'message' && report.fetchEmail) report.text = await fetchReceivedEmail(ctx.env, report.fetchEmail);
    ctx.commit(() => {
      const first = ctx.db.run('INSERT INTO provider_events (id, provider, received_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING', `${provider}:${report.eventId}`, provider, ctx.real()) === 1;
      if (!first) return; // The provider repeated itself. Nothing changes.
      if (report.type === 'status') applyStatus(ctx, provider, report);
      else if (report.type === 'call') onLineReport(ctx, report);
      else receiveText(ctx, provider, report);
    });
  }
  return 200;
}

const RANK: Partial<Record<SendState, number>> = { sending: 0, unknown: 1, accepted: 1, failed: 2, delivered: 3 };

function applyStatus(ctx: Ctx, provider: string, report: Extract<ProviderReport, { type: 'status' }>): void {
  const action = ctx.db.one<ActionRow>('SELECT * FROM actions WHERE provider_ref = ?', report.ref);
  if (!action || (RANK[report.state] ?? 0) <= (RANK[action.state] ?? 9)) return;
  settle(ctx, action, report.state, action.state === 'unknown' ? 'Confirmed later by the provider' : (report.reason ?? null));
  ctx.audit({ kind: 'provider', id: provider }, 'message.status', 'done', { target: action.student_id, detail: { actionId: action.id, state: report.state } });
}

function receiveText(ctx: Ctx, provider: string, report: Extract<ProviderReport, { type: 'message' }>): void {
  const address = report.channel === 'email' ? normaliseEmail(report.from) : normaliseIndianMobile(report.from, ctx.isDemo);
  const actor: Actor = { kind: 'provider', id: provider };
  const matches = address
    ? ctx.db.all<StudentRow>(`SELECT DISTINCT s.* FROM contacts c JOIN students s ON s.id = c.student_id WHERE c.fingerprint = ? AND c.status = 'active' AND s.merged_into IS NULL`, ctx.keys.fingerprint(address))
    : [];
  if (!matches.length) {
    const wanted = address && report.text.trim() && !isStopWord(report.text);
    const fresh = wanted ? receiveFirstMessage(ctx, actor, { id: `${provider}:${report.eventId}`, channel: report.channel, address, name: report.name ?? null, text: report.text }) : null;
    if (fresh) receiveFromStudent(ctx, fresh, report.channel, report.text, actor);
    else ctx.audit(actor, 'message.receive', 'refused', { reason: 'unknown_sender', detail: { channel: report.channel } });
    return;
  }
  let student = matches[0]!;
  if (matches.length > 1) {
    // A shared family number. Only a recent message from us on this channel settles who is replying.
    const recent = matches.filter((m) => ctx.db.one(`SELECT 1 AS y FROM events WHERE student_id = ? AND channel = ? AND direction = 'out' AND at > ? LIMIT 1`, m.id, report.channel, ctx.now() - 3 * DAY));
    if (recent.length !== 1) {
      const safe = hideContacts(report.text.slice(0, 4000)).text;
      ctx.db.insert('reviews', { id: newId('rv'), kind: 'shared_message', student_id: matches[0]!.id, other_student_id: matches[1]!.id, team_id: matches[0]!.team_id, data: JSON.stringify({ channel: report.channel, text: safe }), created_at: ctx.now() });
      ctx.audit(actor, 'message.receive', 'done', { reason: 'held_shared_number', target: matches[0]!.id });
      for (const m of matches) touchStudent(ctx, m);
      return;
    }
    student = recent[0]!;
  }
  receiveFromStudent(ctx, student, report.channel, report.text, actor);
}

/** Anything a student writes, on any channel, ends up here. */
export function receiveFromStudent(ctx: Ctx, student: StudentRow, channel: Channel, text: string, actor: Actor): number {
  const { text: safe, hidden } = hideContacts(text.slice(0, 4000).trim());
  if (student.stage === 'closed') reopenStudent(ctx, SYSTEM, student, 'The student wrote again');
  const eventId = addEvent(ctx, student.id, { kind: 'message', channel, direction: 'in', actor, body: safe, forStudent: channel === 'chat' });
  if (isStopWord(text) && channel !== 'chat') setPermission(ctx, actor, student, channel as PermissionChannel, false, 'stop_message', 0);
  else {
    markWaiting(ctx, student.id);
    suggestFrom(ctx, student.id, eventId, safe);
  }
  for (const found of hidden) {
    const value = found.kind === 'phone' ? normaliseIndianMobile(found.value) : found.kind === 'email' ? normaliseEmail(found.value) : null;
    if (!value || ctx.db.one('SELECT 1 AS y FROM contacts WHERE student_id = ? AND fingerprint = ?', student.id, ctx.keys.fingerprint(value))) continue;
    // Kept, encrypted, but unused until the student confirms it on their own page.
    saveContact(ctx, student.id, found.kind === 'phone' ? 'phone' : 'email', value, 'offered');
  }
  restage(ctx, student.id, 'The student replied');
  ctx.audit(actor, 'message.receive', 'done', { target: student.id, detail: { channel, ...(hidden.length ? { contactsHidden: hidden.length } : {}) } });
  touchStudent(ctx, student);
  return eventId;
}
