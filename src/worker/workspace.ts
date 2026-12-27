import { DurableObject } from 'cloudflare:workers';
import { onOfferExpiry } from './domain/allocate.ts';
import { isSetUp, setUpOffice, type SetupDone, type SetupInput } from './domain/setup.ts';
import { Ctx, type Job, type SocketTag } from './context.ts';
import type { Env } from './env.ts';
import { onCallTimer, onDial } from './gateway/calls.ts';
import { handleCallback, onDispatch, onSendLost } from './gateway/gateway.ts';
import { signSimulator } from './gateway/providers.ts';
import { app, openSocket } from './routes/app.ts';
import { newToken } from './kit/crypto.ts';
import { Refusal } from './kit/refusal.ts';
import { SCHEMA, SCHEMA_VERSION, migrate } from './schema.ts';
import { seedDemo } from './seed.ts';

type JobRun = (ctx: Ctx, job: Job) => void | (() => Promise<void>);

const JOBS: Record<string, JobRun> = {
  offer_expiry: onOfferExpiry,
  dispatch: onDispatch,
  send_lost: onSendLost,
  call_dial: onDial,
  call_ring: onCallTimer,
  call_setup: onCallTimer,
  call_limit: onCallTimer,
  // The simulator reports back like a provider would: signed, later, sometimes twice.
  sim_report: (ctx, job) => {
    const { repeat, ref } = JSON.parse(job.data) as { repeat: boolean; ref: string };
    const raw = JSON.stringify({ type: 'status', eventId: `${ref}:delivered`, ref, state: 'delivered' });
    return async () => {
      const headers = new Headers({ 'x-signature': signSimulator(ctx, raw) });
      for (let i = 0; i < (repeat ? 2 : 1); i++) await handleCallback(ctx, 'simulator', 'https://simulator.invalid/', headers, raw);
    };
  },
};

/**
 * One workspace: its own SQLite database, clock, alarm and live connections.
 * Requests run one at a time around each transaction, which is what makes
 * allocation, one-use links and permission checks safe without locks.
 */
export class Workspace extends DurableObject<Env> {
  private context: Ctx | null = null;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    // Answered by the platform itself, so an open screen costs nothing while it is idle.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /** Null when nothing was ever created here. Asking does not create anything. */
  private open(): Ctx | null {
    if (this.context) return this.context;
    const exists = this.ctx.storage.sql.exec(`SELECT 1 AS y FROM sqlite_master WHERE name = 'meta'`).toArray().length > 0;
    if (!exists) return null;
    const read = (k: string) => this.ctx.storage.sql.exec<{ v: string }>('SELECT v FROM meta WHERE k = ?', k).one().v;
    if (read('kind') === 'office') migrate(this.ctx.storage);
    this.context = new Ctx(this.ctx, this.env, read('id'));
    return this.context;
  }
  private create(id: string, kind: 'demo' | 'office'): Ctx {
    const ctx = new Ctx(this.ctx, this.env, id);
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(SCHEMA);
      ctx.setMeta('id', id);
      ctx.setMeta('schema', String(SCHEMA_VERSION));
      ctx.setMeta('kind', kind);
    });
    this.context = ctx;
    return ctx;
  }

  /** Called only by the Worker, after its own limits. There is no public route to it. */
  async createDemo(id: string): Promise<{ ok: boolean; opener: string }> {
    if (this.env.MODE !== 'demo' || this.open()) return { ok: false, opener: '' };
    const ctx = this.create(id, 'demo');
    // Known only to the browser that opened the workspace. With it, that browser becomes IT's own computer.
    const opener = newToken();
    ctx.commit(() => {
      seedDemo(ctx);
      ctx.setMeta('opener', ctx.keys.verifier(opener));
    });
    return { ok: true, opener };
  }

  async isSetUp(): Promise<boolean> {
    const ctx = this.open();
    return !!ctx && isSetUp(ctx);
  }
  /** Called only by the Worker of an office deployment, after it has checked the setup code. */
  async setUpOffice(id: string, input: SetupInput): Promise<{ ok: true; done: SetupDone } | { ok: false; status: number; code: string; message: string }> {
    if (this.env.MODE !== 'office') return { ok: false, status: 404, code: 'not_found', message: 'Not found.' };
    try {
      return { ok: true, done: await setUpOffice(this.open() ?? this.create(id, 'office'), input) };
    } catch (error) {
      if (error instanceof Refusal) return { ok: false, status: error.status, code: error.code, message: error.message };
      throw error;
    }
  }

  override async fetch(request: Request): Promise<Response> {
    const woke = !this.context;
    const ctx = this.open();
    if (ctx && woke) this.ctx.waitUntil(ctx.checkAlarm());
    if (!ctx) return new Response(JSON.stringify({ error: { code: 'no_workspace', message: 'This workspace has ended or never existed.' } }), { status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    const expires = Number(ctx.meta('expires_at') ?? 0);
    if (ctx.isDemo && ((expires && Date.now() > expires) || this.outdated(ctx))) {
      await this.erase();
      return new Response(JSON.stringify({ error: { code: 'no_workspace', message: 'This test workspace has ended. Open a new one.' } }), { status: 404, headers: { 'content-type': 'application/json' } });
    }
    const url = new URL(request.url);
    const surface = request.headers.get('x-int-surface') === 'student' ? 'student' : 'staff';
    if (request.headers.get('upgrade') === 'websocket') return openSocket(ctx, surface, url);
    const incoming = { method: request.method, url, raw: request.method === 'GET' ? '' : await request.text(), headers: request.headers, seen: { ip: request.headers.get('x-int-ip') } };
    return app.fetch(request, { ctx, incoming, surface });
  }

  /** A test workspace made before the tables changed. It holds nothing worth moving over, so it ends. */
  private outdated(ctx: Ctx): boolean {
    return ctx.isDemo && ctx.meta('schema') !== String(SCHEMA_VERSION);
  }

  /** Works through due jobs. Each is claimed and settled inside one transaction. */
  override async alarm(): Promise<void> {
    const ctx = this.open();
    if (!ctx) return;
    if (this.outdated(ctx)) return this.erase();
    ctx.forgetAlarm();
    for (let i = 0; i < 50; i++) {
      const job = ctx.db.one<Job>('SELECT * FROM jobs WHERE (CASE WHEN real_time = 1 THEN due_at ELSE due_at - ? END) <= ? ORDER BY due_at LIMIT 1', ctx.clockOffset, Date.now());
      if (!job) break;
      if (job.kind === 'erase') return this.erase();
      let next: void | (() => Promise<void>);
      try {
        next = ctx.commit(() => {
          if (ctx.db.run('DELETE FROM jobs WHERE id = ?', job.id) !== 1) return;
          return JOBS[job.kind]?.(ctx, job);
        });
      } catch (error) {
        console.error('job failed', job.kind, error instanceof Error ? error.message : 'unknown');
        ctx.commit(() => {
          if (job.attempts >= 4) ctx.db.run('DELETE FROM jobs WHERE id = ?', job.id);
          else ctx.db.run('UPDATE jobs SET attempts = attempts + 1, due_at = due_at + ? WHERE id = ?', 5_000 * 2 ** job.attempts, job.id);
        });
        continue;
      }
      if (next) await next().catch((error: unknown) => console.error('job follow-up failed', job.kind, error instanceof Error ? error.message : 'unknown'));
    }
    ctx.rearm(true);
  }

  private async erase(): Promise<void> {
    for (const socket of this.ctx.getWebSockets()) socket.close(4404, 'workspace ended');
    this.context = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  /** Screens only listen. Everything they do goes through a signed request. */
  override webSocketMessage(): void {}
  override webSocketClose(socket: WebSocket, code: number): void {
    this.gone(socket);
    try {
      socket.close(code === 1005 || code === 1006 ? 1000 : code, 'closed');
    } catch {
      // Already closed.
    }
  }
  override webSocketError(socket: WebSocket): void {
    this.gone(socket);
  }
  /** Lets the counsellor see that the student's page has closed. */
  private gone(socket: WebSocket): void {
    const who = socket.deserializeAttachment() as SocketTag | null;
    const ctx = this.open();
    if (ctx && who?.kind === 'guest') ctx.commit(() => ctx.touch(`student:${who.id}`));
  }
}
