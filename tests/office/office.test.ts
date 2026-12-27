import { SELF, env, runInDurableObject } from 'cloudflare:test';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../src/worker/env.ts';
import { signSimulator } from '../../src/worker/gateway/providers.ts';
import worker from '../../src/worker/index.ts';
import { OPEN_ROUTES } from '../../src/worker/routes/open.ts';
import { migrate } from '../../src/worker/schema.ts';
import { Browser, OFFICE_IP, Phone, STAFF, STUDENT, stubOf } from '../api/client.ts';

/** The same program, deployed for a real office: no test workspaces, no shortcuts and nothing simulated. */
const settings = env as unknown as Env;
const CODE = settings.SETUP_CODE!;
const PASSWORD = 'paper boats in the rain';
const NUMBER = '+919876501234';
let asha: Browser;
let kavya: Browser;
let student = '';
let workspace = '';

const inside = <T>(work: (ctx: any, storage: DurableObjectStorage) => T | Promise<T>) => runInDurableObject(stubOf(workspace), (instance, state) => work((instance as any).open(), state.storage));
const sql = <T = any>(query: string, ...args: any[]) => runInDurableObject(stubOf(workspace), (_i, state) => state.storage.sql.exec(query, ...args).toArray() as T[]);
const state = async () => (await (await SELF.fetch(`${STAFF}/api/setup`, { headers: { 'cf-connecting-ip': OFFICE_IP } })).json()) as { workspace: string; ready: boolean };
/** Sends the setup form. `as` changes a setting of the deployment, the way its owner would. */
async function setUp(b: Browser, more: object = {}, as: Partial<Env> = {}, ip = b.ip): Promise<{ status: number; body: any }> {
  const { x, y } = (await crypto.subtle.exportKey('jwk', b.keys.publicKey)) as JsonWebKey;
  const body = JSON.stringify({ code: CODE, office: 'Gurugram', name: 'Asha Pillai', login: 'asha', label: 'Chrome on Windows', jwk: { kty: 'EC', crv: 'P-256', x, y }, ...more });
  const request = new Request(`${STAFF}/api/setup`, { method: 'POST', body, headers: { origin: STAFF, 'cf-connecting-ip': ip } });
  const response = await worker.fetch(request as never, { ...settings, ...as });
  return { status: response.status, body: await response.json() };
}
const codeOf = async (out: { status: number; body: any }) => out.body.error?.code as string;
/** Chooses a password with the start code, then enters with a one-time code instead of a passkey. */
async function enter(b: Browser, login: string, start: string, once: (ticket: string) => Promise<string>): Promise<void> {
  const first = await b.send('POST', '/api/open/start', { login, code: start, password: PASSWORD });
  expect(first.status).toBe(200);
  const done = await b.send('POST', '/api/open/signin/code', { ticket: first.body.ticket, code: await once(first.body.ticket) });
  expect(done.status).toBe(200);
  b.sid = done.body.sid;
}

beforeAll(async () => {
  workspace = (await state()).workspace;
  asha = await new Browser(workspace).makeKey();
});

describe('before the office exists', () => {
  it('nobody can open a test workspace', async () => {
    const out = await SELF.fetch(`${STAFF}/api/workspaces`, { method: 'POST', headers: { origin: STAFF, 'cf-connecting-ip': OFFICE_IP } });
    expect(out.status).toBe(404);
  });
  it('the setup page exists on the staff address only', async () => {
    expect((await state()).ready).toBe(false);
    expect((await SELF.fetch(`${STUDENT}/api/setup`)).status).toBe(404);
  });
  it('a wrong code, or a deployment without a proper code, sets up nothing', async () => {
    expect(await codeOf(await setUp(asha, { code: 'x'.repeat(32) }))).toBe('wrong_code');
    expect(await codeOf(await setUp(asha, { code: 'short' }, { SETUP_CODE: 'short' }))).toBe('no_code');
    expect(await codeOf(await setUp(asha, { code: '' }, { SETUP_CODE: '' }))).toBe('no_code');
    expect((await state()).ready).toBe(false);
  });
  it('a slip in the form does not use up the code', async () => {
    expect(await codeOf(await setUp(asha, { login: '1asha' }))).toBe('login');
    expect(await codeOf(await setUp(asha, { name: 'Asha 98765 43210' }))).toBe('name');
    expect(await codeOf(await setUp(asha, {}, {}, '2001:db8::7'))).toBe('range_check');
    expect((await state()).ready).toBe(false);
    expect(await sql('SELECT (SELECT COUNT(*) FROM teams) + (SELECT COUNT(*) FROM devices) + (SELECT COUNT(*) FROM staff) AS n')).toEqual([{ n: 0 }]);
  });
});

describe('the first day', () => {
  it('one code lets in one IT approver, on this browser and this network, and never works again', async () => {
    const out = await setUp(asha);
    expect(out.status).toBe(200);
    expect((await state()).ready).toBe(true);
    expect(await codeOf(await setUp(await new Browser(workspace).makeKey(), { login: 'mallory', name: 'Mallory Kerr' }))).toBe('used');
    expect(await sql('SELECT login, role FROM staff')).toEqual([{ login: 'asha', role: 'it' }]);
    expect(await sql('SELECT cidr, status FROM networks')).toEqual([{ cidr: `${OFFICE_IP}/32`, status: 'approved' }]);
    asha.device = (await sql<{ id: string }>('SELECT id FROM devices'))[0]!.id;
    await enter(asha, 'asha', out.body.code, async () => out.body.once);
    expect((await asha.get('/me')).body).toMatchObject({ role: 'it', demo: false });
  });
  it('the setup code is in no table and no log', async () => {
    const everything = JSON.stringify([await sql('SELECT * FROM meta'), await sql('SELECT * FROM audit'), await sql('SELECT * FROM start_codes'), await sql('SELECT * FROM alerts')]);
    expect(everything).toContain('workspace.setup');
    expect(everything).not.toContain(CODE);
  });
  it('the sign-in page gives away no name and no password', async () => {
    const { body, text } = await asha.send('GET', '/api/open/info');
    expect([body.demo, body.password, body.people]).toEqual([false, undefined, undefined]);
    expect(text).not.toContain('asha');
  });
  it('every shortcut of the test site is gone', async () => {
    const shortcuts = OPEN_ROUTES.filter((r) => r.demo);
    expect(shortcuts.length).toBeGreaterThan(6);
    for (const r of shortcuts) expect([r.path, (await asha.send(r.method, `/api${r.path}`, {})).status]).toEqual([r.path, 404]);
  });
  it('IT lets in a counsellor, who is offered the first student', async () => {
    const added = await asha.post('/people', { name: 'Kavya Menon', login: 'kavya', role: 'counsellor', teamId: 'pg', languages: ['hi', 'en'], capacity: 10, devices: [asha.device] });
    kavya = asha.as();
    await enter(kavya, 'kavya', added.body.code, async () => (await asha.post(`/people/${added.body.id}/signin-code`)).body.code);
    const form = new Phone(workspace);
    // Numbers starting with 5 are for made-up people, so only a test workspace takes them.
    expect((await form.enquire({ mobile: '55555 12345' })).status).toBe(422);
    expect((await form.enquire({ mobile: NUMBER })).status).toBe(200);
    const { people } = (await kavya.get('/today')).body;
    expect(people).toMatchObject([{ name: 'Nitin Verma', bucket: 'offer' }]);
    student = people[0].id;
    expect((await kavya.post(`/students/${student}/accept`)).status).toBe(200);
  });
});

describe('who may open an account', () => {
  const person = { role: 'counsellor', teamId: 'pg', languages: ['hi'], capacity: 10, devices: [] as string[] };
  it('IT alone, only until the office has its first manager. From then on somebody else says yes', async () => {
    const meena = asha.as();
    const added = await asha.post('/people', { ...person, name: 'Meena Raghavan', login: 'meena', role: 'manager', devices: [asha.device] });
    expect(added.body.waiting).toBe(false);
    // Prepared, but nobody has signed in with it yet, so there is still nobody to ask.
    expect((await asha.post('/people', { ...person, name: 'Omkar Deshpande', login: 'omkar' })).body.waiting).toBe(false);
    await enter(meena, 'meena', added.body.code, async () => (await asha.post(`/people/${added.body.id}/signin-code`)).body.code);

    const late = await asha.post('/people', { ...person, name: 'Tejas Patil', login: 'tejas', devices: [asha.device] });
    expect(late.body.waiting).toBe(true);
    const early = await asha.as().send('POST', '/api/open/start', { login: 'tejas', code: late.body.code, password: PASSWORD });
    expect(await codeOf(early)).toBe('account_waiting');
    const { asks } = (await meena.get('/people')).body;
    expect(asks).toMatchObject([{ name: 'Tejas Patil', why: 'new', by: 'Asha Pillai' }]);
    expect((await meena.post(`/people/${late.body.id}/answer`, { at: asks[0].at, yes: true })).status).toBe(200);
    const tejas = asha.as();
    await enter(tejas, 'tejas', late.body.code, async () => (await asha.post(`/people/${late.body.id}/signin-code`)).body.code);
    expect((await tejas.get('/today')).status).toBe(200);
    // Everybody but Kavya leaves again, so that the rest of this file finds one counsellor.
    for (const id of [late.body.id, (await sql(`SELECT id FROM staff WHERE login = 'omkar'`))[0].id]) expect((await meena.post(`/people/${id}/stop`, { why: 'End of the test' })).status).toBe(200);
    expect((await tejas.get('/today')).body.error.code).toBe('account_off');
  });
});

describe('nothing is simulated', () => {
  const write = (channel: string, more: object = {}) => kavya.post(`/students/${student}/messages`, { clientId: crypto.randomUUID(), channel, body: 'Hello Nitin', ...more });
  it('a channel without an account is off, and says so', async () => {
    const { channels } = (await kavya.get('/me')).body;
    expect([channels.whatsapp.transport, channels.sms.transport, channels.email.transport]).toEqual(['unavailable', 'unavailable', 'unavailable']);
    const out = await write('whatsapp', { template: 'open_link' });
    expect([out.status, out.body.error.code]).toEqual([422, 'channel_off']);
    expect(await codeOf(await kavya.post(`/students/${student}/calls`, { kind: 'phone' }))).toBe('channel_off');
    expect((await write('chat')).body.state).toBe('saved');
    expect(await sql('SELECT * FROM sim_messages')).toEqual([]);
  });
  it('even a rightly signed message from the simulator is refused', async () => {
    const raw = JSON.stringify({ type: 'message', eventId: 'sim_x', channel: 'whatsapp', from: '+919812345678', name: 'Nobody', text: 'Hello' });
    const signature = await inside((ctx) => signSimulator(ctx, raw));
    const out = await SELF.fetch(`${STAFF}/api/hooks/simulator/${workspace}`, { method: 'POST', body: raw, headers: { 'x-signature': signature } });
    expect(out.status).toBe(403);
    expect(await sql('SELECT COUNT(*) AS n FROM students')).toEqual([{ n: 1 }]);
  });
  it('a university without a connection is never marked as told', async () => {
    await sql(`INSERT INTO universities (id, name, city) VALUES ('u1', 'Konkan University', 'Panaji')`);
    await sql(`INSERT INTO programmes (id, university_id, course, title, mode, session, fee, fee_basis, exam, recognition, source) VALUES ('p1', 'u1', 'mba', 'Online MBA', 'Online', 'July 2027', 90000, 'Full programme, paid upfront', 'Online', 'not_checked', '')`);
    const { body } = await kavya.post(`/students/${student}/applications`, { programmeId: 'p1' });
    await sql(`UPDATE applications SET share_state = 'agreed', share_fields = '["name"]', share_changed_at = 1 WHERE id = ?`, body.id);
    const out = await kavya.post(`/students/${student}/applications/${body.id}/share`);
    expect(out.body.error.code).toBe('channel_off');
    expect(await sql('SELECT shared_at FROM applications')).toEqual([{ shared_at: null }]);
  });
  it('with an account, messages go to the provider, and a pilot limits who gets them', async () => {
    const sent: string[] = [];
    const real = globalThis.fetch;
    const fake = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (!String(url).startsWith('https://api.twilio.com/')) return real(url as RequestInfo, init);
      sent.push(new URLSearchParams(String(init?.body)).get('To')!);
      return Response.json({ sid: `SM${sent.length}` });
    });
    const ACCOUNT = { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'token', TWILIO_WHATSAPP_FROM: '+14155238886' };
    const use = (more: Partial<Env>) => inside((ctx) => void Object.assign(ctx.env, ACCOUNT, more));
    const open = async () => (await kavya.get('/me')).body.channels.whatsapp.transport;
    const outcome = async (id: string) => {
      await runInDurableObject(stubOf(workspace), (instance) => instance.alarm());
      return (await sql('SELECT state, transport, provider_calls AS calls FROM actions WHERE id = ?', id))[0];
    };
    try {
      await use({ TEST_DESTINATIONS: '' });
      expect(await open()).toBe('live');
      const first = await write('whatsapp', { template: 'open_link' });
      expect(await outcome(first.body.actionId)).toEqual({ state: 'accepted', transport: 'live', calls: 1 });
      expect(sent).toEqual([`whatsapp:${NUMBER}`]);
      await use({ TEST_DESTINATIONS: '+919000000000' });
      expect(await open()).toBe('sandbox');
      const second = await write('whatsapp', { template: 'open_link' });
      expect(await outcome(second.body.actionId)).toMatchObject({ state: 'blocked', calls: 0 });
      expect(sent).toHaveLength(1);
    } finally {
      await inside((ctx) => { for (const k of [...Object.keys(ACCOUNT), 'TEST_DESTINATIONS']) delete ctx.env[k]; });
      fake.mockRestore();
    }
  });
});

describe('the phone line, with a stand-in for Exotel', () => {
  const LINE = { EXOTEL_SID: 'office1', EXOTEL_KEY: 'key', EXOTEL_TOKEN: 'token', EXOTEL_NUMBER: '08047100000', EXOTEL_DESK_PHONE: '+918047112233' };
  const rung: Array<{ url: string; auth: string | null; form: URLSearchParams }> = [];
  let answer = () => Response.json({ Call: { Sid: 'exo1', Status: 'in-progress' } });
  let fake: ReturnType<typeof vi.spyOn>;
  const use = (more: Partial<Env>) => inside((ctx) => void Object.assign(ctx.env, LINE, more));
  const start = () => kavya.post(`/students/${student}/calls`, { kind: 'phone' });
  const jobs = () => runInDurableObject(stubOf(workspace), (instance) => instance.alarm());
  const line = async () => (await kavya.get(`/students/${student}`)).body.timeline.findLast((e: any) => e.kind === 'call').data;
  /** The way Exotel reports: to the address it was given with the call. */
  const report = async (event: object, change = (url: URL) => url) => (await SELF.fetch(change(new URL(rung.at(-1)!.form.get('StatusCallback')!)).href, { method: 'POST', body: JSON.stringify({ CallSid: 'exo1', EventType: 'terminal', ...event }) })).status;
  beforeAll(async () => {
    const real = globalThis.fetch;
    fake = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (!String(url).includes('exotel.com/')) return real(url as RequestInfo, init);
      rung.push({ url: String(url), auth: new Headers(init?.headers).get('authorization'), form: new URLSearchParams(String(init?.body)) });
      return answer();
    });
  });
  afterAll(async () => {
    await inside((ctx) => { for (const k of [...Object.keys(LINE), 'TEST_DESTINATIONS', 'EXOTEL_HOST']) delete ctx.env[k]; });
    fake.mockRestore();
  });

  it('rings the office phone and then the student, and the number stays on the server', async () => {
    await use({ TEST_DESTINATIONS: '' });
    expect((await kavya.get('/me')).body.phone).toEqual({ transport: 'live', note: 'Through Exotel' });
    const out = await start();
    expect(out.body).toEqual({ callId: expect.any(String), transport: 'live' });
    await jobs();
    expect(rung).toHaveLength(1);
    expect([rung[0]!.url, rung[0]!.auth]).toEqual(['https://api.exotel.com/v1/Accounts/office1/Calls/connect', `Basic ${btoa('key:token')}`]);
    expect(Object.fromEntries(rung[0]!.form)).toMatchObject({ From: '+918047112233', To: NUMBER, CallerId: '08047100000', TimeLimit: '3600', CustomField: out.body.callId, StatusCallbackContentType: 'application/json' });
    const seen = JSON.stringify([out.body, (await kavya.get(`/calls/${out.body.callId}`)).body, (await kavya.get(`/students/${student}`)).body]);
    expect(seen).not.toContain(NUMBER.slice(3));
    expect(await line()).toMatchObject({ state: 'ringing', transport: 'live', connected: 0 });
  });
  it('believes only a report on the address of that very call', async () => {
    const other = (name: string, value: string) => (url: URL) => { url.searchParams.set(name, value); return url; };
    const good = { Status: 'completed', ConversationDuration: 75 };
    expect(await report(good, other('key', 'A'.repeat(43)))).toBe(403);
    expect(await report(good, other('call', 'cl_another'))).toBe(403);
    expect((await line()).state).toBe('ringing');
    // The office phone alone was picked up. That is no conversation.
    expect(await report({ EventType: 'answered', Status: 'in-progress' })).toBe(200);
    expect(await line()).toMatchObject({ state: 'ringing', connected: 0 });
    expect(await report(good)).toBe(200);
    expect(await line()).toMatchObject({ state: 'completed', connected: 1, seconds: 75 });
    // It repeats itself, and nothing changes.
    expect(await report({ Status: 'no-answer' })).toBe(200);
    expect(await line()).toMatchObject({ state: 'completed', seconds: 75 });
  });
  it('a card closed early is completed by the report', async () => {
    const { callId } = (await start()).body;
    await jobs();
    await kavya.post(`/calls/${callId}/end`, {});
    expect((await line()).state).toBe('unreported');
    expect(await report({ Status: 'completed', ConversationDuration: 130 })).toBe(200);
    expect(await line()).toMatchObject({ state: 'completed', connected: 1, seconds: 130 });
    expect((await kavya.get(`/calls/${callId}`)).body).toMatchObject({ state: 'ended', endReason: 'completed', seconds: 130 });
  });
  it('a student who does not pick up, and a refusal by Exotel, are never shown as a talk', async () => {
    await start();
    await jobs();
    expect(await report({ Status: 'no-answer', ConversationDuration: 0 })).toBe(200);
    expect(await line()).toMatchObject({ state: 'missed', connected: 0 });
    answer = () => Response.json({ RestException: { Status: 403, Message: 'Account not yet KYC compliant' } }, { status: 403 });
    await start();
    await jobs();
    expect(await line()).toMatchObject({ state: 'failed', connected: 0 });
    answer = () => Response.json({ Call: { Sid: 'exo1' } });
  });
  it('a pilot rings only the numbers that agreed to it', async () => {
    const before = rung.length;
    await use({ TEST_DESTINATIONS: '+919000000000', EXOTEL_HOST: 'api.in.exotel.com' });
    expect((await kavya.get('/me')).body.phone.transport).toBe('sandbox');
    expect(await codeOf(await start())).toBe('channel_off');
    await use({ TEST_DESTINATIONS: `+919000000000, ${NUMBER}` });
    expect((await start()).body.transport).toBe('sandbox');
    await jobs();
    expect(rung.slice(before).map((r) => [new URL(r.url).host, r.form.get('To')])).toEqual([['api.in.exotel.com', NUMBER]]);
    await report({ Status: 'busy' });
    expect((await line()).state).toBe('missed');
  });
});

describe('if IT is ever locked out', () => {
  it('a new code lets in one more approver, and the manager is told', async () => {
    const code = 'a-second-setup-code-of-32-letters';
    const other = await new Browser(workspace).makeKey();
    const out = await setUp(other, { code, name: 'Ravi Sinha', login: 'ravi' }, { SETUP_CODE: code });
    expect(out.status).toBe(200);
    other.device = (await sql<{ id: string }>('SELECT id FROM devices WHERE id <> ?', asha.device))[0]!.id;
    await enter(other, 'ravi', out.body.code, async () => out.body.once);
    expect((await other.get('/access')).status).toBe(200);
    expect(await sql(`SELECT COUNT(*) AS n FROM alerts WHERE kind = 'person_added'`)).toEqual([{ n: 5 }]);
    expect(await sql(`SELECT COUNT(*) AS n FROM audit WHERE action = 'workspace.setup'`)).toEqual([{ n: 2 }]);
    expect(await sql('SELECT COUNT(*) AS n FROM offices')).toEqual([{ n: 1 }]);
  });
  it('it cannot turn a counsellor into IT, and a removed browser stays removed', async () => {
    const code = 'a-third-setup-code-of-32-letters-';
    const other = await new Browser(workspace).makeKey();
    expect(await codeOf(await setUp(other, { code, login: 'kavya', name: 'Kavya Menon' }, { SETUP_CODE: code }))).toBe('login');
    await sql(`UPDATE devices SET status = 'revoked' WHERE id = ?`, asha.device);
    expect(await codeOf(await setUp(asha, { code, login: 'zoya', name: 'Zoya Rahman' }, { SETUP_CODE: code }))).toBe('browser_revoked');
    expect(await sql(`SELECT COUNT(*) AS n FROM staff WHERE role = 'it'`)).toEqual([{ n: 2 }]);
  });
});

describe('a new version of the program', () => {
  it('gives an office from the version before exactly the tables of a new one', async () => {
    await inside((_ctx, storage) => {
      // A column added later sits behind another line break, which changes nothing but the text.
      const tables = () => storage.sql.exec<{ name: string; sql: string | null }>(`SELECT name, sql FROM sqlite_master WHERE name NOT LIKE '\\_%' ESCAPE '\\' ORDER BY name`).toArray().map((t) => [t.name, (t.sql ?? '').replace(/--.*/g, '').replace(/\s+/g, '')]);
      const fresh = tables();
      storage.sql.exec(`DROP TABLE forms; ALTER TABLE staff DROP COLUMN asked; UPDATE meta SET v = '3' WHERE k = 'schema'`);
      expect(tables()).not.toEqual(fresh);
      migrate(storage);
      expect(tables()).toEqual(fresh);
    });
  });
  it('moves an office database forward one step at a time, and stops when a step is missing', async () => {
    await inside((_ctx, storage) => {
      const at = () => Number(storage.sql.exec<{ v: string }>(`SELECT v FROM meta WHERE k = 'schema'`).one().v);
      const now = at();
      migrate(storage);
      expect(at()).toBe(now);
      migrate(storage, { [now + 1]: 'CREATE TABLE step_one (a TEXT)', [now + 2]: `INSERT INTO step_one VALUES ('two')` }, now + 2);
      expect([at(), storage.sql.exec('SELECT a FROM step_one').toArray()]).toEqual([now + 2, [{ a: 'two' }]]);
      expect(() => migrate(storage, { [now + 4]: 'CREATE TABLE step_four (a TEXT)' }, now + 4)).toThrow('no step');
      expect(at()).toBe(now + 2);
    });
  });
});
