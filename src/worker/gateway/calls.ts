import type { Transport } from '../../shared/domain.ts';
import { MINUTE } from '../../shared/time.ts';
import { ensureAccepted } from '../domain/pipeline.ts';
import { addEvent, firstName, markAnswered, patchEvent, permissionsOf, restage, studentById, touchStudent, type StudentRow } from '../domain/students.ts';
import { SYSTEM, type Ctx, type Job, type StaffActor } from '../context.ts';
import { LINE_LIMIT, callRoute, dial, phoneRoute, type ProviderReport } from './providers.ts';
import { newId } from '../kit/crypto.ts';
import { Refusal, badRequest, conflict } from '../kit/refusal.ts';

export interface CallRow {
  id: string;
  student_id: string;
  staff_id: string;
  kind: 'voice' | 'video' | 'phone';
  transport: Transport;
  state: 'ringing' | 'answered' | 'connected' | 'ended';
  offer: string | null;
  answer: string | null;
  started_at: number;
  staff_connected: number;
  student_connected: number;
  connected_at: number | null;
  ended_at: number | null;
  end_reason: string | null;
  event_id: number | null;
}
export interface IcePlan {
  servers: Array<{ urls: string | string[]; username?: string; credential?: string }>;
  policy: 'relay' | 'all';
}
const RING = 45_000;

/**
 * Media goes through a relay, so neither side learns the other's address. There
 * is no silent fallback: without a relay, browser calls are off, unless a test
 * workspace has direct calls switched on, which both screens then announce.
 */
export async function icePlan(ctx: Ctx, localHost: boolean): Promise<IcePlan> {
  const { TURN_KEY_ID: id, TURN_KEY_TOKEN: token } = ctx.env;
  const route = callRoute(ctx.env, ctx.isDemo, localHost);
  if (route === 'relay') {
    const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${id}/credentials/generate-ice-servers`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ ttl: 7200 }), signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    const body = response?.ok ? ((await response.json()) as { iceServers: IcePlan['servers'] }) : null;
    if (body) return { servers: body.iceServers, policy: 'relay' };
    throw new Refusal(503, 'relay_down', 'The call relay is not answering. Use chat for now, or try again in a minute.');
  }
  if (route === 'local') return { servers: [], policy: 'all' };
  if (route === 'direct') return { servers: [{ urls: 'stun:stun.cloudflare.com:3478' }], policy: 'all' };
  throw new Refusal(503, 'relay_missing', 'Browser calls are off because this deployment has no media relay. Use chat or a phone call.');
}

/** In relay mode an offer that carries a private address is refused, whatever the page did. */
function checkSdp(sdp: string, relayOnly: boolean): void {
  if (sdp.length > 60_000 || !sdp.startsWith('v=0')) throw badRequest('This call could not be set up.', 'sdp');
  if (relayOnly && sdp.split('\n').some((l) => l.startsWith('a=candidate:') && !/ typ relay( |$)/.test(l.trim()))) throw badRequest('This call would have revealed an address, so it was stopped.', 'address_leak');
}

/** Opened for one thing only: to ring it. No answer from the server ever contains it. */
function numberOf(ctx: Ctx, studentId: string): string | null {
  const contact = ctx.db.one<{ ref: string; sealed: string }>(`SELECT ref, sealed FROM contacts WHERE student_id = ? AND kind = 'phone' AND status = 'active' ORDER BY created_at DESC LIMIT 1`, studentId);
  return contact && ctx.keys.open(contact.sealed, contact.ref);
}

export function startCall(ctx: Ctx, actor: StaffActor, student: StudentRow, kind: CallRow['kind']): { callId: string; transport: Transport } {
  const name = firstName(student.name);
  if (student.stage === 'closed') throw conflict('This student is closed. Reopen the record first.', 'closed');
  if (permissionsOf(ctx, student.id).call?.state !== 'granted') throw badRequest(`${name} has not agreed to calls. Choose a channel they agreed to.`, 'no_permission');
  const number = kind === 'phone' ? numberOf(ctx, student.id) : null;
  if (kind === 'phone' && !number) throw badRequest(`${name} has not shared a phone number yet.`, 'no_contact');
  const transport = number ? phoneRoute(ctx.env, ctx.isDemo, number) : 'live';
  if (transport === 'unavailable') throw badRequest('No phone line is connected for this student yet. Call in the browser instead.', 'channel_off');
  if (kind !== 'phone' && !ctx.studentOnline(student.id)) throw badRequest(`${name} doesn't have the private page open. Send the chat link first, or use the phone.`, 'not_online');
  if (ctx.db.one(`SELECT 1 AS y FROM calls WHERE staff_id = ? AND ended_at IS NULL`, actor.id)) throw conflict('You are already on a call.', 'on_call');
  if (ctx.db.one(`SELECT 1 AS y FROM calls WHERE student_id = ? AND state <> 'ended'`, student.id)) throw conflict(`${name} is already on a call.`, 'busy');
  ensureAccepted(ctx, actor, student);
  const id = newId('cl');
  const eventId = addEvent(ctx, student.id, { kind: 'call', channel: kind === 'video' ? 'video' : 'call', direction: 'out', actor, forStudent: kind !== 'phone', data: { callId: id, callKind: kind, transport, state: 'ringing', connected: 0 } });
  ctx.db.insert('calls', { id, student_id: student.id, staff_id: actor.id, kind, transport, state: 'ringing', started_at: ctx.now(), event_id: eventId });
  if (kind === 'phone' && transport !== 'simulated') {
    // Two phones ring, one after the other. How it went is known when the line reports, not after a fixed time.
    ctx.schedule('call_dial', id, ctx.real(), { real: true });
    ctx.schedule('call_limit', id, ctx.real() + LINE_LIMIT + 5 * MINUTE, { real: true });
  } else ctx.schedule('call_ring', id, ctx.real() + RING, { real: true });
  ctx.audit(actor, 'call.start', 'allowed', { target: student.id, detail: { callId: id, kind, transport } });
  touchStudent(ctx, student);
  return { callId: id, transport };
}
export const onRealLine = (call: CallRow): boolean => call.kind === 'phone' && call.transport !== 'simulated';

/** Permission is read once more, in the same transaction that opens the number. */
export function onDial(ctx: Ctx, job: Job): void | (() => Promise<void>) {
  const call = callById(ctx, job.ref);
  if (call?.state !== 'ringing') return;
  const number = permissionsOf(ctx, call.student_id).call?.state === 'granted' ? numberOf(ctx, call.student_id) : null;
  if (!number) return endCall(ctx, call, 'system', 'failed');
  return async () => {
    const { state } = await dial(ctx, call.id, number);
    ctx.commit(() => {
      ctx.audit({ kind: 'provider', id: 'exotel' }, 'call.handover', 'done', { target: call.student_id, detail: { callId: call.id, result: state } });
      // No answer from Exotel may still mean two ringing phones, so only a clear no ends the call here.
      if (state === 'failed') endCall(ctx, callById(ctx, call.id)!, 'system', 'failed');
    });
  };
}

/** The line reports once, after both have hung up. By then the counsellor may have closed the card. */
export function onLineReport(ctx: Ctx, report: Extract<ProviderReport, { type: 'call' }>): void {
  const call = callById(ctx, report.callId);
  if (!call || !onRealLine(call) || (call.state === 'ended' && call.end_reason !== 'unreported')) return;
  ctx.db.run(`UPDATE calls SET state = 'ringing', ended_at = NULL, end_reason = NULL WHERE id = ?`, call.id);
  if (report.result === 'completed') connected(ctx, call, ctx.now() - report.seconds * 1000);
  endCall(ctx, callById(ctx, call.id)!, 'system', report.result);
}

export const callById = (ctx: Ctx, id: string) => ctx.db.one<CallRow>('SELECT * FROM calls WHERE id = ?', id);

export function setOffer(ctx: Ctx, call: CallRow, sdp: string, relayOnly: boolean): void {
  if (call.state !== 'ringing' || call.offer) throw conflict('This call is no longer ringing.', 'too_late');
  checkSdp(sdp, relayOnly);
  ctx.db.run('UPDATE calls SET offer = ? WHERE id = ?', sdp, call.id);
  ctx.touch(`student:${call.student_id}`);
}
export function setAnswer(ctx: Ctx, call: CallRow, sdp: string | null, relayOnly: boolean): void {
  if (sdp !== null) checkSdp(sdp, relayOnly);
  // The first tap wins. A second tab can't answer the same call.
  if (ctx.db.run(`UPDATE calls SET state = ?, answer = ? WHERE id = ? AND state = 'ringing'`, sdp === null ? 'connected' : 'answered', sdp, call.id) !== 1) throw conflict('This call is no longer ringing.', 'too_late');
  ctx.unschedule('call_ring', call.id);
  if (sdp === null) connected(ctx, call);
  else ctx.schedule('call_setup', call.id, ctx.real() + 30_000, { real: true });
  ctx.touch(`student:${call.student_id}`, `today:${call.staff_id}`);
}

/** Counted as connected only when both browsers report working media. */
export function reportConnected(ctx: Ctx, call: CallRow, side: 'staff' | 'student'): void {
  if (call.state !== 'answered') return;
  ctx.db.run(`UPDATE calls SET ${side === 'staff' ? 'staff_connected' : 'student_connected'} = 1 WHERE id = ?`, call.id);
  const now = callById(ctx, call.id)!;
  if (now.staff_connected && now.student_connected) {
    ctx.db.run(`UPDATE calls SET state = 'connected', offer = NULL, answer = NULL WHERE id = ?`, call.id);
    connected(ctx, call);
  }
}
function connected(ctx: Ctx, call: CallRow, since = ctx.now()): void {
  ctx.unschedule('call_setup', call.id);
  ctx.db.run('UPDATE calls SET connected_at = ? WHERE id = ?', since, call.id);
  patchEvent(ctx, call.event_id, { state: 'connected', connected: 1 });
  markAnswered(ctx, call.student_id);
  restage(ctx, call.student_id, 'A call connected');
  ctx.schedule('call_limit', call.id, ctx.real() + 120 * MINUTE, { real: true });
  const s = studentById(ctx, call.student_id);
  if (s) touchStudent(ctx, s);
}

export function endCall(ctx: Ctx, call: CallRow, by: 'staff' | 'student' | 'system', reason?: string): void {
  if (call.state === 'ended') return;
  const now = ctx.now();
  // Closing the card doesn't hang up two phones. What really happened is filled in when the line reports.
  const result = reason ?? (call.connected_at ? 'completed' : onRealLine(call) ? 'unreported' : by === 'student' ? 'declined' : 'cancelled');
  // Session descriptions hold network addresses, so they are erased with the call.
  ctx.db.run(`UPDATE calls SET state = 'ended', ended_at = ?, end_reason = ?, offer = NULL, answer = NULL WHERE id = ?`, now, result, call.id);
  for (const job of ['call_ring', 'call_setup', 'call_limit', 'call_dial']) ctx.unschedule(job, call.id);
  patchEvent(ctx, call.event_id, { state: result, seconds: call.connected_at ? Math.max(1, Math.round((now - call.connected_at) / 1000)) : 0 });
  ctx.audit(SYSTEM, 'call.end', 'done', { target: call.student_id, detail: { callId: call.id, by, result } });
  ctx.touch(`student:${call.student_id}`, `today:${call.staff_id}`);
}

export function onCallTimer(ctx: Ctx, job: Job): void {
  const call = callById(ctx, job.ref);
  if (!call || call.state === 'ended') return;
  if (job.kind === 'call_ring' && call.state === 'ringing') endCall(ctx, call, 'system', 'missed');
  if (job.kind === 'call_setup' && call.state === 'answered') endCall(ctx, call, 'system', 'failed');
  if (job.kind === 'call_limit') endCall(ctx, call, 'system', call.connected_at ? 'completed' : 'unreported');
}
