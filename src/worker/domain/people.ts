import { findContacts } from '../../shared/contacts.ts';
import type { Language } from '../../shared/domain.ts';
import { scopeFor, type Action, type Role } from '../../shared/policy.ts';
import { DAY, istStartOfDay } from '../../shared/time.ts';
import { endSessions, idleLimit } from '../access/gate.ts';
import type { Actor, Ctx, StaffActor } from '../context.ts';
import { newId, randomId } from '../kit/crypto.ts';
import { Refusal, badRequest, conflict } from '../kit/refusal.ts';
import { serveQueue } from './allocate.ts';
import { OPEN } from './students.ts';

export interface PersonDetails {
  name: string;
  role: Role;
  teamId: string | null;
  languages: Language[];
  capacity: number;
}
export interface StartCode {
  code: string;
  hours: number;
}
const START_HOURS = 24;

/** Only counsellors and leads belong to a team and speak to students. */
function columns(ctx: Ctx, input: PersonDetails) {
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || findContacts(name).length) throw badRequest('Enter their full name.', 'name');
  const helps = input.role === 'counsellor' || input.role === 'lead';
  if (helps && !(input.teamId && ctx.db.one('SELECT 1 AS y FROM teams WHERE id = ?', input.teamId))) throw badRequest('Choose a team.', 'team');
  if (helps && !input.languages.length) throw badRequest('Choose at least one language.', 'languages');
  return { name, role: input.role, team_id: helps ? input.teamId : null, languages: JSON.stringify(helps ? [...new Set(input.languages)] : ['en']), capacity: input.role === 'counsellor' ? input.capacity : 0 };
}

type Details = ReturnType<typeof columns>;
interface Person extends Details {
  id: string;
  status: 'active' | 'off' | 'waiting';
  asked: string | null;
}
/** A question only a manager, or for a counsellor the team lead, can answer. `at` names the exact version they read. */
interface Asked {
  why: 'new' | 'back' | 'role';
  by: string;
  at: number;
  /** For a change of role: what the person would become. Until the yes, everything stays as it is. */
  to?: Details;
}
const personById = (ctx: Ctx, id: string) => ctx.db.one<Person>('SELECT id, name, role, team_id, languages, capacity, status, asked FROM staff WHERE id = ?', id);
const topics = (...teams: Array<string | null>) => ['devices', 'security', ...teams.flatMap((t) => (t ? [`people:${t}`, `team:${t}`] : ['people:']))];

/** Somebody else who can say yes. Until an office has its first manager there is nobody to ask, so IT's word is enough. */
const managerBesides = (ctx: Ctx, id: string) => !!ctx.db.one(`SELECT 1 AS y FROM staff WHERE role = 'manager' AND status = 'active' AND password_hash IS NOT NULL AND id <> ?`, id);
/** With no manager left, IT could open accounts alone. So the only one can't be taken away. */
function keepOneManager(ctx: Ctx, p: Person): void {
  if (p.role === 'manager' && p.status === 'active' && !managerBesides(ctx, p.id)) throw conflict(`${p.name} is the only manager. Another one has to join first.`, 'only_manager');
}
/** A lead answers for the counsellors of one team. A manager and IT answer for everybody. */
const answersFor = (actor: StaffActor, action: Action, role: Role, team: string | null) => scopeFor(actor.role, action) === 'all' || (role === 'counsellor' && team === actor.teamId);
function onMyList(ctx: Ctx, actor: StaffActor, action: Action, id: string): Person {
  if (id === actor.id) throw badRequest('Somebody else has to do this for you.', 'self');
  const p = personById(ctx, id);
  if (!p || !answersFor(actor, action, p.role, p.team_id)) throw new Refusal(404, 'not_found', 'This person is not on your list.');
  return p;
}

/**
 * IT prepares the account but never knows the password: the start code only lets the person choose one.
 * And IT alone opens nothing. The account waits until a manager or the team lead says yes.
 */
export function addPerson(ctx: Ctx, actor: Actor, input: PersonDetails & { login: string; devices: string[] }): { id: string; waiting: boolean } & StartCode {
  const login = input.login.trim().toLowerCase();
  if (!/^[a-z][a-z0-9._-]{1,29}$/.test(login)) throw badRequest('Use 2 to 30 letters, numbers or dots for the login, starting with a letter.', 'login');
  if (ctx.db.one('SELECT 1 AS y FROM staff WHERE login = ?', login)) throw conflict(`The login “${login}” is taken. Try adding an initial.`, 'login');
  const row = columns(ctx, input);
  const id = newId('pn');
  const last = ctx.db.one<{ n: number | null }>('SELECT MAX(position) AS n FROM staff')!.n ?? 0;
  const waiting = actor.kind === 'staff' && managerBesides(ctx, id);
  const asked: Asked | null = waiting ? { why: 'new', by: actor.id!, at: ctx.now() } : null;
  // Off shift until the first sign-in, so no student is offered to somebody who can't see them yet.
  ctx.db.insert('staff', { id, login, ...row, on_shift: 0, last_assigned_at: ctx.now(), position: last + 1, status: waiting ? 'waiting' : 'active', asked: asked && JSON.stringify(asked) });
  for (const device of input.devices) if (ctx.db.one(`SELECT 1 AS y FROM devices WHERE id = ? AND status = 'approved'`, device)) ctx.db.run('INSERT INTO device_people (device_id, staff_id) VALUES (?, ?) ON CONFLICT DO NOTHING', device, id);
  ctx.audit(actor, 'person.add', 'done', { target: id, detail: { role: row.role, team: row.team_id, browsers: input.devices.length, waiting } });
  if (!waiting) ctx.alert('person_added', { staffId: id });
  ctx.touch(...topics(row.team_id));
  return { id, waiting, ...startCode(ctx, actor, id) };
}

export function startCode(ctx: Ctx, actor: Actor, staffId: string): StartCode {
  const code = randomId(8);
  ctx.db.run('DELETE FROM start_codes WHERE staff_id = ?', staffId);
  ctx.db.insert('start_codes', { staff_id: staffId, verifier: ctx.keys.verifier(`start:${staffId}:${code}`), issued_by: actor.id ?? 'setup', expires_at: ctx.real() + (START_HOURS / 24) * DAY });
  ctx.audit(actor, 'password.start_code', 'done', { target: staffId });
  return { code: `${code.slice(0, 4)}-${code.slice(4)}`.toUpperCase(), hours: START_HOURS };
}
/** For a forgotten password or a lost passkey. The old password works until the new one is chosen. */
export function newStartCode(ctx: Ctx, actor: StaffActor, staffId: string): StartCode {
  if (staffId === actor.id) throw badRequest('Another approver has to do this for you.', 'self');
  const p = personById(ctx, staffId);
  if (!p || p.status === 'off') throw badRequest('That person has no active account.', 'person');
  ctx.alert('start_code', { staffId });
  ctx.touch(...topics());
  return startCode(ctx, actor, staffId);
}

/** IT corrects the details. A change that lets somebody see more waits for a yes, and until then nothing changes. */
export function changePerson(ctx: Ctx, actor: StaffActor, staffId: string, input: PersonDetails): { waiting: boolean } {
  if (staffId === actor.id) throw badRequest('Another approver has to change your own details.', 'self');
  const p = personById(ctx, staffId);
  if (!p) throw badRequest('Choose a person.', 'person');
  const next = columns(ctx, input);
  if (!changed(p, next).length) return { waiting: false };
  if (next.role !== p.role) keepOneManager(ctx, p);
  canMove(ctx, p, next);
  const sees = next.role !== p.role || (next.role === 'lead' && next.team_id !== p.team_id);
  if (p.status === 'active' && sees && managerBesides(ctx, staffId)) {
    ask(ctx, actor, p, 'role', next);
    return { waiting: true };
  }
  // Somebody may be about to say yes to the details as they were. A new time makes them look again.
  if (p.status === 'waiting') ctx.db.run('UPDATE staff SET asked = ? WHERE id = ?', JSON.stringify({ ...(JSON.parse(p.asked!) as Asked), at: ctx.now() }), staffId);
  become(ctx, actor, p, next);
  return { waiting: p.status === 'waiting' };
}
const changed = (p: Person, next: Details) => (Object.keys(next) as Array<keyof Details>).filter((k) => next[k] !== p[k]);
/** Nobody changes role or team while students still count on them. */
function canMove(ctx: Ctx, p: Person, next: Details): void {
  if (p.role === next.role && p.team_id === next.team_id) return;
  const open = ctx.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM students WHERE owner_id = ? AND ${OPEN} AND merged_into IS NULL`, p.id)!.n + ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM students WHERE cover_id = ?', p.id)!.n;
  if (open) throw conflict(`${p.name} still helps ${open === 1 ? 'one student' : `${open} students`}. The team lead has to move them first.`, 'has_students');
}
function become(ctx: Ctx, actor: StaffActor, p: Person, next: Details): void {
  ctx.db.run('UPDATE staff SET name = ?, role = ?, team_id = ?, languages = ?, capacity = ? WHERE id = ?', next.name, next.role, next.team_id, next.languages, next.capacity, p.id);
  // The screen they have open was built for the old role.
  if (p.role !== next.role || p.team_id !== next.team_id) signOut(ctx, p.id, 'role_changed');
  ctx.audit(actor, 'person.change', 'done', { target: p.id, detail: { fields: changed(p, next) } });
  ctx.touch(...topics(p.team_id, next.team_id));
  if (next.role === 'counsellor') serveQueue(ctx, next.team_id!);
}
function signOut(ctx: Ctx, staffId: string, reason: string): void {
  endSessions(ctx, { staffId }, reason);
  ctx.dropSockets((w) => w.kind === 'staff' && w.id === staffId, reason);
}

// ── Yes, no and stop ──────────────────────────────────────────────────────────

function ask(ctx: Ctx, actor: StaffActor, p: Person, why: 'back' | 'role', to?: Details): void {
  ctx.db.run('UPDATE staff SET status = ?, asked = ? WHERE id = ?', why === 'back' ? 'waiting' : p.status, JSON.stringify({ why, by: actor.id, at: ctx.now(), ...(to ? { to } : {}) } satisfies Asked), p.id);
  ctx.audit(actor, 'person.ask', 'done', { target: p.id, detail: { why, ...(to ? { role: to.role, team: to.team_id } : {}) } });
  ctx.touch(...topics(p.team_id));
}

/** One yes or no, to exactly the request that was on the screen. */
export function answerPerson(ctx: Ctx, actor: StaffActor, staffId: string, input: { at: number; yes: boolean }): void {
  const p = onMyList(ctx, actor, 'person.approve', staffId);
  const asked = p.asked ? (JSON.parse(p.asked) as Asked) : null;
  if (!asked) throw conflict('Somebody already answered this.', 'already_done');
  if (asked.at !== input.at) throw conflict('IT changed this request a moment ago. Read it again, then answer.', 'changed');
  const role = asked.to?.role ?? p.role;
  if (!answersFor(actor, 'person.approve', role, asked.to ? asked.to.team_id : p.team_id)) throw new Refusal(403, 'not_allowed', 'A manager decides about this role.');
  if (input.yes && asked.to) canMove(ctx, p, asked.to);
  ctx.db.run('UPDATE staff SET status = ?, asked = NULL WHERE id = ?', input.yes || asked.why === 'role' ? 'active' : 'off', staffId);
  ctx.audit(actor, input.yes ? 'person.approve' : 'person.refuse', 'done', { target: staffId, detail: { why: asked.why, role, askedBy: asked.by } });
  if (!input.yes && asked.why === 'new') ctx.db.run('DELETE FROM start_codes WHERE staff_id = ?', staffId);
  // The manager hears about every account that opened without them.
  if (input.yes && asked.why !== 'role' && actor.role !== 'manager') ctx.alert('person_added', { staffId });
  ctx.touch(...topics(p.team_id));
  if (!input.yes) return;
  if (asked.to) become(ctx, actor, { ...p, asked: null }, asked.to);
  else if (p.role === 'counsellor') serveQueue(ctx, p.team_id!);
}

/** At once: every open screen is cleared, and the next request is refused. The students wait for the team lead. */
export function stopPerson(ctx: Ctx, actor: StaffActor, staffId: string, why: string): void {
  const p = onMyList(ctx, actor, 'person.stop', staffId);
  if (p.status === 'off') throw conflict('This account is already stopped.', 'already_done');
  keepOneManager(ctx, p);
  ctx.db.run(`UPDATE staff SET status = 'off', asked = NULL WHERE id = ?`, staffId);
  signOut(ctx, staffId, 'account_off');
  ctx.audit(actor, 'account.off', 'done', { target: staffId, reason: why });
  ctx.touch(...topics(p.team_id));
}
/** A manager or the team lead gives access back. IT can only ask them to. */
export function reopenPerson(ctx: Ctx, actor: StaffActor, staffId: string): { waiting: boolean } {
  const asks = actor.role === 'it';
  const p = onMyList(ctx, actor, asks ? 'person.access' : 'person.approve', staffId);
  if (p.status !== 'off') throw conflict(p.status === 'waiting' ? 'This account already waits for a yes.' : 'This account is open.', 'already_done');
  if (asks && managerBesides(ctx, staffId)) {
    ask(ctx, actor, p, 'back');
    return { waiting: true };
  }
  ctx.db.run(`UPDATE staff SET status = 'active' WHERE id = ?`, staffId);
  ctx.audit(actor, 'account.on', 'done', { target: staffId });
  ctx.touch(...topics(p.team_id));
  if (p.role === 'counsellor') serveQueue(ctx, p.team_id!);
  return { waiting: false };
}

/** Everybody one answers for, and who waits for a yes. Numbers only, no student. */
export function peopleView(ctx: Ctx, actor: StaffActor) {
  const now = ctx.now();
  const rows = ctx.db.all<{ id: string; name: string; role: Role; status: Person['status']; team_id: string | null; team: string | null; languages: string; capacity: number; on_shift: number; away_until: number | null; asked: string | null; started: number; sessions: number; students: number }>(
    `SELECT p.id, p.name, p.role, p.status, p.team_id, t.name AS team, p.languages, p.capacity, p.on_shift, p.away_until, p.asked, p.password_hash IS NOT NULL AS started,
       (SELECT COUNT(*) FROM sessions s WHERE s.staff_id = p.id AND s.ended_at IS NULL AND s.expires_at > ? AND s.seen_at > ?) AS sessions,
       (SELECT COUNT(*) FROM students s WHERE s.owner_id = p.id AND s.${OPEN} AND s.merged_into IS NULL) AS students
     FROM staff p LEFT JOIN teams t ON t.id = p.team_id ORDER BY t.name IS NULL, t.name, p.role = 'counsellor', p.name`, ctx.real(), ctx.real() - idleLimit(ctx));
  const name = (id: string) => rows.find((p) => p.id === id)?.name ?? 'IT';
  const teamName = (id: string | null) => rows.find((p) => p.team_id === id)?.team ?? null;
  const mine = rows.filter((p) => answersFor(actor, 'people.read', p.role, p.team_id));
  return {
    now,
    asks: mine.flatMap((p) => {
      const asked = p.asked ? (JSON.parse(p.asked) as Asked) : null;
      const role = asked?.to?.role ?? p.role;
      const team = asked?.to ? asked.to.team_id : p.team_id;
      if (!asked || p.id === actor.id || !answersFor(actor, 'person.approve', role, team)) return [];
      return [{ id: p.id, name: p.name, why: asked.why, by: name(asked.by), at: asked.at, role, team: asked.to ? teamName(team) : p.team, was: asked.to ? { role: p.role, team: p.team } : null, languages: JSON.parse(asked.to?.languages ?? p.languages) as Language[] }];
    }),
    people: mine.filter((p) => p.status !== 'waiting').map((p) => ({
      id: p.id, name: p.name, role: p.role, team: p.team, on: p.status === 'active', started: p.started === 1, here: p.sessions > 0, away: p.on_shift !== 1 || (p.away_until ?? 0) > now,
      students: p.students, places: p.role === 'counsellor' ? p.capacity : null,
    })),
  };
}

/** How many students each person opened today. Entries are numbered in order of time, so the first of today is found by halving. */
export function openedToday(ctx: Ctx, actor: StaffActor): Record<string, number> {
  const since = istStartOfDay(ctx.now());
  let [before, last] = [0, ctx.lastEntry()];
  while (before < last) {
    const middle = Math.ceil((before + last) / 2);
    if (ctx.db.one<{ at: number }>('SELECT at FROM audit WHERE seq = ?', middle)!.at < since) before = middle;
    else last = middle - 1;
  }
  const rows = ctx.db.all<{ id: string; n: number; role: Role; team_id: string | null }>(
    `SELECT a.actor_id AS id, COUNT(DISTINCT a.target) AS n, p.role, p.team_id FROM audit a JOIN staff p ON p.id = a.actor_id WHERE a.seq > ? AND a.action = 'student.view' AND a.decision = 'allowed' GROUP BY a.actor_id`, before);
  return Object.fromEntries(rows.filter((r) => answersFor(actor, 'people.read', r.role, r.team_id)).map((r) => [r.id, r.n]));
}

/** Who may use one approved browser, for a shared desk or a change of seats. */
export function setBrowserPeople(ctx: Ctx, actor: StaffActor, deviceId: string, people: string[]): void {
  if (ctx.db.one<{ status: string }>('SELECT status FROM devices WHERE id = ?', deviceId)?.status !== 'approved') throw conflict('This browser is not registered any more.', 'already_done');
  const active = new Set(ctx.db.all<{ id: string }>(`SELECT id FROM staff WHERE status <> 'off'`).map((p) => p.id));
  const wanted = new Set(people.filter((id) => active.has(id)));
  if (!wanted.size) throw badRequest('Leave at least one person, or remove the browser.', 'person');
  if (deviceId === actor.deviceId && !wanted.has(actor.id)) throw badRequest('You are using this browser, so you have to stay on its list.', 'self');
  const before = new Set(ctx.db.all<{ id: string }>('SELECT staff_id AS id FROM device_people WHERE device_id = ?', deviceId).map((p) => p.id));
  const added = [...wanted].filter((id) => !before.has(id));
  const removed = [...before].filter((id) => !wanted.has(id));
  for (const id of added) ctx.db.insert('device_people', { device_id: deviceId, staff_id: id });
  for (const id of removed) {
    ctx.db.run('DELETE FROM device_people WHERE device_id = ? AND staff_id = ?', deviceId, id);
    for (const { sid } of ctx.db.all<{ sid: string }>('SELECT sid FROM sessions WHERE staff_id = ? AND device_id = ? AND ended_at IS NULL', id, deviceId)) {
      endSessions(ctx, { sid }, 'not_assigned');
      ctx.dropSockets((w) => w.kind === 'staff' && w.sid === sid, 'not_assigned');
    }
  }
  if (added.length + removed.length) ctx.audit(actor, 'browser.people', 'done', { target: deviceId, detail: { added, removed } });
  ctx.touch('devices', 'security');
}
