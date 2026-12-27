import { importJWK, jwtVerify, type CryptoKey as JoseKey, type JWK } from 'jose';
import type { Ctx } from '../context.ts';
import { sha256 } from '../kit/crypto.ts';
import type { Seen } from './network.ts';

/** A request as the Worker handed it over, with the body already read once. */
export interface Incoming {
  method: string;
  url: URL;
  raw: string;
  headers: Headers;
  seen: Seen;
}

export type ProofResult = { ok: true; jti: string } | { ok: false; reason: 'missing' | 'stale' | 'mismatch' | 'invalid' };

const keyCache = new Map<string, JoseKey>();
const WINDOW_SECONDS = 60;

export function deviceIdOf(incoming: Incoming): string | null {
  const id = incoming.headers.get('x-device');
  return id && /^dv_[0-9a-z]{16}$/.test(id) ? id : null;
}

/**
 * Proof that the request comes from the registered browser. It follows the DPoP
 * pattern (RFC 9449) and is verified with the jose library. The signature covers
 * the session, method, full address, body, time and a request id used only once.
 */
export async function verifyProof(incoming: Incoming, publicJwk: string, sid: string): Promise<ProofResult> {
  const token = incoming.headers.get('dpop');
  if (!token) return { ok: false, reason: 'missing' };
  let key = keyCache.get(publicJwk);
  if (!key) {
    const imported = await importJWK(JSON.parse(publicJwk) as JWK, 'ES256');
    if (imported instanceof Uint8Array) return { ok: false, reason: 'invalid' };
    key = imported;
    if (keyCache.size > 200) keyCache.clear();
    keyCache.set(publicJwk, key);
  }
  try {
    const { payload } = await jwtVerify(token, key, { typ: 'dpop+jwt', algorithms: ['ES256'], maxTokenAge: WINDOW_SECONDS, clockTolerance: 5 });
    const covers =
      payload['htm'] === incoming.method &&
      payload['htu'] === incoming.url.origin + incoming.url.pathname + incoming.url.search &&
      payload['bh'] === sha256(incoming.raw) &&
      payload['sid'] === sid;
    if (!covers || typeof payload.jti !== 'string' || payload.jti.length < 16 || payload.jti.length > 64) return { ok: false, reason: 'mismatch' };
    return { ok: true, jti: payload.jti };
  } catch (error) {
    const code = (error as { code?: string }).code;
    return { ok: false, reason: code === 'ERR_JWT_EXPIRED' || code === 'ERR_JWT_CLAIM_VALIDATION_FAILED' ? 'stale' : 'invalid' };
  }
}

/** Which table takes new ids, and since when. The other one holds those from before that. */
const turn = (ctx: Ctx) => JSON.parse(ctx.meta('proofs') ?? '{"table":0,"since":0}') as { table: 0 | 1; since: number };

/**
 * Remembers the id. The primary key makes "used before" and "use now" one step.
 * Runs inside the same transaction as the read or write it protects.
 */
export function spendProof(ctx: Ctx, jti: string): boolean {
  if (Math.random() < 0.01) forgetOldProofs(ctx);
  const { table } = turn(ctx);
  if (ctx.db.one(`SELECT 1 AS y FROM proofs_${1 - table} WHERE jti = ?`, jti)) return false;
  return ctx.db.run(`INSERT INTO proofs_${table} (jti) VALUES (?) ON CONFLICT (jti) DO NOTHING`, jti) === 1;
}
/** Dropping a table costs nothing. Deleting its rows would cost as much as writing them did. */
export function forgetOldProofs(ctx: Ctx): void {
  const { table, since } = turn(ctx);
  const now = ctx.real();
  // Everything in the other table is older than `since`, so it may go only when that is past the window.
  if (now - since < (WINDOW_SECONDS + 10) * 1000) return;
  const next = (1 - table) as 0 | 1;
  ctx.db.run(`DROP TABLE proofs_${next}`);
  ctx.db.run(`CREATE TABLE proofs_${next} (jti TEXT PRIMARY KEY) WITHOUT ROWID`);
  ctx.setMeta('proofs', JSON.stringify({ table: next, since: now }));
}
