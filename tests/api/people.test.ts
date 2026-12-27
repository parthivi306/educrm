import { beforeAll, describe, expect, it } from 'vitest';
import { Browser, Phone } from './client.ts';
import { kabir, manager, neha, office, sql, w } from './office.ts';

/** People join, change jobs, forget passwords and share desks. IT arranges it all without knowing a single password. */
let rahul: Browser;
beforeAll(async () => {
  await office();
  rahul = await w.office.as().signIn('rahul', w.password);
});

const PASSWORD = 'seven mangoes on a train';
const KAVYA = { name: 'Kavya Menon', login: 'kavya', role: 'counsellor', teamId: 'pg', languages: ['hi', 'en'], capacity: 10 };
const start = (b: Browser, login: string, code: string, password = PASSWORD) => b.send('POST', '/api/open/start', { login, code, password });
const enter = async (b: Browser, ticket: string, login: string): Promise<Browser> => {
  const { body } = await b.send('POST', '/api/demo/code', { staffId: login });
  const done = await b.send('POST', '/api/open/signin/code', { ticket, code: body.code });
  b.sid = done.body.sid;
  return b;
};
const enquire = async () => {
  await new Phone(w.id).enquire({ name: 'Ritu Saxena', mobile: `98${Math.floor(10_000_000 + Math.random() * 89_999_999)}` });
  return (await sql<{ owner: string | null }>('SELECT owner_id AS owner FROM students ORDER BY created_at DESC, id LIMIT 1'))[0]!.owner;
};
const alerts = async () => (await manager.get('/alerts')).body.alerts.map((a: any) => `${a.kind}:${a.staff}`);

describe('a new person', () => {
  let code = '';
  let id = '';
  it('is added by IT, who gets a start code once and never a password', async () => {
    const out = await rahul.post('/people', { ...KAVYA, devices: [w.office.device] });
    expect(out.status).toBe(200);
    ({ code, id } = out.body);
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const stored = JSON.stringify([await sql('SELECT * FROM start_codes'), await sql(`SELECT * FROM audit WHERE target = ?`, id)]);
    expect(stored.toUpperCase()).not.toContain(code.replace('-', ''));
    expect(await alerts()).toContain('person_added:Kavya Menon');
    const seen = (await rahul.get('/access')).body.staff.find((p: any) => p.id === id);
    expect(seen).toMatchObject({ login: 'kavya', team: 'After graduation', started: false, code: 'waiting', sessions: 0 });
  });
  it('gets no students before the first sign-in, though nobody has more room', async () => {
    expect(await enquire()).not.toBe(id);
  });
  it('cannot sign in with a guess, a wrong code or a weak password', async () => {
    expect((await w.office.as().send('POST', '/api/open/signin', { login: 'kavya', password: w.password })).status).toBe(401);
    expect((await start(w.office.as(), 'kavya', '0000-0000')).body.error.code).toBe('start_refused');
    for (const weak of ['too short', 'my name is kavya ok', 'aaaaaaaaaaaaaaaa']) expect((await start(w.office.as(), 'kavya', code, weak)).body.error.code).toBe('weak_password');
  });
  it('gets nothing on a browser nobody approved, and is not told that the code was right', async () => {
    const home = await new Browser(w.id).register();
    const right = await start(home, 'kavya', code);
    const wrong = await start(home, 'kavya', '1111-1111');
    expect([right.status, right.text]).toEqual([401, wrong.text]);
    expect(await alerts()).toContain('password_elsewhere:Kavya Menon');
  });
  it('chooses a password with the code, which then stops working', async () => {
    // Copied by hand: small letters, no dash, and the letter O for a zero.
    const typed = code.replace('-', ' ').toLowerCase().replaceAll('0', 'o');
    const first = await start(w.office.as(), 'Kavya', typed);
    expect(first.body).toMatchObject({ name: 'Kavya Menon', role: 'counsellor', hasPasskey: false });
    expect((await start(w.office.as(), 'kavya', code)).status).toBe(401);
    const kavya = await enter(w.office.as(), first.body.ticket, 'kavya');
    expect((await kavya.get('/today')).status).toBe(200);
    expect(JSON.stringify(await sql('SELECT * FROM audit'))).not.toContain('mangoes');
  });
  it('is offered the next student, because nobody has more room', async () => {
    expect(await enquire()).toBe(id);
  });
  it('signs in with that password from now on', async () => {
    const again = await w.office.as().send('POST', '/api/open/signin', { login: 'kavya', password: PASSWORD });
    expect(again.body.ticket).toMatch(/^si_/);
  });
});

describe('the form for a new person', () => {
  it('refuses a login that is taken or malformed, a missing team or language, and a number for a name', async () => {
    const add = async (over: object) => (await rahul.post('/people', { ...KAVYA, login: 'someone', ...over })).body.error?.code;
    expect(await add({ login: 'Priya' })).toBe('login');
    expect(await add({ login: '9lives' })).toBe('login');
    expect(await add({ teamId: null })).toBe('team');
    expect(await add({ teamId: 'nowhere' })).toBe('team');
    expect(await add({ languages: [] })).toBe('languages');
    expect(await add({ name: '98765 43210' })).toBe('name');
    expect(await sql(`SELECT 1 FROM staff WHERE login = 'someone'`)).toEqual([]);
  });
  it('gives a manager no team and no students', async () => {
    const out = await rahul.post('/people', { ...KAVYA, name: 'Isha Pillai', login: 'isha', role: 'manager', devices: [] });
    expect(await sql('SELECT role, team_id, capacity FROM staff WHERE id = ?', out.body.id)).toEqual([{ role: 'manager', team_id: null, capacity: 0 }]);
  });
  it('a start code runs out after a day, and a new one replaces it', async () => {
    const [isha] = await sql<{ id: string }>(`SELECT id FROM staff WHERE login = 'isha'`);
    const { code } = (await rahul.post(`/people/${isha!.id}/start-code`)).body;
    await sql('UPDATE start_codes SET expires_at = ? WHERE staff_id = ?', Date.now() - 1000, isha!.id);
    expect((await start(w.office.as(), 'isha', code)).status).toBe(401);
    expect((await rahul.get('/access')).body.staff.find((p: any) => p.id === isha!.id).code).toBe('over');
  });
});

describe('somebody forgot the password', () => {
  it('chooses a new one, and every screen opened with the old one closes', async () => {
    const { code } = (await rahul.post('/people/kabir/start-code')).body;
    expect((await kabir.get('/today')).status).toBe(200);
    expect(await alerts()).toContain('start_code:Kabir Mehta');
    await sql(`INSERT INTO passkeys (id, staff_id, public_key, counter, created_at) VALUES ('old', 'kabir', 'x', 0, 0)`);
    const first = await start(w.office.as(), 'kabir', code);
    // The passkey may be on the lost computer, so a new one is made.
    expect(first.body.hasPasskey).toBe(false);
    const closed = await kabir.get('/today');
    expect([closed.status, closed.body.error.code]).toEqual([401, 'session_ended']);
    expect((await w.office.as().send('POST', '/api/open/signin', { login: 'kabir', password: w.password })).status).toBe(401);
    expect((await (await enter(w.office.as(), first.body.ticket, 'kabir')).get('/today')).status).toBe(200);
  });
  it('nobody can do it for themselves', async () => {
    expect((await rahul.post('/people/rahul/start-code')).body.error.code).toBe('self');
    expect((await rahul.post('/people/rahul/details', { ...KAVYA, role: 'manager' })).body.error.code).toBe('self');
  });
});

describe('somebody changes jobs', () => {
  const sana = { name: 'Sana Qureshi', role: 'counsellor', teamId: 'pg', languages: ['en'], capacity: 8 };
  it('may learn a language or take more students without being signed out', async () => {
    const s = await w.office.as().signIn('sana', w.password);
    expect((await rahul.post('/people/sana/details', { ...sana, languages: ['en', 'hi'], capacity: 9 })).status).toBe(200);
    expect((await s.get('/today')).status).toBe(200);
    expect((await neha.get('/team')).body.people.find((p: any) => p.id === 'sana')).toMatchObject({ languages: ['en', 'hi'], capacity: 9 });
  });
  it('cannot leave students behind', async () => {
    const out = await rahul.post('/people/sana/details', { ...sana, teamId: 'ug' });
    expect([out.status, out.body.error.code]).toEqual([409, 'has_students']);
  });
  it('gets the new view at the next sign-in, and loses the old one at once', async () => {
    const isha = (await sql<{ id: string }>(`SELECT id FROM staff WHERE login = 'isha'`))[0]!.id;
    const { code } = (await rahul.post(`/people/${isha}/start-code`)).body;
    await rahul.post(`/devices/${w.office.device}/people`, { people: [...(await sql<{ id: string }>(`SELECT id FROM staff`)).map((p) => p.id)] });
    const first = await start(w.office.as(), 'isha', code);
    const s = await enter(w.office.as(), first.body.ticket, 'isha');
    expect((await s.get('/business')).status).toBe(200);
    expect((await rahul.post(`/people/${isha}/details`, { ...sana, name: 'Isha Pillai', role: 'lead' })).status).toBe(200);
    expect((await s.get('/business')).body.error.code).toBe('session_ended');
  });
});

describe('a shared desk', () => {
  it('taking somebody off a browser ends their session there, and adding them back lets them in', async () => {
    const everyone = (await sql<{ id: string }>('SELECT staff_id AS id FROM device_people WHERE device_id = ?', w.office.device)).map((p) => p.id);
    const s = await w.office.as().signIn('sana', w.password);
    const people = (list: string[]) => rahul.post(`/devices/${w.office.device}/people`, { people: list });
    expect((await people(everyone.filter((p) => p !== 'sana'))).status).toBe(200);
    expect((await s.get('/today')).body.error.code).toBe('session_ended');
    expect((await w.office.as().send('POST', '/api/open/signin', { login: 'sana', password: w.password })).body.error.code).toBe('browser_not_yours');
    await people(everyone);
    expect((await (await w.office.as().signIn('sana', w.password)).get('/today')).status).toBe(200);
  });
  it('never leaves a browser with nobody, or the approver outside', async () => {
    expect((await rahul.post(`/devices/${w.office.device}/people`, { people: [] })).body.error.code).toBe('person');
    expect((await rahul.post(`/devices/${w.office.device}/people`, { people: ['priya'] })).body.error.code).toBe('self');
  });
});

it('the activity log still verifies after all of it', async () => {
  expect((await manager.post('/audit/verify')).body.ok).toBe(true);
});
