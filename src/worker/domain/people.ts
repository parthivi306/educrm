import { findContacts } from '../../shared/contacts.ts';
import type { Language } from '../../shared/domain.ts';
import type { Role } from '../../shared/policy.ts';
import { DAY } from '../../shared/time.ts';
import { endSessions } from '../access/gate.ts';
import type { Actor, Ctx, StaffActor } from '../context.ts';
import { newId, randomId } from '../kit/crypto.ts';
import { badRequest, conflict } from '../kit/refusal.ts';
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

/**
 * IT adds the person but never knows their password: the start code only lets them choose one.
 * The manager gets an alert, because every new account is one more way to student data.
 */
export function addPerson(ctx: Ctx, actor: Actor, input: PersonDetails & { login: string; devices: string[] }): { id: string } & StartCode {
  const login = input.login.trim().toLowerCase();
  if (!/^[a-z][a-z0-9._-]{1,29}$/.test(login)) throw badRequest('Use 2 to 30 letters, numbers or dots for the login, starting with a letter.', 'login');
  if (ctx.db.one('SELECT 1 AS y FROM staff WHERE login = ?', login)) throw conflict(`The login “${login}” is taken. Try adding an initial.`, 'login');
  const row = columns(ctx, input);
  const id = newId('pn');
  const last = ctx.db.one<{ n: number | null }>('SELECT MAX(position) AS n FROM staff')!.n ?? 0;
  // Off shift until the first sign-in, so no student is offered to somebody who can't see them yet.
  ctx.db.insert('staff', { id, login, ...row, on_shift: 0, last_assigned_at: ctx.now(), position: last + 1 });
  for (const device of input.devices) if (ctx.db.one(`SELECT 1 AS y FROM devices WHERE id = ? AND status = 'approved'`, device)) ctx.db.run('INSERT INTO device_people (device_id, staff_id) VALUES (?, ?) ON CONFLICT DO NOTHING', device, id);
  ctx.audit(actor, 'person.add', 'done', { target: id, detail: { role: row.role, team: row.team_id, browsers: input.devices.length } });
  ctx.alert('person_added', { staffId: id });
  ctx.touch('devices', 'security', row.team_id && `team:${row.team_id}`);
  return { id, ...startCode(ctx, actor, id) };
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
  if (!ctx.db.one(`SELECT 1 AS y FROM staff WHERE id = ? AND status = 'active'`, staffId)) throw badRequest('That person has no active account.', 'person');
  ctx.alert('start_code', { staffId });
  ctx.touch('devices', 'security');
  return startCode(ctx, actor, staffId);
}

export function changePerson(ctx: Ctx, actor: StaffActor, staffId: string, input: PersonDetails): void {
  if (staffId === actor.id) throw badRequest('Another approver has to change your own details.', 'self');
  const p = ctx.db.one<{ name: string; role: Role; team_id: string | null; languages: string; capacity: number }>('SELECT name, role, team_id, languages, capacity FROM staff WHERE id = ?', staffId);
  if (!p) throw badRequest('Choose a person.', 'person');
  const next = columns(ctx, input);
  const moves = p.role !== next.role || p.team_id !== next.team_id;
  if (moves) {
    const open = ctx.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM students WHERE owner_id = ? AND ${OPEN} AND merged_into IS NULL`, staffId)!.n + ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM students WHERE cover_id = ?', staffId)!.n;
    if (open) throw conflict(`${p.name} still helps ${open === 1 ? 'one student' : `${open} students`}. The team lead has to move them first.`, 'has_students');
  }
  const changed = (Object.keys(next) as Array<keyof typeof next>).filter((k) => next[k] !== p[k]);
  if (!changed.length) return;
  ctx.db.run('UPDATE staff SET name = ?, role = ?, team_id = ?, languages = ?, capacity = ? WHERE id = ?', next.name, next.role, next.team_id, next.languages, next.capacity, staffId);
  if (moves) {
    // The screen they have open was built for the old role.
    endSessions(ctx, { staffId }, 'role_changed');
    ctx.dropSockets((w) => w.kind === 'staff' && w.id === staffId, 'role_changed');
  }
  ctx.audit(actor, 'person.change', 'done', { target: staffId, detail: { fields: changed } });
  ctx.touch('devices', 'security', p.team_id && `team:${p.team_id}`, next.team_id && `team:${next.team_id}`);
  if (next.role === 'counsellor') serveQueue(ctx, next.team_id!);
}

/** Who may use one approved browser, for a shared desk or a change of seats. */
export function setBrowserPeople(ctx: Ctx, actor: StaffActor, deviceId: string, people: string[]): void {
  if (ctx.db.one<{ status: string }>('SELECT status FROM devices WHERE id = ?', deviceId)?.status !== 'approved') throw conflict('This browser is not registered any more.', 'already_done');
  const active = new Set(ctx.db.all<{ id: string }>(`SELECT id FROM staff WHERE status = 'active'`).map((p) => p.id));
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
