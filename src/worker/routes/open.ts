import { z } from 'zod';
import { OFFICE_HOURS, isOpen } from '../../shared/time.ts';
import { browserById, browserGate, visitor, type BrowserRow } from '../access/gate.ts';
import { askForNetwork, maskIp, matchNetwork, rangeFor } from '../access/network.ts';
import type { Incoming } from '../access/proof.ts';
import { choosePassword, finishPasskey, finishWithCode, issueSignInCode, passkeyOptions, registerBrowser, startSignIn } from '../access/signin.ts';
import { SYSTEM, type Ctx } from '../context.ts';
import { callById, onRealLine, setAnswer } from '../gateway/calls.ts';
import { handleCallback, invite } from '../gateway/gateway.ts';
import { signSimulator } from '../gateway/providers.ts';
import { newId, sameText } from '../kit/crypto.ts';
import { settleRequest } from '../domain/security.ts';
import { OPEN } from '../domain/students.ts';
import { Refusal, badRequest } from '../kit/refusal.ts';

/** What a browser may ask before anyone has signed in. None of it returns student data. */
export interface OpenRoute {
  method: 'GET' | 'POST';
  path: string;
  /** Removed entirely unless this is a synthetic test workspace. */
  demo: boolean;
  body: z.ZodType | null;
  run: (ctx: Ctx, incoming: Incoming, body: never) => Promise<OpenResult> | OpenResult;
}
export interface OpenResult {
  body: unknown;
  cookie?: string;
}
export const OPEN_ROUTES: OpenRoute[] = [];
function route<S extends z.ZodType>(method: 'GET' | 'POST', path: string, demo: boolean, body: S | null, run: (ctx: Ctx, incoming: Incoming, body: z.infer<S>) => Promise<OpenResult> | OpenResult): void {
  OPEN_ROUTES.push({ method, path, demo, body, run: run as OpenRoute['run'] });
}

const browserState = (ctx: Ctx, incoming: Incoming, b: BrowserRow | null) => {
  const approved = b?.status === 'approved' && !!matchNetwork(ctx, incoming.seen, b.office_id);
  if (b?.status === 'approved' && !approved) askForNetwork(ctx, incoming.seen, b.id);
  return { browser: b ? { id: b.id, status: b.status, confirm: b.confirm, label: b.label, askedAt: b.created_at } : null, network: { address: maskIp(incoming.seen.ip), approved } };
};

route('GET', '/open/info', false, null, (ctx) => ({
  body: {
    demo: ctx.isDemo, now: ctx.now(), clockOffset: ctx.clockOffset, open: isOpen(ctx.now()), hours: OFFICE_HOURS, studentOrigin: ctx.env.STUDENT_ORIGIN,
    // Printed on purpose. In a test workspace the password is public, and still opens nothing by itself.
    ...(ctx.isDemo
      ? { password: ctx.meta('demo_password'), expiresAt: Number(ctx.meta('expires_at')), people: ctx.db.all<{ id: string; name: string; login: string; role: string; team: string | null; own: number }>(`SELECT p.id, p.name, p.login, p.role, t.name AS team, IFNULL(p.password_hash, 0) <> ? AS own FROM staff p LEFT JOIN teams t ON t.id = p.team_id WHERE p.status = 'active' ORDER BY p.position`, ctx.meta('demo_hash')).map((p) => ({ ...p, own: p.own === 1 })) }
      : {}),
  },
}));

const jwk = z.object({ kty: z.string(), crv: z.string(), x: z.string().max(100), y: z.string().max(100) });
route('POST', '/open/browser', false, z.object({ jwk, label: z.string().trim().min(1).max(60) }), async (ctx, incoming, body) => {
  const b = await registerBrowser(ctx, incoming, body);
  return { body: browserState(ctx, incoming, b as BrowserRow) };
});
route('GET', '/open/browser', false, null, async (ctx, incoming) => ({ body: browserState(ctx, incoming, await browserGate(ctx, incoming)) }));
route('POST', '/open/signin', false, z.object({ login: z.string().trim().max(80), password: z.string().max(200) }), async (ctx, incoming, body) => ({ body: await startSignIn(ctx, incoming, await browserGate(ctx, incoming), body) }));
route('POST', '/open/start', false, z.object({ login: z.string().trim().max(80), code: z.string().max(20), password: z.string().max(200) }), async (ctx, incoming, body) => ({ body: await choosePassword(ctx, incoming, await browserGate(ctx, incoming), body) }));
route('POST', '/open/signin/options', false, z.object({ ticket: z.string().max(40) }), async (ctx, incoming, body) => ({ body: await passkeyOptions(ctx, incoming, await browserGate(ctx, incoming), body.ticket) }));
route('POST', '/open/signin/passkey', false, z.object({ ticket: z.string().max(40), response: z.unknown() }), async (ctx, incoming, body) => finishPasskey(ctx, incoming, await browserGate(ctx, incoming), body as { ticket: string; response: unknown }));
route('POST', '/open/signin/code', false, z.object({ ticket: z.string().max(40), code: z.string().max(12) }), async (ctx, incoming, body) => finishWithCode(ctx, incoming, await browserGate(ctx, incoming), { ...body, code: body.code.replace(/\s/g, '') }));

// ── Test workspaces only ──────────────────────────────────────────────────────

/**
 * The first minute of a test workspace, like the first minute of an office: the browser that opened it
 * becomes the IT approver's own computer, for that one person, and its connection the office network.
 * Every other computer is refused until IT approves it under Access. There is no other way in.
 */
route('POST', '/demo/setup', true, z.object({ opener: z.string().max(80) }), async (ctx, incoming, body) => {
  const b = await browserGate(ctx, incoming);
  if (!b) throw new Refusal(401, 'browser_proof', 'Register this browser first.');
  if (b.status === 'revoked') throw new Refusal(403, 'browser_revoked', 'This browser was removed. Its key stays blocked.');
  if (!sameText(ctx.meta('opener') ?? '', ctx.keys.verifier(body.opener))) {
    ctx.commit(() => ctx.audit(visitor(b.id, maskIp(incoming.seen.ip)), 'browser.approve', 'refused', { target: b.id, reason: 'only_it' }));
    throw new Refusal(403, 'only_it', 'Only the IT approver can approve a computer.');
  }
  const range = incoming.seen.ip ? rangeFor(incoming.seen.ip) : null;
  if (!range) throw badRequest('This network address could not be read.', 'network');
  ctx.commit(() => {
    if (b.status === 'pending') {
      ctx.db.run(`UPDATE devices SET status = 'approved', approved_by = 'rahul', approved_at = ?, office_id = 'gurugram', asset_tag = 'IT-01' WHERE id = ?`, ctx.now(), b.id);
      ctx.db.run(`INSERT INTO device_people (device_id, staff_id) VALUES (?, 'rahul') ON CONFLICT DO NOTHING`, b.id);
      settleRequest(ctx, null, b.id, 'The IT approver’s own computer');
      ctx.audit(SYSTEM, 'browser.approve', 'done', { target: b.id, reason: 'demo_workspace' });
    }
    if (!matchNetwork(ctx, incoming.seen, 'gurugram')) {
      ctx.db.run(`DELETE FROM networks WHERE cidr = ? AND office_id = 'gurugram'`, range.cidr);
      ctx.db.insert('networks', { id: newId('nw'), office_id: 'gurugram', cidr: range.cidr, label: `Reviewer's connection (${range.family})`, approved_by: 'rahul', created_at: ctx.now() });
      ctx.audit(SYSTEM, 'network.approve', 'done', { reason: 'demo_workspace', detail: { family: range.family } });
    }
    ctx.touch('devices');
  });
  return { body: browserState(ctx, incoming, browserById(ctx, b.id)) };
});

async function reviewer(ctx: Ctx, incoming: Incoming): Promise<BrowserRow> {
  const b = await browserGate(ctx, incoming);
  if (!b || b.status !== 'approved') throw new Refusal(403, 'browser_proof', 'Approve this browser first.');
  if (!matchNetwork(ctx, incoming.seen, b.office_id)) throw new Refusal(403, 'network', `This connection (${maskIp(incoming.seen.ip)}) isn't an approved office network.`);
  return b;
}
route('POST', '/demo/code', true, z.object({ staffId: z.string().max(40) }), async (ctx, incoming, body) => {
  await reviewer(ctx, incoming);
  // A person added here signs in with a login that is not their id.
  const p = ctx.db.one<{ id: string }>('SELECT id FROM staff WHERE id = ?1 OR login = ?1', body.staffId.toLowerCase());
  return { body: { code: ctx.commit(() => issueSignInCode(ctx, null, p?.id ?? '')) } };
});
/** Opens a sample student's private page. The link works once, like the one a student receives. */
route('POST', '/demo/student', true, z.object({ studentId: z.string().max(40).nullable().default(null) }), async (ctx, incoming, body) => {
  await reviewer(ctx, incoming);
  const id = body.studentId ?? ctx.meta('hero_student')!;
  if (!ctx.db.one('SELECT 1 AS y FROM students WHERE id = ? AND merged_into IS NULL', id)) throw badRequest('That student deleted their details. Open somebody else on the left, then press this again.', 'student');
  return { body: { link: ctx.commit(() => invite(ctx, id, 'demo')) } };
});
route('GET', '/demo/tools', true, null, async (ctx, incoming) => {
  await reviewer(ctx, incoming);
  const hero = ctx.meta('hero_student')!;
  return { body: { now: ctx.now(), clockOffset: ctx.clockOffset, nextSend: ctx.meta('sim_next') ?? 'deliver',
    // Missing once Aarav has deleted his details.
    hero: ctx.db.one<{ id: string }>('SELECT id FROM students WHERE id = ?', hero)?.id ?? null,
    // Someone who is Priya's and hasn't agreed to share something, so the last two checks always have a rule to break. Aarav, if he fits.
    mine: ctx.db.one<{ id: string }>(`SELECT s.id FROM students s LEFT JOIN applications a ON a.student_id = s.id AND a.share_state <> 'agreed' WHERE s.owner_id = 'priya' AND s.merged_into IS NULL AND s.${OPEN} ORDER BY a.id IS NULL, s.id <> ?, s.id LIMIT 1`, hero)?.id ?? null,
    // Someone in the other team, so a reviewer can try to open a record that isn't theirs.
    outside: ctx.db.one<{ id: string }>(`SELECT id FROM students WHERE team_id = 'ug' AND ${OPEN} AND merged_into IS NULL ORDER BY id LIMIT 1`)?.id ?? null, rowsWritten: ctx.db.rowsWritten, rowsRead: ctx.db.rowsRead, jobs: ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM jobs')!.n } };
});
/** Moves office time forward, so a five-minute offer or tomorrow's callback can be seen now. */
route('POST', '/demo/clock', true, z.object({ minutes: z.number().int().min(1).max(2880) }), async (ctx, incoming, body) => {
  await reviewer(ctx, incoming);
  ctx.commit(() => {
    ctx.setMeta('clock_offset', String(ctx.clockOffset + body.minutes * 60_000));
    ctx.audit(SYSTEM, 'demo.clock', 'done', { detail: { minutes: body.minutes } });
    ctx.touch('business', 'security', ...ctx.db.all<{ id: string; team_id: string | null }>('SELECT id, team_id FROM staff').flatMap((p) => [`today:${p.id}`, `team:${p.team_id}`]));
  });
  ctx.rearm(true);
  return { body: { now: ctx.now() } };
});
/** Picks up a simulated phone call, for a reviewer who has only one window open. */
route('POST', '/demo/answer', true, z.object({ callId: z.string().max(40) }), async (ctx, incoming, body) => {
  await reviewer(ctx, incoming);
  const call = callById(ctx, body.callId);
  if (call?.kind !== 'phone' || onRealLine(call)) throw badRequest('Only a simulated phone call can be answered here.', 'call');
  ctx.commit(() => setAnswer(ctx, call, null, false));
  return { body: { ok: true } };
});
const STRANGERS: Array<[string | null, string]> = [
  ['Zoya Merchant', 'Hi, I saw your page. Which online MBA is good for someone with a full-time job?'],
  [null, 'Namaste, MCA ki fees kitni hai? Main Indore se hoon.'],
  ['Farid Alam', 'B.Com complete ho gaya hai. Ab MBA karna hai, kal shaam 5 baje call karna'],
  ['Nisha Thomas', 'Is the online BCA degree valid for government jobs?'],
  [null, 'मुझे ऑनलाइन एमए करना है, जानकारी चाहिए'],
  ['Gaurav Negi', 'Do you help with M.Com admission for January?'],
];
/** Somebody nobody knows writes on WhatsApp. It arrives through the signed callback, like a real provider's would. */
route('POST', '/demo/stranger', true, z.object({ channel: z.enum(['whatsapp', 'sms', 'email']).default('whatsapp') }), async (ctx, incoming, body) => {
  await reviewer(ctx, incoming);
  const eventId = newId('sim');
  const n = ctx.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM enquiries WHERE consent_version = 0`)!.n;
  const [name, text] = STRANGERS[n % STRANGERS.length]!;
  const from = body.channel === 'email' ? `first.message.${n + 1}@example.com` : `+9159${String(10_000_000 + n * 7_919)}`;
  const raw = JSON.stringify({ type: 'message', eventId, channel: body.channel, from, name, text });
  await handleCallback(ctx, 'simulator', incoming.url.href, new Headers({ 'x-signature': signSimulator(ctx, raw) }), raw);
  const fresh = ctx.db.one<{ name: string; owner: string | null }>('SELECT s.name, p.name AS owner FROM enquiries e JOIN students s ON s.id = e.student_id LEFT JOIN staff p ON p.id = s.owner_id WHERE e.submission_id = ?', `first:simulator:${eventId}`);
  if (!fresh) throw new Refusal(429, 'slow_down', 'Too many new people wrote in this hour. The rest are only logged.');
  return { body: fresh };
});
route('POST', '/demo/provider', true, z.object({ next: z.enum(['deliver', 'refuse', 'timeout', 'repeat']) }), async (ctx, incoming, body) => {
  await reviewer(ctx, incoming);
  ctx.commit(() => ctx.setMeta('sim_next', body.next));
  return { body: { next: body.next } };
});
