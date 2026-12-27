import { SELF } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { Phone, STAFF, type Browser } from './client.ts';
import { kabir, manager, office, priya, record, sql, w } from './office.ts';

/** The office's own website passes enquiries on. Its key can add one, and that is all it can do. */
const SENTENCE = 'I agree that a counsellor may call me or send me a WhatsApp message about my enquiry.';
let rahul: Browser;
let key = '';
let formId = '';

const send = async (lead: object, more: { key?: string | null; workspace?: string; ip?: string } = {}) => {
  const headers = new Headers({ 'content-type': 'application/json', 'cf-connecting-ip': more.ip ?? '192.0.2.44' });
  if (more.key !== null) headers.set('authorization', `Bearer ${more.key ?? key}`);
  const out = await SELF.fetch(`${STAFF}/api/hooks/leads/${more.workspace ?? w.id}`, { method: 'POST', headers, body: JSON.stringify(lead) });
  const text = await out.text();
  return { status: out.status, text, body: JSON.parse(text) };
};
const lead = (over: object = {}) => ({ id: crypto.randomUUID(), name: 'Ritu Saxena', mobile: `98${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, course: 'Online MBA', language: 'Hindi', consent: true, ...over });
const count = async () => (await sql<{ n: number }>('SELECT COUNT(*) AS n FROM students'))[0]!.n;
const byName = async (name: string) => (await sql('SELECT * FROM students WHERE name = ? ORDER BY created_at DESC, id LIMIT 1', name))[0];
const eventsOf = (id: string) => sql('SELECT kind, channel, body, data FROM events WHERE student_id = ? ORDER BY id', id);

beforeAll(async () => {
  await office();
  rahul = await w.office.as().signIn('rahul', w.password);
});

describe('connecting a form', () => {
  it('is for IT, and needs the sentence and what it allows', async () => {
    const form = { label: 'Contact page', consent: SENTENCE, channels: ['call', 'whatsapp'] };
    expect((await manager.post('/forms', form)).body.error.code).toBe('not_allowed');
    expect((await rahul.post('/forms', { ...form, consent: 'I agree.' })).status).toBe(422);
    expect((await rahul.post('/forms', { ...form, channels: [] })).body.error.code).toBe('channels');
    const out = await rahul.post('/forms', form);
    ({ id: formId, key } = out.body);
    expect(key).toMatch(/^wf_[0-9a-z]{16}\.[\w-]{43}$/);
  });
  it('shows the key once and stores it nowhere', async () => {
    const secret = key.split('.')[1]!;
    const stored = JSON.stringify([await sql('SELECT * FROM forms'), await sql('SELECT * FROM audit')]);
    expect(stored).toContain('form.connect');
    expect(stored).not.toContain(secret);
    expect((await rahul.get('/access')).text).not.toContain(secret);
  });
});

describe('an enquiry from the website', () => {
  it('joins the same queue: offered to a counsellor, on the timeline, with a masked number', async () => {
    const out = await send(lead({ name: 'Farah Khan', mobile: '+91 98111 22333', source: 'google_ads', campaign: 'diwali' }));
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ ok: true, saved: 'new', linkMinutes: 30 });
    const student = await byName('Farah Khan');
    expect(student).toMatchObject({ course: 'mba', language: 'hi', source: 'google_ads', team_id: 'pg' });
    const owner = student.owner_id === 'priya' ? priya : kabir;
    expect((await owner.get('/today')).body.people.find((p: any) => p.id === student.id).bucket).toBe('offer');
    const seen = await record(owner, student.id);
    expect(seen.contacts.phone).toBe('+91 ••••• ••333');
    expect(seen.timeline[0]).toMatchObject({ kind: 'enquiry', data: { source: 'google_ads' } });
  });
  it('keeps the website’s own sentence, and allows only the channels it names', async () => {
    const student = await byName('Farah Khan');
    expect(await sql('SELECT channel, state, source FROM permissions WHERE student_id = ? ORDER BY channel', student.id)).toEqual([
      { channel: 'call', state: 'granted', source: 'website_form' }, { channel: 'whatsapp', state: 'granted', source: 'website_form' },
    ]);
    const owner = student.owner_id === 'priya' ? priya : kabir;
    expect((await record(owner, student.id)).agreed.text).toBe(SENTENCE);
    await owner.post(`/students/${student.id}/accept`);
    const sms = await owner.post(`/students/${student.id}/messages`, { clientId: crypto.randomUUID(), channel: 'sms', body: 'Hello' });
    expect(sms.status).toBe(422);
  });
  it('is saved once, however often the website sends it', async () => {
    const same = lead({ id: 4711, name: 'Once Only' });
    expect((await send(same)).body.saved).toBe('new');
    const before = await count();
    expect((await send(same)).body).toEqual({ ok: true, saved: 'already' });
    expect((await send({ ...same, id: '4711' })).body.saved).toBe('already');
    expect(await count()).toBe(before);
  });
  it('without a tick, a name, a number or an id, nothing is saved, and the answer says what is missing', async () => {
    const before = await count();
    const wrong = async (over: object) => { const { status, body } = await send(lead(over)); return [status, body.error.field ?? body.error.code]; };
    expect(await wrong({ consent: false })).toEqual([422, 'consent']);
    expect(await wrong({ consent: undefined })).toEqual([422, 'consent']);
    expect(await wrong({ name: undefined })).toEqual([422, 'name']);
    expect(await wrong({ name: '98765 43210' })).toEqual([422, 'name']);
    expect(await wrong({ mobile: '12345 67890' })).toEqual([422, 'mobile']);
    expect(await wrong({ id: undefined })).toEqual([422, 'id']);
    expect(await count()).toBe(before);
  });
  it('a known number gets its own record and a question for the counsellor, and the website learns nothing', async () => {
    const twin = await send(lead({ name: 'Farah K', mobile: 9811122333 }));
    const student = await byName('Farah K');
    expect(await sql(`SELECT kind, state FROM reviews WHERE student_id = ?`, student.id)).toEqual([{ kind: 'same_number', state: 'open' }]);
    expect(Object.keys(twin.body)).toEqual(['ok', 'saved', 'link', 'linkMinutes']);
  });
  it('a message is read like any other: numbers hidden, and a time to call suggested', async () => {
    await send(lead({ name: 'Gita Rawat', message: 'Kal subah 11 baje call karna, mera doosra number 91234 56789 hai' }));
    const student = await byName('Gita Rawat');
    const said = (await eventsOf(student.id)).find((e: any) => e.kind === 'message');
    expect(said.body).toBe('Kal subah 11 baje call karna, mera doosra number [phone number hidden] hai');
    expect(await sql(`SELECT state FROM suggestions WHERE student_id = ?`, student.id)).toEqual([{ state: 'open' }]);
    expect(student.stage).toBe('new');
  });
  it('a course we don’t know stays readable, and a parent is noted', async () => {
    await send(lead({ name: 'Harsh Vora', course: 'Diploma in film making', guardian: true, language: undefined }));
    const student = await byName('Harsh Vora');
    expect(student).toMatchObject({ course: 'unsure', led_by: 'guardian', language: 'en' });
    expect(JSON.parse((await eventsOf(student.id))[0].data)).toMatchObject({ asked: 'Diploma in film making' });
  });
  it('the link opens that one private page, once', async () => {
    const { link } = (await send(lead({ name: 'Ila Nair' }))).body;
    expect(link).toMatch(new RegExp(`^https://student.test/i/${w.id}#`));
    const phone = await new Phone(w.id).open(link);
    // The visitor's own enquiry is there, as if our own form had been used.
    expect((await phone.get('/session')).body.messages).toMatchObject([{ kind: 'enquiry' }]);
    expect((await (await new Phone(w.id).open(link)).get('/session')).status).toBe(401);
  });
});

describe('somebody types another person’s number into the website', () => {
  it('and after a counsellor joins the two records, the link leads nowhere', async () => {
    const aarav = (await priya.get('/today')).body.people.find((p: any) => p.name === 'Aarav Sharma').id;
    const { link } = (await send(lead({ name: 'Arav S', mobile: '55000 07919' }))).body;
    const review = (await priya.get('/today')).body.reviews.find((r: any) => JSON.stringify(r).includes(aarav));
    expect((await priya.post(`/reviews/${review.id}`, { choice: 'same' })).status).toBe(200);
    const stranger = await new Phone(w.id).open(link);
    expect((await stranger.get('/session')).status).toBe(401);
  });
});

describe('a key that is wrong', () => {
  it('saves nothing, whether it is missing, guessed, cut short or from another office', async () => {
    const before = await count();
    const guess = `${formId}.${'A'.repeat(43)}`;
    for (const k of [null, '', 'x', guess, key.slice(0, -1), key.replace('wf_', 'wx_')]) expect([k, (await send(lead(), { key: k })).status]).toEqual([k, 401]);
    expect((await send(lead(), { workspace: 'a'.repeat(w.id.length) })).status).toBe(404);
    expect(await count()).toBe(before);
    expect(await sql(`SELECT COUNT(*) > 0 AS y FROM audit WHERE action = 'enquiry.receive' AND decision = 'refused' AND reason = 'wrong_key'`)).toEqual([{ y: 1 }]);
  });
  it('is slowed down after twenty tries from one network', async () => {
    const answers: number[] = [];
    for (let i = 0; i < 22; i++) answers.push((await send(lead(), { key: 'x', ip: '198.18.7.9' })).status);
    expect([answers.slice(0, 20).every((s) => s === 401), answers.at(-1)]).toEqual([true, 429]);
  });
  it('opens nothing else', async () => {
    const out = await SELF.fetch(`${STAFF}/api/staff/today`, { headers: { 'x-workspace': w.id, authorization: `Bearer ${key}`, 'cf-connecting-ip': '203.0.113.10' } });
    expect(out.status).toBe(401);
  });
  it('stops at once when IT switches the form off', async () => {
    const listed = (await rahul.get('/access')).body.forms;
    expect(listed).toMatchObject([{ label: 'Contact page', closedAt: null, channels: ['call', 'whatsapp'] }]);
    expect(listed[0].received).toBeGreaterThan(5);
    expect((await manager.post(`/forms/${formId}/close`)).body.error.code).toBe('not_allowed');
    expect((await rahul.post(`/forms/${formId}/close`)).status).toBe(200);
    expect((await send(lead())).status).toBe(401);
    expect((await rahul.post(`/forms/${formId}/close`)).status).toBe(409);
  });
  it('and no form can flood the queue', async () => {
    const { key: fresh } = (await rahul.post('/forms', { label: 'Landing page', consent: SENTENCE, channels: ['call'] })).body;
    const same = lead();
    let last = 200;
    for (let i = 0; i < 201; i++) last = (await send(same, { key: fresh })).status;
    expect(last).toBe(429);
  });
});
