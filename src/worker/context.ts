import type { AlertKind } from '../shared/domain.ts';
import type { Role } from '../shared/policy.ts';
import { MINUTE } from '../shared/time.ts';
import type { Env } from './env.ts';
import { Keys, newId, newToken } from './kit/crypto.ts';
import { Db } from './kit/db.ts';

export interface StaffActor {
  kind: 'staff';
  id: string;
  name: string;
  role: Role;
  teamId: string | null;
  sid: string;
  deviceId: string;
  network: string;
}
export interface GuestActor {
  kind: 'guest';
  id: string;
  gid: string;
  fromEvent: number;
}
export type Actor = StaffActor | GuestActor | { kind: 'system'; id: null } | { kind: 'provider'; id: string } | { kind: 'visitor'; id: null; deviceId?: string; network?: string };
export const SYSTEM: Actor = { kind: 'system', id: null };

export type SocketTag =
  | { kind: 'staff'; id: string; sid: string; role: Role; teamId: string | null; until: number }
  | { kind: 'guest'; id: string; gid: string; until: number };

export interface Job {
  id: string;
  kind: string;
  ref: string;
  due_at: number;
  real_time: number;
  attempts: number;
  data: string;
}

export interface AlertInput {
  staffId?: string | null;
  studentId?: string | null;
  deviceId?: string | null;
  network?: string | null;
  actionId?: string | null;
}

const TICKET = 30_000;
/** A page reads its data and asks for its line at the same moment, so what was said just before the ticket counts too. */
const JUST_BEFORE = 5_000;

/** Everything a rule needs: storage, keys, two clocks, the log, jobs and live screens. */
export class Ctx {
  readonly db: Db;
  readonly keys: Keys;
  readonly env: Env;
  readonly id: string;
  readonly state: DurableObjectState;
  private readonly metaCache = new Map<string, string>();
  private topics = new Set<string>();
  private later: Array<() => void | Promise<void>> = [];
  private depth = 0;
  private readonly tickets = new Map<string, { until: number; tag: SocketTag }>();
  private readonly said: Array<{ at: number; topics: string[] }> = [];
  private alarmAt: number | null = null;
  private jobsChanged = false;

  constructor(state: DurableObjectState, env: Env, id: string) {
    this.state = state;
    this.env = env;
    this.id = id;
    this.db = new Db(state.storage);
    this.keys = new Keys(env.MASTER_KEY, id);
  }

  // ── Settings ──────────────────────────────────────────────────────────────
  meta(k: string): string | null {
    const hit = this.metaCache.get(k);
    if (hit !== undefined) return hit;
    const row = this.db.one<{ v: string }>('SELECT v FROM meta WHERE k = ?', k);
    if (row) this.metaCache.set(k, row.v);
    return row?.v ?? null;
  }
  setMeta(k: string, v: string): void {
    this.db.run('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, v);
    this.metaCache.set(k, v);
  }
  get isDemo(): boolean {
    // Both must agree: the deployment allows demos and this workspace was created as one.
    return this.env.MODE === 'demo' && this.meta('kind') === 'demo';
  }

  // ── Two clocks ────────────────────────────────────────────────────────────
  /** Real time. Used for every security decision. */
  real(): number {
    return Date.now();
  }
  /** Office time. The same as real time, except in a demo workspace opened after hours. */
  now(): number {
    return Date.now() + this.clockOffset;
  }
  get clockOffset(): number {
    return this.isDemo ? Number(this.meta('clock_offset') ?? 0) : 0;
  }

  // ── Saving ────────────────────────────────────────────────────────────────
  /** One transaction. Screens and follow-up work wait until it has committed. */
  commit<T>(work: () => T): T {
    if (this.depth > 0) return work();
    this.topics.clear();
    this.later = [];
    this.depth++;
    let out: T;
    try {
      out = this.db.tx(work);
    } catch (error) {
      this.topics.clear();
      this.later = [];
      this.metaCache.clear();
      throw error;
    } finally {
      this.depth--;
    }
    this.flush();
    return out;
  }
  after(work: () => void | Promise<void>): void {
    this.later.push(work);
  }
  touch(...topics: Array<string | null | undefined | false>): void {
    for (const t of topics) if (t) this.topics.add(t);
  }
  private flush(): void {
    const topics = [...this.topics];
    const later = this.later;
    this.topics.clear();
    this.later = [];
    if (topics.length) this.announce(topics);
    for (const work of later) {
      const result = work();
      if (result) this.state.waitUntil(result.catch((e: unknown) => console.error('follow-up failed', e instanceof Error ? e.message : 'unknown')));
    }
    this.rearm();
  }

  // ── The activity log ──────────────────────────────────────────────────────
  /**
   * Append-only and chained: each row carries a keyed hash of itself and the row
   * before it, so an edit or a deletion inside the log shows up when verified.
   */
  audit(actor: Actor, action: string, decision: 'allowed' | 'refused' | 'done', entry: { target?: string | null; reason?: string | null; detail?: Record<string, unknown> } = {}): void {
    const last = this.db.one<{ seq: number; chain: string }>('SELECT seq, chain FROM audit WHERE seq = (SELECT MAX(seq) FROM audit)');
    const row = {
      seq: (last?.seq ?? 0) + 1,
      at: this.now(),
      actor_kind: actor.kind,
      actor_id: actor.id,
      sid: actor.kind === 'staff' ? actor.sid : actor.kind === 'guest' ? actor.gid : null,
      device_id: actor.kind === 'staff' || actor.kind === 'visitor' ? (actor.deviceId ?? null) : null,
      network: actor.kind === 'staff' || actor.kind === 'visitor' ? (actor.network ?? null) : null,
      action,
      target: entry.target ?? null,
      decision,
      reason: entry.reason ?? null,
      detail: JSON.stringify(entry.detail ?? {}),
    };
    this.db.insert('audit', { ...row, chain: this.keys.chain(last?.chain ?? 'start', JSON.stringify(Object.values(row))) });
  }

  alert(kind: AlertKind, input: AlertInput = {}): void {
    const at = this.now();
    const same = this.db.one<{ id: string }>(
      `SELECT id FROM alerts WHERE kind = ? AND state = 'open' AND IFNULL(staff_id,'') = ? AND IFNULL(device_id,'') = ? AND IFNULL(student_id,'') = ? AND last_at > ?`,
      kind, input.staffId ?? '', input.deviceId ?? '', input.studentId ?? '', at - 10 * MINUTE,
    );
    if (same) this.db.run('UPDATE alerts SET count = count + 1, last_at = ?, network = ? WHERE id = ?', at, input.network ?? null, same.id);
    else
      this.db.insert('alerts', {
        id: newId('al'), kind, staff_id: input.staffId ?? null, student_id: input.studentId ?? null, device_id: input.deviceId ?? null,
        network: input.network ?? null, action_id: input.actionId ?? null, first_at: at, last_at: at,
      });
    this.touch('security');
  }

  // ── Jobs. A Durable Object has one alarm, so it always points at the earliest job ──
  schedule(kind: string, ref: string, dueAt: number, options: { real?: boolean; data?: Record<string, unknown> } = {}): void {
    this.jobsChanged = true;
    this.db.insert('jobs', { id: newId('jb'), kind, ref, due_at: Math.ceil(dueAt), real_time: options.real ? 1 : 0, data: JSON.stringify(options.data ?? {}) });
  }
  unschedule(kind: string, ref: string): void {
    if (this.db.run('DELETE FROM jobs WHERE kind = ? AND ref = ?', kind, ref)) this.jobsChanged = true;
  }
  /** Every entry has a number. This is the newest one. */
  lastEntry(): number {
    return this.db.one<{ n: number | null }>('SELECT MAX(seq) AS n FROM audit')!.n ?? 0;
  }
  nextJobAt(): number | null {
    return this.db.one<{ at: number | null }>('SELECT MIN(CASE WHEN real_time = 1 THEN due_at ELSE due_at - ? END) AS at FROM jobs', this.clockOffset)?.at ?? null;
  }
  rearm(force = false): void {
    if (!this.jobsChanged && !force) return;
    this.jobsChanged = false;
    const next = this.nextJobAt();
    if (next === null || (!force && next === this.alarmAt)) return;
    this.alarmAt = next;
    this.db.rowsWritten++; // Setting the alarm is billed as one row.
    this.state.waitUntil(this.state.storage.setAlarm(Math.max(next, Date.now())));
  }
  forgetAlarm(): void {
    this.alarmAt = null;
  }
  /** After a restart. The platform keeps the alarm, so it is only set again if it has gone missing. */
  async checkAlarm(): Promise<void> {
    if ((await this.state.storage.getAlarm()) === null) this.rearm(true);
  }

  // ── Live screens. Sockets carry "something changed", never student data ───
  /** Topics: student:<id> · today:<staffId> · team:<teamId> · session:<sid> · security · business · programmes · devices */
  private announce(topics: string[]): void {
    const at = Date.now();
    while (this.said[0] && this.said[0].at < at - TICKET - JUST_BEFORE) this.said.shift();
    this.said.push({ at, topics });
    const heardBy = this.audience(topics);
    for (const socket of this.state.getWebSockets()) {
      const who = socket.deserializeAttachment() as SocketTag | null;
      if (!who || who.until < at) {
        this.close(socket, 4401, 'session over');
        continue;
      }
      const mine = heardBy(who);
      if (mine.length) this.send(socket, { type: 'changed', topics: who.kind === 'guest' ? ['session'] : mine });
    }
  }
  /** Which of these topics somebody may hear. It follows the same lines as the permission table. */
  private audience(topics: string[]): (who: SocketTag) => string[] {
    const students = topics.filter((t) => t.startsWith('student:')).map((t) => t.slice(8));
    const access = new Map(
      students.map((id) => [id, this.db.one<{ owner_id: string | null; cover_id: string | null; team_id: string }>('SELECT owner_id, cover_id, team_id FROM students WHERE id = ?', id)]),
    );
    return (who) => topics.filter((t) => {
      if (t.startsWith('student:')) {
        const id = t.slice(8);
        if (who.kind === 'guest') return who.id === id;
        const row = access.get(id);
        // Deleted a moment ago. Whoever has it open must look again, and the id alone says nothing.
        if (row === null) return who.role === 'counsellor' || who.role === 'lead';
        return !!row && (row.owner_id === who.id || row.cover_id === who.id || (who.role === 'lead' && row.team_id === who.teamId));
      }
      if (who.kind === 'guest') return false;
      if (t.startsWith('today:')) return t.slice(6) === who.id;
      if (t.startsWith('team:')) return who.role === 'lead' && t.slice(5) === who.teamId;
      if (t.startsWith('people:')) return who.role === 'manager' || (who.role === 'lead' && t.slice(7) === who.teamId);
      if (t.startsWith('session:')) return t.slice(8) === who.sid;
      if (t === 'business') return who.role === 'manager';
      if (t === 'programmes') return who.role !== 'it';
      if (t === 'security') return who.role === 'manager' || who.role === 'it';
      if (t === 'devices') return who.role === 'it' || who.role === 'manager';
      return false;
    });
  }
  /** Opens one line, once, within 30 seconds. It is worth nothing when its session has ended in between. */
  ticket(tag: SocketTag): string {
    const now = Date.now();
    for (const [k, v] of this.tickets) if (v.until < now) this.tickets.delete(k);
    const ticket = newToken();
    this.tickets.set(ticket, { until: now + TICKET, tag });
    return ticket;
  }
  /** Adds a screen, and tells it what changed between reading its data and now. */
  openLine(ticket: string, kind: SocketTag['kind'], socket: WebSocket): SocketTag | null {
    const pass = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    if (!pass || pass.until < Date.now() || pass.tag.kind !== kind) return null;
    const who = pass.tag;
    this.state.acceptWebSocket(socket, [`${who.kind}:${who.id}`]);
    socket.serializeAttachment(who);
    if (who.kind === 'staff') {
      const from = pass.until - TICKET - JUST_BEFORE;
      const missed = this.audience([...new Set(this.said.filter((s) => s.at >= from).flatMap((s) => s.topics))])(who);
      if (missed.length) this.send(socket, { type: 'changed', topics: missed });
    }
    return who;
  }
  send(socket: WebSocket, message: unknown): void {
    try {
      socket.send(JSON.stringify(message));
    } catch {
      // The page has gone. Its next request will go through the gate as usual.
    }
  }
  close(socket: WebSocket, code: number, reason: string): void {
    try {
      socket.close(code, reason);
    } catch {
      // Already closed.
    }
  }
  /** After a revocation: stop live updates now, not at the next refresh. */
  dropSockets(match: (who: SocketTag) => boolean, reason: string): void {
    this.after(() => {
      for (const [k, v] of this.tickets) if (match(v.tag)) this.tickets.delete(k);
      for (const socket of this.state.getWebSockets()) {
        const who = socket.deserializeAttachment() as SocketTag | null;
        if (who && match(who)) {
          this.send(socket, { type: 'ended', reason });
          this.close(socket, 4403, reason);
        }
      }
    });
  }
  studentOnline(studentId: string): boolean {
    return this.state.getWebSockets(`guest:${studentId}`).some((s) => s.readyState === 1);
  }
}
