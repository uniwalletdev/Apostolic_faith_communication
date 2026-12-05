import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db.js";
import { runNextJob } from "./services/jobs.js";
import { tick } from "./services/worker.js";

// Starts AFM Connect: applies database updates, serves the back office and
// runs the scheduler. One process does everything, which keeps hosting simple.

const cfg = loadConfig();
const db = createPool(cfg.databaseUrl, cfg.databaseSsl);
await migrate(db);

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
      if (Object.values(result).some((v) => typeof v === "string" ? v.startsWith("error") || v.includes("created") || v === "imported" : v > 0)) app.log.info({ result }, "scheduler");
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
