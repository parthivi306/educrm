import type { Ctx, StaffActor } from '../context.ts';
import { endSessions } from '../access/gate.ts';
import { validRange } from '../access/network.ts';
import { newId } from '../kit/crypto.ts';
import { badRequest, conflict } from '../kit/refusal.ts';
import { STOPPED } from '../schema.ts';
import { formList } from './forms.ts';

/** Managers and IT see a reference, not a name, so the log is not a back door to a student list. */
export const studentRef = (id: string | null) => (id?.startsWith('st_') ? `Student ${id.slice(-5).toUpperCase()}` : id);

export function alertList(ctx: Ctx) {
  const rows = ctx.db.all<{ id: string; kind: string; staff_id: string | null; staff_name: string | null; student_id: string | null; device_label: string | null; device_id: string | null; network: string | null; action_id: string | null; count: number; first_at: number; last_at: number; state: string; resolution: string | null; resolver: string | null }>(
    `SELECT a.*, p.name AS staff_name, d.label AS device_label, r.name AS resolver FROM alerts a LEFT JOIN staff p ON p.id = a.staff_id LEFT JOIN devices d ON d.id = a.device_id LEFT JOIN staff r ON r.id = a.resolved_by
     ORDER BY a.state = 'open' DESC, a.last_at DESC LIMIT 60`);
  return rows.map((a) => ({ id: a.id, kind: a.kind, staffId: a.staff_id, staff: a.staff_name, student: studentRef(a.student_id), deviceId: a.device_id, device: a.device_label, network: a.network, actionId: a.action_id, count: a.count, firstAt: a.first_at, lastAt: a.last_at, open: a.state === 'open', resolution: a.resolution, resolver: a.resolver }));
}

export function resolveAlert(ctx: Ctx, actor: StaffActor, id: string, note: string): void {
  if (ctx.db.run(`UPDATE alerts SET state = 'resolved', resolved_by = ?, resolution = ?, resolved_at = ? WHERE id = ? AND state = 'open'`, actor.id, note, ctx.now(), id) !== 1) throw conflict('This alert was already handled.', 'already_done');
  ctx.audit(actor, 'alert.resolve', 'done', { target: id, reason: note });
  ctx.touch('security');
}

/** An unknown computer asked for access, and somebody has now decided. The alert then tells the whole story. */
export function settleRequest(ctx: Ctx, by: StaffActor | null, deviceId: string, what: string): void {
  if (ctx.db.run(`UPDATE alerts SET state = 'resolved', resolved_by = ?, resolution = ?, resolved_at = ? WHERE kind = 'unknown_browser' AND device_id = ? AND state = 'open'`, by?.id ?? null, what, ctx.now(), deviceId)) ctx.touch('security');
}

export interface AuditFilter {
  /** What somebody did, and what was done about them. */
  person: string;
  action: string;
  decision: string;
  student: string;
  before: number | null;
}
/** One search reads at most this many entries, newest first. "Show older entries" carries on from there. */
const WALK = 20_000;
export function auditList(ctx: Ctx, f: AuditFilter) {
  // Entries are numbered without gaps, so the last number is also the count.
  const total = ctx.lastEntry();
  const before = Math.min(f.before ?? total + 1, total + 1);
  const floor = Math.max(0, before - 1 - WALK);
  const rows = ctx.db.all<{ seq: number; at: number; actor_kind: string; actor_id: string | null; name: string | null; network: string | null; action: string; target: string | null; target_name: string | null; decision: string; reason: string | null; detail: string }>(
    `SELECT a.seq, a.at, a.actor_kind, a.actor_id, p.name, a.network, a.action, a.target, IFNULL(t.name, d.label) AS target_name, a.decision, a.reason, a.detail
     FROM audit a LEFT JOIN staff p ON p.id = a.actor_id LEFT JOIN staff t ON t.id = a.target LEFT JOIN devices d ON d.id = a.target
     WHERE a.seq < ? AND a.seq > ? AND (? = '' OR a.actor_id = ? OR a.target = ?) AND (? = '' OR a.action LIKE ? || '%') AND (? = '' OR a.decision = ?) AND (? = '' OR UPPER(SUBSTR(a.target, -5)) = ? OR INSTR(UPPER(a.detail), ? || '"') > 0)
     ORDER BY a.seq DESC LIMIT 61`,
    before, floor, f.person, f.person, f.person, f.action, f.action, f.decision, f.decision, f.student, f.student, f.student);
  const clean = rows.slice(0, 60).map((r) => {
    const detail = JSON.parse(r.detail) as Record<string, unknown>;
    if (Array.isArray(detail['students'])) detail['students'] = (detail['students'] as string[]).map(studentRef);
    return { seq: r.seq, at: r.at, by: r.name ?? (r.actor_kind === 'guest' ? studentRef(r.actor_id) : r.actor_kind), byKind: r.actor_kind, network: r.network, action: r.action, target: r.target_name ?? studentRef(r.target), decision: r.decision, reason: r.reason, detail };
  });
  return { rows: clean, older: rows.length > 60 ? clean.at(-1)!.seq : floor > 0 ? floor + 1 : null, total };
}

/** Recomputes every link. An edited, removed or reordered row breaks the chain at that point. */
export function verifyLog(ctx: Ctx): { ok: boolean; checked: number; brokenAt: number | null } {
  let previous = 'start';
  let expected = 1;
  let after = 0;
  for (;;) {
    const rows = ctx.db.all<Record<string, string | number | null> & { seq: number; chain: string }>('SELECT * FROM audit WHERE seq > ? ORDER BY seq LIMIT 500', after);
    if (!rows.length) return { ok: true, checked: expected - 1, brokenAt: null };
    for (const row of rows) {
      const { chain, ...rest } = row;
      if (row.seq !== expected || ctx.keys.chain(previous, JSON.stringify(Object.values(rest))) !== chain) return { ok: false, checked: expected - 1, brokenAt: row.seq };
      previous = chain;
      expected++;
      after = row.seq;
    }
  }
}

/** What really happened to one outgoing message, from the server's own counters. */
export function actionEvidence(ctx: Ctx, id: string) {
  const a = ctx.db.one<{ id: string; channel: string; state: string; reason: string | null; created_at: number; due_at: number; sent_at: number | null; settled_at: number | null; lookups: number; provider_calls: number; transport: string | null; student_id: string; log_from: number; name: string }>(
    'SELECT a.*, p.name FROM actions a JOIN staff p ON p.id = a.staff_id WHERE a.id = ?', id);
  if (!a) return null;
  return {
    id: a.id, channel: a.channel, state: a.state, reason: a.reason, createdAt: a.created_at, dueAt: a.due_at, sentAt: a.sent_at, settledAt: a.settled_at, contactLookups: a.lookups, providerCalls: a.provider_calls, transport: a.transport, by: a.name, student: studentRef(a.student_id),
    log: ctx.db.all<{ seq: number; at: number; action: string; decision: string; reason: string | null }>(`SELECT seq, at, action, decision, reason FROM audit WHERE seq > ? AND seq <= ? AND target = ? AND (INSTR(detail, ?) > 0 OR action = 'permission.change') ORDER BY seq`, a.log_from, a.log_from + WALK, a.student_id, a.id),
  };
}
export const recentStops = (ctx: Ctx) =>
  ctx.db.all<{ id: string; channel: string; state: string; reason: string | null; settled_at: number }>(`SELECT id, channel, state, reason, settled_at FROM actions WHERE ${STOPPED} ORDER BY settled_at DESC LIMIT 10`).map((a) => ({ id: a.id, channel: a.channel, state: a.state, reason: a.reason, at: a.settled_at }));

// ── Browsers, networks and people ─────────────────────────────────────────────

export function accessView(ctx: Ctx) {
  const people = ctx.db.all<{ device_id: string; staff_id: string; name: string }>('SELECT x.device_id, x.staff_id, p.name FROM device_people x JOIN staff p ON p.id = x.staff_id ORDER BY p.name');
  return {
    now: ctx.now(),
    offices: ctx.db.all<{ id: string; name: string }>('SELECT id, name FROM offices ORDER BY name'),
    devices: ctx.db
      .all<{ id: string; label: string; asset_tag: string | null; status: string; office_id: string | null; confirm: string; network: string | null; created_at: number; approved_at: number | null; revoked_at: number | null; last_seen_at: number | null; approver: string | null }>(
        `SELECT d.*, p.name AS approver FROM devices d LEFT JOIN staff p ON p.id = d.approved_by ORDER BY d.status = 'pending' DESC, d.status = 'approved' DESC, d.created_at DESC LIMIT 60`)
      .map((d) => ({ id: d.id, label: d.label, assetTag: d.asset_tag, status: d.status, officeId: d.office_id, confirm: d.confirm, network: d.network, createdAt: d.created_at, approvedAt: d.approved_at, revokedAt: d.revoked_at, lastSeenAt: d.last_seen_at, approver: d.approver, people: people.filter((p) => p.device_id === d.id).map((p) => ({ id: p.staff_id, name: p.name })) })),
    networks: ctx.db.all<{ id: string; officeId: string; cidr: string; label: string; status: string; approver: string | null; createdAt: number }>(`SELECT n.id, n.office_id AS officeId, n.cidr, n.label, n.status, p.name AS approver, n.created_at AS createdAt FROM networks n LEFT JOIN staff p ON p.id = n.approved_by ORDER BY n.status, n.created_at DESC`),
    teams: ctx.db.all<{ id: string; name: string }>('SELECT id, name FROM teams ORDER BY name'),
    forms: formList(ctx),
    staff: ctx.db
      .all<{ id: string; name: string; login: string; role: string; status: string; teamId: string | null; team: string | null; languages: string; capacity: number; started: number; codeUntil: number | null; sessions: number; asked: number }>(
        `SELECT p.id, p.name, p.login, p.role, p.status, p.team_id AS teamId, t.name AS team, p.languages, p.capacity, p.password_hash IS NOT NULL AS started, p.asked IS NOT NULL AS asked, c.expires_at AS codeUntil,
           (SELECT COUNT(*) FROM sessions s WHERE s.staff_id = p.id AND s.ended_at IS NULL AND s.expires_at > ?) AS sessions
         FROM staff p LEFT JOIN teams t ON t.id = p.team_id LEFT JOIN start_codes c ON c.staff_id = p.id ORDER BY p.role, p.name`, ctx.real())
      .map(({ codeUntil, ...p }) => ({ ...p, languages: JSON.parse(p.languages) as string[], started: p.started === 1, asked: p.asked === 1, code: codeUntil === null ? null : codeUntil > ctx.real() ? 'waiting' : 'over' })),
  };
}

export function approveDevice(ctx: Ctx, actor: StaffActor, id: string, input: { confirm: string; assetTag: string; officeId: string; people: string[] }): void {
  const d = ctx.db.one<{ status: string; confirm: string }>('SELECT status, confirm FROM devices WHERE id = ?', id);
  if (!d || d.status !== 'pending') throw conflict('This request is no longer waiting.', 'already_done');
  // Rahul types the number he reads on Priya's screen, which ties the approval to that exact browser key.
  if (d.confirm !== input.confirm.replace(/\s/g, '')) throw badRequest("The numbers don't match. Read the six digits from the browser being approved.", 'confirm');
  if (id === actor.deviceId) throw badRequest('Another approver has to approve the browser you are using.', 'self');
  if (!ctx.db.one('SELECT 1 AS y FROM offices WHERE id = ?', input.officeId)) throw badRequest('Choose an office.', 'office');
  if (!input.people.length) throw badRequest('Choose who will use this browser.', 'person');
  ctx.db.run(`UPDATE devices SET status = 'approved', approved_by = ?, approved_at = ?, office_id = ?, asset_tag = ? WHERE id = ?`, actor.id, ctx.now(), input.officeId, input.assetTag, id);
  for (const p of input.people) if (ctx.db.one(`SELECT 1 AS y FROM staff WHERE id = ? AND status <> 'off'`, p)) ctx.db.run('INSERT INTO device_people (device_id, staff_id) VALUES (?, ?) ON CONFLICT DO NOTHING', id, p);
  settleRequest(ctx, actor, id, `Registered as ${input.assetTag}`);
  ctx.audit(actor, 'browser.approve', 'done', { target: id, detail: { assetTag: input.assetTag, officeId: input.officeId, people: input.people } });
  ctx.touch('devices');
}

export function revokeDevice(ctx: Ctx, actor: StaffActor, id: string, why: string): void {
  if (ctx.db.run(`UPDATE devices SET status = 'revoked', revoked_at = ? WHERE id = ? AND status <> 'revoked'`, ctx.now(), id) !== 1) throw conflict('This browser is already removed.', 'already_done');
  const sids = new Set(ctx.db.all<{ sid: string }>('SELECT sid FROM sessions WHERE device_id = ? AND ended_at IS NULL', id).map((s) => s.sid));
  endSessions(ctx, { deviceId: id }, 'browser_revoked');
  ctx.dropSockets((w) => w.kind === 'staff' && sids.has(w.sid), 'browser_revoked');
  settleRequest(ctx, actor, id, `Refused: ${why}`);
  ctx.audit(actor, 'browser.revoke', 'done', { target: id, reason: why });
  ctx.touch('devices', 'security');
}

export function endStaffSessions(ctx: Ctx, actor: StaffActor, staffId: string, why: string): void {
  if (staffId === actor.id) throw badRequest('Use Sign out for your own session.', 'self');
  endSessions(ctx, { staffId }, 'ended_by_manager');
  ctx.dropSockets((w) => w.kind === 'staff' && w.id === staffId, 'ended_by_manager');
  ctx.audit(actor, 'session.end', 'done', { target: staffId, reason: why });
  ctx.touch('devices', 'security');
}

export function addNetwork(ctx: Ctx, actor: StaffActor, input: { officeId: string; label: string; cidr: string; checked: boolean }): void {
  const cidr = validRange(input.cidr);
  if (!cidr) throw badRequest('Enter one address or a small office range, for example 203.0.113.10 or 203.0.113.0/28.', 'cidr');
  if (!cidr.endsWith('/32') && !input.checked) throw badRequest('Confirm with your internet provider that this whole range belongs to the office.', 'range_check');
  if (!ctx.db.one('SELECT 1 AS y FROM offices WHERE id = ?', input.officeId)) throw badRequest('Choose an office.', 'office');
  if (ctx.db.one(`SELECT 1 AS y FROM networks WHERE cidr = ? AND office_id = ? AND status = 'approved'`, cidr, input.officeId)) throw conflict('This network is already approved.', 'already_done');
  ctx.db.run(`DELETE FROM networks WHERE cidr = ? AND office_id = ? AND status <> 'approved'`, cidr, input.officeId);
  ctx.db.insert('networks', { id: newId('nw'), office_id: input.officeId, cidr, label: input.label, approved_by: actor.id, range_checked: input.checked ? 1 : 0, created_at: ctx.now() });
  ctx.audit(actor, 'network.approve', 'done', { target: input.officeId, detail: { cidr, label: input.label } });
  ctx.touch('devices');
}

/** Takes an approved network away, or turns down one that a computer asked for. */
export function removeNetwork(ctx: Ctx, actor: StaffActor, id: string): void {
  const asked = ctx.db.run(`UPDATE networks SET status = 'refused', created_at = ? WHERE id = ? AND status = 'asked'`, ctx.now(), id) === 1;
  if (!asked && ctx.db.run(`UPDATE networks SET status = 'removed' WHERE id = ? AND status = 'approved'`, id) !== 1) throw conflict('This network is already removed.', 'already_done');
  ctx.audit(actor, asked ? 'network.refuse' : 'network.remove', 'done', { target: id });
  ctx.touch('devices', 'security');
}
