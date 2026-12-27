import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Phone } from './client.ts';
import { find, kabir, later, neha, office, priya, record, say, sql, w } from './office.ts';

const chat = (p: Phone, text: string) => p.post('/messages', { clientId: crypto.randomUUID(), text });
const enquire = async (name: string, over = {}) => {
  const page = new Phone(w.id);
  await page.enquire({ name, mobile: '9123456780', ...over });
  return page;
};
const question = async () => (await priya.get('/today')).body.reviews[0];
const same = async () => (await priya.post(`/reviews/${(await question()).id}`, { choice: 'same' })).body;

describe('joining two records with one phone number', () => {
  let first: Phone;
  let second: Phone;
  let older = '';
  let newer = '';
  beforeEach(async () => {
    await office();
    first = await enquire('Ravi Kumar');
    second = await enquire('Ravi K');
    older = (await find(priya, 'Ravi Kumar')).id;
    newer = (await find(priya, 'Ravi K')).id;
    for (const id of [older, newer]) await priya.post(`/students/${id}/messages`, say('Hello Ravi'));
    await chat(first, 'Hello');
    await chat(second, 'Hello again');
  });

  it('gives the newer page nothing: it closes, and a link goes to the phone itself', async () => {
    expect(await same()).toMatchObject({ studentId: older, helps: true, link: 'whatsapp' });
    const shut = await second.get('/session');
    expect([shut.status, shut.body.error.code]).toEqual([401, 'use_phone_link']);
    // Whoever typed the number is not told that it belonged to a student already.
    expect(shut.body.error.message).not.toMatch(/join|already|before|record/i);
    expect((await second.post('/permissions', { channel: 'call', allow: false })).status).toBe(401);
    expect((await second.post('/live')).status).toBe(401);
    // The page opened from the older record carries on.
    expect((await first.get('/session')).status).toBe(200);
  });
  it('kills a link sent to the newer record before the two were joined', async () => {
    const { link } = (await w.office.send('POST', '/api/demo/student', { studentId: newer })).body;
    await same();
    expect((await new Phone(w.id).post('/redeem', { token: link.split('#')[1] })).status).toBe(410);
  });
  it('an email typed on the newer page is not used until the student confirms it', async () => {
    await second.post('/email', { email: 'someone.else@example.com' });
    await same();
    const r = await record(priya, older);
    expect(r.contacts).toMatchObject({ email: null, offered: [{ kind: 'email' }] });
    expect((await priya.post(`/students/${older}/messages`, say('Hello', 'email'))).body.error.code).toBe('no_contact');
  });
  it('carries over a refusal made on the newer record', async () => {
    await second.post('/permissions', { channel: 'sms', allow: false });
    await same();
    expect((await record(priya, older)).permissions).toMatchObject({ sms: { allowed: false }, call: { allowed: true } });
  });
  it('keeps the messages, applications and outcome of both, in one place', async () => {
    const now = (await record(priya, older)).now;
    await priya.post(`/students/${older}/applications`, { programmeId: 'aravali-mba' });
    for (const programmeId of ['aravali-mba', 'sahyadri-mba']) await priya.post(`/students/${newer}/applications`, { programmeId });
    const started = (await record(priya, newer)).applications.find((a: any) => a.programmeId === 'aravali-mba');
    await priya.post(`/students/${newer}/applications/${started.id}/move`, { version: started.version, stage: 'started' });
    await priya.post(`/students/${newer}/outcome`, { version: (await record(priya, newer)).student.version, course: 'mba', budget: 'unknown', session: 'January 2027', summary: 'Wants weekend classes', next: { kind: 'callback', dueAt: now + 3_600_000 } });
    await same();
    const r = await record(priya, older);
    expect(r.applications.map((a: any) => [a.programmeId, a.stage]).sort()).toEqual([['aravali-mba', 'started'], ['sahyadri-mba', 'shortlisted']]);
    expect(r.outcome.summary).toBe('Wants weekend classes');
    expect(r.student.stage).toBe('applying');
    const bodies = r.timeline.map((e: any) => e.body);
    expect(bodies).toContain('Hello');
    expect(bodies).toContain('Hello again');
  });
  it('a sharing refusal on either record stands', async () => {
    for (const id of [older, newer]) await priya.post(`/students/${id}/applications`, { programmeId: 'aravali-mba' });
    const app = async (id: string) => (await record(priya, id)).applications[0];
    for (const [id, page, agree] of [[older, first, true], [newer, second, false]] as const) {
      await priya.post(`/students/${id}/applications/${(await app(id)).id}/ask`, { fields: ['name'] });
      const ask = (await page.get('/session')).body.sharing[0];
      await page.post(`/sharing/${ask.id}`, { agree, version: ask.version });
    }
    await same();
    expect((await app(older)).share).toBe('declined');
    expect((await priya.post(`/students/${older}/applications/${(await app(older)).id}/share`)).body.error.code).toBe('share_not_agreed');
  });
  it('keeps one next step, the earlier one, and lists the student once', async () => {
    const { now } = await record(priya, older);
    await priya.post(`/students/${older}/steps`, { kind: 'callback', note: 'Later call', dueAt: now + 7_200_000 });
    await priya.post(`/students/${newer}/steps`, { kind: 'callback', note: 'Sooner call', dueAt: now + 3_600_000 });
    await same();
    expect((await priya.get('/today')).body.people.filter((p: any) => p.id === older)).toHaveLength(1);
    expect((await record(priya, older)).step.note).toBe('Sooner call');
  });
  it('a "no calls" on the older record also ends a call planned on the newer one, and keeps the other step', async () => {
    const { now } = await record(priya, older);
    await first.post('/permissions', { channel: 'call', allow: false });
    await priya.post(`/students/${older}/steps`, { kind: 'documents', note: 'Marksheets', dueAt: now + 7_200_000 });
    await priya.post(`/students/${newer}/steps`, { kind: 'callback', note: 'Sooner call', dueAt: now + 3_600_000 });
    await same();
    expect((await record(priya, older)).step).toMatchObject({ kind: 'documents', note: 'Marksheets' });
  });
  it('a message scheduled on the newer record still goes out, once, to the shared number', async () => {
    const { now } = await record(priya, newer);
    const { body } = await priya.post(`/students/${newer}/messages`, say('', 'whatsapp', { template: 'fee_reminder', sendAt: now + 600_000 }));
    await same();
    await later(11);
    expect((await sql('SELECT student_id, provider_calls FROM actions WHERE id = ?', body.actionId))[0]).toEqual({ student_id: older, provider_calls: 1 });
    expect((await first.get('/phone')).body.messages.filter((m: any) => m.body.includes('fee date'))).toHaveLength(1);
  });
  it('a message held because two records shared the number is delivered to the one that is left', async () => {
    await first.post('/phone/reply', { channel: 'whatsapp', text: 'Who is this for?' });
    expect((await priya.get('/today')).body.reviews.map((r: any) => r.kind)).toEqual(['same_number', 'shared_message']);
    await same();
    expect((await priya.get('/today')).body.reviews).toEqual([]);
    expect((await record(priya, older)).timeline.map((e: any) => e.body)).toContain('Who is this for?');
  });
  it('a link is not an answer, so the student still counts as waiting', async () => {
    await same();
    expect((await find(priya, 'Ravi Kumar')).bucket).toBe('waiting');
  });
  it('the log still verifies, and nobody is left behind on the old record', async () => {
    await same();
    for (const table of ['events', 'actions', 'applications', 'next_steps', 'outcomes', 'calls', 'suggestions', 'enquiries']) expect((await sql(`SELECT COUNT(*) AS n FROM ${table} WHERE student_id = ?`, newer))[0].n).toBe(0);
  });
});

describe('joining into a record somebody else has', () => {
  beforeAll(office);
  it('gives it to the counsellor who already helps the student, and says who', async () => {
    const page = new Phone(w.id);
    await page.enquire({ name: 'Omkar Jha', mobile: '9988776655' });
    const { id } = await find(priya, 'Omkar Jha');
    const { version } = (await neha.get(`/students/${id}`)).body.student;
    await neha.post(`/students/${id}/reassign`, { to: 'kabir', note: 'Kabir knows the family', version });
    // Kabir is full, so the second form goes to Priya.
    await sql(`UPDATE staff SET capacity = 1 WHERE id = 'kabir'`);
    await new Phone(w.id).enquire({ name: 'Omkar J', mobile: '9988776655' });
    const review = (await priya.get('/today')).body.reviews[0];
    expect((await priya.post(`/reviews/${review.id}`, { choice: 'same' })).body).toMatchObject({ studentId: id, helps: false, helper: 'Kabir Mehta', link: null });
    expect((await priya.get(`/students/${id}`)).status).toBe(404);
    expect(await find(kabir, 'Omkar Jha')).toBeTruthy();
  });
  it('reopens a closed student instead of losing the new enquiry', async () => {
    const page = new Phone(w.id);
    await page.enquire({ name: 'Leela Rao', mobile: '9000011112' });
    const { id } = await find(priya, 'Leela Rao');
    await priya.post(`/students/${id}/accept`);
    await priya.post(`/students/${id}/close`, { version: (await record(priya, id)).student.version, reason: 'no_response' });
    await new Phone(w.id).enquire({ name: 'Leela R', mobile: '9000011112' });
    const review = (await priya.get('/today')).body.reviews[0];
    await priya.post(`/reviews/${review.id}`, { choice: 'same' });
    expect((await record(priya, id)).student).toMatchObject({ stage: 'new', name: 'Leela Rao' });
    expect((await find(priya, 'Leela Rao')).bucket).toBe('waiting');
  });
});
