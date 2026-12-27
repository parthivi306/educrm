import { beforeAll, describe, expect, it } from 'vitest';
import { DAY } from '../../src/shared/time.ts';
import { Phone } from './client.ts';
import { find, kabir, later, manager, neha, office, priya, sql, w } from './office.ts';

/** From enquiry to enrolment: who sees which column, and who got each new student. */
beforeAll(office);
const open = `stage <> 'closed' AND merged_into IS NULL`;
const cards = (body: any): any[] => body.stages.flatMap((s: any) => s.students);

describe('the pipeline', () => {
  it('shows a counsellor their own students and a lead the whole team, each in the right column', async () => {
    const own = (await priya.get('/pipeline')).body;
    const team = (await neha.get('/pipeline')).body;
    expect(own.stages.map((s: any) => s.stage)).toEqual(['new', 'contacted', 'counselled', 'applying', 'enrolled']);
    const expected = async (where: string) => Object.fromEntries((await sql(`SELECT id, stage FROM students WHERE ${open} AND ${where}`)).map((s) => [s.id, s.stage]));
    const shown = (body: any) => Object.fromEntries(body.stages.flatMap((s: any) => s.students.map((c: any) => [c.id, s.stage])));
    expect(shown(own)).toEqual(await expected(`owner_id = 'priya'`));
    expect(shown(team)).toEqual(await expected(`team_id = 'pg'`));
    expect(cards(team).length).toBeGreaterThan(cards(own).length);
  });
  it('puts whoever waits for a reply first, then whatever is due soonest', async () => {
    for (const { students } of (await neha.get('/pipeline')).body.stages) {
      const waits = students.map((s: any) => s.waitingSince ?? Infinity);
      expect(waits).toEqual([...waits].sort((a, b) => (a === b ? 0 : a - b)));
      const due = students.filter((s: any) => s.waitingSince === null).map((s: any) => s.due ?? Infinity);
      expect(due).toEqual([...due].sort((a, b) => (a === b ? 0 : a - b)));
    }
  });
  it('holds no contact detail, not even a masked one, and what it showed is in the log', async () => {
    const { text, body } = await neha.get('/pipeline');
    expect(text).not.toMatch(/\+91|•|@/);
    const [entry] = await sql(`SELECT detail FROM audit WHERE action = 'student.list' AND actor_id = 'neha' AND detail LIKE '%"where":"pipeline"%' ORDER BY seq LIMIT 1`);
    expect(new Set(JSON.parse(entry.detail).students)).toEqual(new Set(cards(body).map((c) => c.id)));
  });
  it('a long column says how many there are and shows the first thirty', async () => {
    await sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 40) INSERT INTO students (id, name, course, language, stage, source, team_id, owner_id, created_at, last_event_at) SELECT 'st_many' || i, 'Many ' || i, 'mba', 'hi', 'enrolled', 'website', 'pg', 'kabir', ?, ? FROM n`, Date.now(), Date.now());
    const enrolled = (await kabir.get('/pipeline')).body.stages.at(-1);
    expect([enrolled.count, enrolled.students.length]).toEqual([40, 30]);
    await sql(`DELETE FROM students WHERE id LIKE 'st_many%'`);
  });
});

describe('new enquiries', () => {
  const list = async () => (await neha.get('/enquiries')).body.enquiries as any[];
  const newest = async () => (await list())[0];
  it('lists the last seven days of the team, with who got each one and why', async () => {
    const all = await list();
    const { now } = (await neha.get('/enquiries')).body;
    expect(all.length).toBe((await sql(`SELECT COUNT(*) AS n FROM students WHERE team_id = 'pg' AND merged_into IS NULL AND created_at > ?`, now - 7 * DAY))[0].n);
    expect(all.filter((e) => e.state === 'accepted').every((e) => e.owner && e.why)).toBe(true);
    expect(all.find((e) => e.name === 'Tenzin Dolma')).toMatchObject({ state: 'nobody', owner: null, tries: 2 });
  });
  it('follows a new one from the offer to the first reply', async () => {
    await new Phone(w.id).enquire({ name: 'Ritu Malhotra' });
    const offered = await newest();
    expect(offered).toMatchObject({ name: 'Ritu Malhotra', state: 'offered', tries: 0, accepted: null, reply: null });
    expect(offered.why).toMatch(/most room/);
    expect(offered.until).toBeGreaterThan(0);
    const counsellor = offered.owner === 'Priya Nair' ? priya : kabir;
    expect((await counsellor.post(`/students/${offered.id}/accept`)).status).toBe(200);
    expect(await newest()).toMatchObject({ state: 'accepted', until: null });
    await counsellor.post(`/students/${offered.id}/messages`, { clientId: crypto.randomUUID(), channel: 'chat', body: 'Namaste Ritu' });
    expect((await newest()).reply).not.toBeNull();
  });
  it('says when somebody let the offer run out', async () => {
    await new Phone(w.id).enquire({ name: 'Farhan Akhtar', mobile: '98111 22334' });
    const first = (await newest()).owner;
    await later(6);
    const next = await newest();
    expect(next).toMatchObject({ name: 'Farhan Akhtar', tries: 1 });
    expect(next.owner).not.toBe(first);
  });
  it('is for the lead only: a manager sees figures, never names', async () => {
    expect((await manager.get('/enquiries')).body.error.code).toBe('not_allowed');
    expect((await priya.get('/enquiries')).body.error.code).toBe('not_allowed');
    expect(await find(priya, 'Aarav Sharma')).toBeTruthy();
  });
});
