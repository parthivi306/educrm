import { beforeAll, describe, expect, it } from 'vitest';
import { Phone } from './client.ts';
import { find, hero, manager, office, priya, record, say, settle, sql, w } from './office.ts';

describe('pipeline moves on evidence', () => {
  beforeAll(office);
  it('an enquiry alone is not contact, a real reply is', async () => {
    const phone = new Phone(w.id);
    await phone.enquire();
    const { id } = await find(priya, 'Nitin Verma');
    await phone.post('/messages', { clientId: crypto.randomUUID(), text: 'Hello?' });
    expect((await record(priya, id)).student.stage).toBe('new');
    await priya.post(`/students/${id}/messages`, say('Hi Nitin'));
    await phone.post('/messages', { clientId: crypto.randomUUID(), text: 'I want an MBA' });
    expect((await record(priya, id)).student.stage).toBe('contacted');
  });
  it('an outcome needs contact and a next step, and stale edits are refused', async () => {
    const { id } = await find(priya, 'Nitin Verma');
    const r = await record(priya, id);
    const outcome = { version: r.student.version, course: 'mba', budget: 'unknown', session: 'January 2027', summary: 'Wants weekend classes', next: { kind: 'callback', dueAt: r.now + 3_600_000 } };
    expect((await priya.post(`/students/${id}/outcome`, { ...outcome, next: undefined })).status).toBe(422);
    expect((await priya.post(`/students/${id}/outcome`, { ...outcome, version: 1 })).body.error.code).toBe('changed');
    expect((await priya.post(`/students/${id}/outcome`, outcome)).status).toBe(200);
    expect((await record(priya, id)).student.stage).toBe('counselled');
  });
  it('closing stops scheduled messages, and writing again reopens without restoring permission', async () => {
    const { id } = await find(priya, 'Nitin Verma');
    const { now, student } = await record(priya, id);
    await priya.post(`/students/${id}/messages`, say('', 'whatsapp', { template: 'fee_reminder', sendAt: now + 7_200_000 }));
    const phone = await hero(id);
    await phone.post('/permissions', { channel: 'sms', allow: false });
    expect((await priya.post(`/students/${id}/close`, { version: (await record(priya, id)).student.version, reason: 'postponed' })).status).toBe(200);
    expect(student.stage).toBe('counselled');
    expect((await sql('SELECT state FROM actions WHERE student_id = ? AND channel = ?', id, 'whatsapp'))[0].state).toBe('cancelled');
    await phone.post('/messages', { clientId: crypto.randomUUID(), text: 'Main wapas aa gaya' });
    const again = await record(priya, id);
    expect(again.student.stage).toBe('counselled');
    expect(again.permissions.sms.allowed).toBe(false);
  });
});

describe('07 · one history', () => {
  beforeAll(office);
  it('replies from WhatsApp, SMS and email land on the same timeline, once each', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const phone = await hero(id);
    for (const channel of ['whatsapp', 'sms', 'email']) expect((await phone.post('/phone/reply', { channel, text: `Reply by ${channel}` })).status).toBe(200);
    const bodies = (await record(priya, id)).timeline.map((e: any) => e.body);
    for (const channel of ['whatsapp', 'sms', 'email']) expect(bodies.filter((b: string) => b === `Reply by ${channel}`)).toHaveLength(1);
  });
  it('a provider that repeats its callback changes nothing', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    await w.office.send('POST', '/api/demo/provider', { next: 'repeat' });
    const { body } = await priya.post(`/students/${id}/messages`, say('Fee list attached', 'whatsapp'));
    await settle(async () => (await manager.get(`/actions/${body.actionId}`)).body.state === 'delivered');
    const e = (await manager.get(`/actions/${body.actionId}`)).body;
    expect(e).toMatchObject({ contactLookups: 1, providerCalls: 1 });
    expect(e.log.filter((l: any) => l.action === 'message.status')).toHaveLength(1);
  });
  it('an unsigned or altered callback is refused', async () => {
    const out = await priya.send('POST', `/api/hooks/simulator/${w.id}`, { type: 'status', eventId: 'x', ref: 'y', state: 'delivered' }, { headers: { 'x-signature': 'forged' } });
    expect(out.status).toBe(403);
  });
  it('a student message sent twice by a flaky phone appears once', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const phone = await hero(id);
    const message = { clientId: crypto.randomUUID(), text: 'Only once please' };
    await Promise.all([phone.post('/messages', message), phone.post('/messages', message)]);
    expect((await record(priya, id)).timeline.filter((e: any) => e.body === 'Only once please')).toHaveLength(1);
  });
  it('hides a number the student types, and uses it only after they confirm', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const phone = await hero(id);
    await phone.post('/messages', { clientId: crypto.randomUUID(), text: 'New number 98111 22334' });
    const r = await priya.get(`/students/${id}`);
    expect(r.text).not.toContain('98111 22334');
    expect(r.body.timeline.at(-1).body).toBe('New number [phone number hidden]');
    expect(r.body.contacts.offered).toHaveLength(1);
    const offered = (await phone.get('/session')).body.contacts.find((c: any) => c.status === 'offered');
    await phone.post(`/contacts/${offered.ref}`, { use: true });
    expect((await record(priya, id)).contacts.phone).toBe('+91 ••••• ••334');
  });
});
