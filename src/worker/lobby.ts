import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.ts';

const HOUR = 3_600_000;
const PER_NETWORK_HOUR = 12;
const PER_DAY = 150;

/** Keeps the public "open a test workspace" button from using up the free daily limits. */
export class Lobby extends DurableObject<Env> {
  async admit(network: string): Promise<{ ok: boolean; message: string }> {
    const { sql } = this.ctx.storage;
    sql.exec('CREATE TABLE IF NOT EXISTS opened (id INTEGER PRIMARY KEY AUTOINCREMENT, network TEXT NOT NULL, at INTEGER NOT NULL)');
    const now = Date.now();
    sql.exec('DELETE FROM opened WHERE at < ?', now - 24 * HOUR);
    const { day, near } = sql.exec<{ day: number; near: number }>('SELECT COUNT(*) AS day, IFNULL(SUM(network = ? AND at > ?), 0) AS near FROM opened', network, now - HOUR).one();
    if (near >= PER_NETWORK_HOUR) return { ok: false, message: 'This connection has opened several test workspaces. Use one of those, or try again in an hour.' };
    if (day >= PER_DAY) return { ok: false, message: "Today's test workspaces are used up. Please try again tomorrow." };
    sql.exec('INSERT INTO opened (network, at) VALUES (?, ?)', network, now);
    return { ok: true, message: '' };
  }
}
