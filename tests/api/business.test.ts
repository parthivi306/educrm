import { beforeAll, describe, expect, it } from 'vitest';
import { find, manager, office, priya, record, sql } from './office.ts';

describe('the figures a manager acts on', () => {
  beforeAll(office);
  const funnel = async () => (await manager.get('/business?days=30')).body.funnel as Array<{ stage: string; count: number; left: number }>;

  it('counts as lost only people who really left, not those still being helped', async () => {
    const closed = await sql(`SELECT reached, COUNT(*) AS n FROM students WHERE stage = 'closed' AND close_reason <> 'classes_started' GROUP BY reached`);
    const view = await funnel();
    for (const [i, f] of view.entries()) expect(f.left).toBe(closed.find((c) => c.reached === i)?.n ?? 0);
    expect(view.at(-1)!.left).toBe(0);
  });
  it('closing a student is counted at the stage they had reached', async () => {
    const before = await funnel();
    const ishita = await find(priya, 'Ishita Roy');
    const { student } = await record(priya, ishita.id);
    expect((await priya.post(`/students/${ishita.id}/close`, { version: student.version, reason: 'postponed' })).status).toBe(200);
    const after = await funnel();
    expect(after[1]).toEqual({ ...before[1], left: before[1]!.left + 1 });
    expect(after.filter((_, i) => i !== 1)).toEqual(before.filter((_, i) => i !== 1));
  });
});
