import { runInDurableObject } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Phone, stubOf } from './client.ts';
import { find, hero, kabir, manager, neha, office, priya, record, say, sql, w } from './office.ts';

const stranger = async (channel = 'whatsapp') => (await w.office.send('POST', '/api/demo/stranger', { channel })).body;
const open = async (p = priya) => (await p.get('/today')).body.people.filter((x: any) => x.bucket === 'offer');

describe('somebody new writes in, on any channel', () => {
  beforeAll(office);
  it('becomes an enquiry with a counsellor, not a lost message', async () => {
    expect(await stranger()).toEqual({ name: 'Zoya Merchant', owner: 'Priya Nair' });
    const zoya = await find(priya, 'Zoya Merchant');
    expect(zoya).toMatchObject({ bucket: 'offer', course: 'mba', language: 'en' });
    const r = await record(priya, zoya.id);
    expect(r.student).toMatchObject({ source: 'whatsapp', ledBy: 'unknown', stage: 'new' });
    expect(r.timeline.map((e: any) => e.kind)).toEqual(['first', 'assign', 'message']);
  });
  it('may be answered on the channel they chose, and on no other', async () => {
    const { id } = await find(priya, 'Zoya Merchant');
    expect((await record(priya, id)).permissions).toMatchObject({ whatsapp: { allowed: true }, sms: null, call: null, email: null });
    expect((await priya.post(`/students/${id}/messages`, say('', 'sms', { template: 'documents' }))).body.error.code).toBe('no_permission');
    expect((await priya.post(`/students/${id}/calls`, { kind: 'phone' })).body.error.code).toBe('no_permission');
    expect((await priya.post(`/students/${id}/messages`, say('Hello Zoya, happy to help.', 'whatsapp'))).status).toBe(200);
  });
  it('can allow the rest on the private page', async () => {
    const { id } = await find(priya, 'Zoya Merchant');
    await (await hero(id)).post('/permissions', { channel: 'call', allow: true });
    expect((await record(priya, id)).permissions.call.allowed).toBe(true);
  });
  it('a second message from the same number stays on the same timeline', async () => {
    const before = (await sql('SELECT COUNT(*) AS n FROM students'))[0].n;
    const { id } = await find(priya, 'Zoya Merchant');
    await (await hero(id)).post('/phone/reply', { channel: 'whatsapp', text: 'One more question' });
    expect((await sql('SELECT COUNT(*) AS n FROM students'))[0].n).toBe(before);
  });
  it('without a profile name, gets a neutral one and a Hindi speaker', async () => {
    const { name } = await stranger('sms');
    expect(name).toMatch(/^Guest \d{3}$/);
    expect((await sql('SELECT language, course, source FROM students WHERE name = ?', name))[0]).toEqual({ language: 'hi', course: 'mca', source: 'sms' });
  });
  it('a robot, a STOP and a flood create nobody', async () => {
    const before = (await sql('SELECT COUNT(*) AS n FROM students'))[0].n;
    const inbound = (from: string, text: string, channel = 'email') =>
      runInDurableObject(stubOf(w.id), async (instance) => {
        const { handleCallback } = await import('../../src/worker/gateway/gateway.ts');
        const { signSimulator } = await import('../../src/worker/gateway/providers.ts');
        const ctx = (instance as any).context;
        const raw = JSON.stringify({ type: 'message', eventId: crypto.randomUUID(), channel, from, text });
        await handleCallback(ctx, 'simulator', 'https://x.test', new Headers({ 'x-signature': signSimulator(ctx, raw) }), raw);
      });
    await inbound('no-reply@shop.example.com', 'Your order has shipped');
    await inbound('+919811122233', 'STOP', 'sms');
    await inbound('VM-OFFERS', 'Win a phone today', 'sms');
    expect((await sql('SELECT COUNT(*) AS n FROM students'))[0].n).toBe(before);
    await sql(`UPDATE enquiries SET consent_version = 0`);
    const { n } = (await sql('SELECT COUNT(*) AS n FROM enquiries'))[0];
    for (let i = n; i < 60; i++) await sql(`INSERT INTO enquiries (id, submission_id, student_id, course, source, consent_version, consent_text, created_at) SELECT 'x' || ?1, 'x' || ?1, student_id, course, source, 0, '', created_at FROM enquiries LIMIT 1`, i);
    await inbound('+919811122244', 'Hello, MBA fees?', 'whatsapp');
    expect((await sql('SELECT COUNT(*) AS n FROM students'))[0].n).toBe(before);
    expect((await manager.get('/audit?action=message.receive')).body.rows[0]).toMatchObject({ decision: 'refused', reason: 'unknown_sender' });
  });
});

describe('correcting details', () => {
  beforeEach(office);
  const details = { language: 'en', course: 'mba', ledBy: 'self' };
  it('names a guest, shows the change on the timeline, and logs which fields changed but not the name', async () => {
    await stranger();
    const { id } = await find(priya, 'Zoya Merchant');
    const { version } = (await record(priya, id)).student;
    expect((await priya.post(`/students/${id}/details`, { ...details, version, name: 'Zoya M. Merchant' })).status).toBe(200);
    const r = await record(priya, id);
    expect(r.student).toMatchObject({ name: 'Zoya M. Merchant', ledBy: 'self', accepted: true });
    expect(r.timeline.at(-1)).toMatchObject({ kind: 'details', data: { changes: [{ field: 'name', from: 'Zoya Merchant', to: 'Zoya M. Merchant' }, { field: 'who enquired' }] } });
    const log = await manager.get('/audit');
    expect(log.text).not.toContain('Merchant');
    expect(log.body.rows.find((x: any) => x.action === 'student.details').detail).toEqual({ fields: ['name', 'who enquired'] });
  });
  it('refuses a phone number as a name, a stale version, and an empty name', async () => {
    const { id } = await find(priya, 'Meera Iyer');
    const { version } = (await record(priya, id)).student;
    const save = (over: object) => priya.post(`/students/${id}/details`, { ...details, version, name: 'Meera Iyer', ...over });
    expect((await save({ name: 'Meera 98765 43210' })).body.error.code).toBe('contact_in_text');
    expect((await save({ version: 999 })).body.error.code).toBe('changed');
    expect((await save({ name: ' ' })).status).toBe(422);
  });
  it('passes a student whose course belongs to the other team, with the history and the messages held', async () => {
    const { id } = await find(priya, 'Meera Iyer');
    const r = await record(priya, id);
    await priya.post(`/students/${id}/messages`, say('', 'whatsapp', { template: 'documents', sendAt: r.now + 3_600_000 }));
    const { version } = (await record(priya, id)).student;
    expect((await priya.post(`/students/${id}/details`, { ...details, version, name: 'Meera Iyer', course: 'bca', pass: true })).status).toBe(200);
    expect((await priya.get(`/students/${id}`)).body.error).toMatchObject({ code: 'moved', message: 'Moved to the After 12th team.' });
    const [s] = await sql('SELECT team_id, owner_id, accepted_at FROM students WHERE id = ?', id);
    expect(s).toMatchObject({ team_id: 'ug', accepted_at: null });
    expect(['dev', 'tara']).toContain(s.owner_id);
    expect((await sql(`SELECT state FROM actions WHERE student_id = ?`, id))[0].state).toBe('held');
    const theirs = await w.office.as().signIn(s.owner_id, w.password);
    expect((await record(theirs, id)).timeline.map((e: any) => e.body)).toContain('Yes, in my BSc. Which one has online exams?');
  });
});

describe('the queue serves itself', () => {
  beforeEach(async () => {
    await office();
    await sql(`UPDATE staff SET capacity = 1 WHERE id IN ('priya','kabir')`);
    await new Phone(w.id).enquire({ name: 'First In', mobile: '9000022221' });
    await new Phone(w.id).enquire({ name: 'Second In', mobile: '9000022222' });
  });
  it('waits when everyone is full, then the longest wait goes first as soon as a place opens', async () => {
    expect((await neha.get('/team')).body.stuck.filter((s: any) => s.name.endsWith(' In')).map((s: any) => s.why)).toEqual(['Every Hindi speaker on shift is full', 'Every Hindi speaker on shift is full']);
    const { n } = (await sql(`SELECT COUNT(*) AS n FROM students WHERE owner_id = 'priya' AND stage <> 'closed'`))[0];
    await sql(`UPDATE staff SET capacity = ? WHERE id = 'priya'`, n);
    const meera = await find(priya, 'Meera Iyer');
    await priya.post(`/students/${meera.id}/close`, { version: (await record(priya, meera.id)).student.version, reason: 'postponed' });
    expect((await open()).map((p: any) => p.name)).toEqual(['First In']);
  });
  it('someone coming back on shift takes from the queue', async () => {
    await neha.post('/people/kabir/shift', { onShift: false });
    await sql(`UPDATE staff SET capacity = 50 WHERE id = 'kabir'`);
    await neha.post('/people/kabir/shift', { onShift: true });
    expect((await open(kabir)).map((p: any) => p.name)).toEqual(['First In', 'Second In']);
  });
  it('never takes a student from the lead who was already offered twice', async () => {
    await sql(`UPDATE staff SET capacity = 50 WHERE id = 'kabir'`);
    await neha.post('/people/kabir/shift', { onShift: true });
    expect((await neha.get('/team')).body.stuck.find((s: any) => s.name === 'Tenzin Dolma')).toMatchObject({ trouble: 'unassigned', why: 'Offered to two people and not accepted in time' });
  });
});

describe('when a counsellor leaves', () => {
  beforeAll(office);
  it('the lead sees every student of theirs, and one who writes again gets somebody new', async () => {
    const theirs = (await sql(`SELECT COUNT(*) AS n FROM students WHERE owner_id = 'kabir' AND stage <> 'closed'`))[0].n;
    const { id } = await find(kabir, 'Imran Ansari');
    const page = await hero(id);
    await kabir.post(`/students/${id}/close`, { version: (await record(kabir, id)).student.version, reason: 'postponed' });
    const rahul = await w.office.as().signIn('rahul', w.password);
    await rahul.post('/people/kabir/stop', { why: 'Left the company' });
    expect((await neha.get('/team')).body.stuck.filter((s: any) => s.trouble === 'left')).toHaveLength(theirs - 1);
    await page.post('/messages', { clientId: crypto.randomUUID(), text: 'I want to continue' });
    expect((await sql('SELECT owner_id FROM students WHERE id = ?', id))[0].owner_id).toBe('priya');
  });
});

describe('controls for reviewers', () => {
  beforeAll(office);
  it('pick up a simulated call, and point at a real student outside the team', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const { body } = await priya.post(`/students/${id}/calls`, { kind: 'phone' });
    expect((await w.office.send('POST', '/api/demo/answer', { callId: body.callId })).status).toBe(200);
    expect((await priya.get(`/calls/${body.callId}`)).body.state).toBe('connected');
    const { outside } = (await w.office.send('GET', '/api/demo/tools')).body;
    expect((await priya.get(`/students/${outside}`)).status).toBe(404);
    expect((await sql('SELECT team_id FROM students WHERE id = ?', outside))[0].team_id).toBe('ug');
  });
  it('refuse a browser that was never approved', async () => {
    const other = await new (w.office.constructor as any)(w.id).register();
    for (const path of ['/api/demo/stranger', '/api/demo/clock', '/api/demo/code']) expect((await other.send('POST', path, { minutes: 5, staffId: 'priya' })).status).toBe(403);
  });
  it('do not exist in an office workspace: not one of them, and no made-up numbers either', async () => {
    const { OPEN_ROUTES } = await import('../../src/worker/routes/open.ts');
    const demo = OPEN_ROUTES.filter((r) => r.path.startsWith('/demo'));
    expect(demo.length).toBeGreaterThan(6);
    expect(demo.every((r) => r.demo)).toBe(true);
    await runInDurableObject(stubOf(w.id), (instance) => (instance as any).context.setMeta('kind', 'office'));
    for (const r of demo) expect([r.path, (await w.office.send(r.method, `/api${r.path}`, {})).status]).toEqual([r.path, 404]);
    const info = await w.office.send('GET', '/api/open/info');
    expect(info.text).not.toContain('password');
    expect((await new Phone(w.id).enquire({ mobile: '5000012345' })).status).toBe(422);
  });
});
