import { beforeAll, describe, expect, it } from 'vitest';
import { find, hero, later, manager, office, priya, record, say, sql } from './office.ts';

describe('08 · sharing with one university at a time', () => {
  beforeAll(office);
  it('blocks both, then only the one that was not agreed', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const [a, b] = (await record(priya, id)).applications;
    const share = (app: any) => priya.post(`/students/${id}/applications/${app.id}/share`);
    expect((await share(a)).body.error.code).toBe('share_not_agreed');
    await priya.post(`/students/${id}/applications/${a.id}/ask`, { fields: ['name', 'mobile', 'programme'] });
    const phone = await hero(id);
    const [ask] = (await phone.get('/session')).body.sharing;
    expect(ask).toMatchObject({ university: a.university, fields: ['name', 'mobile', 'programme'], state: 'pending' });
    await phone.post(`/sharing/${ask.id}`, { agree: true, version: ask.version });
    expect((await share(a)).body.fields).toEqual(['name', 'mobile', 'programme']);
    expect((await share(a)).body.error.code).toBe('already_done');
    expect((await share(b)).body.error.code).toBe('share_not_agreed');
    // The student can still apply to B directly.
    expect((await priya.post(`/students/${id}/applications/${b.id}/move`, { version: b.version, stage: 'started' })).status).toBe(200);
  });
  it('a changed field list needs a new answer', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const [a] = (await record(priya, id)).applications;
    await priya.post(`/students/${id}/applications/${a.id}/ask`, { fields: ['name', 'email'] });
    expect((await priya.post(`/students/${id}/applications/${a.id}/share`)).body.error.code).toBe('share_not_agreed');
  });
  it('the counsellor cannot answer for the student', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const [a] = (await record(priya, id)).applications;
    expect((await priya.send('POST', `/api/student/sharing/${a.id}`, { agree: true, version: a.version })).status).toBe(404);
  });
  it('leaves the student enrolled when classes start, and steps back if the last application is dropped', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const move = async (i: number, stage: string, extra = {}) => {
      const app = (await record(priya, id)).applications[i];
      return priya.post(`/students/${id}/applications/${app.id}/move`, { version: app.version, stage, evidence: 'university_confirmed', ...extra });
    };
    expect((await priya.post(`/students/${id}/applications/${(await record(priya, id)).applications[0].id}/move`, { version: 999, stage: 'enrolled', evidence: 'student_said' })).status).toBe(409);
    await move(0, 'enrolled');
    await move(0, 'classes');
    expect((await record(priya, id)).student.stage).toBe('enrolled');
    await move(0, 'dropped', { reason: 'Chose another city' });
    await move(1, 'dropped', { reason: 'Chose another city' });
    expect((await record(priya, id)).student.stage).toBe('counselled');
  });
});

describe('08 · the student picks from the programmes that were sent', () => {
  beforeAll(office);
  const sent = (id: string, programmes: string[]) => priya.post(`/students/${id}/programmes`, { clientId: crypto.randomUUID(), programmes });
  it('one tap adds it once and asks the counsellor to follow up', async () => {
    const { id } = await find(priya, 'Ishita Roy');
    const [first, second, third] = (await priya.get('/programmes?course=mba')).body.programmes;
    await sent(id, [first.id]);
    const phone = await hero(id);
    // Sent before this private page was opened, so this page knows nothing about it.
    expect((await phone.post(`/programmes/${first.id}/pick`)).status).toBe(404);
    await sent(id, [second.id]);
    expect((await record(priya, id)).student.waitingSince).toBeNull();
    expect((await phone.post(`/programmes/${third.id}/pick`)).status).toBe(404);
    await Promise.all([1, 2, 3].map(() => phone.post(`/programmes/${second.id}/pick`)));
    const now = await record(priya, id);
    expect(now.applications.filter((a: any) => a.programmeId === second.id)).toMatchObject([{ stage: 'shortlisted', picked: true, share: 'not_asked' }]);
    expect(now.timeline.filter((e: any) => e.kind === 'application' && e.direction === 'in')).toHaveLength(1);
    expect(await find(priya, 'Ishita Roy')).toMatchObject({ bucket: 'waiting', last: { kind: 'application', text: `Chose ${second.university}` } });
    expect((await phone.get('/session')).body.messages.at(-1)).toMatchObject({ kind: 'application', mine: true, data: { programmeId: second.id } });
  });
  it('picking one that was dropped brings it back', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const [a] = (await record(priya, id)).applications;
    await priya.post(`/students/${id}/applications/${a.id}/move`, { version: a.version, stage: 'dropped', reason: 'Fee was too high' });
    const phone = await hero(id);
    await sent(id, [a.programmeId]);
    await phone.post(`/programmes/${a.programmeId}/pick`);
    expect((await record(priya, id)).applications[0]).toMatchObject({ id: a.id, stage: 'shortlisted', picked: true, dropReason: null });
  });
});

describe('09 · withdrawal stops a scheduled message', () => {
  beforeAll(office);
  it('zero contact lookups, zero provider calls, one log row, no other channel', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    const { now } = await record(priya, id);
    const { body } = await priya.post(`/students/${id}/messages`, say('', 'whatsapp', { template: 'fee_reminder', sendAt: now + 60 * 60_000 }));
    const phone = await hero(id);
    await phone.post('/permissions', { channel: 'whatsapp', allow: false });
    await later(61);
    const e = (await manager.get(`/actions/${body.actionId}`)).body;
    expect(e).toMatchObject({ state: 'blocked', reason: 'Permission withdrawn', contactLookups: 0, providerCalls: 0 });
    expect(e.log.filter((l: any) => l.action === 'message.dispatch')).toMatchObject([{ decision: 'refused', reason: 'permission_withdrawn' }]);
    expect((await phone.get('/phone')).body.messages.filter((m: any) => m.body.includes('fee date'))).toEqual([]);
    expect((await sql(`SELECT COUNT(*) AS n FROM actions WHERE student_id = ? AND created_at >= ?`, id, now))[0].n).toBe(1);
    // Choosing email is a new, separate decision.
    expect((await priya.post(`/students/${id}/messages`, say('', 'email', { template: 'fee_reminder' }))).status).toBe(200);
  });
  it('refuses to schedule on a channel that is already withdrawn', async () => {
    const { id } = await find(priya, 'Aarav Sharma');
    expect((await priya.post(`/students/${id}/messages`, say('', 'whatsapp', { template: 'fee_reminder' }))).body.error.code).toBe('no_permission');
  });
  it('the word STOP on WhatsApp withdraws WhatsApp', async () => {
    const m = await find(priya, 'Meera Iyer');
    await (await hero(m.id)).post('/phone/reply', { channel: 'whatsapp', text: 'STOP' });
    expect((await record(priya, m.id)).permissions).toMatchObject({ whatsapp: { allowed: false }, sms: { allowed: true } });
  });
});
