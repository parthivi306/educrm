import type { QueryClient } from '@tanstack/react-query';
import type { StaffApi } from './api.ts';

export type LiveState = 'live' | 'connecting' | 'paused';

/** Lets a running call hear about its student the moment something changes. */
export const liveTopics = new EventTarget();

/** Which screens a "something changed" message refreshes. The message itself holds no student data. */
const REFRESH: Array<[RegExp, (id: string) => unknown[][]]> = [
  [/^student:(.+)$/, (id) => [['student', id]]],
  [/^today:/, () => [['today'], ['students']]],
  [/^team:/, () => [['team'], ['students']]],
  [/^business$/, () => [['business']]],
  [/^security$/, () => [['alerts'], ['audit'], ['access']]],
  [/^devices$/, () => [['access']]],
];

/** One live connection per signed-in tab. It heals itself, and says so while it can't. */
export function connectLive(api: StaffApi, queries: QueryClient, onState: (s: LiveState) => void): () => void {
  let socket: WebSocket | null = null;
  let stopped = false;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let beat: ReturnType<typeof setInterval> | undefined;

  const later = () => {
    if (stopped) return;
    onState(tries > 1 ? 'paused' : 'connecting');
    clearTimeout(timer);
    timer = setTimeout(() => void connect(), Math.min(15_000, 600 * 2 ** tries++) * (0.7 + Math.random() * 0.6));
  };
  const connect = async () => {
    if (stopped) return;
    let ticket: string;
    try {
      ticket = (await api.post<{ ticket: string }>('/live')).ticket;
    } catch {
      return later();
    }
    if (stopped) return;
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/staff/live?w=${encodeURIComponent(api.workspace)}&t=${encodeURIComponent(ticket)}`);
    socket = ws;
    ws.onopen = () => {
      const returning = tries > 0;
      tries = 0;
      onState('live');
      // Anything missed while the line was down is read again.
      if (returning) void queries.invalidateQueries();
      clearInterval(beat);
      beat = setInterval(() => ws.readyState === 1 && ws.send('ping'), 30_000);
    };
    ws.onmessage = (e) => {
      if (e.data === 'pong') return;
      const message = JSON.parse(String(e.data)) as { type: string; topics?: string[]; reason?: string };
      if (message.type === 'ended') {
        // Ask the gate. Its answer carries the reason and clears the screen.
        void api.get('/me').catch(() => undefined);
        return;
      }
      for (const topic of message.topics ?? []) {
        liveTopics.dispatchEvent(new Event(topic));
        for (const [pattern, keys] of REFRESH) {
          const hit = pattern.exec(topic);
          if (hit) for (const queryKey of keys(hit[1] ?? '')) void queries.invalidateQueries({ queryKey });
        }
      }
    };
    ws.onclose = () => {
      clearInterval(beat);
      if (socket === ws) later();
    };
  };
  const wake = () => {
    if (stopped || socket?.readyState === 1) return;
    clearTimeout(timer);
    tries = Math.min(tries, 1);
    void connect();
  };
  addEventListener('online', wake);
  onState('connecting');
  void connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    clearInterval(beat);
    removeEventListener('online', wake);
    const open = socket;
    socket = null;
    open?.close(1000);
  };
}
