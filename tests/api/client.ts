import { SELF, env } from 'cloudflare:test';
import type { Env } from '../../src/worker/env.ts';
import type { Workspace } from '../../src/worker/workspace.ts';

export const STAFF = 'https://staff.test';
export const STUDENT = 'https://student.test';
export const OFFICE_IP = '203.0.113.10';
export const testEnv = env as unknown as Env;

const enc = new TextEncoder();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha = async (s: string) => b64(await crypto.subtle.digest('SHA-256', enc.encode(s)));

export interface Answer<T = any> {
  status: number;
  body: T;
  text: string;
  headers: Headers;
}
export interface SignOptions {
  /** Each of these changes what is signed, so a test can send a request that no longer matches. */
  method?: string;
  path?: string;
  body?: string;
  sid?: string;
  iat?: number;
  jti?: string;
}

/** Behaves like one real browser: its own key, its own cookies, its own network address. */
export class Browser {
  keys!: CryptoKeyPair;
  device = '';
  sid = '';
  cookies = new Map<string, string>();
  ip = OFFICE_IP;
  constructor(readonly workspace: string) {}

  async makeKey(): Promise<this> {
    this.keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    return this;
  }
  async proof(method: string, path: string, body: string, o: SignOptions = {}): Promise<string> {
    const head = b64(enc.encode(JSON.stringify({ alg: 'ES256', typ: 'dpop+jwt' })));
    const claims = b64(enc.encode(JSON.stringify({ jti: o.jti ?? crypto.randomUUID(), iat: o.iat ?? Math.floor(Date.now() / 1000), htm: o.method ?? method, htu: STAFF + (o.path ?? path), bh: await sha(o.body ?? body), sid: o.sid ?? this.sid })));
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.keys.privateKey, enc.encode(`${head}.${claims}`));
    return `${head}.${claims}.${b64(signature)}`;
  }
  async send<T = any>(method: 'GET' | 'POST', path: string, data?: unknown, o: { proof?: string | null; sign?: SignOptions; ip?: string; headers?: Record<string, string>; origin?: string } = {}): Promise<Answer<T>> {
    const raw = method === 'POST' ? JSON.stringify(data ?? {}) : '';
    const headers = new Headers({ 'x-workspace': this.workspace, 'x-session': this.sid, 'x-device': this.device, 'cf-connecting-ip': o.ip ?? this.ip, cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...o.headers });
    if (method === 'POST') headers.set('origin', o.origin ?? STAFF);
    const proof = o.proof === undefined ? await this.proof(method, path, raw, o.sign) : o.proof;
    if (proof) headers.set('dpop', proof);
    return read<T>(await SELF.fetch(STAFF + path, { method, headers, ...(method === 'POST' ? { body: raw } : {}) }), this.cookies);
  }
  get = <T = any>(path: string) => this.send<T>('GET', `/api/staff${path}`);
  post = <T = any>(path: string, data?: unknown) => this.send<T>('POST', `/api/staff${path}`, data);

  async register(): Promise<this> {
    await this.makeKey();
    const { x, y } = (await crypto.subtle.exportKey('jwk', this.keys.publicKey)) as JsonWebKey;
    const out = await this.send('POST', '/api/open/browser', { jwk: { kty: 'EC', crv: 'P-256', x, y }, label: 'Test browser' });
    this.device = out.body.browser.id;
    return this;
  }
  /** IT approves this browser under Access with the number it shows, for everybody. There is no other way. */
  async approvedBy(it: Browser): Promise<this> {
    const { body: seen } = await this.send('GET', '/api/open/browser');
    const { body: view } = await it.get('/access');
    const done = await it.post(`/devices/${this.device}/approve`, { confirm: seen.browser.confirm, assetTag: 'TEST-01', officeId: 'gurugram', people: view.staff.map((p: { id: string }) => p.id) });
    if (done.status !== 200) throw new Error(`not approved: ${done.text}`);
    return this;
  }
  /** A second signed-in person in the same browser, as on a shared office computer. */
  as(): Browser {
    const other = new Browser(this.workspace);
    Object.assign(other, { keys: this.keys, device: this.device, ip: this.ip });
    return other;
  }
  async signIn(staffId: string, password: string): Promise<this> {
    const { body: code } = await this.send('POST', '/api/demo/code', { staffId });
    const { body: first } = await this.send('POST', '/api/open/signin', { login: staffId, password });
    const { body: done, status } = await this.send('POST', '/api/open/signin/code', { ticket: first.ticket, code: code.code });
    if (status !== 200) throw new Error(`sign-in failed: ${JSON.stringify(done)}`);
    this.sid = done.sid;
    return this;
  }
}

/** A student's phone: no key, one private session, a different address. */
export class Phone {
  gid = '';
  cookies = new Map<string, string>();
  constructor(readonly workspace: string, readonly ip = '198.51.100.7') {}
  async send<T = any>(method: 'GET' | 'POST', path: string, data?: unknown): Promise<Answer<T>> {
    const headers = new Headers({ 'x-workspace': this.workspace, 'x-guest': this.gid, 'cf-connecting-ip': this.ip, cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') });
    if (method === 'POST') headers.set('origin', STUDENT);
    const out = await read<any>(await SELF.fetch(`${STUDENT}/api/student${path}`, { method, headers, ...(method === 'POST' ? { body: JSON.stringify(data ?? {}) } : {}) }), this.cookies);
    if (out.body?.gid) this.gid = out.body.gid;
    return out;
  }
  get = <T = any>(path: string) => this.send<T>('GET', path);
  post = <T = any>(path: string, data?: unknown) => this.send<T>('POST', path, data);
  enquire(over: Record<string, unknown> = {}) {
    return this.post('/enquiries', { submissionId: crypto.randomUUID(), name: 'Nitin Verma', mobile: '98765 43210', course: 'mba', university: null, language: 'hi', ledBy: 'self', consent: true, source: 'website', ...over });
  }
  async open(link: string): Promise<this> {
    await this.post('/redeem', { token: link.split('#')[1] });
    return this;
  }
}

async function read<T>(response: Response, cookies: Map<string, string>): Promise<Answer<T>> {
  const set = response.headers.get('set-cookie');
  if (set) {
    const [pair] = set.split(';');
    const at = pair!.indexOf('=');
    cookies.set(pair!.slice(0, at), pair!.slice(at + 1));
  }
  const text = await response.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON.
  }
  return { status: response.status, body, text, headers: response.headers };
}

export async function newWorkspace(): Promise<{ id: string; password: string; opener: string; office: Browser; it: Browser }> {
  const headers = { origin: STAFF, 'cf-connecting-ip': `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
  const made = (await (await SELF.fetch(`${STAFF}/api/workspaces`, { method: 'POST', headers })).json()) as { workspace: string; opener: string };
  // Whoever opened the workspace sits at IT's own computer. The office computer has to ask, like any other.
  const it = await new Browser(made.workspace).register();
  await it.send('POST', '/api/demo/setup', { opener: made.opener });
  const { password } = (await it.send('GET', '/api/open/info')).body;
  await it.signIn('rahul', password);
  const office = await (await new Browser(made.workspace).register()).approvedBy(it);
  return { id: made.workspace, password, opener: made.opener, office, it };
}
export const stubOf = (id: string): DurableObjectStub<Workspace> => testEnv.WORKSPACE.getByName(id);
