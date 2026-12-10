import pg from "pg";
import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export type Db = pg.Pool;
export type Queryable = pg.Pool | pg.PoolClient;

export function createPool(url: string, ssl: boolean): pg.Pool {
  const pool = new pg.Pool({ connectionString: url, ssl: ssl ? { rejectUnauthorized: true } : undefined, max: 10 });
  // An idle connection dropped by the database (e.g. Postgres restarting) must not crash the app;
  // the pool opens a fresh connection on the next query.
  pool.on("error", (e) => console.error("database connection lost:", e.message));
  return pool;
}

export async function tx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

function migrationsDir(): string {
  // Works both from source (server/) and from the compiled build (dist/server/).
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(here, "../db/migrations"), path.resolve(here, "../../db/migrations")];
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error(`Cannot find db/migrations (looked in ${candidates.join(", ")})`);
  return found;
}

/** Applies any SQL files in db/migrations that have not run yet, in name order. */
export async function migrate(pool: pg.Pool, log: (m: string) => void = console.log): Promise<string[]> {
  await pool.query(`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`);
  const dir = migrationsDir();
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set((await pool.query("select name from schema_migrations")).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(path.join(dir, f), "utf8");
    await tx(pool, async (c) => {
      await c.query(sql);
      await c.query("insert into schema_migrations (name) values ($1)", [f]);
    });
    log(`applied migration ${f}`);
    applied.push(f);
  }
  return applied;
}
