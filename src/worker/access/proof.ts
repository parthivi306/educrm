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

let sinceSweep = 0;

/** Remembers the id. The primary key makes "used before" and "use now" one step. */
export function spendProof(ctx: Ctx, jti: string): boolean {
  const now = ctx.real();
  if (++sinceSweep > 150) {
    sinceSweep = 0;
    ctx.db.run('DELETE FROM proofs WHERE expires_at < ?', now);
  }
  return ctx.db.run('INSERT INTO proofs (jti, expires_at) VALUES (?, ?) ON CONFLICT (jti) DO NOTHING', jti, now + (WINDOW_SECONDS + 10) * 1000) === 1;
}
