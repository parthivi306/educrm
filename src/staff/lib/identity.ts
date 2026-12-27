/**
 * This browser's identity in one workspace: a signing key made here, whose
 * private half the browser will use but never hand over to a page or an export.
 */
export interface Identity {
  keys: CryptoKeyPair;
  device: string | null;
}

/** Outside a test workspace there is only `office`. See lib/seat.ts. */
export type Seat = 'office' | 'it';
const slot = (workspace: string, seat: Seat) => (seat === 'it' ? `${workspace}:it` : workspace);

const STORE = 'browser-keys';
/** Used when the browser refuses to keep anything, as some private windows do. */
const memory = new Map<string, Identity>();

const finished = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
async function open(): Promise<IDBDatabase> {
  const request = indexedDB.open('educrm', 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  return finished(request);
}
async function read(workspace: string): Promise<Identity | undefined> {
  if (memory.has(workspace)) return memory.get(workspace);
  try {
    const db = await open();
    const found = await finished(db.transaction(STORE).objectStore(STORE).get(workspace) as IDBRequest<Identity | undefined>);
    db.close();
    return found;
  } catch {
    return undefined;
  }
}
async function write(workspace: string, identity: Identity | null): Promise<void> {
  memory.delete(workspace);
  try {
    const db = await open();
    const box = db.transaction(STORE, 'readwrite').objectStore(STORE);
    if (identity) await finished(box.put(identity, workspace));
    else await finished(box.delete(workspace));
    db.close();
  } catch {
    if (identity) memory.set(workspace, identity);
  }
}

export async function identityFor(workspace: string, seat: Seat = 'office'): Promise<Identity> {
  const known = await read(slot(workspace, seat));
  if (known) return known;
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const made = { keys, device: null };
  await write(slot(workspace, seat), made);
  return made;
}
export const rememberDevice = (workspace: string, identity: Identity, device: string, seat: Seat = 'office') => write(slot(workspace, seat), { ...identity, device });
/** After a browser was removed, it can only come back as a new request with a new key. */
export const forgetIdentity = (workspace: string, seat: Seat = 'office') => write(slot(workspace, seat), null);

export async function publicKey(identity: Identity): Promise<{ kty: string; crv: string; x: string; y: string }> {
  const { x, y } = await crypto.subtle.exportKey('jwk', identity.keys.publicKey);
  return { kty: 'EC', crv: 'P-256', x: x!, y: y! };
}

const text = new TextEncoder();
const base64url = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export interface ToSign {
  method: string;
  url: URL;
  body: string;
  sid: string;
  /** Milliseconds, corrected for this computer's clock. */
  at: number;
}
/** One signature per request, over everything that matters about it. The id can be used once. */
export async function sign(identity: Identity, r: ToSign): Promise<string> {
  const head = base64url(text.encode(JSON.stringify({ alg: 'ES256', typ: 'dpop+jwt' })));
  const claims = {
    jti: crypto.randomUUID(), iat: Math.floor(r.at / 1000), htm: r.method, htu: r.url.origin + r.url.pathname + r.url.search,
    bh: base64url(await crypto.subtle.digest('SHA-256', text.encode(r.body))), sid: r.sid,
  };
  const payload = `${head}.${base64url(text.encode(JSON.stringify(claims)))}`;
  return `${payload}.${base64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.keys.privateKey, text.encode(payload)))}`;
}

/** What the IT approver sees in the list. */
export function browserLabel(): string {
  const ua = navigator.userAgent;
  const app = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const system = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'this device';
  return `${app} on ${system}`;
}
