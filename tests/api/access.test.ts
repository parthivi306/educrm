import { runInDurableObject } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { forgetOldProofs, spendProof } from '../../src/worker/access/proof.ts';
import type { Ctx } from '../../src/worker/context.ts';
import { Browser, Phone, newWorkspace, stubOf } from './client.ts';

let w: Awaited<ReturnType<typeof newWorkspace>>;
let priya: Browser;
let manager: Browser;
let aarav = '';
beforeAll(async () => {
  w = await newWorkspace();
  priya = await w.office.as().signIn('priya', w.password);
  manager = await w.office.as().signIn('arjun', w.password);
  aarav = (await priya.get('/today')).body.people.find((p: any) => p.name === 'Aarav Sharma').id;
});
const alerts = async () => (await manager.get('/alerts')).body.alerts.map((a: any) => a.kind) as string[];

describe('00 · an unattended screen', () => {
  const quiet = (sid: string, minutes: number) => runInDurableObject(stubOf(w.id), (_i, s) => { s.storage.sql.exec('UPDATE sessions SET seen_at = seen_at - ? WHERE sid = ?', minutes * 60_000, sid); });
  const active = { headers: { 'x-active': '1' } };

  it('signs out after the quiet period, however often the page refreshes itself', async () => {
    const screen = await w.office.as().signIn('sana', w.password);
    await quiet(screen.sid, 80);
    expect((await screen.get('/today')).status).toBe(200);
    await quiet(screen.sid, 11);
    const out = await screen.get('/today');
    expect([out.status, out.body.error.code]).toEqual([401, 'session_expired']);
    // Coming back does not revive it.
    expect((await screen.send('GET', '/api/staff/today', undefined, active)).status).toBe(401);
  });
  it('stays signed in while a person is working', async () => {
    const screen = await w.office.as().signIn('sana', w.password);
    await quiet(screen.sid, 80);
    expect((await screen.send('GET', '/api/staff/today', undefined, active)).status).toBe(200);
    await quiet(screen.sid, 80);
    expect((await screen.get('/today')).status).toBe(200);
  });
  it('ends on the server the moment the page gives up waiting', async () => {
    const screen = await w.office.as().signIn('sana', w.password);
    expect((await screen.post('/signout', { idle: true })).status).toBe(200);
    expect((await screen.get('/today')).body.error).toMatchObject({ code: 'session_expired', message: 'You were signed out after a period without activity.' });
    const log = (await manager.get('/audit?action=session.signout')).body.rows[0];
    expect([log.by, log.reason]).toEqual(['Sana Qureshi', 'idle']);
  });
});

describe('01 · office gate', () => {
  it('lets the registered browser in on the approved network', async () => expect((await priya.get('/today')).status).toBe(200));

  it('refuses the same password on another browser and tells the manager why', async () => {
    const other = await new Browser(w.id).register();
    const out = await other.send('POST', '/api/open/signin', { login: 'priya', password: w.password });
    expect(out.status).toBe(401);
    expect(out.body.error.code).toBe('signin_refused');
    expect(await alerts()).toContain('password_elsewhere');
  });
  it('gives a wrong password and an unregistered browser the same answer', async () => {
    const other = await new Browser(w.id).register();
    const right = await other.send('POST', '/api/open/signin', { login: 'neha', password: w.password });
    const wrong = await other.send('POST', '/api/open/signin', { login: 'neha', password: 'not-the-password' });
    const nobody = await other.send('POST', '/api/open/signin', { login: 'nobody', password: 'x' });
    expect([wrong.text, nobody.text]).toEqual([right.text, right.text]);
  });
  it('refuses the registered browser on another network, mid-session', async () => {
    const out = await priya.send('GET', `/api/staff/students/${aarav}`, undefined, { ip: '198.51.100.99' });
    expect(out.status).toBe(403);
    expect(out.body.error.code).toBe('network');
    expect(out.text).not.toContain('Aarav');
    expect(await alerts()).toContain('network_mismatch');
  });
  it('shows IT the address that was refused, and opens it only when IT says yes', async () => {
    // Providers move a connection between its IPv4 and its IPv6 address, sometimes in the middle of a page.
    const second = '2001:db8:1:2::7';
    const from = async (ip: string) => (await priya.send('GET', '/api/staff/today', undefined, { ip })).status;
    const asked = async () => (await w.it.get('/access')).body.networks.filter((n: any) => n.status === 'asked').map((n: any) => n.cidr);
    expect(await from(second)).toBe(403);
    expect(await from(second)).toBe(403);
    expect((await w.office.send('GET', '/api/demo/tools', undefined, { ip: second })).body.error.code).toBe('network');
    expect(await asked()).toContain('2001:db8:1:2::/64');
    expect(new Set(await asked()).size).toBe((await asked()).length);
    // The counsellor's computer can't open the way for itself.
    expect((await w.office.send('POST', '/api/demo/setup', { opener: 'a guess' }, { ip: second })).body.error.code).toBe('only_it');
    expect(await from(second)).toBe(403);
    expect((await w.it.post('/networks', { officeId: 'gurugram', label: 'Second address', cidr: '2001:db8:1:2::/64', checked: true })).status).toBe(200);
    expect([await from(second), await from('2001:db8:1:2:aaaa::1'), await from(priya.ip)]).toEqual([200, 200, 200]);
    expect([await from('2001:db8:1:3::7'), await from('198.51.100.99')]).toEqual([403, 403]);
    expect(await asked()).not.toContain('2001:db8:1:2::/64');
    // Turned down by IT, it does not come back a second later.
    const no = (await w.it.get('/access')).body.networks.find((n: any) => n.cidr === '198.51.100.99/32' && n.status === 'asked');
    expect((await w.it.post(`/networks/${no.id}/remove`)).status).toBe(200);
    expect(await from('198.51.100.99')).toBe(403);
    expect(await asked()).not.toContain('198.51.100.99/32');
  });
  it('gives IT’s own computer in a test workspace its second address too, and nobody else', async () => {
    const other = await newWorkspace();
    const second = '2001:db8:7:7::1';
    const today = async () => (await other.it.send('GET', '/api/staff/access', undefined, { ip: second })).status;
    expect(await today()).toBe(403);
    const stranger = await new Browser(other.id).register();
    expect((await stranger.send('POST', '/api/demo/setup', { opener: '' }, { ip: second })).status).toBe(403);
    expect(await today()).toBe(403);
    expect((await other.it.as().send('POST', '/api/demo/setup', { opener: other.opener }, { ip: second })).body.network.approved).toBe(true);
    expect(await today()).toBe(200);
  });
  it('refuses a missing network address instead of guessing', async () => {
    const out = await priya.send('GET', '/api/staff/today', undefined, { headers: { 'cf-connecting-ip': 'garbage' } });
    expect(out.status).toBe(403);
  });
  it('ignores internal and forwarding headers sent by a client', async () => {
    const out = await priya.send('GET', '/api/staff/today', undefined, { ip: '198.51.100.99', headers: { 'x-int-ip': '203.0.113.10', 'x-forwarded-for': '203.0.113.10', 'x-real-ip': '203.0.113.10' } });
    expect(out.status).toBe(403);
  });
  it('refuses the cookie alone', async () => {
    const out = await priya.send('GET', '/api/staff/today', undefined, { proof: null });
    expect(out.status).toBe(401);
    expect(out.body.error.code).toBe('browser_proof');
  });
  it('refuses a stolen cookie signed by another browser', async () => {
    const thief = await new Browser(w.id).register();
    thief.sid = priya.sid;
    thief.cookies = priya.cookies;
    expect((await thief.get('/today')).body.error.code).toBe('browser_proof');
  });
  it('refuses a request from another website', async () => {
    const out = await priya.send('POST', `/api/staff/students/${aarav}/notes`, { body: 'hello' }, { origin: 'https://evil.test' });
    expect(out.status).toBe(403);
  });
});

describe('request signatures cover everything that matters', () => {
  const path = '/api/staff/today';
  it('accepts a proof once and refuses the exact repeat', async () => {
    const proof = await priya.proof('GET', path, '');
    expect((await priya.send('GET', path, undefined, { proof })).status).toBe(200);
    const again = await priya.send('GET', path, undefined, { proof });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('repeated');
  });
  it('lets only one of two simultaneous repeats through', async () => {
    const proof = await priya.proof('GET', path, '');
    const both = await Promise.all([priya.send('GET', path, undefined, { proof }), priya.send('GET', path, undefined, { proof })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });
  it.each([
    ['method', { method: 'POST' }],
    ['address', { path: '/api/staff/me' }],
    ['content', { body: '{"body":"something else"}' }],
    ['session', { sid: 'aaaaaaaaaa' }],
  ])('refuses a request whose %s was changed after signing', async (_name, sign) => {
    const out = await priya.send('POST', `/api/staff/students/${aarav}/notes`, { body: 'hello' }, { sign: _name === 'method' ? { method: 'GET' } : sign });
    expect(out.status).toBe(401);
  });
  it('refuses an old request', async () => {
    const out = await priya.send('GET', path, undefined, { sign: { iat: Math.floor(Date.now() / 1000) - 300 } });
    expect(out.body.error.code).toBe('proof_stale');
  });
  it('works for two tabs at once', async () => {
    const out = await Promise.all([1, 2, 3, 4].map(() => priya.get('/today')));
    expect(out.map((r) => r.status)).toEqual([200, 200, 200, 200]);
  });
});

describe('02 · workspaces and student pages stay apart', () => {
  it('two judges share nothing', async () => {
    const other = await newWorkspace();
    const theirs = await other.office.as().signIn('priya', other.password);
    expect((await theirs.get(`/students/${aarav}`)).status).toBe(404);
    // Priya's cookie and key mean nothing in the other workspace.
    const crossing = new Browser(other.id);
    Object.assign(crossing, { keys: priya.keys, device: priya.device, sid: priya.sid, cookies: priya.cookies });
    expect((await crossing.get('/today')).status).toBe(401);
  });
  it('a made-up workspace id is refused at the door', async () => {
    const out = await new Browser('aaaaaaaaaaaaaaaaaaaaaaaa').send('GET', '/api/open/info', undefined, { proof: null });
    expect(out.status).toBe(404);
  });
  it('a private link opens once and shows no earlier conversation', async () => {
    const { body } = await w.office.send('POST', '/api/demo/student', { studentId: aarav });
    const phone = await new Phone(w.id).open(body.link);
    const session = await phone.get('/session');
    expect(session.status).toBe(200);
    expect(session.body.messages).toEqual([]);
    expect(session.text).not.toContain('Works in sales');
    const second = await new Phone(w.id).post('/redeem', { token: body.link.split('#')[1] });
    expect(second.status).toBe(410);
  });
  it('the student address has no staff routes, and the staff address no student routes', async () => {
    const phone = new Phone(w.id);
    for (const path of ['/../staff/today', '/../open/info', '/../demo/tools']) expect((await phone.get(path)).status).toBe(404);
    expect((await priya.send('GET', '/api/student/session')).status).toBe(404);
  });
});

describe('03 · privacy', () => {
  it('no staff answer contains the raw number or email', async () => {
    const answers = await Promise.all([priya.get('/today'), priya.get(`/students/${aarav}`), priya.get('/students?q=aarav'), priya.get('/me'), manager.get('/audit'), manager.get('/alerts'), manager.get('/access')]);
    const known = await runInDurableObject(stubOf(w.id), (_i, state) => state.storage.sql.exec(`SELECT sealed FROM contacts LIMIT 1`).one()['sealed'] as string);
    for (const a of answers) {
      expect(a.status).toBe(200);
      expect(a.text).not.toMatch(/\+?91\s?5\d{9}|55000\d{5}|aarav\.sample/);
      expect(a.text).not.toContain(known);
    }
  });
  it('stores contacts encrypted', async () => {
    const rows = await runInDurableObject(stubOf(w.id), (_i, state) => JSON.stringify(state.storage.sql.exec('SELECT * FROM contacts').toArray()));
    expect(rows).not.toMatch(/5500\d{6}|example\.com/);
  });
  it('refuses export and contact reveal for every role, and records it', async () => {
    for (const id of ['priya', 'neha', 'arjun', 'rahul']) {
      const person = await w.office.as().signIn(id, w.password);
      expect((await person.post('/export')).status).toBe(403);
      expect((await person.get(`/students/${aarav}/contact`)).status).toBe(403);
    }
    expect(await alerts()).toContain('export_attempt');
  });
  it.each(['Call him on 98765 43210', 'Mail aarav@gmail.com', 'aarav at gmail dot com', 'Pay to priya@okaxis', '+91-98765-43210'])('blocks staff from sending "%s"', async (body) => {
    const out = await priya.post(`/students/${aarav}/messages`, { clientId: crypto.randomUUID(), channel: 'chat', body });
    expect(out.body.error.code).toBe('contact_in_text');
    expect((await priya.get(`/students/${aarav}`)).text).not.toContain(body);
  });
  it('still allows fees, dates and course codes', async () => {
    const out = await priya.post(`/students/${aarav}/messages`, { clientId: crypto.randomUUID(), channel: 'chat', body: 'The fee is ₹98,000 in 4 parts. Batch MBA-2027, starts 12 Jan 2027.' });
    expect(out.status).toBe(200);
  });
  it('logs three opens for A, B, A but not a live refresh', async () => {
    const [a, b] = (await priya.get('/today')).body.people.slice(-2).map((p: any) => p.id);
    const count = async () => (await manager.get('/audit?action=student.view')).body.rows.length as number;
    const before = await count();
    for (const id of [a, a, b, a]) await priya.get(`/students/${id}`);
    expect((await count()) - before).toBe(3);
  });
  it('shows nothing when the log cannot be written', async () => {
    const other = await newWorkspace();
    const p = await other.office.as().signIn('priya', other.password);
    const id = (await p.get('/today')).body.people[1].id;
    await runInDurableObject(stubOf(other.id), (_i, state) => void state.storage.sql.exec(`CREATE TRIGGER stop_log BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'log unavailable'); END`));
    const out = await p.get(`/students/${id}`);
    expect(out.status).toBe(503);
    expect(out.text).not.toContain('timeline');
  });
  it('detects an edited log row', async () => {
    expect((await manager.post('/audit/verify')).body.ok).toBe(true);
    const other = await newWorkspace();
    const boss = await other.office.as().signIn('arjun', other.password);
    await runInDurableObject(stubOf(other.id), (_i, state) => void state.storage.sql.exec(`UPDATE audit SET actor_id = 'kabir' WHERE seq = 3`));
    expect((await boss.post('/audit/verify')).body).toMatchObject({ ok: false, brokenAt: 3 });
  });
  it('slows down very fast browsing of records', async () => {
    const other = await newWorkspace();
    const p = await other.office.as().signIn('priya', other.password);
    const [a, b] = (await p.get('/today')).body.people.map((x: any) => x.id);
    let refused = 0;
    for (let i = 0; i < 44; i++) if ((await p.get(`/students/${i % 2 ? a : b}`)).status === 429) refused++;
    // The 41st and 43rd are new records. The 42nd and 44th refresh the one already on screen.
    expect(refused).toBe(2);
    // It is the person who is counted. Signing in again does not start a new count, and the manager is told.
    const again = await other.office.as().signIn('priya', other.password);
    expect((await again.get(`/students/${a}`)).body.error.code).toBe('slow_down');
    const boss = await other.office.as().signIn('arjun', other.password);
    expect((await boss.get('/alerts')).body.alerts.find((x: any) => x.kind === 'rapid_viewing')).toMatchObject({ staff: 'Priya Nair', open: true });
  });
});

describe('10 · revoking access', () => {
  it('stops the very next request, and the browser cannot sign in again', async () => {
    const other = await newWorkspace();
    const p = await other.office.as().signIn('priya', other.password);
    // The manager works from a second approved browser.
    const desk = await new Browser(other.id).register();
    await desk.approvedBy(other.it);
    const boss = await desk.as().signIn('arjun', other.password);
    expect((await p.get('/today')).status).toBe(200);
    expect((await boss.post(`/devices/${p.device}/revoke`, { why: 'Laptop reported lost' })).status).toBe(200);
    expect((await p.get('/today')).body.error.code).toBe('browser_revoked');
    expect((await other.office.send('POST', '/api/open/signin', { login: 'priya', password: other.password })).body.error.code).toBe('browser_revoked');
    // Not even the key that sets up a test workspace brings it back.
    expect((await other.office.send('POST', '/api/demo/setup', { opener: other.opener })).body.error.code).toBe('browser_revoked');
  });
  it('ends a session when the account is switched off', async () => {
    const other = await newWorkspace();
    const p = await other.office.as().signIn('kabir', other.password);
    const it = await other.office.as().signIn('rahul', other.password);
    expect((await it.post('/people/kabir/stop', { why: 'Left the company' })).status).toBe(200);
    expect((await p.get('/today')).status).toBeGreaterThanOrEqual(401);
  });
});

describe('a computer nobody has registered', () => {
  const story = async () => ({ alerts: (await manager.get('/alerts')).body.alerts, log: (await manager.get('/audit')).body.rows });
  it('gets a number and nothing else, and the manager sees who knocked', async () => {
    const b = await new Browser(w.id).register();
    const seen = await b.send('GET', '/api/open/browser');
    expect(seen.body.browser).toMatchObject({ status: 'pending', confirm: expect.stringMatching(/^\d{6}$/) });
    expect(seen.body.network.approved).toBe(false);
    for (const path of ['/api/demo/tools', '/api/staff/today']) expect((await b.send('GET', path)).status).toBeGreaterThanOrEqual(401);
    const { alerts, log } = await story();
    expect(alerts.find((a: any) => a.deviceId === b.device)).toMatchObject({ kind: 'unknown_browser', open: true, count: 1 });
    expect(log.find((r: any) => r.action === 'browser.register')).toMatchObject({ decision: 'refused', reason: 'browser_not_registered' });
  });
  it('can’t approve itself, whatever it sends', async () => {
    const b = await new Browser(w.id).register();
    expect((await b.send('POST', '/api/demo/approve', { what: 'browser' })).status).toBe(404);
    for (const opener of ['', 'a guess', w.password]) expect((await b.send('POST', '/api/demo/setup', { opener })).body.error.code).toBe('only_it');
    expect((await b.send('GET', '/api/open/browser')).body.browser.status).toBe('pending');
    expect((await story()).log.find((r: any) => r.action === 'browser.approve')).toMatchObject({ decision: 'refused', reason: 'only_it' });
  });
  it('is settled in the alert once IT has decided, either way', async () => {
    const yes = await (await new Browser(w.id).register()).approvedBy(w.it);
    const no = await new Browser(w.id).register();
    await w.it.post(`/devices/${no.device}/revoke`, { why: 'Not one of ours' });
    const { alerts } = await story();
    expect(alerts.find((a: any) => a.deviceId === yes.device)).toMatchObject({ open: false, resolution: 'Registered as TEST-01', resolver: 'Rahul Verma' });
    expect(alerts.find((a: any) => a.deviceId === no.device)).toMatchObject({ open: false, resolution: 'Refused: Not one of ours' });
  });
  it('is IT’s own only for IT. Nobody else signs in there', async () => {
    const { body } = await w.it.as().send('POST', '/api/open/signin', { login: 'priya', password: w.password });
    expect(body.error.code).toBe('browser_not_yours');
  });
});

describe('a page of another role', () => {
  it('is refused by the server, written down, and reported to the manager', async () => {
    const neha = await w.office.as().signIn('neha', w.password);
    for (const [who, path, action] of [[priya, '/business', 'business.read'], [neha, '/audit', 'audit.read'], [w.it, '/people', 'people.read']] as const) {
      const out = await who.get(path);
      expect([out.status, out.body.error.code]).toEqual([403, 'not_allowed']);
      expect((await manager.get('/audit')).body.rows.find((r: any) => r.action === action && r.decision === 'refused')).toBeTruthy();
    }
    const mine = (await manager.get('/alerts')).body.alerts.filter((a: any) => a.kind === 'wrong_role');
    expect(mine.map((a: any) => a.staff).sort()).toEqual(expect.arrayContaining(['Neha Kapoor', 'Priya Nair', 'Rahul Verma']));
    await priya.get(`/students/${aarav}/contact`);
    expect((await manager.get('/alerts')).body.alerts.find((a: any) => a.kind === 'contact_reveal')).toMatchObject({ staff: 'Priya Nair', open: true });
  });
});

describe('real approval by IT', () => {
  it('needs the six digits from the exact browser, and never the approver’s own', async () => {
    const it_ = await w.office.as().signIn('rahul', w.password);
    const fresh = await new Browser(w.id).register();
    const wait = (await fresh.send('GET', '/api/open/browser')).body.browser;
    const input = { assetTag: 'LAP-07', officeId: 'gurugram', people: ['priya'] };
    expect((await it_.post(`/devices/${wait.id}/approve`, { ...input, confirm: '000000' })).status).toBe(422);
    expect((await it_.post(`/devices/${wait.id}/approve`, { ...input, confirm: wait.confirm })).status).toBe(200);
    // Assigned to Priya only, so Kabir's correct password is still refused there.
    expect((await fresh.send('POST', '/api/open/signin', { login: 'kabir', password: w.password })).body.error.code).toBe('browser_not_yours');
    expect((await fresh.send('POST', '/api/open/signin', { login: 'priya', password: w.password })).status).toBe(200);
  });
  it('uses a sign-in code once', async () => {
    const { body } = await w.office.send('POST', '/api/demo/code', { staffId: 'sana' });
    const ticket = async () => (await w.office.send('POST', '/api/open/signin', { login: 'sana', password: w.password })).body.ticket;
    expect((await w.office.send('POST', '/api/open/signin/code', { ticket: await ticket(), code: body.code })).status).toBe(200);
    expect((await w.office.send('POST', '/api/open/signin/code', { ticket: await ticket(), code: body.code })).status).toBe(401);
  });
});

describe('a request id works once, also while old ids are being cleared away', () => {
  it('is still known after one change of tables, and gone after the next', async () => {
    const { id } = await newWorkspace();
    await runInDurableObject(stubOf(id), (instance) => {
      const { context: ctx } = instance as unknown as { context: Ctx };
      const since = () => (JSON.parse(ctx.meta('proofs') ?? '{"since":0}') as { since: number }).since;
      const longAgo = () => ctx.setMeta('proofs', JSON.stringify({ ...JSON.parse(ctx.meta('proofs')!), since: Date.now() - 71_000 }));
      forgetOldProofs(ctx);
      const began = since();
      expect(spendProof(ctx, 'used-just-now-0001')).toBe(true);
      expect(spendProof(ctx, 'used-just-now-0001')).toBe(false);
      // Too early: the table keeps its place, however often this is asked.
      forgetOldProofs(ctx);
      expect(since()).toBe(began);
      longAgo();
      forgetOldProofs(ctx);
      expect(spendProof(ctx, 'used-just-now-0001')).toBe(false);
      longAgo();
      forgetOldProofs(ctx);
      // By now the signature itself is refused for its age, so the id may go.
      expect(spendProof(ctx, 'used-just-now-0001')).toBe(true);
    });
  });
});
