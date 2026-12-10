import { buildApp } from "./app.js";
import { ConfigError, configWarnings, loadConfig, type Config } from "./config.js";
import { createPool, migrate, waitForDatabase } from "./db.js";
import { firstRunSetup, seed } from "./seed.js";
import { runNextJob } from "./services/jobs.js";
import { tick } from "./services/worker.js";

// Starts AFM Connect: applies database updates, serves the back office and
// runs the scheduler. One process does everything, which keeps hosting simple.

let cfg: Config;
try {
  cfg = loadConfig();
} catch (e) {
  // A readable list of what to fix, rather than a stack trace.
  console.error(e instanceof ConfigError ? e.message : e);
  process.exit(1);
}
const db = createPool(cfg.databaseUrl, cfg.databaseSsl);
try {
  await waitForDatabase(db);
  await migrate(db);
  // Starting data (locations, lists, modules) is added on every start if missing; it never
  // overwrites edits, and brings existing databases up to date with new modules.
  await seed(db);
  for (const step of await firstRunSetup(db, { adminEmail: process.env.ADMIN_EMAIL })) console.log(`First-run setup: ${step}`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}

const { app, deps } = buildApp({ db, cfg, fetch }, { logger: true });
await app.listen({ port: cfg.port, host: "0.0.0.0" });
app.log.info(`AFM Connect running at ${cfg.publicBaseUrl} (sign-in: ${cfg.authMode}; files: ${cfg.storage.driver === "s3" ? "S3 bucket " + cfg.storage.s3.bucket : cfg.storage.dir}; media address: ${cfg.mediaBaseUrl})`);
for (const w of configWarnings(cfg)) app.log.warn(w);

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
