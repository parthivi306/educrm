import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.ts';

const DAY = 86_400_000;
const PER_NETWORK = 20;
const PER_DAY = 40;

/**
 * Keeps the public "open a test workspace" button inside the free plan, which stops at
 * 100,000 rows written a day. A new workspace writes about 1,500 and an hour of use about 900.
 * That allowance starts again at midnight UTC, 5:30 am in India, and so does this count.
 * One connection cannot use up everybody's share.
 */
export class Lobby extends DurableObject<Env> {
  async admit(network: string): Promise<{ ok: boolean; message: string }> {
    const { sql } = this.ctx.storage;
    sql.exec('CREATE TABLE IF NOT EXISTS opened (id INTEGER PRIMARY KEY AUTOINCREMENT, network TEXT NOT NULL, at INTEGER NOT NULL)');
    const now = Date.now();
    sql.exec('DELETE FROM opened WHERE at < ?', now - (now % DAY));
    const { day, near } = sql.exec<{ day: number; near: number }>('SELECT COUNT(*) AS day, IFNULL(SUM(network = ?), 0) AS near FROM opened', network).one();
    if (near >= PER_NETWORK) return { ok: false, message: `This connection has opened ${PER_NETWORK} test workspaces today. Please carry on in one of those, each stays open for 24 hours. New ones open again at 5:30 am.` };
    if (day >= PER_DAY) return { ok: false, message: "Today's test workspaces are used up. New ones open again at 5:30 am, India time." };
    sql.exec('INSERT INTO opened (network, at) VALUES (?, ?)', network, now);
    return { ok: true, message: '' };
  }
}
