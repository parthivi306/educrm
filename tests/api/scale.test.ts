import { runInDurableObject } from 'cloudflare:test';
import { beforeAll, expect, it } from 'vitest';
import type { Ctx } from '../../src/worker/context.ts';
import { stubOf, type Browser } from './client.ts';
import { find, kabir, manager, neha, office, priya, say, w } from './office.ts';

/**
 * One busy year: 24,000 students, of whom 440 are still being helped, 40 of them by Priya.
 * What a screen costs must depend on the work that is open, not on how many years are behind it.
 */
const STUDENTS = 24_000;
const OPEN = 440;
beforeAll(async () => {
  await office();
  await runInDurableObject(stubOf(w.id), (_i, state) => {
    const { sql } = state.storage;
    const now = Date.now();
    const numbers = `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${STUDENTS - 1})`;
    const id = `printf('st_y%06d', i)`;
    const owner = `CASE WHEN i < 40 THEN 'priya' WHEN i % 2 = 0 THEN 'kabir' ELSE 'sana' END`;
    const past = `CASE WHEN i % 3 = 0 THEN 'priya' WHEN i % 3 = 1 THEN 'kabir' ELSE 'sana' END`;
    const at = `${now} - i * 1300000`; // The oldest enquired a year ago.
    state.storage.transactionSync(() => {
      sql.exec(`${numbers} INSERT INTO students (id, name, language, course, stage, reached, close_reason, owner_id, team_id, accepted_at, source, created_at, first_reply_at, last_event_at)
        SELECT ${id}, 'Student ' || i, 'hi', 'mba', IIF(i < ${OPEN}, 'contacted', 'closed'), 1, IIF(i < ${OPEN}, NULL, 'fees'), IIF(i < ${OPEN}, ${owner}, ${past}), 'pg', ${at}, 'website', ${at}, ${at} + 600000, ${at} + 900000 FROM n`);
      for (let e = 0; e < 6; e++) sql.exec(`${numbers} INSERT INTO events (student_id, at, kind, channel, direction, actor_kind, actor_id, body) SELECT ${id}, ${at} + ${e} * 60000, '${e === 4 ? 'step' : 'message'}', 'chat', '${e % 2 ? 'out' : 'in'}', '${e % 2 ? 'staff' : 'guest'}', '${e % 2 ? 'priya' : 'student'}', 'Fees kitni hai?' FROM n`);
      sql.exec(`${numbers} INSERT INTO next_steps (id, student_id, owner_id, kind, due_at, state, created_by, created_at) SELECT 'ns_y' || i, ${id}, 'priya', 'callback', ${now} + (i % 9 - 2) * 86400000, IIF(i < ${OPEN}, 'open', 'done'), 'priya', ${at} FROM n`);
      sql.exec(`${numbers} INSERT INTO actions (id, student_id, staff_id, channel, body, state, due_at, created_at, settled_at) SELECT 'ac_y' || i, ${id}, 'priya', 'whatsapp', 'Namaste', IIF(i % 400 = 0, 'blocked', 'read'), ${at}, ${at}, ${at} FROM n`);
      sql.exec(`${numbers} INSERT INTO reviews (id, kind, student_id, team_id, state, created_at) SELECT 'rv_y' || i, 'same_number', ${id}, 'pg', 'separate', ${at} FROM n WHERE i % 20 = 0`);
      // The log is chained, so its rows are only ever added behind the last one.
      sql.exec(`${numbers} INSERT INTO audit (seq, at, actor_kind, actor_id, action, target, decision, detail, chain) SELECT (SELECT MAX(seq) FROM audit) + i + 1, ${at}, 'staff', 'priya', 'student.view', ${id}, 'allowed', '{}', 'x' FROM n ORDER BY i`);
    });
  });
}, 60_000);

const reads = () => runInDurableObject(stubOf(w.id), (instance) => (instance as unknown as { context: Ctx }).context.db.rowsRead);
async function cost(work: () => Promise<{ status: number }>): Promise<{ rows: number; ms: number }> {
  const before = await reads();
  const started = performance.now();
  expect((await work()).status).toBe(200);
  return { ms: performance.now() - started, rows: (await reads()) - before };
}

it('a year of finished work costs nothing to carry', async () => {
  const mine = await find(priya, 'Student 7');
  const get = (who: Browser, path: string) => () => who.get(path);
  // The most rows each may read. Priya has 40 open students, Kabir 200, the team 440.
  const lines: Array<[string, () => Promise<{ status: number }>, number]> = [
    ['Counsellor: Today', get(priya, '/today'), 500],
    ['Counsellor: open a student', get(priya, `/students/${mine.id}`), 90],
    ['Counsellor: send a message', () => priya.post(`/students/${mine.id}/messages`, say('Namaste')), 60],
    ['Counsellor: search every year by name', get(priya, '/students?q=student%2077'), 9_000],
    ['Lead: Team', get(neha, '/team'), 1_500],
    ['Counsellor with 200 students: Today', get(kabir, '/today'), 2_000],
    ['Manager: Business, last 7 days', get(manager, '/business?days=7'), 2_500],
    ['Manager: activity log', get(manager, '/audit'), 250],
    ['Manager: alerts', get(manager, '/alerts'), 60],
    ['Manager: a rare log search', get(manager, '/audit?action=student.export'), 21_000],
  ];
  const over = [];
  for (const [name, work, budget] of lines) {
    const { rows, ms: first } = await cost(work);
    // Rows never vary. The clock does, on a computer busy with other tests, so a slow answer is timed twice more.
    const ms = first > 1_000 ? Math.min((await cost(work)).ms, (await cost(work)).ms) : first;
    if (rows > budget || ms > 1_000) over.push(`${name}: ${rows} rows read of ${budget} allowed, ${ms.toFixed(0)} ms`);
  }
  expect(over).toEqual([]);
});
