import { ApiError } from '../ui/kit.tsx';
import { setOfficeTime } from '../ui/clock.ts';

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
  call: { id: string; kind: 'voice' | 'video'; state: string; offer: string | null; from: string; connectedAt: number | null } | null;
  phoneCall: { id: string; state: string; connectedAt: number | null } | null;
}

/** Live updates for one student. Falls back to asking every few seconds. */
export function listen(api: StudentApi, onChange: () => void, onState: (live: boolean) => void): () => void {
  let stopped = false;
  let socket: WebSocket | null = null;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const beat = setInterval(() => { if (socket?.readyState === 1) socket.send('ping'); else onChange(); }, 12_000);
  const later = () => { if (!stopped) { onState(false); clearTimeout(timer); timer = setTimeout(() => void connect(), Math.min(15_000, 700 * 2 ** tries++)); } };
  const connect = async () => {
    try {
      const { ticket } = await api.post<{ ticket: string }>('/live');
      if (stopped) return;
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/student/live?w=${encodeURIComponent(api.workspace)}&t=${encodeURIComponent(ticket)}`);
      socket = ws;
      ws.onopen = () => { tries = 0; onState(true); onChange(); };
      ws.onmessage = (e) => { if (e.data !== 'pong') onChange(); };
      ws.onclose = () => { if (socket === ws) later(); };
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return onChange();
      later();
    }
  };
  const wake = () => { if (socket?.readyState !== 1) { clearTimeout(timer); void connect(); } };
  addEventListener('online', wake);
  void connect();
  return () => {
    stopped = true;
    clearInterval(beat);
    clearTimeout(timer);
    removeEventListener('online', wake);
    const open = socket;
    socket = null;
    open?.close(1000);
  };
}
