// DB adapter: D1 (db.batch, never interactive transaction) + better-sqlite3 (transaction).
// Drizzle schema.ts is the canonical table definition; queries use parameterized SQL
// through this adapter so the exact same code runs on D1 and VPS SQLite.
export type Row = Record<string, any>;
export interface Stmt { sql: string; params?: unknown[] }
export interface Database {
  all<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  first(sql: string, params?: unknown[]): Promise<any>;
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  /** Atomic batch; resolves per-statement affected-row counts so CAS
   *  callers can detect a lost race instead of assuming success. */
  batch(stmts: Stmt[]): Promise<{ changes: number }[]>;
}
export function d1Adapter(d1: D1Database): Database {
  return {
    async all(sql, params = []) {
      const r = await d1.prepare(sql).bind(...params).all();
      return r.results as any;
    },
    async first(sql, params = []) {
      return (await d1.prepare(sql).bind(...params).first()) as any;
    },
    async run(sql, params = []) {
      const r = await d1.prepare(sql).bind(...params).run();
      return { changes: r.meta?.changes ?? 0 };
    },
    async batch(stmts) {
      if (!stmts.length) return [];
      const results = await d1.batch(stmts.map((s) => d1.prepare(s.sql).bind(...(s.params ?? []))));
      return results.map((r: any) => ({ changes: r.meta?.changes ?? 0 }));
    },
  };
}
export function sqliteAdapter(sqlite: any): Database {
  sqlite.pragma('foreign_keys = ON');
  return {
    async all(sql, params = []) { return sqlite.prepare(sql).all(...params); },
    async first(sql, params = []) { return sqlite.prepare(sql).get(...params) ?? null; },
    async run(sql, params = []) {
      const r = sqlite.prepare(sql).run(...params);
      return { changes: r.changes };
    },
    async batch(stmts) {
      const tx = sqlite.transaction((list: Stmt[]) =>
        list.map((s) => ({ changes: sqlite.prepare(s.sql).run(...(s.params ?? [])).changes })));
      return tx(stmts);
    },
  };
}
