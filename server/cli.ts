import { ConfigError, configWarnings, loadConfig, type Config } from "./config.js";
import { createPool, migrate, waitForDatabase } from "./db.js";
import { seed } from "./seed.js";

// Usage:
//   npm run migrate                       apply database updates
//   ADMIN_EMAIL=you@apostolicfaith.org.uk npm run seed
//                                         add starting data and make you a national admin
//   npm run check  (node dist/server/cli.js check in production)
//                                         check the settings and the database, change nothing

const cmd = process.argv[2];
let cfg: Config;
try {
  cfg = loadConfig();
} catch (e) {
  console.error(e instanceof ConfigError ? e.message : e);
  process.exit(1);
}
if (cmd === "check") {
  console.log(`Settings OK. Address: ${cfg.publicBaseUrl}; media address: ${cfg.mediaBaseUrl}; sign-in: ${cfg.authMode}; files: ${cfg.storage.driver === "s3" ? "S3 bucket " + cfg.storage.s3.bucket : cfg.storage.dir}; Claude: ${cfg.ai.enabled ? "on" : "off"}; speech-to-text: ${cfg.transcription.apiKey ? "on" : "off"}`);
  for (const w of configWarnings(cfg)) console.warn(`Warning: ${w}`);
}
const db = createPool(cfg.databaseUrl, cfg.databaseSsl);
try {
  await waitForDatabase(db, console.log, cmd === "check" ? 1 : 15);
  if (cmd === "check") console.log("Database OK.");
  else await migrate(db);
  if (cmd === "seed") {
    await seed(db, { adminEmail: process.env.ADMIN_EMAIL });
    console.log("Seed complete." + (process.env.ADMIN_EMAIL ? ` ${process.env.ADMIN_EMAIL} is a national admin.` : ""));
  }
} finally {
  await db.end();
}
