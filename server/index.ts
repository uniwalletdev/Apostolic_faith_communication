import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db.js";
import { seed } from "./seed.js";
import { runNextJob } from "./services/jobs.js";
import { tick } from "./services/worker.js";

// Starts AFM Connect: applies database updates, serves the back office and
// runs the scheduler. One process does everything, which keeps hosting simple.

const cfg = loadConfig();
const db = createPool(cfg.databaseUrl, cfg.databaseSsl);
// If the database is restarting when the app starts, wait for it rather than crash.
for (let attempt = 1; ; attempt++) {
  try { await migrate(db); break; } catch (e) {
    if (attempt >= 10) throw e;
    console.error(`database not ready (${(e as Error).message}); retrying in ${attempt * 3}s`);
    await new Promise((r) => setTimeout(r, attempt * 3000));
  }
}
// Starting data (locations, lists, modules) is added on every start if missing; it never
// overwrites edits. ADMIN_EMAIL (optional) makes that person a national admin, so a new
// deployment needs no shell access: set the variable, deploy, sign in.
await seed(db, { adminEmail: process.env.ADMIN_EMAIL || undefined });

const { app, deps } = buildApp({ db, cfg, fetch }, { logger: true });
await app.listen({ port: cfg.port, host: "0.0.0.0" });
app.log.info(`AFM Connect running at ${cfg.publicBaseUrl} (sign-in: ${cfg.authMode})`);

if (cfg.runWorker) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const result = await tick(deps);
      if (Object.values(result).some((v) => typeof v === "string" ? v.startsWith("error") || v.includes("created") || v.startsWith("imported") : v > 0)) app.log.info({ result }, "scheduler");
    } catch (e) {
      app.log.error({ err: (e as Error).message }, "scheduler tick failed");
    } finally {
      running = false;
    }
  };
  setInterval(run, cfg.workerIntervalSeconds * 1000);
  setTimeout(run, 5000);
}

// Sermon clip jobs (download, speech-to-text, choosing moments, cutting video): one at a time.
if (cfg.runJobs) {
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { while (await runNextJob(deps)) { /* keep going while there is work */ } }
    catch (e) { app.log.error({ err: (e as Error).message }, "job runner failed"); }
    finally { busy = false; }
  }, 5000);
}

const stop = async () => { await app.close(); await db.end(); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
