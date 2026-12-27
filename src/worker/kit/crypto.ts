import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

export function randomId(length = 16): string {
  const bytes = randomBytes(length);
  let out = '';
  for (const b of bytes) out += ALPHABET[b & 31];
  return out;
}
export const newId = (prefix: string) => `${prefix}_${randomId(16)}`;
export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (data: string) => createHash('sha256').update(data).digest('base64url');

export function sixDigits(): string {
  // Rejection sampling keeps every code equally likely.
  for (;;) {
    const n = randomBytes(4).readUInt32BE(0);
    if (n < 4_294_000_000) return String(n % 1_000_000).padStart(6, '0');
  }
}

export function sameText(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
}

/** Workspace ids carry a short tag, so a made-up id is refused before any storage wakes. */
export function workspaceTag(master: string, body: string): string {
  return createHmac('sha256', master).update(`workspace:${body}`).digest('base64url').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 10);
}
export function newWorkspaceId(master: string): string {
  const body = randomId(14);
  return body + workspaceTag(master, body);
}
/** An office has one workspace, and its id follows from the key. There is nothing to look up, and no second one. */
export function officeWorkspaceId(master: string): string {
  const bytes = createHmac('sha256', master).update('office').digest();
  const body = [...bytes.subarray(0, 14)].map((b) => ALPHABET[b & 31]).join('');
  return body + workspaceTag(master, body);
}
export function isWorkspaceId(master: string, id: string): boolean {
  if (!/^[0-9a-z]{24}$/.test(id)) return false;
  return sameText(workspaceTag(master, id.slice(0, 14)), id.slice(14));
}

/** Separate keys per workspace and per job, all derived from one secret outside the database. */
export class Keys {
  private readonly contact: Buffer;
  private readonly lookup: Buffer;
  private readonly token: Buffer;
  private readonly log: Buffer;
  readonly provider: Buffer;

  constructor(master: string, workspace: string) {
    const root = Buffer.from(master, 'base64');
    if (root.length < 32) throw new Error('MASTER_KEY must be at least 32 bytes, base64 encoded');
    const derive = (purpose: string) => Buffer.from(hkdfSync('sha256', root, workspace, `educrm:${purpose}:v1`, 32));
    this.contact = derive('contact');
    this.lookup = derive('lookup');
    this.token = derive('token');
    this.log = derive('log');
    this.provider = derive('provider');
  }

  /** AES-256-GCM. `bind` ties the value to its own reference, so rows can't be swapped. */
  seal(plain: string, bind: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.contact, iv);
    cipher.setAAD(Buffer.from(bind));
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
  }
  open(sealed: string, bind: string): string {
    const [version, iv, tag, body] = sealed.split('.');
    if (version !== 'v1' || !iv || !tag || body === undefined) throw new Error('Unreadable contact');
    const decipher = createDecipheriv('aes-256-gcm', this.contact, Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(bind));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  }

  /** Lets the same number be recognised again without storing or decrypting it. */
  fingerprint(value: string): string {
    return createHmac('sha256', this.lookup).update(value).digest('base64url');
  }
  /** Tokens and one-time codes are stored only in this form. */
  verifier(token: string): string {
    return createHmac('sha256', this.token).update(token).digest('base64url');
  }
  chain(previous: string, entry: string): string {
    return createHmac('sha256', this.log).update(`${previous}\n${entry}`).digest('base64url');
  }
}

/**
 * scrypt with OWASP's 16 MiB setting (N=2^14, r=8, p=5). It runs in the Durable
 * Object, because the free Worker's 10 ms of CPU is not enough for a safe hash.
 */
const SCRYPT = { N: 16384, r: 8, p: 5, maxmem: 64 * 1024 * 1024 };

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password.normalize('NFKC'), salt, 32, SCRYPT);
  return `scrypt.${SCRYPT.N}.${SCRYPT.r}.${SCRYPT.p}.${salt.toString('base64url')}.${key.toString('base64url')}`;
}
export function checkPassword(password: string, stored: string): boolean {
  const [scheme, n, r, p, salt, key] = stored.split('.');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64url');
  const got = scryptSync(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), want.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem });
  return timingSafeEqual(got, want);
}
