import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db.js";
import { seed } from "./seed.js";

// Usage:
//   npm run migrate                       apply database updates
//   ADMIN_EMAIL=you@apostolicfaith.org.uk npm run seed
//                                         add starting data and make you a national admin

const cmd = process.argv[2];
const cfg = loadConfig();
const db = createPool(cfg.databaseUrl, cfg.databaseSsl);
try {
  await migrate(db);
  if (cmd === "seed") {
    await seed(db, { adminEmail: process.env.ADMIN_EMAIL });
    console.log("Seed complete." + (process.env.ADMIN_EMAIL ? ` ${process.env.ADMIN_EMAIL} is a national admin.` : ""));
  }
} finally {
  await db.end();
}
