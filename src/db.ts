import fs from "node:fs";
import path from "node:path";
import { usesPostgres } from "./config.js";

export type SqlParams = ReadonlyArray<unknown>;

export interface Db {
  kind: "sqlite" | "postgres";
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlParams): Promise<{ changes: number }>;
  get<T = Record<string, unknown>>(sql: string, params?: SqlParams): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, params?: SqlParams): Promise<T[]>;
  close(): Promise<void>;
}

function toPg(sql: string): string {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}

export async function openSqlite(filePath: string): Promise<Db> {
  const Database = (await import("better-sqlite3")).default;
  const isMemory = filePath === ":memory:" || filePath === "sqlite::memory:";
  if (!isMemory) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }
  const raw = new Database(isMemory ? ":memory:" : filePath);
  raw.pragma("journal_mode = WAL");
  raw.pragma("foreign_keys = ON");
  return {
    kind: "sqlite",
    async exec(sql: string) {
      raw.exec(sql);
    },
    async run(sql: string, params: SqlParams = []) {
      const info = raw.prepare(sql).run(...params);
      return { changes: info.changes };
    },
    async get<T>(sql: string, params: SqlParams = []) {
      return raw.prepare(sql).get(...params) as T | undefined;
    },
    async all<T>(sql: string, params: SqlParams = []) {
      return raw.prepare(sql).all(...params) as T[];
    },
    async close() {
      raw.close();
    },
  };
}

export async function openPostgres(connectionString: string): Promise<Db> {
  const pgMod = await import("pg");
  const PoolCtor: any = (pgMod as any).Pool || (pgMod as any).default?.Pool || (pgMod as any).default;
  const local = /localhost|127\.0\.0\.1/.test(connectionString);
  const pool = new PoolCtor({
    connectionString,
    max: 8,
    ssl: local ? undefined : { rejectUnauthorized: false },
  });
  return {
    kind: "postgres",
    async exec(sql: string) {
      await pool.query(sql);
    },
    async run(sql: string, params: SqlParams = []) {
      const res = await pool.query(toPg(sql), params as unknown[]);
      return { changes: res.rowCount ?? 0 };
    },
    async get<T>(sql: string, params: SqlParams = []) {
      const res = await pool.query(toPg(sql), params as unknown[]);
      return res.rows[0] as T | undefined;
    },
    async all<T>(sql: string, params: SqlParams = []) {
      const res = await pool.query(toPg(sql), params as unknown[]);
      return res.rows as T[];
    },
    async close() {
      await pool.end();
    },
  };
}

export async function openDb(opts: {
  databaseUrl?: string;
  sqlitePath?: string;
}): Promise<Db> {
  const url = opts.databaseUrl || "";
  if (usesPostgres(url)) {
    return openPostgres(url);
  }
  if (url === "sqlite::memory:" || url === ":memory:") {
    return openSqlite(":memory:");
  }
  if (url.startsWith("sqlite:")) {
    return openSqlite(url.slice("sqlite:".length));
  }
  return openSqlite(opts.sqlitePath || ":memory:");
}
