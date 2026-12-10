// Prints the variables for a new Railway service, with fresh random secrets,
// ready to paste into the service's Variables tab → Raw Editor.
//
// Usage:
//   npm run railway:env -- you@example.com                 test sign-in (pilot) with a shared password
//   npm run railway:env -- you@apostolicfaith.org.uk --entra   Microsoft sign-in (fill in the ENTRA_* values)
//   ... --domain connect.apostolicfaith.org.uk               when people use your own domain (e.g. via Vercel)
//
// Everything else has a sensible default: the Railway domain, the volume path and
// the port are read from Railway's own variables when the service starts.
import { randomBytes } from "node:crypto";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const email = args.find((a) => a.includes("@"));
const entra = flag("--entra");
const domain = option("--domain");

if (!email || flag("--help")) {
  console.error("Give the email of the first admin, e.g. npm run railway:env -- you@apostolicfaith.org.uk [--entra] [--domain connect.example.org]");
  process.exit(1);
}

const secret = (bytes) => randomBytes(bytes).toString("base64url");
const lines = [
  "NODE_ENV=production",
  "DATABASE_URL=${{Postgres.DATABASE_URL}}",
  `SESSION_SECRET=${secret(48)}`,
  `ENCRYPTION_KEY=${secret(48)}`,
  `ADMIN_EMAIL=${email}`,
];
if (domain) lines.push(`PUBLIC_BASE_URL=https://${domain.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`);
let password;
if (entra) {
  lines.push("AUTH_MODE=entra", "ENTRA_TENANT_ID=", "ENTRA_CLIENT_ID=", "ENTRA_CLIENT_SECRET=", `ALLOWED_EMAIL_DOMAIN=${email.split("@")[1]}`);
} else {
  password = secret(18);
  lines.push("AUTH_MODE=pilot", `PILOT_PASSWORD=${password}`);
}

console.log(lines.join("\n"));
console.error(
  "\nPaste the lines above into Railway: your service → Variables → Raw Editor → Update Variables." +
    "\nSave a copy of ENCRYPTION_KEY somewhere safe (a password manager): saved platform connections can't be read without it." +
    (password ? `\nSign in with ${email} and the password ${password} (PILOT_PASSWORD). Test data only.` : "\nFill in the ENTRA_* values from your app registration (docs/DEPLOY-RAILWAY-VERCEL.md, section 2).") +
    "\nIf your database service isn't called Postgres, change ${{Postgres.DATABASE_URL}} to match its name.\n",
);
