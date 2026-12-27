import { ApiError } from '../ui/kit.tsx';
import { setOfficeTime } from '../ui/clock.ts';
import { holdLine, socketAddress } from '../ui/line.ts';

/** The student's page holds one private session and can reach one student. */
export class StudentApi {
  readonly workspace: string;
  readonly gid: string;
  constructor(workspace: string, gid = '') {
    this.workspace = workspace;
    this.gid = gid;
  }
  private async send<T>(method: 'GET' | 'POST', path: string, data?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`/api/student${path}`, {
        method, cache: 'no-store', credentials: 'same-origin',
        headers: { 'x-workspace': this.workspace, 'x-guest': this.gid, ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
        ...(method === 'POST' ? { body: JSON.stringify(data ?? {}) } : {}),
      });
    } catch {
      throw new ApiError(0, 'offline', '');
    }
    const body = await response.json().catch(() => null);
    if (response.ok) {
      if (typeof body?.now === 'number') setOfficeTime(body.now);
      return body as T;
    }
    const { code = 'fault', message = '', ...extra } = body?.error ?? {};
    throw new ApiError(response.status, code, message, extra);
  }
  get = <T>(path: string) => this.send<T>('GET', path);
  post = <T = { ok: true }>(path: string, data?: unknown) => this.send<T>('POST', path, data);
}

export interface StudentSession {
  demo: boolean; now: number; open: boolean; nextOpen: number; name: string; firstName: string; language: 'hi' | 'en'; counsellor: string | null; closed: boolean;
  messages: Array<{ id: number; at: number; kind: string; mine: boolean; by: string | null; body: string | null; data: Record<string, any> }>;
  permissions: Array<{ channel: 'call' | 'whatsapp' | 'sms' | 'email'; allowed: boolean; at: number | null }>;
  contacts: Array<{ ref: string; kind: 'phone' | 'email'; masked: string; status: 'active' | 'offered' }>;
  sharing: Array<{ id: string; university: string; title: string; state: 'pending' | 'agreed' | 'declined' | 'withdrawn'; fields: string[]; version: number; sharedAt: number | null }>;
  call: { id: string; kind: 'voice' | 'video'; state: string; offer: string | null; from: string; connectedAt: number | null; /** No relay here, so each side can see the other's internet address. */ direct: boolean } | null;
  phoneCall: { id: string; state: string; connectedAt: number | null } | null;
}

/** Live updates for one student. While the line is down it asks every few seconds instead. */
export function listen(api: StudentApi, onChange: () => void, onState: (live: boolean) => void): () => void {
  let live = false;
  const poll = setInterval(() => { if (!live) onChange(); }, 12_000);
  const stop = holdLine({
    address: async () => socketAddress('/api/student/live', api.workspace, (await api.post<{ ticket: string }>('/live')).ticket),
    onState: (state) => {
      live = state === 'live';
      if (state !== 'connecting') onState(live);
    },
    onOpen: onChange,
    onMessage: onChange,
    isFinal: (error) => {
      const over = error instanceof ApiError && error.status === 401;
      if (over) onChange();
      return over;
    },
  });
  return () => {
    clearInterval(poll);
    stop();
  };
}
