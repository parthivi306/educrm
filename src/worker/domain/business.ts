import { STAGES } from '../../shared/domain.ts';
import { DAY, workingTimeBetween } from '../../shared/time.ts';
import type { Ctx } from '../context.ts';
import { STOPPED } from '../schema.ts';
import { restAfter } from './record.ts';
import { OPEN } from './students.ts';

/** Counts only. The manager sees where students are lost, not a list of who they are. */
export function businessView(ctx: Ctx, days: number) {
  const now = ctx.now();
  const before = ctx.db.rowsRead;
  const since = now - days * DAY;
  const rows = ctx.db.all<{ source: string; reached: number; stage: string; close_reason: string | null; created_at: number; first_reply_at: number | null; waiting_since: number | null; owner_id: string | null; team_id: string }>(
    'SELECT source, reached, stage, close_reason, created_at, first_reply_at, waiting_since, owner_id, team_id FROM students WHERE merged_into IS NULL AND created_at >= ?', since);
  const blank = () => STAGES.map(() => 0);
  const total = blank();
  const left = blank();
  const bySource = new Map<string, number[]>();
  const closes = new Map<string, number>();
  const replies: number[] = [];
  for (const r of rows) {
    const line = bySource.get(r.source) ?? blank();
    for (let i = 0; i <= r.reached; i++) {
      total[i]!++;
      line[i]!++;
    }
    bySource.set(r.source, line);
    if (r.stage === 'closed' && r.close_reason !== 'classes_started') left[r.reached]!++;
    if (r.close_reason) closes.set(r.close_reason, (closes.get(r.close_reason) ?? 0) + 1);
    if (r.first_reply_at) replies.push(workingTimeBetween(r.created_at, r.first_reply_at));
  }
  replies.sort((a, b) => a - b);
  const count = (sql: string, ...args: Array<string | number>) => ctx.db.one<{ n: number }>(sql, ...args)!.n;
  return {
    now, days, since, rest: restAfter(ctx.db.rowsRead - before),
    enquiries: rows.length,
    funnel: STAGES.map((stage, i) => ({ stage, count: total[i]!, left: left[i]! })),
    sources: [...bySource].map(([source, line]) => ({ source, line })).sort((a, b) => b.line[0]! - a.line[0]!),
    closes: [...closes].map(([reason, n]) => ({ reason, count: n })).sort((a, b) => b.count - a.count),
    firstReply: { median: replies.length ? replies[Math.floor((replies.length - 1) / 2)]! : null, answered: replies.length, unanswered: rows.filter((r) => !r.first_reply_at && r.stage !== 'closed').length },
    missed: {
      overdueNow: count(`SELECT COUNT(*) AS n FROM next_steps WHERE state = 'open' AND due_at < ?`, now),
      open: count(`SELECT COUNT(*) AS n FROM next_steps WHERE state = 'open'`),
    },
    stopped: {
      consent: count(`SELECT COUNT(*) AS n FROM actions WHERE ${STOPPED} AND state = 'blocked' AND settled_at >= ?`, since),
      sharing: count(`SELECT IFNULL(SUM(count), 0) AS n FROM alerts WHERE kind = 'share_block' AND first_at >= ?`, since),
    },
    teams: ctx.db.all<{ name: string; open: number; places: number }>(
      `SELECT t.name, (SELECT COUNT(*) FROM students s WHERE s.team_id = t.id AND s.${OPEN} AND s.merged_into IS NULL) AS open,
         (SELECT IFNULL(SUM(capacity), 0) FROM staff p WHERE p.team_id = t.id AND p.role = 'counsellor' AND p.status = 'active') AS places FROM teams t ORDER BY t.name`),
  };
}
