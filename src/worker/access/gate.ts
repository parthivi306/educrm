import type { Role } from '../../shared/policy.ts';
import { MINUTE } from '../../shared/time.ts';
import type { Actor, Ctx, StaffActor } from '../context.ts';
import { sameText } from '../kit/crypto.ts';
import { Refusal } from '../kit/refusal.ts';
import { maskIp, matchNetwork } from './network.ts';
import { spendProof, verifyProof, type Incoming } from './proof.ts';

interface SessionRow {
  sid: string;
  verifier: string;
  staff_id: string;
  device_id: string;
  expires_at: number;
  seen_at: number;
  ended_at: number | null;
  end_reason: string | null;
  public_jwk: string;
  device_status: string;
  office_id: string | null;
  name: string;
  role: Role;
  team_id: string | null;
  staff_status: string;
  assigned: number;
}

const SESSION = `SELECT s.sid, s.verifier, s.staff_id, s.device_id, s.expires_at, s.seen_at, s.ended_at, s.end_reason,
  d.public_jwk, d.status AS device_status, d.office_id, p.name, p.role, p.team_id, p.status AS staff_status,
  EXISTS (SELECT 1 FROM device_people x WHERE x.device_id = s.device_id AND x.staff_id = s.staff_id) AS assigned
  FROM sessions s JOIN devices d ON d.id = s.device_id JOIN staff p ON p.id = s.staff_id WHERE s.sid = ?`;

export const sessionCookie = (sid: string) => `es_${sid}`;
/** Counted from the last time a person did something. A page refreshing itself does not count. */
export const idleLimit = (ctx: Ctx) => (ctx.isDemo ? 90 : 15) * MINUTE;

export function readCookie(header: string | null, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

export const END_MESSAGE: Record<string, string> = {
  signed_out: 'You signed out.',
  idle: 'You were signed out after a period without activity.',
  browser_revoked: 'This browser was removed by IT. Student records have been cleared from the screen.',
  account_off: 'Your access was stopped. Please talk to your manager or team lead.',
  ended_by_manager: 'A manager ended this session.',
  role_changed: 'Your role or team has changed. Please sign in again.',
  password_changed: 'A new password was chosen for this account. Please sign in again.',
  not_assigned: 'IT took you off this browser. Student records have been cleared from the screen.',
};

/**
 * The gate for every staff request. All of these must hold at the same moment:
 * live session · registered browser proves its key · request not seen before ·
 * approved office network · active person who is assigned to this browser.
 *
 * The slow signature check runs first. `authorise` repeats every
 * yes-or-no check inside the caller's transaction, so nothing can change between
 * the decision and the read.
 */
export async function staffGate(ctx: Ctx, incoming: Incoming): Promise<{ who: StaffActor; authorise: () => StaffActor }> {
  const sid = incoming.headers.get('x-session') ?? '';
  const token = /^[0-9a-z]{10}$/.test(sid) ? readCookie(incoming.headers.get('cookie'), sessionCookie(sid)) : null;
  const row = token ? ctx.db.one<SessionRow>(SESSION, sid) : null;
  if (!row || !token || !sameText(row.verifier, ctx.keys.verifier(token))) throw new Refusal(401, 'signed_out', 'Please sign in to continue.');

  const network = maskIp(incoming.seen.ip);
  const who = (label: string): StaffActor => ({ kind: 'staff', id: row.staff_id, name: row.name, role: row.role, teamId: row.team_id, sid, deviceId: row.device_id, network: label });

  const proof = await verifyProof(incoming, row.public_jwk, sid);
  if (!proof.ok) {
    ctx.commit(() => {
      ctx.audit(who(network), 'request.check', 'refused', { reason: `browser_proof_${proof.reason}`, detail: { path: incoming.url.pathname } });
      if (proof.reason === 'mismatch' || proof.reason === 'invalid') ctx.alert('bad_signature', { staffId: row.staff_id, deviceId: row.device_id, network });
    });
    if (proof.reason === 'stale') throw new Refusal(401, 'proof_stale', 'This request took too long to arrive. Please try again.', { serverTime: ctx.real() });
    throw new Refusal(401, 'browser_proof', 'This request did not come from the registered browser.');
  }
  const fresh = ctx.commit(() => {
    if (spendProof(ctx, proof.jti)) return true;
    ctx.audit(who(network), 'request.check', 'refused', { reason: 'request_repeated', detail: { path: incoming.url.pathname } });
    ctx.alert('replayed_request', { staffId: row.staff_id, deviceId: row.device_id, network });
    return false;
  });
  if (!fresh) throw new Refusal(409, 'repeated', 'This exact request was already used once.');

  const authorise = (): StaffActor => {
    const now = ctx.real();
    const live = ctx.db.one<SessionRow>(SESSION, sid);
    if (!live) throw new Refusal(401, 'signed_out', 'Please sign in to continue.');
    if (live.device_status !== 'approved') throw new Refusal(403, 'browser_revoked', END_MESSAGE['browser_revoked']!);
    if (live.ended_at) throw new Refusal(401, live.end_reason === 'signed_out' ? 'signed_out' : live.end_reason === 'idle' ? 'session_expired' : live.end_reason === 'account_off' ? 'account_off' : 'session_ended', END_MESSAGE[live.end_reason ?? ''] ?? 'Your session has ended.');
    if (now > live.expires_at || now - live.seen_at > idleLimit(ctx)) throw new Refusal(401, 'session_expired', END_MESSAGE['idle']!);
    if (live.staff_status !== 'active') throw new Refusal(403, 'account_off', END_MESSAGE['account_off']!);
    if (!live.assigned) throw new Refusal(403, 'browser_not_yours', 'This browser is registered to someone else.');
    const office = matchNetwork(ctx, incoming.seen, live.office_id);
    if (!office) throw new Refusal(403, 'network', `This connection (${network}) isn't an approved office network.`, { network, alert: 'network_mismatch' });
    if (now - live.seen_at > MINUTE && incoming.headers.get('x-active') === '1') {
      ctx.db.run('UPDATE sessions SET seen_at = ? WHERE sid = ?', now, sid);
      ctx.db.run('UPDATE devices SET last_seen_at = ? WHERE id = ?', now, live.device_id);
    }
    return { ...who(office.label), role: live.role, teamId: live.team_id };
  };
  return { who: who(network), authorise };
}

/** For the few requests a registered browser makes before anyone has signed in. */
export async function browserGate(ctx: Ctx, incoming: Incoming): Promise<BrowserRow | null> {
  const id = incoming.headers.get('x-device');
  if (!id || !/^dv_[0-9a-z]{16}$/.test(id)) return null;
  const row = browserById(ctx, id);
  if (!row) return null;
  const proof = await verifyProof(incoming, row.public_jwk, '');
  if (!proof.ok) {
    if (proof.reason === 'stale') throw new Refusal(401, 'proof_stale', 'This request took too long to arrive. Please try again.', { serverTime: ctx.real() });
    return null;
  }
  if (!ctx.commit(() => spendProof(ctx, proof.jti))) throw new Refusal(409, 'repeated', 'This exact request was already used once.');
  return browserById(ctx, id);
}
export const browserById = (ctx: Ctx, id: string) => ctx.db.one<BrowserRow>('SELECT id, public_jwk, status, office_id, label, confirm, created_at FROM devices WHERE id = ?', id);
export interface BrowserRow {
  id: string;
  public_jwk: string;
  status: 'pending' | 'approved' | 'revoked';
  office_id: string | null;
  label: string;
  confirm: string;
  created_at: number;
}

export function endSessions(ctx: Ctx, where: { deviceId?: string; staffId?: string; sid?: string }, reason: string): void {
  const now = ctx.real();
  if (where.sid) ctx.db.run('UPDATE sessions SET ended_at = ?, end_reason = ? WHERE sid = ? AND ended_at IS NULL', now, reason, where.sid);
  if (where.deviceId) ctx.db.run('UPDATE sessions SET ended_at = ?, end_reason = ? WHERE device_id = ? AND ended_at IS NULL', now, reason, where.deviceId);
  if (where.staffId) ctx.db.run('UPDATE sessions SET ended_at = ?, end_reason = ? WHERE staff_id = ? AND ended_at IS NULL', now, reason, where.staffId);
}

export const visitor = (deviceId: string | undefined, network: string): Actor => ({ kind: 'visitor', id: null, ...(deviceId ? { deviceId } : {}), network });
