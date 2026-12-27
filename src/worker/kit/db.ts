type Value = string | number | null | ArrayBuffer;

/** Thin wrapper over the Durable Object's SQLite. Counts rows, because rows are what the free plan limits. */
export class Db {
  rowsRead = 0;
  rowsWritten = 0;
  private readonly storage: DurableObjectStorage;
  constructor(storage: DurableObjectStorage) {
    this.storage = storage;
  }

  all<T>(query: string, ...args: Value[]): T[] {
    const cursor = this.storage.sql.exec(query, ...args);
    const rows = cursor.toArray();
    this.rowsRead += cursor.rowsRead;
    this.rowsWritten += cursor.rowsWritten;
    return rows as T[];
  }
  one<T>(query: string, ...args: Value[]): T | null {
    return this.all<T>(query, ...args)[0] ?? null;
  }
  /** Returns how many rows matched, so callers can tell whether a conditional update won. */
  run(query: string, ...args: Value[]): number {
    const cursor = this.storage.sql.exec(query, ...args);
    cursor.toArray();
    this.rowsRead += cursor.rowsRead;
    this.rowsWritten += cursor.rowsWritten;
    return this.storage.sql.exec<{ n: number }>('SELECT changes() AS n').one().n;
  }
  insert(table: string, row: Record<string, Value>): void {
    const keys = Object.keys(row);
    this.run(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...Object.values(row));
  }
  /** Everything inside is saved together or not at all. */
  tx<T>(work: () => T): T {
    return this.storage.transactionSync(work);
  }
}

export const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');
