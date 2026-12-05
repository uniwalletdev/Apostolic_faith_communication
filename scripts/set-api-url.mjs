// Points the Vercel front end at the API server (e.g. on Railway).
// Usage: npm run vercel:api -- https://afm-connect-production.up.railway.app
import { readFileSync, writeFileSync } from "node:fs";

const url = (process.argv[2] ?? "").replace(/\/$/, "");
if (!/^https:\/\/[a-z0-9.-]+$/i.test(url)) {
  console.error("Give the API address, e.g. npm run vercel:api -- https://afm-connect-production.up.railway.app");
  process.exit(1);
}
const file = new URL("../vercel.json", import.meta.url);
const config = JSON.parse(readFileSync(file, "utf8"));
for (const r of config.rewrites) {
  if (r.destination.startsWith("https://")) r.destination = r.destination.replace(/^https:\/\/[^/]+/, url);
}
writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
console.log(`vercel.json now sends API requests to ${url}. Commit this change, then redeploy on Vercel.`);
