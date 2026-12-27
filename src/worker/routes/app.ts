import { Hono, type Context } from 'hono';
import type { AlertKind } from '../../shared/domain.ts';
import { can } from '../../shared/policy.ts';
import { staffGate } from '../access/gate.ts';
import type { Incoming } from '../access/proof.ts';
import type { Ctx, SocketTag, StaffActor } from '../context.ts';
import { studentById } from '../domain/students.ts';
import { handleCallback } from '../gateway/gateway.ts';
import { Refusal } from '../kit/refusal.ts';
import { OPEN_ROUTES } from './open.ts';
import { STAFF_ROUTES, takeTicket } from './staff.ts';
import { STUDENT_ROUTES, enquirySchema, formInfo, guestFrom, redeem, submitEnquiry } from './student.ts';
import { z } from 'zod';

type App = { Bindings: { ctx: Ctx; incoming: Incoming; surface: 'staff' | 'student' } };
type C = Context<App>;

const reply = (body: unknown, status = 200, cookie?: string | null) =>
  new Response(JSON.stringify(body ?? { ok: true }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(cookie ? { 'set-cookie': cookie } : {}) } });

function parse<T>(schema: z.ZodType<T> | null, raw: string): T {
  if (!schema) return undefined as T;
  let value: unknown;
  try {
    value = raw ? JSON.parse(raw) : {};
  } catch {
    throw new Refusal(400, 'invalid', 'This request could not be read.');
  }
  const out = schema.safeParse(value);
  if (!out.success) {
    const issue = out.error.issues[0];
    throw new Refusal(422, 'invalid', issue?.message ?? 'Check the details and try again.', { field: issue?.path.join('.') });
  }
  return out.data;
}

/** Turns a refusal into an answer. Internal hints stay on the server. */
function answer(error: unknown): Response {
  if (error instanceof Refusal) {
    const { alert: _alert, target: _target, ...extra } = error.extra;
    return reply({ error: { code: error.code, message: error.message, ...extra } }, error.status);
  }
  console.error('fault', error instanceof Error ? error.message : 'unknown');
  return reply({ error: { code: 'fault', message: 'Nothing was shown or saved, because part of the system is not working. Please try again.' } }, 503);
}

export const app = new Hono<App>();
app.onError((error) => answer(error));
app.notFound(() => reply({ error: { code: 'not_found', message: 'Not found.' } }, 404));

const only = (surface: 'staff' | 'student') => async (c: C, next: () => Promise<void>) => {
  if (c.env.surface !== surface) return reply({ error: { code: 'not_found', message: 'Not found.' } }, 404);
  await next();
  return undefined;
};

// ── Staff ─────────────────────────────────────────────────────────────────────

app.use('/api/staff/*', only('staff'));
app.use('/api/open/*', only('staff'));
app.use('/api/demo/*', only('staff'));

/** Validation slips are normal typing. Everything else that was refused is recorded. */
const QUIET = new Set(['invalid', 'empty', 'too_long', 'changed', 'already_done', 'past', 'template_needed', 'no_contact', 'not_online', 'exists', 'evidence', 'signed_out', 'closed', 'moved']);

function recordRefusal(ctx: Ctx, actor: StaffActor, action: string, error: Refusal): void {
  if (QUIET.has(error.code)) return;
  const target = typeof error.extra['target'] === 'string' ? error.extra['target'] : null;
  ctx.commit(() => {
    ctx.audit(actor, action, 'refused', { target, reason: error.code });
    const kind = (error.extra['alert'] ?? (action === 'student.export' ? 'export_attempt' : null)) as AlertKind | null;
    // A mistyped id is not an incident. Reaching for a real student outside one's access is.
    if (kind && (kind !== 'outside_scope' || (target && studentById(ctx, target)))) ctx.alert(kind, { staffId: actor.id, deviceId: actor.deviceId, network: actor.network, studentId: target });
  });
}

for (const r of STAFF_ROUTES) {
  app.on(r.method, `/api/staff${r.path}`, async (c) => {
    const { ctx, incoming } = c.env;
    const gate = await staffGate(ctx, incoming);
    let actor: StaffActor = gate.who;
    try {
      const enter = () => {
        actor = gate.authorise();
        if (!can(actor.role, r.action)) throw new Refusal(403, 'not_allowed', "Your role can't do this.");
        const call = { id: c.req.param('id') ?? '', other: c.req.param('other') ?? '', query: incoming.url.searchParams, body: parse(r.body, incoming.raw), incoming };
        return { call, out: r.run(ctx, actor, call) };
      };
      // Checks, reads, changes and the log entry commit together, or none of them happen.
      const { call, out } = ctx.commit(enter);
      return reply(r.slow ? await r.slow(ctx, actor, call) : out);
    } catch (error) {
      if (error instanceof Refusal) recordRefusal(ctx, actor, r.action, error);
      throw error;
    }
  });
}

for (const r of OPEN_ROUTES) {
  app.on(r.method, `/api${r.path}`, async (c) => {
    const { ctx, incoming } = c.env;
    // In office mode these addresses behave as if they had never been written.
    if (r.demo && !ctx.isDemo) return reply({ error: { code: 'not_found', message: 'Not found.' } }, 404);
    const out = await r.run(ctx, incoming, parse(r.body, incoming.raw) as never);
    return reply(out.body, 200, out.cookie);
  });
}

// ── Students ──────────────────────────────────────────────────────────────────

app.use('/api/student/*', only('student'));
app.get('/api/student/form', (c) => reply(formInfo(c.env.ctx)));
app.post('/api/student/enquiries', (c) => {
  const out = submitEnquiry(c.env.ctx, c.env.incoming, parse(enquirySchema, c.env.incoming.raw));
  return reply(out.body, 200, out.cookie);
});
app.post('/api/student/redeem', (c) => {
  const out = redeem(c.env.ctx, c.env.incoming, parse(z.object({ token: z.string().min(20).max(80) }), c.env.incoming.raw).token);
  return reply(out.body, 200, out.cookie);
});
for (const r of STUDENT_ROUTES) {
  app.on(r.method, `/api/student${r.path}`, async (c) => {
    const { ctx, incoming } = c.env;
    const call = { id: c.req.param('id') ?? '', body: undefined as unknown, incoming };
    const out = ctx.commit(() => {
      const guest = guestFrom(ctx, incoming);
      const student = guest ? studentById(ctx, guest.id) : null;
      if (!guest || !student) throw new Refusal(401, 'signed_out', 'This private page has closed. Ask your counsellor for a new link.');
      call.body = parse(r.body, incoming.raw);
      return r.run(ctx, guest, student, call);
    });
    return reply(r.slow ? await r.slow(ctx, call) : out);
  });
}

// ── Providers and live connections ────────────────────────────────────────────

app.post('/api/hooks/:provider/:workspace', async (c) => {
  const status = await handleCallback(c.env.ctx, c.req.param('provider')!, c.env.incoming.url.href, c.env.incoming.headers, c.env.incoming.raw);
  return reply({ ok: status === 200 }, status);
});

export function openSocket(ctx: Ctx, surface: 'staff' | 'student', url: URL): Response {
  const tag: SocketTag | null = takeTicket(ctx, url.searchParams.get('t') ?? '');
  if (!tag || (tag.kind === 'staff') !== (surface === 'staff')) return reply({ error: { code: 'signed_out', message: 'This live connection was refused.' } }, 401);
  const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
  ctx.state.acceptWebSocket(server, [tag.kind === 'staff' ? `staff:${tag.id}` : `guest:${tag.id}`]);
  server.serializeAttachment(tag);
  if (tag.kind === 'guest') ctx.commit(() => ctx.touch(`student:${tag.id}`));
  return new Response(null, { status: 101, webSocket: client });
}
