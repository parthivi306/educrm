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
const asks = async (b: Browser) => (await b.get('/people')).body.asks as Array<{ id: string; name: string; why: string; at: number }>;
/** Answers the way the page does: to the request that was read. */
const answer = async (b: Browser, id: string, yes = true) => b.post(`/people/${id}/answer`, { at: (await asks(b)).find((a) => a.id === id)?.at ?? 1, yes });
const alerts = async () => (await manager.get('/alerts')).body.alerts.map((a: any) => `${a.kind}:${a.staff}`);

describe('a new person', () => {
  let code = '';
  let id = '';
  it('is added by IT, who gets a start code once and never a password', async () => {
    const out = await rahul.post('/people', { ...KAVYA, devices: [w.office.device] });
    expect(out.status).toBe(200);
    ({ code, id } = out.body);
    expect(out.body.waiting).toBe(true);
    expect(code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const stored = JSON.stringify([await sql('SELECT * FROM start_codes'), await sql(`SELECT * FROM audit WHERE target = ?`, id)]);
    expect(stored.toUpperCase()).not.toContain(code.replace('-', ''));
    const seen = (await rahul.get('/access')).body.staff.find((p: any) => p.id === id);
    expect(seen).toMatchObject({ login: 'kavya', team: 'After graduation', started: false, code: 'waiting', sessions: 0, status: 'waiting', asked: true });
  });
  it('cannot get in while nobody has said yes, not even with the right code, and IT cannot say it', async () => {
    const early = await start(w.office.as(), 'kavya', code);
    expect([early.status, early.body.error.code]).toEqual([403, 'account_waiting']);
    expect((await rahul.post(`/people/${id}/answer`, { at: 1, yes: true })).body.error.code).toBe('not_allowed');
    expect((await rahul.post(`/people/${id}/reopen`)).body.error.code).toBe('not_allowed');
    expect((await rahul.post(`/people/${id}/ask`)).body.error.code).toBe('already_done');
    expect(await sql('SELECT status, password_hash FROM staff WHERE id = ?', id)).toEqual([{ status: 'waiting', password_hash: null }]);
  });
  it('is on the list of the manager and of the lead of that team, and of nobody else', async () => {
    const vikram = await w.office.as().signIn('vikram', w.password);
    expect((await asks(manager)).map((a) => a.name)).toContain('Kavya Menon');
    expect((await asks(neha)).find((a) => a.id === id)).toMatchObject({ name: 'Kavya Menon', why: 'new', by: 'Rahul Verma', role: 'counsellor', team: 'After graduation', languages: ['hi', 'en'] });
    expect((await asks(vikram)).map((a) => a.id)).not.toContain(id);
    expect((await answer(vikram, id)).status).toBe(404);
    expect((await kabir.get('/people')).body.error.code).toBe('not_allowed');
  });
  it('a yes to details that changed meanwhile does not count', async () => {
    const { at } = (await asks(neha)).find((a) => a.id === id)!;
    await rahul.post(`/people/${id}/details`, { ...KAVYA, name: 'Kavya M. Menon' });
    expect((await neha.post(`/people/${id}/answer`, { at: at - 1, yes: true })).body.error.code).toBe('changed');
    await rahul.post(`/people/${id}/details`, KAVYA);
  });
  it('opens when the lead says yes, and the manager hears of it', async () => {
    expect((await answer(neha, id)).status).toBe(200);
    expect(await alerts()).toContain('person_added:Kavya Menon');
    expect((await answer(neha, id)).body.error.code).toBe('already_done');
    expect(await sql(`SELECT actor_id, decision FROM audit WHERE action = 'person.approve' AND target = ?`, id)).toEqual([{ actor_id: 'neha', decision: 'done' }]);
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
    const out = await rahul.post('/people', { ...KAVYA, name: 'Meena Pillai', login: 'meena', role: 'manager', devices: [] });
    expect(await sql('SELECT role, team_id, capacity FROM staff WHERE id = ?', out.body.id)).toEqual([{ role: 'manager', team_id: null, capacity: 0 }]);
    // A lead answers for counsellors only.
    expect((await asks(neha)).map((a) => a.id)).not.toContain(out.body.id);
    expect((await answer(neha, out.body.id)).status).toBe(404);
    expect((await answer(manager, out.body.id)).status).toBe(200);
  });
  it('a start code runs out after a day, and a new one replaces it', async () => {
    const [meena] = await sql<{ id: string }>(`SELECT id FROM staff WHERE login = 'meena'`);
    const { code } = (await rahul.post(`/people/${meena!.id}/start-code`)).body;
    await sql('UPDATE start_codes SET expires_at = ? WHERE staff_id = ?', Date.now() - 1000, meena!.id);
    expect((await start(w.office.as(), 'meena', code)).status).toBe(401);
    expect((await rahul.get('/access')).body.staff.find((p: any) => p.id === meena!.id).code).toBe('over');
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
  it('keeps the old view until a manager agrees, then loses it at once and gets the new one at the next sign-in', async () => {
    const meena = (await sql<{ id: string }>(`SELECT id FROM staff WHERE login = 'meena'`))[0]!.id;
    const { code } = (await rahul.post(`/people/${meena}/start-code`)).body;
    await rahul.post(`/devices/${w.office.device}/people`, { people: [...(await sql<{ id: string }>(`SELECT id FROM staff`)).map((p) => p.id)] });
    const first = await start(w.office.as(), 'meena', code);
    const s = await enter(w.office.as(), first.body.ticket, 'meena');
    expect((await s.get('/business')).status).toBe(200);
    const lead = { ...sana, name: 'Meena Pillai', role: 'lead' };
    expect((await rahul.post(`/people/${meena}/details`, lead)).body).toEqual({ waiting: true });
    expect((await s.get('/business')).status).toBe(200);
    // Nobody agrees to their own promotion, and a refusal changes nothing.
    expect((await s.post(`/people/${meena}/answer`, { at: 1, yes: true })).body.error.code).toBe('self');
    expect((await answer(manager, meena, false)).status).toBe(200);
    expect(await sql('SELECT role, status, asked FROM staff WHERE id = ?', meena)).toEqual([{ role: 'manager', status: 'active', asked: null }]);
    await rahul.post(`/people/${meena}/details`, lead);
    expect((await asks(manager)).find((a) => a.id === meena)).toMatchObject({ why: 'role', role: 'lead', team: 'After graduation', was: { role: 'manager', team: null } });
    expect((await answer(manager, meena)).status).toBe(200);
    expect((await s.get('/business')).body.error.code).toBe('session_ended');
    expect(await sql('SELECT role, team_id FROM staff WHERE id = ?', meena)).toEqual([{ role: 'lead', team_id: 'pg' }]);
  });
});

describe('stopping somebody, and letting them back in', () => {
  const enterAgain = () => w.office.as().send('POST', '/api/open/signin', { login: 'sana', password: w.password });
  it('works at once for the lead of that team, with a reason, and the students wait for a new counsellor', async () => {
    const s = await w.office.as().signIn('sana', w.password);
    const vikram = await w.office.as().signIn('vikram', w.password);
    expect((await vikram.post('/people/sana/stop', { why: 'Not mine to stop' })).status).toBe(404);
    expect((await neha.post('/people/sana/stop', { why: '' })).status).toBe(422);
    expect((await neha.post('/people/sana/stop', { why: 'Phone reported stolen' })).status).toBe(200);
    expect((await s.get('/today')).body.error).toMatchObject({ code: 'account_off', message: expect.stringContaining('Your access was stopped') });
    // The log for one person holds what was done about them too, so the manager reads the whole story in one place.
    const about = (await manager.get('/audit?person=sana')).body.rows as Array<{ by: string; action: string; reason: string | null }>;
    expect(about).toContainEqual(expect.objectContaining({ by: 'Neha Kapoor', action: 'account.off', reason: 'Phone reported stolen' }));
    expect(about).toContainEqual(expect.objectContaining({ by: 'Sana Qureshi', action: 'signin.complete' }));
    // On the office's own browser the right password gets the reason. From outside, the answer is the one for a wrong password.
    expect((await enterAgain()).body.error.code).toBe('account_off');
    const outside = await new Browser(w.id).register();
    expect((await outside.send('POST', '/api/open/signin', { login: 'sana', password: w.password })).status).toBe(401);
    expect((await neha.get('/team')).body.stuck.filter((x: any) => x.ownerId === 'sana').every((x: any) => x.trouble === 'left')).toBe(true);
    expect((await sql(`SELECT reason FROM audit WHERE action = 'account.off' AND target = 'sana'`))).toEqual([{ reason: 'Phone reported stolen' }]);
    expect((await neha.get('/people')).body.people.find((p: any) => p.id === 'sana')).toMatchObject({ on: false, here: false });
  });
  it('IT can only ask for it back, and the account stays shut until somebody else agrees', async () => {
    expect((await rahul.post('/people/sana/ask')).body).toEqual({ waiting: true });
    expect((await enterAgain()).body.error.code).toBe('account_waiting');
    expect((await answer(manager, 'sana', false)).status).toBe(200);
    expect((await enterAgain()).body.error.code).toBe('account_off');
    await rahul.post('/people/sana/ask');
    expect((await asks(neha)).find((a) => a.id === 'sana')).toMatchObject({ why: 'back' });
    expect((await answer(neha, 'sana')).status).toBe(200);
    expect((await enterAgain()).status).toBe(200);
  });
  it('a refused new account is shut, and its start code is gone', async () => {
    const { code, id } = (await rahul.post('/people', { ...KAVYA, name: 'Ravi Teja', login: 'ravi', devices: [w.office.device] })).body;
    expect((await answer(neha, id, false)).status).toBe(200);
    expect((await start(w.office.as(), 'ravi', code)).status).toBe(401);
    expect(await sql('SELECT 1 AS y FROM start_codes WHERE staff_id = ?', id)).toEqual([]);
  });
  it('never leaves an office without a manager, or IT could open accounts alone', async () => {
    // The other manager became a lead above.
    expect((await rahul.post('/people/arjun/stop', { why: 'I want to approve alone' })).body.error.code).toBe('only_manager');
    expect((await rahul.post('/people/arjun/details', { ...KAVYA, name: 'Arjun Rao', role: 'it' })).body.error.code).toBe('only_manager');
    expect((await manager.post('/people/arjun/stop', { why: 'Myself' })).body.error.code).toBe('self');
  });
  it('shows how many records each person opened today, counted from the log', async () => {
    const s = await w.office.as().signIn('sana', w.password);
    const before = (await neha.get('/people/opened')).body.opened['sana'] ?? 0;
    const mine = (await s.get('/today')).body.people.slice(0, 2).map((p: any) => p.id);
    for (const id of [...mine, mine[0]]) await s.get(`/students/${id}`);
    expect((await neha.get('/people/opened')).body.opened['sana']).toBe(before + 2);
    expect(Object.keys((await neha.get('/people/opened')).body.opened)).not.toContain('dev');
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
