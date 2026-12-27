import { z } from 'zod';
import { normaliseEmail } from '../../shared/contacts.ts';
import { CONSENT, COURSES, LANGUAGES, PERMISSION_CHANNELS } from '../../shared/domain.ts';
import { HOUR, isOpen, nextOpen } from '../../shared/time.ts';
import { readCookie } from '../access/gate.ts';
import { maskIp } from '../access/network.ts';
import type { Incoming } from '../access/proof.ts';
import type { Ctx, GuestActor } from '../context.ts';
import { applicationsOf, decideShare, pickProgramme } from '../domain/applications.ts';
import { eraseStudent } from '../domain/erase.ts';
import { OWN_ENQUIRY } from '../domain/forms.ts';
import { openGuest, receiveEnquiry, saveContact } from '../domain/intake.ts';
import { addEvent, firstName, permissionsOf, setPermission, studentById, touchStudent, type StudentRow } from '../domain/students.ts';
import { callById, endCall, icePlan, onRealLine, reportConnected, setAnswer, type CallRow } from '../gateway/calls.ts';
import { handleCallback, receiveFromStudent } from '../gateway/gateway.ts';
import { callRoute, signSimulator } from '../gateway/providers.ts';
import { newId, sameText } from '../kit/crypto.ts';
import { isLocal } from '../kit/host.ts';
import { Refusal, badRequest, conflict } from '../kit/refusal.ts';

/** The student's page never touches a staff route. It can reach one student and nothing else. */
export interface StudentCall<B = unknown> {
  id: string;
  body: B;
  incoming: Incoming;
}
export interface StudentRoute {
  method: 'GET' | 'POST';
  path: string;
  body: z.ZodType | null;
  run: (ctx: Ctx, guest: GuestActor, student: StudentRow, call: StudentCall) => unknown;
  slow?: (ctx: Ctx, call: StudentCall) => Promise<unknown>;
}

const cookieName = (gid: string) => `eg_${gid}`;
export function guestCookie(incoming: Incoming, g: { gid: string; token: string; hours: number }): string {
  const secure = incoming.url.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName(g.gid)}=${g.token}; Path=/api/student; HttpOnly; SameSite=Strict; Max-Age=${g.hours * 3600}${secure}`;
}

export function guestFrom(ctx: Ctx, incoming: Incoming): GuestActor | null {
  const gid = incoming.headers.get('x-guest') ?? '';
  const token = /^[0-9a-z]{10}$/.test(gid) ? readCookie(incoming.headers.get('cookie'), cookieName(gid)) : null;
  if (!token) return null;
  const row = ctx.db.one<{ verifier: string; student_id: string; from_event: number; expires_at: number; ended_at: number | null; end_reason: string | null }>('SELECT * FROM guests WHERE gid = ?', gid);
  if (!row || !sameText(row.verifier, ctx.keys.verifier(token))) return null;
  // Says nothing about an earlier record, in case this browser belongs to somebody else.
  if (row.end_reason === 'joined') throw new Refusal(401, 'use_phone_link', 'Please continue from the private link sent to your phone.');
  if (row.ended_at || row.expires_at < ctx.real()) return null;
  return { kind: 'guest', id: row.student_id, gid, fromEvent: row.from_event };
}

// ── Before there is a session ─────────────────────────────────────────────────

const recent = new Map<string, number[]>();
/** Public form: a small allowance per network, so one visitor can't flood the queue. */
export function pace(ctx: Ctx, key: string, limit: number, minutes: number): void {
  const now = ctx.real();
  const list = (recent.get(key) ?? []).filter((t) => now - t < minutes * 60_000);
  if (list.length >= limit) throw new Refusal(429, 'slow_down', 'Too many forms from this connection. Please try again in a few minutes.');
  list.push(now);
  if (recent.size > 2000) recent.clear();
  recent.set(key, list);
}

export function formInfo(ctx: Ctx) {
  const now = ctx.now();
  return {
    demo: ctx.isDemo, now, open: isOpen(now), nextOpen: nextOpen(now), courses: COURSES, languages: LANGUAGES, consent: CONSENT,
    universities: ctx.db.all<{ id: string; name: string; city: string }>('SELECT id, name, city FROM universities ORDER BY name'),
  };
}

export const enquirySchema = z.object({
  submissionId: z.string().min(16).max(64),
  name: z.string().trim().min(2, 'Enter your full name.').max(80),
  mobile: z.string().trim().min(10, 'Enter a 10-digit mobile number.').max(20),
  course: z.enum(Object.keys(COURSES) as [keyof typeof COURSES]),
  university: z.string().max(80).nullable().default(null),
  language: z.enum(['hi', 'en']),
  ledBy: z.enum(['self', 'guardian'], 'Tell us whether you are 18 or older, or a parent or guardian.'),
  consent: z.literal(true, 'Please tick the box so a counsellor may contact you.'),
  source: z.string().max(30).regex(/^[a-z0-9_-]*$/).default('website'),
  campaign: z.string().max(60).regex(/^[\w .-]*$/).nullable().default(null),
  /** Hidden from people. Only a form-filling bot answers it. */
  website: z.string().max(200).default(''),
  /** Set on the shared desk tablet, where nobody may be left signed in. */
  kiosk: z.boolean().default(false),
});

const text = (max: number) => z.string().trim().max(max).default('');
/** What another website sends. Names are the ones a website developer would expect, and only three are needed. */
export const leadSchema = z.object({
  id: z.union([z.string().trim().min(1), z.number()], 'Send your own "id" for this enquiry. Then a repeat is saved only once.').transform(String).pipe(z.string().max(80)),
  name: z.string('Send the "name".').trim().min(2, 'Send the full "name".').max(80),
  mobile: z.union([z.string(), z.number()], 'Send the "mobile" number.').transform(String).pipe(z.string().trim().min(10, 'Send a 10-digit "mobile" number.').max(20)),
  consent: z.literal(true, 'Send "consent": true, and only when the visitor ticked the box.'),
  course: text(80),
  university: text(80),
  language: text(20),
  /** True when a parent or guardian filled it in. */
  guardian: z.boolean().default(false),
  message: text(2000),
  source: z.string().max(30).regex(/^[a-z0-9_-]*$/, 'Use small letters, numbers and _ in "source", for example google_ads.').default('website'),
  campaign: z.string().max(60).regex(/^[\w .-]*$/).nullable().default(null),
});

export function submitEnquiry(ctx: Ctx, incoming: Incoming, input: z.infer<typeof enquirySchema>) {
  pace(ctx, `${ctx.id}:${maskIp(incoming.seen.ip)}`, 12, 10);
  if (input.website) return { body: { ok: true, gid: null }, cookie: null };
  const out = ctx.commit(() => receiveEnquiry(ctx, { ...input, source: input.source || 'website' }, input.kiosk ? null : guestFrom(ctx, incoming)));
  if (input.kiosk && out.guest) {
    ctx.commit(() => ctx.db.run('UPDATE guests SET ended_at = ? WHERE gid = ?', ctx.real(), out.guest!.gid));
    return { body: { ok: true, gid: null }, cookie: null };
  }
  return { body: { ok: true, gid: out.guest?.gid ?? incoming.headers.get('x-guest') }, cookie: out.guest ? guestCookie(incoming, out.guest) : null };
}

/** A personal link works once. The second person to open it gets nothing. */
export function redeem(ctx: Ctx, incoming: Incoming, token: string) {
  pace(ctx, `${ctx.id}:redeem:${maskIp(incoming.seen.ip)}`, 30, 10);
  return ctx.commit(() => {
    const verifier = ctx.keys.verifier(token);
    const row = ctx.db.one<{ student_id: string; purpose: string; issued_by: string }>('SELECT student_id, purpose, issued_by FROM invitations WHERE verifier = ? AND used_at IS NULL AND expires_at > ?', verifier, ctx.real());
    const invited = row && studentById(ctx, row.student_id);
    // The record it was made for may have been joined to another one since, and that one may be gone.
    const student = invited?.merged_into ? studentById(ctx, invited.merged_into) : invited;
    if (!student || ctx.db.run('UPDATE invitations SET used_at = ? WHERE verifier = ? AND used_at IS NULL', ctx.real(), verifier) !== 1) throw new Refusal(410, 'link_used', 'This link has expired or was already opened. Ask your counsellor for a new one.');
    const session = openGuest(ctx, student.id, row!.purpose === OWN_ENQUIRY && student === invited);
    const actor: GuestActor = { kind: 'guest', id: student.id, gid: session.gid, fromEvent: 0 };
    addEvent(ctx, student.id, { kind: 'system', actor, body: 'Opened the private chat link' });
    ctx.audit(actor, 'link.open', 'done', { target: student.id });
    return { body: { gid: session.gid }, cookie: guestCookie(incoming, session) };
  });
}

// ── With a session ────────────────────────────────────────────────────────────

export const STUDENT_ROUTES: StudentRoute[] = [];
function get(path: string, run: StudentRoute['run']): void {
  STUDENT_ROUTES.push({ method: 'GET', path, body: null, run });
}
function post<S extends z.ZodType>(path: string, body: S, run: (ctx: Ctx, g: GuestActor, s: StudentRow, call: StudentCall<z.infer<S>>) => unknown): void {
  STUDENT_ROUTES.push({ method: 'POST', path, body, run: run as StudentRoute['run'] });
}
const none = z.object({});

get('/session', (ctx, g, s, { incoming }) => {
  // Only what was said since this private session began. Earlier conversations stay closed.
  const rows = ctx.db.all<{ id: number; at: number; kind: string; direction: string | null; body: string | null; data: string; staff: string | null; action_id: string | null }>(
    `SELECT e.id, e.at, e.kind, e.direction, e.body, e.data, p.name AS staff, e.action_id FROM events e LEFT JOIN staff p ON p.id = e.actor_id AND e.actor_kind = 'staff'
     WHERE e.student_id = ? AND e.id > ? AND e.for_student = 1 ORDER BY e.id DESC LIMIT 100`, s.id, g.fromEvent);
  const unseen = rows.filter((r) => r.kind === 'message' && r.direction === 'out' && (JSON.parse(r.data) as { state?: string }).state === 'saved');
  for (const r of unseen) {
    ctx.db.run(`UPDATE events SET data = json_set(data, '$.state', 'seen') WHERE id = ?`, r.id);
    if (r.action_id) ctx.db.run(`UPDATE actions SET state = 'seen', settled_at = ? WHERE id = ?`, ctx.now(), r.action_id);
  }
  if (unseen.length) ctx.touch(`student:${s.id}`);
  const owner = s.owner_id && s.accepted_at ? ctx.db.one<{ name: string }>('SELECT name FROM staff WHERE id = ?', s.owner_id) : null;
  const permissions = permissionsOf(ctx, s.id);
  const call = ctx.db.one<CallRow & { staff: string }>(`SELECT c.*, p.name AS staff FROM calls c JOIN staff p ON p.id = c.staff_id WHERE c.student_id = ? AND c.state <> 'ended' LIMIT 1`, s.id);
  const contacts = ctx.db.all<{ ref: string; kind: string; masked: string; status: string }>(`SELECT ref, kind, masked, status FROM contacts WHERE student_id = ? AND status IN ('active','offered')`, s.id);
  return {
    demo: ctx.isDemo, now: ctx.now(), open: isOpen(ctx.now()), nextOpen: nextOpen(ctx.now()),
    name: s.name, firstName: firstName(s.name), language: s.language, counsellor: owner ? firstName(owner.name) : null, closed: s.stage === 'closed',
    messages: rows.reverse().map((r) => ({ id: r.id, at: r.at, kind: r.kind, mine: r.direction === 'in', by: r.staff ? firstName(r.staff) : null, body: r.body, data: JSON.parse(r.data) as Record<string, unknown> })),
    permissions: PERMISSION_CHANNELS.map((c) => ({ channel: c, allowed: permissions[c]?.state === 'granted', at: permissions[c]?.changed_at ?? null })),
    contacts,
    sharing: applicationsOf(ctx, s.id).filter((a) => a.share_state !== 'not_asked').map((a) => ({ id: a.id, university: a.university, title: a.title, state: a.share_state, fields: JSON.parse(a.share_fields) as string[], version: a.share_version, sharedAt: a.shared_at })),
    call: call && call.kind !== 'phone' ? { id: call.id, kind: call.kind, state: call.state, offer: call.state === 'ringing' ? call.offer : null, from: firstName(call.staff), connectedAt: call.connected_at, direct: callRoute(ctx.env, ctx.isDemo, isLocal(incoming.url)) === 'direct' } : null,
    phoneCall: call?.kind === 'phone' && call.transport === 'simulated' ? { id: call.id, state: call.state, connectedAt: call.connected_at } : null,
  };
});

post('/messages', z.object({ clientId: z.string().min(8).max(64), text: z.string().trim().min(1, 'Write a message first.').max(2000, 'Keep this under 2,000 characters.') }), (ctx, g, s, { body }) => {
  if (ctx.db.run('INSERT INTO provider_events (id, provider, received_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING', `chat:${g.gid}:${body.clientId}`, 'chat', ctx.real()) !== 1) return { ok: true };
  receiveFromStudent(ctx, s, 'chat', body.text, g);
  return { ok: true };
});
post('/permissions', z.object({ channel: z.enum(PERMISSION_CHANNELS), allow: z.boolean() }), (ctx, g, s, { body }) => {
  setPermission(ctx, g, s, body.channel, body.allow, 'student_page', CONSENT.version);
  return { ok: true };
});
post('/sharing/:id', z.object({ agree: z.boolean(), version: z.number().int() }), (ctx, g, s, { id, body }) => {
  decideShare(ctx, g, s, id, body);
  return { ok: true };
});
post('/programmes/:id/pick', none, (ctx, g, s, { id }) => {
  pickProgramme(ctx, g, s, id);
  return { ok: true };
});
post('/email', z.object({ email: z.string().max(254) }), (ctx, g, s, { body }) => {
  const email = normaliseEmail(body.email);
  if (!email) throw badRequest('Enter a valid email address.', 'email');
  ctx.db.run(`UPDATE contacts SET status = 'retired' WHERE student_id = ? AND kind = 'email' AND status IN ('active','offered')`, s.id);
  saveContact(ctx, s.id, 'email', email);
  addEvent(ctx, s.id, { kind: 'system', actor: g, body: 'Added an email address (hidden)' });
  ctx.audit(g, 'contact.change', 'done', { target: s.id, detail: { kind: 'email' } });
  touchStudent(ctx, s);
  return { ok: true };
});
post('/contacts/:id', z.object({ use: z.boolean() }), (ctx, g, s, { id, body }) => {
  const c = ctx.db.one<{ kind: string }>(`SELECT kind FROM contacts WHERE ref = ? AND student_id = ? AND status = 'offered'`, id, s.id);
  if (!c) throw conflict('This was already answered.', 'already_done');
  if (body.use) ctx.db.run(`UPDATE contacts SET status = 'retired' WHERE student_id = ? AND kind = ? AND status = 'active'`, s.id, c.kind);
  ctx.db.run('UPDATE contacts SET status = ? WHERE ref = ?', body.use ? 'active' : 'retired', id);
  if (body.use) addEvent(ctx, s.id, { kind: 'system', actor: g, body: c.kind === 'phone' ? 'Confirmed a new phone number (hidden)' : 'Confirmed a new email address (hidden)' });
  ctx.audit(g, 'contact.change', 'done', { target: s.id, detail: { kind: c.kind, used: body.use } });
  touchStudent(ctx, s);
  return { ok: true };
});
post('/erase', z.object({ sure: z.literal(true) }), (ctx, g, s) => eraseStudent(ctx, g, s));
post('/live', none, (ctx, g) => ({ ticket: ctx.ticket({ kind: 'guest', id: g.id, gid: g.gid, until: ctx.real() + 12 * HOUR }) }));
post('/leave', none, (ctx, g, s) => {
  ctx.db.run('UPDATE guests SET ended_at = ? WHERE gid = ?', ctx.real(), g.gid);
  ctx.dropSockets((w) => w.kind === 'guest' && w.gid === g.gid, 'left');
  ctx.audit(g, 'session.leave', 'done', { target: s.id });
  ctx.touch(`student:${s.id}`);
  return { ok: true };
});

// ── Answering a call ──────────────────────────────────────────────────────────

function theirCall(ctx: Ctx, s: StudentRow, id: string): CallRow {
  const call = callById(ctx, id);
  if (!call || call.student_id !== s.id) throw new Refusal(404, 'not_available', 'This call has ended.');
  return call;
}
STUDENT_ROUTES.push({ method: 'POST', path: '/calls/ice', body: none, run: () => null, slow: (ctx, { incoming }) => icePlan(ctx, isLocal(incoming.url)) });
post('/calls/:id/answer', z.object({ sdp: z.string().max(60_000).nullable() }), (ctx, _g, s, { id, body, incoming }) => {
  const call = theirCall(ctx, s, id);
  if ((body.sdp === null) !== (call.kind === 'phone') || onRealLine(call)) throw badRequest('This call could not be answered.', 'sdp');
  setAnswer(ctx, call, body.sdp, callRoute(ctx.env, ctx.isDemo, isLocal(incoming.url)) === 'relay');
  return { ok: true };
});
post('/calls/:id/connected', none, (ctx, _g, s, { id }) => {
  reportConnected(ctx, theirCall(ctx, s, id), 'student');
  return { ok: true };
});
post('/calls/:id/end', z.object({ failed: z.boolean().default(false) }), (ctx, _g, s, { id, body }) => {
  endCall(ctx, theirCall(ctx, s, id), 'student', body.failed ? 'failed' : undefined);
  return { ok: true };
});

// ── Sample phone: where simulated WhatsApp, SMS and email arrive ──────────────

const demoOnly = (ctx: Ctx) => {
  if (!ctx.isDemo) throw new Refusal(404, 'not_found', 'Not found.');
};
get('/phone', (ctx, _g, s) => {
  demoOnly(ctx);
  const prints = ctx.db.all<{ fingerprint: string }>(`SELECT fingerprint FROM contacts WHERE student_id = ? AND status = 'active'`, s.id).map((c) => c.fingerprint);
  const messages = prints.flatMap((p) => ctx.db.all<{ id: string; channel: string; direction: string; body: string; at: number }>(`SELECT id, channel, direction, body, at FROM sim_messages WHERE fingerprint = ? ORDER BY at DESC LIMIT 60`, p)).sort((a, b) => a.at - b.at);
  return { now: ctx.now(), messages };
});
STUDENT_ROUTES.push({
  method: 'POST', path: '/phone/reply', body: z.object({ channel: z.enum(['whatsapp', 'sms', 'email']), text: z.string().trim().min(1).max(1000) }), run: () => null,
  // Goes out and back in through the provider callback route, signature check included.
  slow: async (ctx, { body, incoming }) => {
    demoOnly(ctx);
    const { channel, text } = body as { channel: 'whatsapp' | 'sms' | 'email'; text: string };
    const guest = guestFrom(ctx, incoming)!;
    const raw = ctx.commit(() => {
      const c = ctx.db.one<{ ref: string; sealed: string; fingerprint: string }>(`SELECT ref, sealed, fingerprint FROM contacts WHERE student_id = ? AND kind = ? AND status = 'active' LIMIT 1`, guest.id, channel === 'email' ? 'email' : 'phone');
      if (!c) throw badRequest('Add an email address first.', 'no_contact');
      const id = newId('sim');
      ctx.db.insert('sim_messages', { id, channel, fingerprint: c.fingerprint, direction: 'in', body: text, state: 'sent', at: ctx.now() });
      return JSON.stringify({ type: 'message', eventId: id, channel, from: ctx.keys.open(c.sealed, c.ref), text });
    });
    await handleCallback(ctx, 'simulator', incoming.url.href, new Headers({ 'x-signature': signSimulator(ctx, raw) }), raw);
    return { ok: true };
  },
});
