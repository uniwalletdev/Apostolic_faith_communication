import { existsSync } from "node:fs";

// All settings come from environment variables (see .env.example).
// On Railway, several are filled in automatically from Railway's own variables
// (public domain, volume path), so a first deploy needs only a handful.
// In Azure these are set on the Container App / App Service, with secrets
// referenced from Key Vault.

/** Thrown when settings are missing or wrong. Lists every problem at once, not just the first. */
export class ConfigError extends Error {
  constructor(public problems: string[]) {
    super(
      "AFM Connect can't start: its settings need attention.\n" +
        problems.map((p) => `  - ${p}`).join("\n") +
        "\nSet these as variables on the service (Railway: the service's Variables tab), then redeploy. See docs/DEPLOY-RAILWAY-VERCEL.md.",
    );
    this.name = "ConfigError";
  }
}

/** Accepts "connect.example.org", "https://connect.example.org/" or "http://localhost:8080"; returns "https://connect.example.org". */
export function normaliseUrl(value: string): string {
  const v = value.trim();
  const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  const url = new URL(withScheme); // throws on nonsense
  if (!url.hostname.includes(".") && url.hostname !== "localhost") throw new Error("not a web address");
  return withScheme.replace(/\/+$/, "");
}

function raw(name: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v.trim() === "" ? undefined : v.trim();
}

export type AuthMode = "entra" | "dev" | "pilot";

export interface Config {
  env: string;
  port: number;
  databaseUrl: string;
  /** true: TLS with a verified certificate; "no-verify": TLS without checking the certificate (e.g. Railway's public TCP proxy); false: no TLS. */
  databaseSsl: boolean | "no-verify";
  publicBaseUrl: string;
  sessionSecret: string;
  encryptionKey: string;
  authMode: AuthMode;
  pilotPassword: string;
  entra: { tenantId: string; clientId: string; clientSecret: string; allowedDomain: string };
  runWorker: boolean;
  workerIntervalSeconds: number;
  website: { liveStatusUrl: string; sundaySchoolFeedUrl: string; sundaySchoolPageUrl: string };
  /** Address platforms and uploads use to reach files directly (the API server, e.g. on Railway). Defaults to publicBaseUrl. */
  mediaBaseUrl: string;
  meta: { appId: string; appSecret: string; whatsappConfigId: string; apiVersion: string };
  /** One-click YouTube, TikTok and X: each needs an app made once by whoever installs AFM Connect. */
  google: { clientId: string; clientSecret: string };
  tiktok: { clientKey: string; clientSecret: string };
  xapi: { clientId: string; clientSecret: string };
  /** Clerk sign-in, offered alongside the main sign-in when both keys are set. */
  clerk: { publishableKey: string; secretKey: string };
  storage: {
    driver: "local" | "s3";
    dir: string;
    s3: { bucket: string; endpoint?: string; region: string; accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean };
  };
  ai: { model: string; effort: "low" | "medium" | "high"; enabled: boolean };
  transcription: { url: string; apiKey: string; model: string };
  ffmpegPath: string;
  ffprobePath: string;
  runJobs: boolean;
  /** Running on Railway (detected from Railway's own variables). */
  onRailway: boolean;
  /** A Railway volume is attached (RAILWAY_VOLUME_MOUNT_PATH is set). */
  hasVolume: boolean;
}

export function loadConfig(): Config {
  // On your own computer, settings can live in a .env file (never commit it).
  if (existsSync(".env") && !process.env.VITEST) process.loadEnvFile(".env");
  const problems: string[] = [];
  const env = (name: string, fallback: string): string => raw(name) ?? fallback;
  const nodeEnv = env("NODE_ENV", "development");
  const prod = nodeEnv === "production";
  /** Required in production; a development fallback is used elsewhere. */
  const secret = (name: string, devFallback: string, hint: string): string => {
    const v = raw(name);
    if (v === undefined) {
      if (prod) problems.push(`${name} is missing: ${hint}`);
      return devFallback;
    }
    if (prod && v.length < 16) problems.push(`${name} is too short (${v.length} characters): use at least 16, e.g. openssl rand -base64 48`);
    return v;
  };
  const url = (name: string, value: string): string => {
    try { return normaliseUrl(value); } catch {
      problems.push(`${name} "${value}" is not a web address (expected something like https://connect.example.org)`);
      return "http://localhost:8080";
    }
  };

  // Railway sets RAILWAY_PUBLIC_DOMAIN once a domain is generated for the service.
  const railwayDomain = raw("RAILWAY_PUBLIC_DOMAIN");
  const onRailway = !!(raw("RAILWAY_ENVIRONMENT") || raw("RAILWAY_ENVIRONMENT_NAME") || raw("RAILWAY_PROJECT_ID"));

  const authMode = env("AUTH_MODE", prod ? "entra" : "dev") as AuthMode;
  if (!["entra", "dev", "pilot"].includes(authMode)) problems.push(`AUTH_MODE must be entra, dev or pilot, not "${authMode}"`);
  if (prod && authMode === "dev") problems.push("AUTH_MODE=dev is not allowed when NODE_ENV=production: use pilot (test sign-in) or entra (Microsoft)");
  const pilotPassword = env("PILOT_PASSWORD", "");
  if (authMode === "pilot" && pilotPassword.length < 16) {
    problems.push("AUTH_MODE=pilot needs PILOT_PASSWORD of at least 16 characters (e.g. openssl rand -base64 24)");
  }
  const entra = {
    tenantId: env("ENTRA_TENANT_ID", ""),
    clientId: env("ENTRA_CLIENT_ID", ""),
    clientSecret: env("ENTRA_CLIENT_SECRET", ""),
    allowedDomain: env("ALLOWED_EMAIL_DOMAIN", "apostolicfaith.org.uk").toLowerCase(),
  };
  if (authMode === "entra") {
    const missing = (["ENTRA_TENANT_ID", "ENTRA_CLIENT_ID", "ENTRA_CLIENT_SECRET"] as const).filter((n) => !raw(n));
    if (missing.length) problems.push(`AUTH_MODE=entra (Microsoft sign-in) needs ${missing.join(", ")}. To try it out first, set AUTH_MODE=pilot and PILOT_PASSWORD instead`);
  }

  const databaseUrl = raw("DATABASE_URL");
  if (prod && !databaseUrl) problems.push("DATABASE_URL is missing: on Railway, add a PostgreSQL database and set DATABASE_URL to ${{Postgres.DATABASE_URL}}");
  const sslSetting = env("DATABASE_SSL", "false").toLowerCase();
  if (!["true", "false", "no-verify"].includes(sslSetting)) problems.push(`DATABASE_SSL must be true, false or no-verify, not "${sslSetting}"`);

  const publicBaseUrl = url("PUBLIC_BASE_URL", raw("PUBLIC_BASE_URL") ?? railwayDomain ?? "http://localhost:8080");
  if (prod && !raw("PUBLIC_BASE_URL") && !railwayDomain) {
    problems.push("PUBLIC_BASE_URL is missing: the address people open, e.g. https://connect.apostolicfaith.org.uk (on Railway, generating a domain under Settings → Networking fills this in)");
  }
  // Platforms fetch clips from here and big uploads go here: the API server itself, not Vercel.
  const mediaBaseUrl = url("MEDIA_BASE_URL", raw("MEDIA_BASE_URL") ?? railwayDomain ?? publicBaseUrl);

  const storageDriver = env("STORAGE_DRIVER", "local");
  if (!["local", "s3"].includes(storageDriver)) problems.push(`STORAGE_DRIVER must be local or s3, not "${storageDriver}"`);
  const volume = raw("RAILWAY_VOLUME_MOUNT_PATH");
  const storageDir = raw("STORAGE_DIR") ?? (volume ? `${volume.replace(/\/+$/, "")}/files` : env("DEFAULT_STORAGE_DIR", "./data/files"));
  const s3 = {
    bucket: env("S3_BUCKET", ""), endpoint: raw("S3_ENDPOINT"), region: env("S3_REGION", "auto"),
    accessKeyId: env("S3_ACCESS_KEY_ID", ""), secretAccessKey: env("S3_SECRET_ACCESS_KEY", ""),
    forcePathStyle: env("S3_FORCE_PATH_STYLE", "false") === "true",
  };
  if (storageDriver === "s3") {
    const missing = (["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const).filter((n) => !raw(n));
    if (missing.length) problems.push(`STORAGE_DRIVER=s3 needs ${missing.join(", ")}`);
  }

  const number = (name: string, fallback: number): number => {
    const v = Number(env(name, String(fallback)));
    if (!Number.isFinite(v) || v <= 0) { problems.push(`${name} must be a positive number`); return fallback; }
    return v;
  };

  const cfg: Config = {
    env: nodeEnv,
    port: number("PORT", 8080),
    databaseUrl: databaseUrl ?? "postgres://postgres@localhost:5433/afm_connect",
    databaseSsl: sslSetting === "no-verify" ? "no-verify" : sslSetting === "true",
    publicBaseUrl,
    sessionSecret: secret("SESSION_SECRET", "dev-session-secret-change-me-0123456789", "a long random string (openssl rand -base64 48)"),
    encryptionKey: secret("ENCRYPTION_KEY", "dev-encryption-key-change-me-0123456789", "a long random string that encrypts platform tokens; keep a copy safe and never change it"),
    authMode,
    pilotPassword,
    entra,
    runWorker: env("RUN_WORKER", "true") === "true",
    workerIntervalSeconds: number("WORKER_INTERVAL_SECONDS", 60),
    website: {
      liveStatusUrl: env("WEBSITE_LIVE_STATUS_URL", "https://apostolicfaith.org.uk/wp-json/afm/v1/live"),
      sundaySchoolFeedUrl: env("SUNDAY_SCHOOL_FEED_URL", "https://apostolicfaith.org.uk/feed/?post_type=sunday-school"),
      sundaySchoolPageUrl: env("SUNDAY_SCHOOL_PAGE_URL", "https://apostolicfaith.org.uk/sunday-school/"),
    },
    // One Meta app (created once by whoever installs AFM Connect) turns on the
    // one-click "Continue with Facebook" and WhatsApp sign-up buttons.
    google: { clientId: env("GOOGLE_CLIENT_ID", ""), clientSecret: env("GOOGLE_CLIENT_SECRET", "") },
    tiktok: { clientKey: env("TIKTOK_CLIENT_KEY", ""), clientSecret: env("TIKTOK_CLIENT_SECRET", "") },
    xapi: { clientId: env("X_CLIENT_ID", ""), clientSecret: env("X_CLIENT_SECRET", "") },
    clerk: {
      publishableKey: env("CLERK_PUBLISHABLE_KEY", env("VITE_CLERK_PUBLISHABLE_KEY", env("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", ""))).trim(),
      secretKey: env("CLERK_SECRET_KEY", "").trim(),
    },
    meta: {
      appId: env("META_APP_ID", ""),
      appSecret: env("META_APP_SECRET", ""),
      whatsappConfigId: env("META_WHATSAPP_CONFIG_ID", ""),
      apiVersion: env("META_API_VERSION", "v21.0"),
    },
    mediaBaseUrl,
    storage: { driver: storageDriver === "s3" ? "s3" : "local", dir: storageDir, s3 },
    // Claude picks the best sermon moments when ANTHROPIC_API_KEY is set; otherwise a keyword method is used.
    ai: {
      model: env("AI_MODEL", "claude-opus-5-5"),
      effort: env("AI_EFFORT", "medium") as "low" | "medium" | "high",
      enabled: !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
    },
    // Speech-to-text: any OpenAI-compatible transcription endpoint (OpenAI Whisper, Groq…). Optional.
    transcription: {
      url: env("TRANSCRIBE_API_URL", "https://api.openai.com/v1/audio/transcriptions"),
      apiKey: env("TRANSCRIBE_API_KEY", ""),
      model: env("TRANSCRIBE_MODEL", "whisper-1"),
    },
    ffmpegPath: env("FFMPEG_PATH", "ffmpeg"),
    ffprobePath: env("FFPROBE_PATH", "ffprobe"),
    runJobs: env("RUN_JOBS", env("RUN_WORKER", "true")) === "true",
    onRailway,
    hasVolume: !!volume,
  };
  if (problems.length) throw new ConfigError(problems);
  return cfg;
}

/** Things that work but are probably not what was meant. Logged at start-up. */
export function configWarnings(cfg: Config): string[] {
  const w: string[] = [];
  if (cfg.onRailway && cfg.storage.driver === "local" && !cfg.hasVolume) {
    w.push(`Sermon videos and clips are saved in ${cfg.storage.dir} with no Railway volume attached: they will be lost at the next deploy. Add a volume mounted at /data, or use STORAGE_DRIVER=s3.`);
  }
  if (cfg.env === "production" && !cfg.publicBaseUrl.startsWith("https://")) {
    w.push(`PUBLIC_BASE_URL is ${cfg.publicBaseUrl}: sign-in cookies are only marked secure on an https:// address.`);
  }
  if (!!cfg.clerk.publishableKey !== !!cfg.clerk.secretKey) {
    w.push(`Clerk sign-in is off: ${cfg.clerk.secretKey ? "CLERK_PUBLISHABLE_KEY" : "CLERK_SECRET_KEY"} is missing. Add both keys from the Clerk dashboard (API keys).`);
  }
  if (cfg.authMode === "pilot" && cfg.env === "production") {
    w.push("Sign-in is in pilot mode (one shared test password). Use test data only; switch to AUTH_MODE=entra before real members join.");
  }
  return w;
}
