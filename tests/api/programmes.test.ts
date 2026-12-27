import { beforeAll, describe, expect, it } from 'vitest';
import { find, hero, manager, neha, office, priya, record, sql } from './office.ts';

/** The list of universities, fees and approvals that counsellors compare and send. */
beforeAll(office);

const all = async () => (await neha.get('/programmes/all')).body;
const one = async (id: string) => (await all()).programmes.find((p: any) => p.id === id);
const form = async (id: string, change: object = {}) => {
  const { universityId, course, title, session, fee, instalments, exam, version } = await one(id);
  return { universityId, course, title, session, fee, instalments, exam, version, ...change };
};
const NEW = { universityId: null, university: 'Malabar Online University', city: 'Kochi', course: 'mba', title: 'Online MBA', session: 'July 2027', fee: 88_000, instalments: 4, exam: 'Online, proctored' };
const offered = async () => (await priya.get('/programmes?course=mba')).body.programmes;
const lines = async (id: string) => (await record(priya, id)).timeline.filter((e: any) => e.kind === 'programme').map((e: any) => e.data);

describe('the programme list', () => {
  it('a lead adds a programme, and counsellors are told that nobody has checked it yet', async () => {
    const out = await neha.post('/programmes', NEW);
    expect(out.status).toBe(200);
    expect((await offered()).find((p: any) => p.id === out.body.id)).toMatchObject({ university: 'Malabar Online University', city: 'Kochi', fee: 88_000, fee_basis: 'Full programme, 4 instalments', recognition: 'not_checked', checked_at: null });
  });
  it('the same programme for the same session is not added twice, whatever the capitals', async () => {
    const again = await neha.post('/programmes', { ...NEW, university: 'malabar online university', title: 'ONLINE MBA' });
    expect([again.status, again.body.error.code]).toEqual([409, 'exists']);
    expect((await all()).universities.filter((u: any) => /malabar/i.test(u.name))).toHaveLength(1);
  });
  it('says which box is wrong', async () => {
    for (const [change, field] of [[{ fee: 0 }, 'fee'], [{ fee: 99_00_00_000 }, 'fee'], [{ title: ' ' }, 'title'], [{ university: '' }, 'university'], [{ city: '' }, 'city'], [{ course: 'unsure' }, 'course']] as const) {
      const out = await neha.post('/programmes', { ...NEW, university: 'Konkan University', session: 'July 2028', ...change });
      expect([out.status, out.body.error.field ?? out.body.error.code]).toEqual([422, field]);
    }
  });
  it('counsellors read the list but cannot change it', async () => {
    expect((await priya.post('/programmes', NEW)).body.error.code).toBe('not_allowed');
    expect((await priya.get('/programmes/all')).body.error.code).toBe('not_allowed');
  });
  it('a check has a date and a name, and an edit without a check keeps both', async () => {
    const before = await one('vindhya-mba');
    expect((await neha.post('/programmes/vindhya-mba', await form('vindhya-mba', { exam: 'At a centre in 14 cities' }))).status).toBe(200);
    expect(await one('vindhya-mba')).toMatchObject({ exam: 'At a centre in 14 cities', checkedAt: before.checkedAt, checkedBy: 'Neha Kapoor' });
    expect((await manager.post('/programmes/vindhya-mba', await form('vindhya-mba', { approval: 'listed' }))).status).toBe(200);
    const after = await one('vindhya-mba');
    expect(after).toMatchObject({ recognition: 'listed', checkedBy: 'Arjun Rao', source: 'UGC-DEB list' });
    expect(after.checkedAt).toBeGreaterThan(before.checkedAt);
  });
  it('two people changing the same programme do not overwrite each other', async () => {
    const mine = await form('kaveri-ma', { fee: 35_000 });
    expect((await neha.post('/programmes/kaveri-ma', mine)).status).toBe(200);
    const late = await manager.post('/programmes/kaveri-ma', { ...mine, fee: 36_000 });
    expect([late.status, late.body.error.code]).toEqual([409, 'changed']);
    expect((await one('kaveri-ma')).fee).toBe(35_000);
  });
  it('a university can be renamed, but not to the name of another', async () => {
    expect((await neha.post('/universities/kaveri', { name: 'Kaveri Online University', city: 'Mysuru' })).status).toBe(200);
    expect((await neha.post('/universities/kaveri', { name: 'aravali online university', city: 'Jaipur' })).status).toBe(409);
  });
});

describe('a change reaches the students it matters to', () => {
  it('a new fee is written on the timeline of every open student applying there, and nobody else', async () => {
    const aarav = await find(priya, 'Aarav Sharma');
    const meera = await find(priya, 'Meera Iyer');
    const { applying } = await one('aravali-mba');
    const out = await neha.post('/programmes/aravali-mba', await form('aravali-mba', { fee: 1_05_000 }));
    expect(out.body.told).toBe(applying);
    expect(await lines(aarav.id)).toEqual([expect.objectContaining({ university: 'Aravali Online University', fee: [98_000, 1_05_000] })]);
    expect(await lines(meera.id)).toEqual([]);
  });
  it('what a student was sent earlier stays as it was sent', async () => {
    const aarav = await find(priya, 'Aarav Sharma');
    await priya.post(`/students/${aarav.id}/programmes`, { clientId: crypto.randomUUID(), programmes: ['sahyadri-mba'] });
    await neha.post('/programmes/sahyadri-mba', await form('sahyadri-mba', { fee: 1_40_000 }));
    const card = (await record(priya, aarav.id)).timeline.filter((e: any) => e.kind === 'card').at(-1);
    expect(card.data.programmes[0].fee).toBe(1_32_000);
  });
  it('a lost approval closes the programme, and the student cannot pick it from an old message', async () => {
    const aarav = await find(priya, 'Aarav Sharma');
    const phone = await hero(aarav.id);
    await priya.post(`/students/${aarav.id}/programmes`, { clientId: crypto.randomUUID(), programmes: ['vindhya-mba'] });
    const out = await neha.post('/programmes/vindhya-mba', await form('vindhya-mba', { approval: 'not_listed' }));
    expect(out.status).toBe(200);
    expect((await offered()).some((p: any) => p.id === 'vindhya-mba')).toBe(false);
    expect((await phone.post('/programmes/vindhya-mba/pick')).status).toBe(404);
    expect((await priya.post(`/students/${aarav.id}/applications`, { programmeId: 'vindhya-mba' })).status).toBe(422);
    const reopen = await neha.post('/programmes/vindhya-mba/open', { open: true });
    expect(reopen.body.error.code).toBe('not_listed');
  });
  it('closing keeps the applications that already have it', async () => {
    const aarav = await find(priya, 'Aarav Sharma');
    expect((await neha.post('/programmes/sahyadri-mba/open', { open: false })).status).toBe(200);
    expect((await offered()).some((p: any) => p.id === 'sahyadri-mba')).toBe(false);
    expect((await record(priya, aarav.id)).applications.map((a: any) => a.university)).toContain('Sahyadri Digital University');
    expect((await neha.post('/programmes/sahyadri-mba/open', { open: true })).status).toBe(200);
    expect((await offered()).some((p: any) => p.id === 'sahyadri-mba')).toBe(true);
  });
  it('every change is in the log with the old and the new fee', async () => {
    const rows = await sql<{ detail: string }>(`SELECT detail FROM audit WHERE action = 'programme.change' AND target = 'aravali-mba'`);
    expect(JSON.parse(rows[0]!.detail)).toMatchObject({ fields: ['fee'], fee: [98_000, 1_05_000] });
  });
});
