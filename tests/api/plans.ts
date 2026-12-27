import { afterAll } from 'vitest';
import { Db } from '../../src/worker/kit/db.ts';

// Runs with every API test file. The first time a query is used, SQLite is asked how it will find the
// rows. Walking through a whole table that grows every day would get slower and dearer for ever, so a
// query that does it fails the tests. An index of only what is still open may be walked: it stays small.

const GROWS = new Set([
  'students', 'contacts', 'enquiries', 'offers', 'reviews', 'permissions', 'events', 'next_steps', 'outcomes', 'suggestions',
  'applications', 'actions', 'provider_events', 'calls', 'invitations', 'guests', 'audit', 'sessions',
]);
const seen = new Set<string>();
const walks = new Set<string>();

function look(db: Db, query: string, args: unknown[]): void {
  if (seen.has(query) || !/^\s*(SELECT|UPDATE|DELETE)/i.test(query)) return;
  seen.add(query);
  const { sql } = (db as unknown as { storage: DurableObjectStorage }).storage;
  const names = new Map([...query.matchAll(/\b(?:FROM|JOIN|UPDATE)\s+(\w+)(?:\s+(?:AS\s+)?(?!WHERE\b|SET\b|LEFT\b|JOIN\b|ON\b|ORDER\b|LIMIT\b|GROUP\b|UNION\b)(\w+))?/gi)].map((m) => [m[2] ?? m[1]!, m[1]!]));
  for (const { detail } of sql.exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${query}`, ...args).toArray()) {
    const [, name, index] = /^SCAN (\w+)(?: USING (?:COVERING )?INDEX (\w+))?/.exec(detail) ?? [];
    if (!name || !GROWS.has(names.get(name) ?? name)) continue;
    const partial = index && / WHERE /i.test(sql.exec<{ sql: string | null }>('SELECT sql FROM sqlite_master WHERE name = ?', index).toArray()[0]?.sql ?? '');
    if (!partial) walks.add(`${detail}: ${query.replace(/\s+/g, ' ').trim()}`);
  }
}

const { all, run } = Db.prototype;
Db.prototype.all = function <T>(this: Db, query: string, ...args: never[]) {
  look(this, query, args);
  return all.call(this, query, ...args) as T[];
};
Db.prototype.run = function (this: Db, query: string, ...args: never[]) {
  look(this, query, args);
  return run.call(this, query, ...args);
};

afterAll(() => {
  if (walks.size) throw new Error(`These queries walk through a whole growing table:\n${[...walks].join('\n')}`);
});
