import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { calculateJwkThumbprint } from 'jose';
import { Buffer } from 'node:buffer';
import { passwordProblem } from '../../shared/password.ts';
import type { Role } from '../../shared/policy.ts';
import { HOUR, MINUTE } from '../../shared/time.ts';
import type { Actor, Ctx, StaffActor } from '../context.ts';
import { serveQueue } from '../domain/allocate.ts';
import { checkPassword, hashPassword, newId, newToken, randomId, sameText, sixDigits } from '../kit/crypto.ts';
import { Refusal, badRequest } from '../kit/refusal.ts';
import { END_MESSAGE, endSessions, sessionCookie, visitor, type BrowserRow } from './gate.ts';
import { maskIp, matchNetwork } from './network.ts';
import { verifyProof, type Incoming } from './proof.ts';

const SESSION_HOURS = 8;
const TICKET = 5 * MINUTE;
/** Compared against when the login is unknown, so both answers take the same time. */
let decoy: string | null = null;

const generic = () => new Refusal(401, 'signin_refused', "Sign-in didn't work. Check your details, or ask your IT approver whether this browser is registered.");

// ── Registering a browser ─────────────────────────────────────────────────────

export async function registerBrowser(ctx: Ctx, incoming: Incoming, input: { jwk: { kty: string; crv: string; x: string; y: string }; label: string }) {
  const jwk = { kty: input.jwk.kty, crv: input.jwk.crv, x: input.jwk.x, y: input.jwk.y };
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') throw new Refusal(422, 'invalid', 'This browser key is not supported.');
  const publicJwk = JSON.stringify(jwk);
  const proof = await verifyProof(incoming, publicJwk, '');
  if (!proof.ok) throw new Refusal(401, proof.reason === 'stale' ? 'proof_stale' : 'browser_proof', 'This browser could not prove its key.', { serverTime: ctx.real() });
  const thumbprint = await calculateJwkThumbprint(jwk);
  const network = maskIp(incoming.seen.ip);
  return ctx.commit(() => {
    const known = ctx.db.one<BrowserRow>('SELECT id, public_jwk, status, office_id, label, confirm, created_at FROM devices WHERE thumbprint = ?', thumbprint);
    if (known) return known;
    const waiting = ctx.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM devices WHERE status = 'pending'`)!.n;
    if (waiting >= 20) throw new Refusal(429, 'too_many', 'Too many browsers are waiting for approval. Ask IT to review the list.');
    const row = { id: newId('dv'), thumbprint, public_jwk: publicJwk, label: input.label, status: 'pending', confirm: sixDigits(), network, created_at: ctx.now() };
    ctx.db.insert('devices', row);
    // It gets a number and nothing else. IT decides, and the manager sees who knocked.
    ctx.audit(visitor(row.id, network), 'browser.register', 'refused', { target: row.id, reason: 'browser_not_registered' });
    // In a test workspace the very first one is IT's own, which is set up a moment later.
    if (!ctx.isDemo || ctx.db.one('SELECT 1 AS y FROM devices WHERE approved_at IS NOT NULL LIMIT 1')) ctx.alert('unknown_browser', { deviceId: row.id, network });
    ctx.touch('devices');
    return { ...row, status: 'pending' as const, office_id: null };
  });
}

// ── Step 1: password, checked together with the browser and the network ───────

interface Account {
  id: string;
  name: string;
  login: string;
  role: Role;
  team_id: string | null;
  status: string;
  password_hash: string | null;
}
const account = (ctx: Ctx, login: string) => ctx.db.one<Account>('SELECT id, name, login, role, team_id, status, password_hash FROM staff WHERE login = ?', login.toLowerCase());

/** Slower and slower after a few wrong tries, per login and per network. */
function failureKeys(ctx: Ctx, incoming: Incoming, login: string): string[] {
  const network = maskIp(incoming.seen.ip);
  const now = ctx.real();
  const keys = [`login:${login.toLowerCase()}:${network}`, `net:${network}`];
  const wait = ctx.db.all<{ until: number }>(`SELECT until FROM signin_failures WHERE k IN (?, ?) AND until > ?`, keys[0]!, keys[1]!, now)[0];
  if (wait) throw new Refusal(429, 'slow_down', `Too many attempts. Try again in ${Math.ceil((wait.until - now) / 1000)} seconds.`);
  return keys;
}

export async function startSignIn(ctx: Ctx, incoming: Incoming, browser: BrowserRow | null, input: { login: string; password: string }) {
  const keys = failureKeys(ctx, incoming, input.login);
  const staff = account(ctx, input.login);
  decoy ??= hashPassword(newToken());
  const right = checkPassword(input.password, staff?.password_hash ?? decoy) && !!staff?.password_hash;
  return firstStep(ctx, incoming, browser, { keys, staff, right, action: 'signin.password', wrong: generic });
}

/**
 * A new person, or somebody who forgot the password, uses the code from IT to choose one
 * that only they know. Browser and network must already be approved, as for any sign-in.
 */
export async function choosePassword(ctx: Ctx, incoming: Incoming, browser: BrowserRow | null, input: { login: string; code: string; password: string }) {
  const keys = failureKeys(ctx, incoming, input.login);
  const staff = account(ctx, input.login);
  const row = staff && ctx.db.one<{ verifier: string; expires_at: number }>('SELECT verifier, expires_at FROM start_codes WHERE staff_id = ?', staff.id);
  // Read aloud or written on paper, so the letters that look like numbers count as those numbers.
  const code = input.code.toLowerCase().replace(/[^0-9a-z]/g, '').replace(/o/g, '0').replace(/[il]/g, '1');
  const right = !!row && row.expires_at > ctx.real() && sameText(row.verifier, ctx.keys.verifier(`start:${staff.id}:${code}`));
  const hash = right ? hashPassword(input.password) : null;
  return firstStep(ctx, incoming, browser, {
    keys, staff, right, action: 'signin.start',
    wrong: () => new Refusal(401, 'start_refused', "That didn't work. Check the login and the code, or ask your IT approver whether this browser is registered."),
    also: (p, who) => {
      const problem = passwordProblem(input.password, p);
      if (problem) throw badRequest(problem, 'weak_password');
      ctx.db.run('UPDATE staff SET password_hash = ? WHERE id = ?', hash, p.id);
      ctx.db.run('DELETE FROM start_codes WHERE staff_id = ?', p.id);
      // The old passkey may be on a computer they no longer have. They make a new one in the next step.
      ctx.db.run('DELETE FROM passkeys WHERE staff_id = ?', p.id);
      endSessions(ctx, { staffId: p.id }, 'password_changed');
      ctx.dropSockets((w) => w.kind === 'staff' && w.id === p.id, 'password_changed');
      ctx.audit(who, 'password.set', 'done', { target: p.id, detail: { first: !p.password_hash } });
      if (!p.password_hash && p.role === 'counsellor') {
        ctx.db.run('UPDATE staff SET on_shift = 1 WHERE id = ?', p.id);
        serveQueue(ctx, p.team_id!);
        ctx.touch(`team:${p.team_id}`);
      }
      ctx.touch('devices', 'security');
    },
  });
}

interface FirstStep {
  keys: string[];
  staff: Account | null;
  right: boolean;
  action: string;
  wrong: () => Refusal;
  /** Saved together with the ticket, once the browser and the network have passed too. */
  also?: (staff: Account, who: Actor) => void;
}
function firstStep(ctx: Ctx, incoming: Incoming, browser: BrowserRow | null, { keys, staff, right, action, wrong, also }: FirstStep) {
  const network = maskIp(incoming.seen.ip);
  const now = ctx.real();
  const outcome = ctx.commit((): Refusal | { ticket: string; staff: Account } => {
    const who = visitor(browser?.id, network);
    if (!right || !staff) {
      for (const [i, k] of keys.entries()) {
        const seen = ctx.db.one<{ count: number; until: number }>('SELECT count, until FROM signin_failures WHERE k = ?', k);
        const count = (seen && now - seen.until < 15 * MINUTE ? seen.count : 0) + 1;
        const free = i === 0 ? 4 : 20;
        const until = count > free ? now + Math.min(15 * MINUTE, 5_000 * 2 ** (count - free)) : now;
        ctx.db.run('INSERT INTO signin_failures (k, count, until) VALUES (?, ?, ?) ON CONFLICT (k) DO UPDATE SET count = excluded.count, until = excluded.until', k, count, until);
        if (i === 0 && count === free + 1) ctx.alert('repeated_failures', { staffId: staff?.id ?? null, deviceId: browser?.id ?? null, network });
      }
      ctx.audit(who, action, 'refused', { target: staff?.id ?? null, reason: 'wrong_details' });
      return wrong();
    }
    const refuse = (reason: string, answer: Refusal) => {
      ctx.audit(who, action, 'refused', { target: staff.id, reason });
      return answer;
    };
    if (!browser || browser.status === 'pending') {
      ctx.alert('password_elsewhere', { staffId: staff.id, deviceId: browser?.id ?? null, network });
      return refuse('browser_not_registered', wrong());
    }
    // From here the browser has proved its key, so it may be told the real reason.
    if (browser.status === 'revoked') {
      ctx.alert('revoked_browser', { staffId: staff.id, deviceId: browser.id, network });
      return refuse('browser_revoked', new Refusal(403, 'browser_revoked', 'IT removed this browser. Ask your IT approver to register it again.'));
    }
    if (!ctx.db.one('SELECT 1 AS y FROM device_people WHERE device_id = ? AND staff_id = ?', browser.id, staff.id)) {
      ctx.alert('password_elsewhere', { staffId: staff.id, deviceId: browser.id, network });
      return refuse('browser_not_assigned', new Refusal(403, 'browser_not_yours', 'This browser is registered to someone else.'));
    }
    if (!matchNetwork(ctx, incoming.seen, browser.office_id)) {
      ctx.alert('network_mismatch', { staffId: staff.id, deviceId: browser.id, network });
      return refuse('network_not_approved', new Refusal(403, 'network', `This connection (${network}) isn't an approved office network.`, { network }));
    }
    ctx.db.run('DELETE FROM signin_failures WHERE k = ?', keys[0]!);
    if (staff.status === 'off') return refuse('account_off', new Refusal(403, 'account_off', END_MESSAGE['account_off']!));
    if (staff.status === 'waiting') return refuse('account_waiting', new Refusal(403, 'account_waiting', 'Your account is ready, but your manager or team lead has not approved it yet. Then these same details work.'));
    ctx.db.run('DELETE FROM signins WHERE expires_at < ?', now);
    const ticket = newId('si');
    ctx.db.insert('signins', { id: ticket, staff_id: staff.id, device_id: browser.id, purpose: 'started', expires_at: now + TICKET });
    ctx.audit(who, action, 'allowed', { target: staff.id });
    also?.(staff, who);
    return { ticket, staff };
  });
  if (outcome instanceof Refusal) throw outcome;
  const hasPasskey = !!ctx.db.one('SELECT 1 AS y FROM passkeys WHERE staff_id = ? LIMIT 1', outcome.staff.id);
  return { ticket: outcome.ticket, name: outcome.staff.name, role: outcome.staff.role, hasPasskey };
}

interface TicketRow {
  id: string;
  staff_id: string;
  device_id: string;
  challenge: string | null;
  purpose: string;
  expires_at: number;
  name: string;
  login: string;
}

function readTicket(ctx: Ctx, browser: BrowserRow | null, id: string): TicketRow {
  const row = ctx.db.one<TicketRow>('SELECT t.*, s.name, s.login FROM signins t JOIN staff s ON s.id = t.staff_id WHERE t.id = ?', id);
  if (!row || !browser || browser.status !== 'approved' || row.device_id !== browser.id || row.expires_at < ctx.real()) throw new Refusal(401, 'signin_expired', 'That sign-in timed out. Please start again.');
  return row;
}

// ── Step 2: passkey with fingerprint, face or device PIN ──────────────────────

export async function passkeyOptions(ctx: Ctx, incoming: Incoming, browser: BrowserRow | null, ticketId: string) {
  const ticket = readTicket(ctx, browser, ticketId);
  const rpID = incoming.url.hostname;
  const known = ctx.db.all<{ id: string; transports: string | null }>('SELECT id, transports FROM passkeys WHERE staff_id = ?', ticket.staff_id);
  const options = known.length
    ? await generateAuthenticationOptions({ rpID, userVerification: 'required', allowCredentials: known.map((k) => ({ id: k.id, transports: JSON.parse(k.transports ?? '[]') })) })
    : await generateRegistrationOptions({
        rpName: 'EduCRM',
        rpID,
        userName: ticket.login,
        userDisplayName: ticket.name,
        userID: new Uint8Array(Buffer.from(`${ctx.id}:${ticket.staff_id}`)),
        attestationType: 'none',
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      });
  const purpose = known.length ? 'use' : 'create';
  ctx.commit(() => ctx.db.run('UPDATE signins SET challenge = ?, purpose = ? WHERE id = ?', options.challenge, purpose, ticket.id));
  return { purpose, options };
}

export async function finishPasskey(ctx: Ctx, incoming: Incoming, browser: BrowserRow | null, input: { ticket: string; response: unknown }) {
  const ticket = readTicket(ctx, browser, input.ticket);
  if (!ticket.challenge) throw new Refusal(401, 'signin_expired', 'That sign-in timed out. Please start again.');
  // One attempt per challenge, whatever the result.
  ctx.commit(() => ctx.db.run('UPDATE signins SET challenge = NULL WHERE id = ?', ticket.id));
  const expected = { expectedChallenge: ticket.challenge, expectedOrigin: incoming.url.origin, expectedRPID: incoming.url.hostname, requireUserVerification: true };
  const failed = (reason: string) => {
    ctx.commit(() => ctx.audit(visitor(browser!.id, maskIp(incoming.seen.ip)), 'signin.passkey', 'refused', { target: ticket.staff_id, reason }));
    return new Refusal(401, 'passkey_failed', "The passkey check didn't complete. Please try again.");
  };
  try {
    if (ticket.purpose === 'create') {
      const result = await verifyRegistrationResponse({ response: input.response as RegistrationResponseJSON, ...expected });
      if (!result.verified || !result.registrationInfo.userVerified) throw failed('not_verified');
      const { credential } = result.registrationInfo;
      return openSession(ctx, incoming, ticket, 'passkey', () =>
        ctx.db.insert('passkeys', { id: credential.id, staff_id: ticket.staff_id, public_key: Buffer.from(credential.publicKey).toString('base64url'), counter: credential.counter, transports: JSON.stringify(credential.transports ?? []), created_at: ctx.now() }),
      );
    }
    const response = input.response as AuthenticationResponseJSON;
    const stored = ctx.db.one<{ id: string; public_key: string; counter: number }>('SELECT id, public_key, counter FROM passkeys WHERE id = ? AND staff_id = ?', String(response?.id ?? ''), ticket.staff_id);
    if (!stored) throw failed('unknown_passkey');
    const result = await verifyAuthenticationResponse({ response, ...expected, credential: { id: stored.id, publicKey: new Uint8Array(Buffer.from(stored.public_key, 'base64url')), counter: stored.counter } });
    if (!result.verified || !result.authenticationInfo.userVerified) throw failed('not_verified');
    return openSession(ctx, incoming, ticket, 'passkey', () => ctx.db.run('UPDATE passkeys SET counter = ? WHERE id = ?', result.authenticationInfo.newCounter, stored.id));
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw failed('verification_error');
  }
}

// ── Step 2 alternative: a one-time code issued by IT ──────────────────────────

/** For a browser without a passkey. It adds to the password, browser and network checks and never replaces them. */
export function issueSignInCode(ctx: Ctx, by: StaffActor | null, staffId: string, because: 'demo' | 'setup' = 'demo'): string {
  const staff = ctx.db.one<{ id: string }>(`SELECT id FROM staff WHERE id = ? AND status = 'active'`, staffId);
  if (!staff) throw new Refusal(404, 'not_found', 'That person has no active account.');
  const code = sixDigits();
  ctx.db.run('DELETE FROM signin_codes WHERE staff_id = ?', staffId);
  const id = newId('cd');
  ctx.db.insert('signin_codes', { id, verifier: ctx.keys.verifier(`${id}:${code}`), staff_id: staffId, issued_by: by?.id ?? because, expires_at: ctx.real() + 10 * MINUTE });
  ctx.audit(by ?? { kind: 'system', id: null }, 'signin.code_issued', 'done', { target: staffId, ...(by ? {} : { reason: because === 'demo' ? 'demo_workspace' : 'setup' }) });
  return code;
}

export function finishWithCode(ctx: Ctx, incoming: Incoming, browser: BrowserRow | null, input: { ticket: string; code: string }) {
  const ticket = readTicket(ctx, browser, input.ticket);
  const good = ctx.commit(() => {
    const row = ctx.db.one<{ id: string; verifier: string }>('SELECT id, verifier FROM signin_codes WHERE staff_id = ? AND used_at IS NULL AND failures < 5 AND expires_at > ?', ticket.staff_id, ctx.real());
    if (row && sameText(row.verifier, ctx.keys.verifier(`${row.id}:${input.code}`))) return ctx.db.run('UPDATE signin_codes SET used_at = ? WHERE id = ? AND used_at IS NULL', ctx.real(), row.id) === 1;
    if (row) ctx.db.run('UPDATE signin_codes SET failures = failures + 1 WHERE id = ?', row.id);
    ctx.audit(visitor(browser!.id, maskIp(incoming.seen.ip)), 'signin.code', 'refused', { target: ticket.staff_id, reason: row ? 'wrong_code' : 'no_valid_code' });
    return false;
  });
  if (!good) throw new Refusal(401, 'code_refused', "That code didn't work. It may have expired or been used already.");
  return openSession(ctx, incoming, ticket, 'code');
}

function openSession(ctx: Ctx, incoming: Incoming, ticket: TicketRow, method: 'passkey' | 'code', also?: () => void) {
  return ctx.commit(() => {
    // The browser, network and account are checked again, because the passkey prompt takes time.
    const device = ctx.db.one<{ status: string; office_id: string | null }>('SELECT status, office_id FROM devices WHERE id = ?', ticket.device_id);
    const staff = ctx.db.one<{ id: string; name: string; role: Role; status: string }>('SELECT id, name, role, status FROM staff WHERE id = ?', ticket.staff_id);
    const office = matchNetwork(ctx, incoming.seen, device?.office_id ?? null);
    if (ctx.db.run('DELETE FROM signins WHERE id = ?', ticket.id) !== 1 || device?.status !== 'approved' || staff?.status !== 'active' || !office) throw new Refusal(403, 'signin_refused', 'Access changed while you were signing in. Please start again.');
    also?.();
    const sid = randomId(10);
    const token = newToken();
    const now = ctx.real();
    ctx.db.run(`UPDATE sessions SET ended_at = expires_at, end_reason = 'expired' WHERE staff_id = ? AND ended_at IS NULL AND expires_at < ?`, staff.id, now);
    ctx.db.insert('sessions', { sid, verifier: ctx.keys.verifier(token), staff_id: staff.id, device_id: ticket.device_id, method, created_at: now, expires_at: now + SESSION_HOURS * HOUR, seen_at: now });
    ctx.audit({ kind: 'staff', id: staff.id, name: staff.name, role: staff.role, teamId: null, sid, deviceId: ticket.device_id, network: office.label }, 'signin.complete', 'allowed', { detail: { method } });
    ctx.touch('security');
    const secure = incoming.url.protocol === 'https:' ? '; Secure' : '';
    return {
      body: { sid, name: staff.name, role: staff.role },
      cookie: `${sessionCookie(sid)}=${token}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}${secure}`,
    };
  });
}
