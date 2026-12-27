import { SELF, runInDurableObject } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/worker/context.ts';
import { Phone, STAFF, stubOf } from './client.ts';
import { find, hero, kabir, later, manager, neha, office, priya, record, say, sql, w } from './office.ts';

/** A student deletes everything about them, from their own page. */
const erase = (page: Phone) => page.post('/erase', { sure: true });
const enquire = async (name: string, mobile: string, over = {}) => {
  const page = new Phone(w.id);
  await page.enquire({ name, mobile, ...over });
  return { page, id: (await find(priya, name))?.id as string };
};
/** Every value in every table, as one text. */
const everything = () =>
  runInDurableObject(stubOf(w.id), (_i, { storage: { sql: db } }) =>
    db.exec<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\'`).toArray()
      .map((t) => `${t.name}: ${JSON.stringify(db.exec(`SELECT * FROM ${t.name}`).toArray())}`).join('\n'));
/** Which of these are still somewhere, with the words around them. */
const left = async (...traces: Array<string | RegExp>) => {
  const text = await everything();
  return traces.flatMap((t) => { const at = typeof t === 'string' ? text.indexOf(t) : text.search(t); return at < 0 ? [] : [`${t}: …${text.slice(Math.max(0, at - 60), at + 60)}…`]; });
};
const fingerprint = (value: string) => runInDurableObject(stubOf(w.id), (i) => (i as unknown as { context: Ctx }).context.keys.fingerprint(value));

const current = async (id: string) => (await sql<{ version: number }>('SELECT version FROM students WHERE id = ?', id))[0]!.version;
/** Something Priya does to the record as it is now. */
const change = async (id: string, what: string, body: object) => expect((await priya.post(`/students/${id}/${what}`, { version: await current(id), ...body })).status, what).toBe(200);

beforeEach(office);

describe('a student who deletes their details', () => {
  it('leaves nothing in any table that names them or quotes what was said', async () => {
    const { page, id } = await enquire('Zubeida Quraishi', '91234 56701', { university: 'Wants Quokka University', campaign: 'autumn-quiz' });
    await priya.post(`/students/${id}/messages`, say('Saffron kites are flying'));
    await page.post('/messages', { clientId: crypto.randomUUID(), text: 'Kal shaam 5 baje call karna, walnut tree ke paas' });
    await page.post('/email', { email: 'zubeida.q@example.com' });
    await page.post('/phone/reply', { channel: 'whatsapp', text: 'Is this the counsellor? Parrot sent me' });
    expect((await priya.post(`/students/${id}/messages`, say('Violet lanterns tonight', 'whatsapp'))).status).toBe(200);
    const { version, now } = { ...(await record(priya, id)).student, now: (await record(priya, id)).now };
    expect((await priya.post(`/students/${id}/notes`, { body: 'Her uncle runs a pickle factory' })).status).toBe(200);
    expect((await priya.post(`/students/${id}/outcome`, { version, course: 'mba', budget: 'unknown', session: 'January 2027', summary: 'Likes evening marmalade', next: { kind: 'callback', dueAt: now + 3_600_000, note: 'Ask about the zeppelin' } })).status).toBe(200);
    await priya.post(`/students/${id}/visits`, { body: 'Came in with a cactus' });
    await priya.post(`/students/${id}/steps`, { kind: 'documents', dueAt: now + 7_200_000, note: 'Bring the trombone' });
    await change(id, 'details', { name: 'Zubeida Habanero', language: 'hi', course: 'mba', ledBy: 'guardian' });
    await change(id, 'close', { reason: 'no_response' });
    expect((await priya.post(`/students/${id}/reopen`, { why: 'Zubeida rang about umbrellas' })).status).toBe(200);
    expect((await neha.post(`/students/${id}/reassign`, { to: 'kabir', note: 'Prefers glockenspiel talk', version: (await current(id)) })).status).toBe(200);
    expect((await neha.post(`/students/${id}/reassign`, { to: 'priya', note: 'Back again', version: (await current(id)) })).status).toBe(200);
    const app = (await priya.post(`/students/${id}/applications`, { programmeId: 'aravali-mba' })).body.id;
    await priya.post(`/students/${id}/applications/${app}/ask`, { fields: ['name', 'mobile'] });
    await page.post(`/sharing/${app}`, { agree: true, version: (await page.get('/session')).body.sharing[0].version });
    expect((await priya.post(`/students/${id}/applications/${app}/share`)).status).toBe(200);
    await page.post('/messages', { clientId: crypto.randomUUID(), text: 'My other number is 9123456702' });

    const traces = [/Zubeida/i, /Quraishi/i, /Quokka/, /autumn-quiz/, /Saffron/, /walnut/, /Parrot/, /Violet/, /pickle/, /marmalade/, /zeppelin/, /cactus/, /trombone/, /Habanero/, /umbrellas/, /glockenspiel/, await fingerprint('+919123456701'), await fingerprint('+919123456702'), await fingerprint('zubeida.q@example.com')];
    // All of it is there first, or the check below would prove nothing.
    const before = await left(...traces);
    expect(traces.filter((t) => !before.some((found) => found.startsWith(`${t}: `)))).toEqual([]);

    expect((await erase(page)).body).toEqual({ ok: true });
    expect(await left(...traces, /zubeida\.q/i, '91234567')).toEqual([]);
    // One empty entry and the log still say that something happened.
    expect(await sql('SELECT kind, body, data FROM events WHERE student_id = ?', id)).toEqual([{ kind: 'erased', body: null, data: '{}' }]);
    // On a slow computer the provider's last report about an earlier message can still arrive after it. That names nobody.
    expect((await sql(`SELECT action FROM audit WHERE target = ? AND seq >= (SELECT MAX(seq) FROM audit WHERE action = 'student.erase') AND action <> 'message.status'`, id))).toEqual([{ action: 'student.erase' }]);
    expect((await manager.post('/audit/verify')).body).toMatchObject({ ok: true });
  });

  it('works for a long history on all seven channels, and stops what was still to be sent', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const page = await hero(id);
    const said = (await sql<{ body: string }>('SELECT body FROM events WHERE student_id = ? AND LENGTH(body) > 15', id)).map((e) => e.body);
    expect(said.length).toBeGreaterThan(8);
    const at = (await record(priya, id)).now + 30 * 60_000;
    const { actionId } = (await priya.post(`/students/${id}/messages`, say('Your form is ready to check', 'whatsapp', { sendAt: at }))).body;
    await erase(page);
    await later(120);
    expect(await sql('SELECT state, reason, body, contact_ref, lookups, provider_calls FROM actions WHERE id = ?', actionId)).toEqual([{ state: 'cancelled', reason: 'Details deleted', body: '', contact_ref: null, lookups: 0, provider_calls: 0 }]);
    expect(await left(...said.map((text) => JSON.stringify(text).slice(1, -1)), 'Aarav', 'Your form is ready')).toEqual([]);
  });

  it('closes every page, link and record at once, and says why', async () => {
    const { page, id } = await enquire('Nandini Rao', '9123456703');
    const other = await hero(id);
    const { link } = (await w.office.send('POST', '/api/demo/student', { studentId: id })).body;
    const alerts = (await manager.get('/alerts')).body.alerts.length;
    await erase(page);
    for (const p of [page, other]) expect((await p.get('/session')).status).toBe(401);
    expect((await new Phone(w.id).post('/redeem', { token: link.split('#')[1] })).status).toBe(410);
    // Whoever had the record open, or presses Send a second later, learns why it is gone. That is no incident.
    const answers = [await priya.get(`/students/${id}`), await priya.post(`/students/${id}/messages`, say('Hello')), await kabir.get(`/students/${id}`)];
    expect(answers.map((a) => [a.status, a.body.error.code])).toEqual([[410, 'erased'], [410, 'erased'], [410, 'erased']]);
    expect((await manager.get('/alerts')).body.alerts.length).toBe(alerts);
    expect(await find(priya, 'Nandini Rao')).toBeUndefined();
    expect((await priya.get('/students?q=nandini')).body.students).toEqual([]);
  });

  it('leaves the reviewer somebody else to try the break-in checks on', async () => {
    const tools = async () => (await w.office.send('GET', '/api/demo/tools')).body;
    const aarav = await find(priya, 'Aarav Sharma');
    expect(await tools()).toMatchObject({ hero: aarav.id, mine: aarav.id });
    await erase(await hero(aarav.id));
    const { hero: gone, mine } = await tools();
    expect(gone).toBeNull();
    const other = await record(priya, mine);
    const asked = other.applications.find((a: { share: string }) => a.share !== 'agreed');
    expect((await priya.post(`/students/${mine}/applications/${asked.id}/share`)).body.error.code).toBe('share_not_agreed');
    expect((await priya.post(`/students/${mine}/messages`, say('Call me on 98765 43210'))).body.error.code).toBe('contact_in_text');
  });

  it('ends a call that is running', async () => {
    const { page, id } = await enquire('Omkar Joshi', '9123456704');
    const { callId } = (await priya.post(`/students/${id}/calls`, { kind: 'phone' })).body;
    expect(callId).toBeTruthy();
    await erase(page);
    expect((await priya.get(`/calls/${callId}`)).body.state).toBe('ended');
  });

  it('takes a joined record along, name and all', async () => {
    const first = await enquire('Jaspreet Walia', '9123456705');
    const second = await enquire('Jassi Singh', '9123456705');
    await second.page.post('/messages', { clientId: crypto.randomUUID(), text: 'I met you at the walrus fair' });
    await priya.post(`/students/${second.id}/messages`, say('The porcupine desk is open'));
    const question = (await priya.get('/today')).body.reviews[0];
    await priya.post(`/reviews/${question.id}`, { choice: 'same' });
    expect(await left('Jaspreet', 'walrus', 'porcupine')).toHaveLength(3);
    // A link that was on its way when the two were joined.
    const { link } = (await w.office.send('POST', '/api/demo/student', { studentId: first.id })).body;
    await sql('UPDATE invitations SET student_id = ? WHERE used_at IS NULL', second.id);
    await erase(first.page);
    expect(await left('Jaspreet', 'Walia', 'Jassi Singh', 'walrus', 'porcupine')).toEqual([]);
    expect((await new Phone(w.id).post('/redeem', { token: link.split('#')[1] })).body.error.code).toBe('link_used');
  });

  it('leaves the relative on the same phone alone, and says that a message is gone', async () => {
    const son = await enquire('Zaheer Sheikh', '9123456706');
    const mother = await enquire('Farida Sheikh', '9123456706', { ledBy: 'guardian' });
    await priya.post(`/reviews/${(await priya.get('/today')).body.reviews[0].id}`, { choice: 'different' });
    await mother.page.post('/phone/reply', { channel: 'whatsapp', text: 'Fees kitni hai, tangerine?' });
    expect((await priya.get('/today')).body.reviews[0]).toMatchObject({ kind: 'shared_message' });
    await erase(son.page);
    expect((await priya.get('/today')).body.reviews).toEqual([]);
    const hers = await record(priya, mother.id);
    expect(hers.student.name).toBe('Farida Sheikh');
    expect(hers.timeline.at(-1).body).toMatch(/message from the shared number/i);
    expect(await left('Zaheer', 'tangerine')).toEqual([]);
  });

  it('can come back later as somebody new', async () => {
    const { page } = await enquire('Lakshmi Menon', '9123456707');
    await erase(page);
    const again = await enquire('Lakshmi Menon', '9123456707');
    expect((await priya.get('/today')).body.reviews).toEqual([]);
    expect((await record(priya, again.id)).timeline.map((e: { kind: string }) => e.kind)).not.toContain('erased');
  });

  it('never lets a timeline number be used twice', async () => {
    const { page } = await enquire('Tarun Gill', '9123456708');
    const newest = async () => (await sql<{ n: number }>('SELECT MAX(id) AS n FROM events'))[0]!.n;
    const before = await newest();
    await erase(page);
    expect(await newest()).toBeGreaterThan(before);
  });

  it('is not brought back when the office website sends the same enquiry again', async () => {
    const rahul = await w.office.as().signIn('rahul', w.password);
    const { key } = (await rahul.post('/forms', { label: 'Contact page', consent: 'I agree that a counsellor may call me about my enquiry.', channels: ['call'] })).body;
    const lead = { id: 'poornima.pillai@example.com', name: 'Poornima Pillai', mobile: '9123456709', course: 'mba', language: 'en', consent: true };
    const send = async () => (await SELF.fetch(`${STAFF}/api/hooks/leads/${w.id}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'cf-connecting-ip': '192.0.2.44' }, body: JSON.stringify(lead) })).json() as Promise<{ saved: string; link?: string }>;
    const { link } = await send();
    await erase(await new Phone(w.id).open(link!));
    expect(await send()).toEqual({ ok: true, saved: 'already' });
    expect(await left(/poornima/i)).toEqual([]);
  });

  it('asks twice, and only their own page can ask', async () => {
    const { page, id } = await enquire('Usha Nair', '9123456710');
    expect((await page.post('/erase')).status).toBe(422);
    expect((await new Phone(w.id).post('/erase', { sure: true })).status).toBe(401);
    expect((await record(priya, id)).student.name).toBe('Usha Nair');
  });
});
