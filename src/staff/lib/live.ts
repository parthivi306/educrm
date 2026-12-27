import type { QueryClient } from '@tanstack/react-query';
import { holdLine, socketAddress, type LineState } from '../../ui/line.ts';
import type { StaffApi } from './api.ts';
import { hear } from './refresh.ts';

export type LiveState = LineState;

/** Lets a running call hear about its student the moment something changes. */
export const liveTopics = new EventTarget();

/** Which screens a "something changed" message refreshes. The message itself holds no student data. */
const REFRESH: Array<[RegExp, (id: string) => unknown[][]]> = [
  [/^student:(.+)$/, (id) => [['student', id]]],
  [/^today:/, () => [['today'], ['students'], ['pipeline']]],
  [/^team:/, () => [['team'], ['students'], ['pipeline'], ['enquiries']]],
  [/^people:/, () => [['people']]],
  [/^business$/, () => [['business']]],
  [/^programmes$/, () => [['programmes'], ['programme-list']]],
  [/^security$/, () => [['alerts'], ['audit'], ['access']]],
  [/^devices$/, () => [['access']]],
];

/** One live connection per signed-in tab. It heals itself, and says so while it can't. */
export function connectLive(api: StaffApi, queries: QueryClient, onState: (s: LiveState) => void): () => void {
  return holdLine({
    address: async () => socketAddress('/api/staff/live', api.workspace, (await api.post<{ ticket: string }>('/live')).ticket),
    onState,
    // Anything missed while the line was down is read again.
    onOpen: (missed) => { if (missed) void queries.invalidateQueries(); },
    onMessage: (text) => {
      const message = JSON.parse(text) as { type: string; topics?: string[]; reason?: string };
      if (message.type === 'ended') {
        // Ask the gate. Its answer carries the reason and clears the screen.
        void api.get('/me').catch(() => undefined);
        return;
      }
      for (const topic of message.topics ?? []) {
        liveTopics.dispatchEvent(new Event(topic));
        for (const [pattern, keys] of REFRESH) {
          const hit = pattern.exec(topic);
          if (hit) for (const key of keys(hit[1] ?? '')) hear(queries, key);
        }
      }
    },
  });
}
