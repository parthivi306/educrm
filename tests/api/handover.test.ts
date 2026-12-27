import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { callRoute } from '../../src/worker/gateway/providers.ts';
import { Phone } from './client.ts';
import { find, hero, kabir, later, manager, neha, office, priya, record, say, settle, sql, w } from './office.ts';

describe('10 · handover', () => {
  beforeAll(office);
  it('old owner loses everything at once, new owner gets the outcome and next step, queued messages wait', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const r = await record(priya, id);
    const { body: queued } = await priya.post(`/students/${id}/messages`, say('', 'whatsapp', { template: 'fee_reminder', sendAt: r.now + 600_000 }));
    const version = (await neha.get(`/students/${id}`)).body.student.version;
    expect((await neha.post(`/students/${id}/reassign`, { to: 'kabir', note: 'Priya is on leave from tomorrow', version })).status).toBe(200);
    expect((await priya.get(`/students/${id}`)).body.error).toMatchObject({ code: 'moved', message: 'Moved to Kabir Mehta.' });
    expect((await priya.post(`/students/${id}/messages`, say('one more thing'))).status).toBe(404);
    expect((await priya.get('/students?q=aarav')).body.students).toEqual([]);
    const theirs = await record(kabir, id);
    expect(theirs.outcome.summary).toContain('weekend classes');
    expect(theirs.step.note).toBe('Finish the Aravali form together');
    await later(15);
    expect((await manager.get(`/actions/${queued.actionId}`)).body).toMatchObject({ state: 'held', contactLookups: 0, providerCalls: 0 });
    expect((await kabir.post(`/students/${id}/messages/${queued.actionId}/release`)).status).toBe(200);
    await settle(async () => (await manager.get(`/actions/${queued.actionId}`)).body.state === 'delivered');
  });
  it('a lead cannot move a student to another team or to someone who is full', async () => {
    const { id } = await find(priya, 'Meera Iyer');
    const { version } = (await neha.get(`/students/${id}`)).body.student;
    expect((await neha.post(`/students/${id}/reassign`, { to: 'dev', note: 'x', version })).status).toBe(422);
    await sql(`UPDATE staff SET capacity = 1 WHERE id = 'sana'`);
    expect((await neha.post(`/students/${id}/reassign`, { to: 'sana', note: 'x', version })).body.error.code).toBe('full');
  });
  it('when somebody leaves, the lead shares out all their students by language and room', async () => {
    const theirs = (await sql(`SELECT id, language FROM students WHERE owner_id = 'sana' AND stage <> 'closed'`)) as Array<{ id: string }>;
    const rahul = await w.office.as().signIn('rahul', w.password);
    expect((await neha.post('/people/sana/share-out')).body.error.code).toBe('active');
    await rahul.post('/people/sana/stop', { why: 'On leave' });
    const { moved, left } = (await neha.post('/people/sana/share-out')).body;
    expect(moved + left).toBe(theirs.length);
    expect(moved).toBeGreaterThan(2);
    const after = await sql(`SELECT s.id, s.owner_id, s.language, p.languages, p.capacity FROM students s JOIN staff p ON p.id = s.owner_id WHERE s.id IN (${theirs.map((s) => `'${s.id}'`).join()}) AND s.owner_id <> 'sana'`);
    expect(after).toHaveLength(moved);
    for (const s of after) expect(JSON.parse(s.languages)).toContain(s.language);
    for (const p of await sql(`SELECT p.capacity, (SELECT COUNT(*) FROM students s WHERE s.owner_id = p.id AND s.stage <> 'closed' AND s.merged_into IS NULL) AS n FROM staff p WHERE p.id IN ('priya','kabir')`)) expect(p.n).toBeLessThanOrEqual(p.capacity);
    expect((await neha.post('/people/sana/reopen')).body).toEqual({ waiting: false });
  });
  it('cover gives temporary access that ends by itself', async () => {
    const { now } = (await neha.get('/team')).body;
    expect((await neha.post('/people/priya/cover', { to: 'kabir', until: now + 60 * 60_000 })).body.covered).toBeGreaterThan(3);
    const { id } = await find(priya, 'Meera Iyer');
    expect((await kabir.get(`/students/${id}`)).status).toBe(200);
    await later(61);
    expect((await kabir.get(`/students/${id}`)).status).toBe(404);
  });
});

describe('11 · scheduling and unknown results', () => {
  beforeEach(office);
  it('an offer expiry and a reminder due together both run once', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const { now } = await record(priya, id);
    await new Phone(w.id).enquire();
    const { body } = await priya.post(`/students/${id}/messages`, say('', 'sms', { template: 'documents', sendAt: now + 5 * 60_000 }));
    await later(6);
    await settle(async () => (await manager.get(`/actions/${body.actionId}`)).body.state === 'delivered');
    expect(await find(kabir, 'Nitin Verma')).toBeTruthy();
    expect((await manager.get(`/actions/${body.actionId}`)).body.providerCalls).toBe(1);
  });
  it('a silent provider means unknown: no resend, no switch, and a late answer settles it', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    await w.office.send('POST', '/api/demo/provider', { next: 'timeout' });
    const { body } = await priya.post(`/students/${id}/messages`, say('Are you free now?', 'whatsapp'));
    await settle(async () => (await manager.get(`/actions/${body.actionId}`)).body.state === 'unknown');
    expect((await manager.get(`/actions/${body.actionId}`)).body).toMatchObject({ providerCalls: 1 });
    await sql(`UPDATE jobs SET due_at = 0 WHERE kind = 'sim_report'`);
    await settle(async () => (await manager.get(`/actions/${body.actionId}`)).body.state === 'delivered');
    expect((await manager.get(`/actions/${body.actionId}`)).body).toMatchObject({ providerCalls: 1, reason: 'Confirmed later by the provider' });
  });
  it('a double click sends one message', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const message = say('Just once');
    const both = await Promise.all([priya.post(`/students/${id}/messages`, message), priya.post(`/students/${id}/messages`, message)]);
    expect(both[0].body.actionId).toBe(both[1].body.actionId);
  });
  it('SMS needs a template, and a cold WhatsApp chat needs one too', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    expect((await priya.post(`/students/${id}/messages`, say('free text', 'sms'))).body.error.code).toBe('template_needed');
    const cold = await find(priya, 'Karan Bedi');
    expect((await priya.post(`/students/${cold.id}/messages`, say('free text', 'whatsapp'))).body.error.code).toBe('template_needed');
  });
  it('turns "kal shaam 5 baje" into a next step only after Priya accepts, and names what gives way', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const r = await record(priya, id);
    expect(r.suggestion).toMatchObject({ kind: 'callback', withWhom: 'father', phrase: 'Kal shaam 5 baje call karna, papa bhi honge' });
    expect(r.step.note).toBe('Finish the Aravali form together');
    const add = (more: object) => priya.post(`/students/${id}/suggestions/${r.suggestion.id}`, { accept: true, ...more });
    // One click must not push out a promise, and neither may an answer about a step that is gone.
    expect((await add({})).body.error.code).toBe('step_planned');
    expect((await add({ replaces: 'ns_another' })).body.error.code).toBe('step_changed');
    expect((await record(priya, id)).step).toEqual(r.step);
    await add({ replaces: r.step.id });
    const after = await record(priya, id);
    expect(after.step).toMatchObject({ kind: 'callback', note: 'With father', due_at: r.suggestion.at });
    // Both stay on the timeline.
    expect(after.timeline.at(-1).data.was).toEqual({ step: r.step.kind, dueAt: r.step.due_at, note: r.step.note });
    // The same holds for a step set by hand from a screen that is out of date.
    const late = await priya.post(`/students/${id}/steps`, { kind: 'message', dueAt: after.now + 3_600_000, replaces: r.step.id });
    expect([late.status, late.body.error.code]).toEqual([409, 'step_changed']);
  });
});

describe('calls', () => {
  beforeAll(office);
  it('a phone call rings on the sample phone and counts only when answered', async () => {
    const { id } = await find(priya, 'Meera Iyer');
    const phone = await hero(id);
    const { body } = await priya.post(`/students/${id}/calls`, { kind: 'phone' });
    expect((await priya.post(`/students/${id}/calls`, { kind: 'phone' })).body.error.code).toBe('on_call');
    expect((await phone.get('/session')).body.phoneCall).toMatchObject({ id: body.callId, state: 'ringing' });
    await phone.post(`/calls/${body.callId}/answer`, { sdp: null });
    await priya.post(`/calls/${body.callId}/end`, {});
    expect((await record(priya, id)).timeline.at(-1).data).toMatchObject({ connected: 1, state: 'completed', transport: 'simulated' });
  });
  it('needs the student’s page to be open for a browser call', async () => {
    const { id } = await find(priya, 'Karan Bedi');
    expect((await priya.post(`/students/${id}/calls`, { kind: 'voice' })).body.error.code).toBe('not_online');
  });
  it('is refused after the student withdraws calls', async () => {
    const { id } = await find(priya, 'Fatima Sheikh');
    await (await hero(id)).post('/permissions', { channel: 'call', allow: false });
    expect((await priya.post(`/students/${id}/calls`, { kind: 'phone' })).body.error.code).toBe('no_permission');
  });
  it('browser calls are off without a relay, with no direct fallback', async () => {
    expect((await priya.post('/calls/ice')).body.error.code).toBe('relay_missing');
    // Direct calls have to be switched on, and an office can never switch them on.
    const env = (more: object) => more as Parameters<typeof callRoute>[0];
    expect(callRoute(env({}), true, false)).toBe('off');
    expect(callRoute(env({ TURN_KEY_ID: 'id' }), true, false)).toBe('off');
    expect(callRoute(env({ DIRECT_CALLS: 'yes' }), true, false)).toBe('direct');
    expect(callRoute(env({ DIRECT_CALLS: 'yes' }), false, false)).toBe('off');
    expect(callRoute(env({ DIRECT_CALLS: 'yes', TURN_KEY_ID: 'id', TURN_KEY_TOKEN: 'token' }), true, false)).toBe('relay');
  });
});
