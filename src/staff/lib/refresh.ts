import type { QueryClient } from '@tanstack/react-query';

const waiting = new WeakMap<QueryClient, { keys: Map<string, unknown[]>; done: Promise<void> }>();

/**
 * One change reaches a screen twice: as the answer to its own request and as a live message.
 * The two can be 100 ms apart. They are gathered for a moment, so the screen reads its data again once and not two or three times.
 */
export function refresh(queries: QueryClient, ...keys: unknown[][]): Promise<void> {
  let batch = waiting.get(queries);
  if (!batch) {
    const gathered = new Map<string, unknown[]>();
    const done = new Promise<void>((resolve) => setTimeout(resolve, 160)).then(async () => {
      waiting.delete(queries);
      await Promise.all([...gathered.values()].map((queryKey) => queries.invalidateQueries({ queryKey })));
    });
    batch = { keys: gathered, done };
    waiting.set(queries, batch);
  }
  for (const key of keys) batch.keys.set(JSON.stringify(key), key);
  return batch.done;
}

const resting = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * A live message. A page nobody is looking at is only marked as old, and read when someone returns to it.
 * The one exception is the counsellor's list, because its count shows in the browser tab.
 * An overview of a very large team says how long it may rest, so it is not read again at every message.
 */
export function hear(queries: QueryClient, key: unknown[]): void {
  if (document.hidden && key[0] !== 'today') return void queries.invalidateQueries({ queryKey: key, refetchType: 'none' });
  const shown = queries.getQueryCache().findAll({ queryKey: key, type: 'active' })[0]?.state;
  const rest = (shown?.data as { rest?: number } | undefined)?.rest ?? 0;
  const wait = rest - (Date.now() - (shown?.dataUpdatedAt ?? 0));
  if (wait <= 0) return void refresh(queries, key);
  const name = JSON.stringify(key);
  if (!resting.has(name)) resting.set(name, setTimeout(() => { resting.delete(name); void refresh(queries, key); }, wait));
}
