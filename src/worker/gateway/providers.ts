import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { CHANNELS, type Channel, type Transport } from '../../shared/domain.ts';
import type { Ctx } from '../context.ts';
import type { Env } from '../env.ts';
import { newId } from '../kit/crypto.ts';
import { HOUR } from '../../shared/time.ts';

export interface Outgoing {
  actionId: string;
  channel: Channel;
  to: string;
  subject: string;
  text: string;
}
export type SendResult = { state: 'accepted'; ref: string } | { state: 'failed'; reason: string } | { state: 'unknown'; reason: string; ref?: string };

export interface Provider {
  name: 'simulator' | 'twilio' | 'resend';
  transport: Transport;
  send(ctx: Ctx, message: Outgoing): Promise<SendResult>;
}

/** What a provider reports back, whoever it is. */
export type ProviderReport =
  | { type: 'status'; eventId: string; ref: string; state: 'delivered' | 'failed'; reason?: string }
  | { type: 'message'; eventId: string; channel: 'whatsapp' | 'sms' | 'email'; from: string; /** The sender's own profile name, if the provider passes one on. */ name?: string | null; text: string; fetchEmail?: string }
  | { type: 'call'; eventId: string; callId: string; result: 'completed' | 'missed' | 'failed'; /** How long both were on the line. */ seconds: number };

const TIMEOUT = 10_000;

/** A timeout means "we don't know". It is never treated as a failure that is safe to resend. */
async function post(url: string, init: RequestInit): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; result: SendResult }> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, method: 'POST', signal: AbortSignal.timeout(TIMEOUT) });
  } catch {
    return { ok: false, result: { state: 'unknown', reason: 'The provider did not answer in time' } };
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.ok) return { ok: true, body };
  if (response.status >= 500) return { ok: false, result: { state: 'unknown', reason: 'The provider had a fault' } };
  // The provider's own text can repeat the destination, so only the status is kept.
  return { ok: false, result: { state: 'failed', reason: `The provider refused it (${response.status})` } };
}

const twilio: Provider = {
  name: 'twilio',
  transport: 'sandbox',
  async send(ctx, m) {
    const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_WHATSAPP_FROM: wa, TWILIO_SMS_FROM: sms } = ctx.env;
    const form = new URLSearchParams({ To: m.channel === 'whatsapp' ? `whatsapp:${m.to}` : m.to, From: m.channel === 'whatsapp' ? `whatsapp:${wa}` : sms!, Body: m.text });
    if (ctx.env.STAFF_ORIGIN.startsWith('https://')) form.set('StatusCallback', `${ctx.env.STAFF_ORIGIN}/api/hooks/twilio/${ctx.id}`);
    const out = await post(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, { headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
    return out.ok ? { state: 'accepted', ref: String(out.body['sid']) } : out.result;
  },
};

const resend: Provider = {
  name: 'resend',
  transport: 'sandbox',
  async send(ctx, m) {
    const out = await post('https://api.resend.com/emails', {
      // The same action can never create two emails, even if this request is repeated.
      headers: { authorization: `Bearer ${ctx.env.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': m.actionId },
      body: JSON.stringify({ from: ctx.env.RESEND_FROM ?? 'EduCRM <onboarding@resend.dev>', to: [m.to], subject: m.subject, text: m.text, ...(ctx.env.RESEND_REPLY_TO ? { reply_to: ctx.env.RESEND_REPLY_TO } : {}) }),
    });
    return out.ok ? { state: 'accepted', ref: String(out.body['id']) } : out.result;
  },
};

/**
 * Stands in for a provider that isn't connected. It behaves like one: it takes a
 * destination, answers "accepted", and reports delivery later through the same
 * signed callback route. A reviewer can make it fail, time out or repeat itself.
 */
const simulator: Provider = {
  name: 'simulator',
  transport: 'simulated',
  async send(ctx, m) {
    return ctx.commit((): SendResult => {
      const mood = ctx.meta('sim_next') ?? 'deliver';
      if (mood !== 'deliver') ctx.setMeta('sim_next', 'deliver');
      if (mood === 'refuse') return { state: 'failed', reason: 'The provider refused it (test)' };
      const ref = newId('sim');
      ctx.db.insert('sim_messages', { id: ref, channel: m.channel, fingerprint: ctx.keys.fingerprint(m.to), direction: 'out', body: m.channel === 'email' ? `${m.subject}\n\n${m.text}` : m.text, state: mood === 'timeout' ? 'late' : 'arrived', at: ctx.now() });
      ctx.schedule('sim_report', ref, ctx.real() + (mood === 'timeout' ? 25_000 : 1_200), { real: true, data: { repeat: mood === 'repeat', ref } });
      return mood === 'timeout' ? { state: 'unknown', reason: 'The provider did not answer in time (test)', ref } : { state: 'accepted', ref };
    });
  },
};

function allowed(env: Env, destination: string): boolean {
  return (env.TEST_DESTINATIONS ?? '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean).includes(destination.toLowerCase());
}
const configured = (env: Env, channel: Channel): Provider | null =>
  channel === 'email' && env.RESEND_API_KEY
    ? resend
    : channel === 'whatsapp' && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_WHATSAPP_FROM
      ? twilio
      : channel === 'sms' && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_SMS_FROM
        ? twilio
        : null;

/** TEST_DESTINATIONS in an office: a pilot, in which only those contacts receive anything. */
const pilot = (env: Env) => !!env.TEST_DESTINATIONS?.trim();

/**
 * In a test workspace a real provider is used only for destinations that agreed to receive tests, and
 * everyone else is simulated. An office never simulates: "delivered" there has to mean that it was.
 */
export function providerFor(env: Env, demo: boolean, channel: Channel, destination: string): Provider | null {
  const real = configured(env, channel);
  if (demo) return real && allowed(env, destination) ? real : simulator;
  if (!real || (pilot(env) && !allowed(env, destination))) return null;
  return pilot(env) ? real : { ...real, transport: 'live' };
}
export const connected = (env: Env, demo: boolean, channel: Channel): boolean => channel === 'chat' || demo || !!configured(env, channel);

/**
 * How browser calls travel. A relay hides each side's internet address from the other, so an office
 * always uses one. "direct" has to be switched on, exists in test workspaces only, and says so.
 */
export type CallRoute = 'relay' | 'local' | 'direct' | 'off';
export function callRoute(env: Env, demo: boolean, localHost: boolean): CallRoute {
  if (env.TURN_KEY_ID && env.TURN_KEY_TOKEN) return 'relay';
  if (localHost) return 'local';
  return demo && env.DIRECT_CALLS === 'yes' ? 'direct' : 'off';
}
const MEDIA: Record<CallRoute, ChannelStatus> = {
  relay: { transport: 'live', note: 'In the browser, through an encrypted relay' },
  local: { transport: 'live', note: 'In the browser. Direct connection, on this computer only' },
  direct: { transport: 'live', note: "Encrypted but direct: each side can see the other's internet address", direct: true },
  off: { transport: 'unavailable', note: 'The media relay is not set up on this deployment' },
};

// ── The office's phone line ───────────────────────────────────────────────────

/** Longest phone call. Exotel ends it then, so a forgotten call can't use up the credit. */
export const LINE_LIMIT = HOUR;
const lineOpen = ({ EXOTEL_SID, EXOTEL_KEY, EXOTEL_TOKEN, EXOTEL_NUMBER, EXOTEL_DESK_PHONE }: Env): boolean => !!(EXOTEL_SID && EXOTEL_KEY && EXOTEL_TOKEN && EXOTEL_NUMBER && EXOTEL_DESK_PHONE);

export function phoneStatus(env: Env, demo: boolean): ChannelStatus {
  if (!lineOpen(env)) return demo ? { transport: 'simulated', note: 'No Exotel account connected' } : { transport: 'unavailable', note: 'No phone line is connected yet' };
  if (demo) return { transport: 'sandbox', note: 'Exotel for approved test contacts, simulated for everyone else' };
  return pilot(env) ? { transport: 'sandbox', note: 'Exotel, only for the contacts in the pilot' } : { transport: 'live', note: 'Through Exotel' };
}
/** The same rule as for messages: in a test workspace only numbers that agreed to it ever ring. */
export function phoneRoute(env: Env, demo: boolean, number: string): Transport {
  const { transport } = phoneStatus(env, demo);
  if (transport !== 'sandbox' || allowed(env, number)) return transport;
  return demo ? 'simulated' : 'unavailable';
}

/** Exotel doesn't sign what it reports, so every call reports to an address of its own that nobody else knows. */
export const lineKey = (ctx: Ctx, callId: string): string => createHmac('sha256', ctx.keys.provider).update(`exotel:${callId}`).digest('base64url');

/** Exotel rings the office phone, then the student, and joins the two. Both of them see only the office's Exotel number. */
export async function dial(ctx: Ctx, callId: string, to: string): Promise<SendResult> {
  const { EXOTEL_SID: sid, EXOTEL_KEY: key, EXOTEL_TOKEN: token, EXOTEL_NUMBER: shown, EXOTEL_DESK_PHONE: desk, EXOTEL_HOST: host = 'api.exotel.com', STAFF_ORIGIN: origin } = ctx.env;
  const form = new URLSearchParams({ From: desk!, To: to, CallerId: shown!, TimeLimit: String(LINE_LIMIT / 1000), CustomField: callId });
  if (origin.startsWith('https://')) {
    form.set('StatusCallback', `${origin}/api/hooks/exotel/${ctx.id}?call=${callId}&key=${lineKey(ctx, callId)}`);
    form.set('StatusCallbackEvents[]', 'terminal');
    form.set('StatusCallbackContentType', 'application/json');
  }
  const out = await post(`https://${host}/v1/Accounts/${sid}/Calls/connect`, { headers: { authorization: `Basic ${Buffer.from(`${key}:${token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  return out.ok ? { state: 'accepted', ref: String((out.body['Call'] as { Sid?: string } | undefined)?.Sid ?? '') } : out.result;
}

export interface ChannelStatus {
  transport: Transport;
  note: string;
  direct?: boolean;
}
export function channelStatus(env: Env, demo: boolean, localHost: boolean): Record<Channel, ChannelStatus> {
  const media = MEDIA[callRoute(env, demo, localHost)];
  const text = (channel: Channel, name: string): ChannelStatus => {
    const real = configured(env, channel);
    if (!demo) {
      if (!real) return { transport: 'unavailable', note: `No ${CHANNELS[channel]} account is connected yet` };
      return pilot(env) ? { transport: 'sandbox', note: `${name}, only for the contacts in the pilot` } : { transport: 'live', note: `Through ${name}` };
    }
    return real ? { transport: real.transport, note: `${name} for approved test contacts, simulated for everyone else` } : { transport: 'simulated', note: `No ${name} account connected` };
  };
  return {
    chat: { transport: 'live', note: "On the student's private page" },
    visit: { transport: 'live', note: 'Desk QR code, or entered at the desk' },
    call: media,
    video: media,
    whatsapp: text('whatsapp', 'Twilio'),
    sms: text('sms', 'Twilio'),
    email: text('email', 'Resend'),
  };
}

// ── Checking that a callback really came from the provider ────────────────────

const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

export function signSimulator(ctx: Ctx, raw: string): string {
  return createHmac('sha256', ctx.keys.provider).update(raw).digest('base64url');
}

export function readCallback(ctx: Ctx, provider: string, url: string, headers: Headers, raw: string): ProviderReport[] | null {
  if (provider === 'simulator') {
    if (!ctx.isDemo || !same(Buffer.from(headers.get('x-signature') ?? ''), Buffer.from(signSimulator(ctx, raw)))) return null;
    return [JSON.parse(raw) as ProviderReport];
  }
  if (provider === 'twilio' && ctx.env.TWILIO_AUTH_TOKEN) {
    const params = new URLSearchParams(raw);
    const text = url + [...params.keys()].sort().map((k) => k + params.get(k)).join('');
    const want = createHmac('sha1', ctx.env.TWILIO_AUTH_TOKEN).update(text).digest();
    if (!same(Buffer.from(headers.get('x-twilio-signature') ?? '', 'base64'), want)) return null;
    const ref = params.get('MessageSid') ?? '';
    const status = params.get('MessageStatus');
    if (status) {
      const state = status === 'delivered' || status === 'read' ? 'delivered' : status === 'failed' || status === 'undelivered' ? 'failed' : null;
      return state ? [{ type: 'status', eventId: `${ref}:${status}`, ref, state }] : [];
    }
    const from = params.get('From') ?? '';
    const files = Number(params.get('NumMedia') ?? 0) > 0;
    return [{ type: 'message', eventId: ref, channel: from.startsWith('whatsapp:') ? 'whatsapp' : 'sms', from: from.replace('whatsapp:', ''), name: params.get('ProfileName'), text: params.get('Body') || (files ? '[Photo or file. It was not downloaded.]' : '') }];
  }
  if (provider === 'exotel' && lineOpen(ctx.env)) {
    const at = new URL(url).searchParams;
    const callId = at.get('call') ?? '';
    if (!same(Buffer.from(at.get('key') ?? ''), Buffer.from(lineKey(ctx, callId)))) return null;
    const event = JSON.parse(raw) as { EventType?: string; Status?: string; ConversationDuration?: number | string };
    // "answered" may only mean that the office phone was picked up, so it proves nothing about the student.
    if ((event.EventType ?? 'terminal') !== 'terminal') return [];
    const seconds = event.Status === 'completed' ? Math.max(0, Math.round(Number(event.ConversationDuration) || 0)) : 0;
    return [{ type: 'call', eventId: callId, callId, result: seconds ? 'completed' : event.Status === 'failed' ? 'failed' : 'missed', seconds }];
  }
  if (provider === 'resend' && ctx.env.RESEND_WEBHOOK_SECRET) {
    const id = headers.get('svix-id') ?? '';
    const at = headers.get('svix-timestamp') ?? '';
    if (Math.abs(ctx.real() / 1000 - Number(at)) > 300) return null;
    const want = createHmac('sha256', Buffer.from(ctx.env.RESEND_WEBHOOK_SECRET.replace(/^whsec_/, ''), 'base64')).update(`${id}.${at}.${raw}`).digest();
    const signed = (headers.get('svix-signature') ?? '').split(' ').some((s) => same(Buffer.from(s.split(',')[1] ?? '', 'base64'), want));
    if (!signed) return null;
    const event = JSON.parse(raw) as { type: string; data: { email_id: string; from?: string } };
    const state = event.type === 'email.delivered' ? 'delivered' : event.type === 'email.bounced' || event.type === 'email.failed' ? 'failed' : null;
    if (state) return [{ type: 'status', eventId: id, ref: event.data.email_id, state }];
    if (event.type === 'email.received') return [{ type: 'message', eventId: id, channel: 'email', from: /<([^>]+)>/.exec(event.data.from ?? '')?.[1] ?? event.data.from ?? '', name: /^([^<]+)</.exec(event.data.from ?? '')?.[1] ?? null, text: '', fetchEmail: event.data.email_id }];
    return [];
  }
  return null;
}

/** Resend's webhook carries no body, so the text is fetched separately and quoted history is dropped. */
export async function fetchReceivedEmail(env: Env, id: string): Promise<string> {
  const response = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(TIMEOUT) });
  if (!response.ok) throw new Error(`Received email could not be read (${response.status})`);
  const { text } = (await response.json()) as { text?: string };
  return ownWords(text ?? '');
}
export function ownWords(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const cut = lines.findIndex((l) => /^\s*>/.test(l) || /^On .{5,120} wrote:\s*$/.test(l) || /^-{2,}\s*Original Message/i.test(l));
  return (cut === -1 ? lines : lines.slice(0, cut)).join('\n').trim().slice(0, 4000);
}
