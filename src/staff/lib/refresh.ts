import type { QueryClient } from '@tanstack/react-query';

const waiting = new WeakMap<QueryClient, { keys: Map<string, unknown[]>; done: Promise<void> }>();

/**
 * One change reaches a screen twice: as the answer to its own request and as a live message.
 * They are gathered for a moment, so the screen reads its data again once and not two or three times.
 */
export function refresh(queries: QueryClient, ...keys: unknown[][]): Promise<void> {
  let batch = waiting.get(queries);
  if (!batch) {
    const gathered = new Map<string, unknown[]>();
    const done = new Promise<void>((resolve) => setTimeout(resolve, 80)).then(async () => {
      waiting.delete(queries);
      await Promise.all([...gathered.values()].map((queryKey) => queries.invalidateQueries({ queryKey })));
    });
    batch = { keys: gathered, done };
    waiting.set(queries, batch);
  }
  for (const key of keys) batch.keys.set(JSON.stringify(key), key);
  return batch.done;
}
