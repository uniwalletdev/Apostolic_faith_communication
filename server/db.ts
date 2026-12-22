import pg from "pg";
import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export type Db = pg.Pool;
export type Queryable = pg.Pool | pg.PoolClient;

export function createPool(url: string, ssl: boolean | "no-verify"): pg.Pool {
  const tls = ssl === "no-verify" ? { rejectUnauthorized: false } : ssl ? { rejectUnauthorized: true } : undefined;
  const pool = new pg.Pool({ connectionString: url, ssl: tls, max: 10 });
  // An idle connection dropped by the database (e.g. Postgres restarting) must not crash the app;
  // the pool opens a fresh connection on the next query.
  pool.on("error", (e) => console.error("database connection lost:", e.message));
  // The same for a connection that is in use (the scheduler's lock, a transaction): without a
  // handler on the client itself, Node treats the drop as unhandled and the whole server stops.
  // The query in progress fails with an error instead, and the pool replaces the connection.
  pool.on("connect", (client) => client.on("error", (e) => console.error("database connection lost while in use:", e.message)));
  return pool;
}

/**
 * Waits for the database to answer. On a fresh deploy (Railway, Azure, docker compose)
 * the app can start a few seconds before the database or the private network is ready.
 */
export async function waitForDatabase(pool: pg.Pool, log: (m: string) => void = console.log, attempts = 15): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await pool.query("select 1");
      return;
    } catch (e) {
      const why = (e as Error).message || String(e);
      if (i >= attempts) throw new Error(`Can't reach the database after ${attempts} tries: ${why}. Check DATABASE_URL (and DATABASE_SSL).`);
      log(`Waiting for the database (try ${i} of ${attempts}): ${why}`);
      await new Promise((r) => setTimeout(r, Math.min(2000 * i, 10000)));
    }
  }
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
