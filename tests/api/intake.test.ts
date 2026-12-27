import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Phone } from './client.ts';
import { find, hero, kabir, later, neha, office, priya, record, say, sql, w } from './office.ts';

describe('05 · one enquiry, one record, no wrong merges', () => {
  beforeAll(office);
  it('a repeated submission creates one enquiry', async () => {
    const submissionId = crypto.randomUUID();
    const phone = new Phone(w.id);
    await phone.enquire({ submissionId });
    await phone.enquire({ submissionId });
    expect((await sql('SELECT COUNT(*) AS n FROM enquiries WHERE submission_id = ?', submissionId))[0].n).toBe(1);
  });
  it('two people on one number stay separate, and the visitor is told nothing', async () => {
    const [a, b] = [new Phone(w.id), new Phone(w.id)];
    const first = await a.enquire({ name: 'Ravi Kumar', mobile: '9123456780' });
    await a.post('/messages', { clientId: crypto.randomUUID(), text: 'My private question' });
    const second = await b.enquire({ name: 'Seema Kumar', mobile: '+91 91234 56780' });
    expect(Object.keys(second.body)).toEqual(Object.keys(first.body));
    expect((await b.get('/session')).text).not.toContain('private question');
    const both = (await priya.get('/today')).body.people.filter((p: any) => p.name.endsWith('Kumar'));
    expect(both).toHaveLength(2);
    expect((await priya.get('/today')).body.reviews).toMatchObject([{ kind: 'same_number', name: 'Seema Kumar', otherName: 'Ravi Kumar' }]);
  });
  it('joining two records keeps an earlier withdrawal', async () => {
    const ravi = await find(priya, 'Ravi Kumar');
    const phone = await hero(ravi.id);
    await phone.post('/permissions', { channel: 'whatsapp', allow: false });
    const { id } = (await priya.get('/today')).body.reviews[0];
    const out = await priya.post(`/reviews/${id}`, { choice: 'same' });
    expect(out.body).toMatchObject({ studentId: ravi.id, helps: true, link: 'sms' });
    expect((await record(priya, ravi.id)).permissions.whatsapp.allowed).toBe(false);
    expect(await find(priya, 'Seema Kumar')).toBeUndefined();
  });
  it('refuses to answer the same question twice', async () => {
    const { id } = (await sql(`SELECT id FROM reviews LIMIT 1`))[0];
    expect((await priya.post(`/reviews/${id}`, { choice: 'same' })).body.error.code).toBe('already_done');
  });
  it('a returning student in the same private session is not duplicated', async () => {
    const phone = new Phone(w.id);
    await phone.enquire({ name: 'Omkar Jha', mobile: '9988776655' });
    await phone.enquire({ name: 'Omkar Jha', mobile: '9988776655', course: 'mca' });
    expect((await sql(`SELECT COUNT(*) AS n FROM students WHERE name = 'Omkar Jha'`))[0].n).toBe(1);
  });
  it.each([
    ['no consent', { consent: false }],
    ['a short number', { mobile: '12345' }],
    ['no adult or guardian answer', { ledBy: null }],
    ['a made-up course', { course: 'phd' }],
  ])('refuses %s', async (_n, over) => expect((await new Phone(w.id).enquire(over)).status).toBe(422));
  it('gives a form-filling bot a normal answer and stores nothing', async () => {
    const out = await new Phone(w.id).enquire({ name: 'Bot Name', website: 'http://spam.test' });
    expect(out.status).toBe(200);
    expect(await sql(`SELECT id FROM students WHERE name = 'Bot Name'`)).toEqual([]);
  });
  it('the person who enquired sees their own enquiry in their chat', async () => {
    const phone = new Phone(w.id);
    await phone.enquire({ name: 'Lata Nair', mobile: '9012345678', course: 'mca' });
    const { messages } = (await phone.get('/session')).body;
    expect(messages.filter((e: any) => e.kind === 'enquiry')).toHaveLength(1);
  });
  it('a desk tablet leaves nobody signed in', async () => {
    const tablet = new Phone(w.id);
    const out = await tablet.enquire({ name: 'Walk Inn', mobile: '9000011111', source: 'walk_in', kiosk: true });
    expect(out.body.gid).toBeNull();
    expect((await tablet.get('/session')).status).toBe(401);
  });
});

describe('06 · fair, explained allocation', () => {
  beforeEach(office);
  it('gives a Hindi enquiry to a Hindi speaker with room, and says why', async () => {
    await new Phone(w.id).enquire();
    const s = await find(priya, 'Nitin Verma');
    expect(s.bucket).toBe('offer');
    const { offer } = await record(priya, s.id);
    expect(offer.summary).toBe('Hindi · 6 of 12 places in use · most room');
    // And why not the others.
    expect(offer.considered.map((c: any) => [c.id, c.verdict])).toEqual([['kabir', 'busier'], ['priya', 'chosen'], ['sana', 'language']]);
  });
  it('never fills a place twice when enquiries arrive together', async () => {
    await sql(`UPDATE staff SET capacity = 7 WHERE id = 'priya'`);
    await sql(`UPDATE staff SET capacity = 7 WHERE id = 'kabir'`);
    await Promise.all(Array.from({ length: 5 }, (_, i) => new Phone(w.id, `198.51.100.${20 + i}`).enquire({ name: `Queue Person${i}`, mobile: `90000000${10 + i}` })));
    const load = await sql(`SELECT owner_id, COUNT(*) AS n FROM students WHERE owner_id IN ('priya','kabir') AND stage <> 'closed' GROUP BY owner_id`);
    for (const l of load) expect(l.n).toBeLessThanOrEqual(7);
    const waiting = (await neha.get('/team')).body.stuck.filter((s: any) => s.trouble === 'unassigned' && s.name.startsWith('Queue'));
    expect(waiting).toHaveLength(3);
    expect(waiting[0].why).toBe('Every Hindi speaker on shift is full');
  });
  it('offers on after five working minutes, and a late accept cannot take the student back', async () => {
    await new Phone(w.id).enquire();
    const s = await find(priya, 'Nitin Verma');
    await later(6);
    expect(await find(kabir, 'Nitin Verma')).toBeTruthy();
    const late = await priya.post(`/students/${s.id}/accept`);
    expect(late.status).toBe(404);
    await later(6);
    expect((await neha.get('/team')).body.stuck.find((x: any) => x.id === s.id)).toMatchObject({ trouble: 'unassigned', why: 'Offered to two people and not accepted in time' });
  });
  it('a reply counts as accepting', async () => {
    const phone = new Phone(w.id);
    await phone.enquire();
    const s = await find(priya, 'Nitin Verma');
    await priya.post(`/students/${s.id}/messages`, say('Namaste Nitin'));
    await later(20);
    expect((await record(priya, s.id)).student.accepted).toBe(true);
    expect((await phone.get('/session')).body.messages.at(-1).body).toBe('Namaste Nitin');
  });
});
