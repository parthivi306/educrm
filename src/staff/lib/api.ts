import { ApiError } from '../../ui/kit.tsx';
import { serverNow, setOfficeTime, setServerTime } from '../../ui/clock.ts';
import { sign, type Identity } from './identity.ts';
import { isActive } from './presence.ts';

const OFFLINE = "Can't reach the server. Check the connection. Nothing you typed is lost.";

/** Reasons that end access on the spot. The screen is cleared for every one of them. */
const LOST = new Set(['signed_out', 'session_ended', 'session_expired', 'browser_revoked', 'browser_not_yours', 'browser_proof', 'account_off', 'network', 'no_workspace']);

export interface Outcome {
  status: number;
  body: any;
}

export class StaffApi {
  sid = '';
  /** Called once when the server says this screen may no longer show student data. */
  onLost: (code: string, message: string) => void = () => undefined;
  /** When the server last heard that a person is here. */
  toldActive = Date.now();
  private leaving = false;
  readonly workspace: string;
  identity: Identity;
  constructor(workspace: string, identity: Identity) {
    this.workspace = workspace;
    this.identity = identity;
  }

  /** Sends one signed request and returns whatever came back, refusals included. */
  async raw(method: 'GET' | 'POST', path: string, data?: unknown, change: { proof?: string | null; body?: string } = {}): Promise<Outcome> {
    const url = new URL(path, location.origin);
    const body = method === 'POST' ? JSON.stringify(data ?? {}) : '';
    // Only staff routes belong to a session. The others are proved by the browser alone.
    const sid = url.pathname.startsWith('/api/staff/') ? this.sid : '';
    const proof = change.proof === undefined ? await sign(this.identity, { method, url, body, sid, at: serverNow() }) : change.proof;
    const headers: Record<string, string> = { 'x-workspace': this.workspace, 'x-session': sid, 'x-device': this.identity.device ?? '' };
    if (sid && isActive()) {
      headers['x-active'] = '1';
      this.toldActive = Date.now();
    }
    if (proof) headers['dpop'] = proof;
    if (method === 'POST') headers['content-type'] = 'application/json';
    let response: Response;
    try {
      response = await fetch(url, { method, headers, cache: 'no-store', credentials: 'same-origin', ...(method === 'POST' ? { body: change.body ?? body } : {}) });
    } catch {
      throw new ApiError(0, 'offline', OFFLINE);
    }
    const answer = await response.json().catch(() => null);
    return { status: response.status, body: answer };
  }

  async send<T>(method: 'GET' | 'POST', path: string, data?: unknown, retried = false): Promise<T> {
    const { status, body } = await this.raw(method, path, data);
    if (status >= 200 && status < 300) {
      if (typeof body?.now === 'number') setOfficeTime(body.now);
      return body as T;
    }
    const { code = 'fault', message = 'Something went wrong. Please try again.', ...extra } = body?.error ?? {};
    // This computer's clock was wrong. The server says what time it is; sign again once.
    if (code === 'proof_stale' && typeof extra.serverTime === 'number' && !retried) {
      setServerTime(extra.serverTime);
      return this.send<T>(method, path, data, true);
    }
    // The network is checked on every kind of request, the others only once somebody has signed in.
    if (LOST.has(code) && (path.startsWith('/api/staff/') || code === 'network')) this.onLost(code, message);
    throw new ApiError(status, code, message, extra);
  }
  /** Nobody is here. The session ends on the server, and the screen is cleared even if the server can't be reached. */
  async leave(): Promise<void> {
    if (this.leaving) return;
    this.leaving = true;
    await this.post('/signout', { idle: true }).catch(() => undefined);
    this.onLost('session_expired', 'You were signed out after a period without activity.');
  }
  open = <T>(path: string) => this.send<T>('GET', `/api${path}`);
  tell = <T>(path: string, data?: unknown) => this.send<T>('POST', `/api${path}`, data);
  get = <T>(path: string) => this.send<T>('GET', `/api/staff${path}`);
  post = <T = { ok: true }>(path: string, data?: unknown) => this.send<T>('POST', `/api/staff${path}`, data);
}

/** What the office knows about this browser and its connection. */
export interface Access {
  browser: { id: string; status: 'pending' | 'approved' | 'revoked'; confirm: string; label: string; askedAt: number } | null;
  network: { address: string; approved: boolean };
}
export interface Config {
  surface: 'staff' | 'student';
  demo: boolean;
  studentOrigin: string;
  staffOrigin: string;
  serverTime: number;
}
export async function readConfig(): Promise<Config> {
  try {
    const response = await fetch('/api/config', { cache: 'no-store' });
    const config = (await response.json()) as Config;
    setServerTime(config.serverTime);
    return config;
  } catch {
    throw new ApiError(0, 'offline', OFFLINE);
  }
}
export interface SetupState { workspace: string; ready: boolean; network: { address: string; family: 'IPv4' | 'IPv6' | null } }
/** An office before anyone can sign in. With a body it sets the office up, without one it only asks. */
export async function askSetup<T>(body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api/setup', body ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {});
  } catch {
    throw new ApiError(0, 'offline', OFFLINE);
  }
  const out = await response.json().catch(() => null);
  if (!response.ok || !out) throw new ApiError(response.status, out?.error?.code ?? 'fault', out?.error?.message ?? 'The office could not be reached. Please try again.', out?.error ?? {});
  return out as T;
}
export async function openWorkspace(): Promise<{ workspace: string; opener: string }> {
  let response: Response;
  for (let attempt = 1; ; attempt++) {
    try {
      response = await fetch('/api/workspaces', { method: 'POST' });
    } catch {
      throw new ApiError(0, 'offline', OFFLINE);
    }
    // The host can be away for a moment. Nothing was made, so asking again is safe.
    if (response.status < 500 || attempt === 3) break;
    await new Promise((done) => setTimeout(done, 600 * attempt));
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, body?.error?.code ?? 'fault', body?.error?.message ?? 'The test workspace could not be opened. Please try again.');
  return body;
}
export const newClientId = () => crypto.randomUUID();
