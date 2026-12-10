import { existsSync } from "node:fs";

// All settings come from environment variables (see .env.example).
// In Azure these are set on the Container App / App Service, with secrets
// referenced from Key Vault.
function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v === undefined || v === "") {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required environment variable ${name}`);
  }
  return v;
}

export type AuthMode = "entra" | "dev" | "pilot";

export interface Config {
  env: string;
  port: number;
  databaseUrl: string;
  databaseSsl: boolean;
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
}

export function loadConfig(): Config {
  // On your own computer, settings can live in a .env file (never commit it).
  if (existsSync(".env") && !process.env.VITEST) process.loadEnvFile(".env");
  const nodeEnv = env("NODE_ENV", "development");
  const authMode = env("AUTH_MODE", nodeEnv === "production" ? "entra" : "dev") as AuthMode;
  if (!["entra", "dev", "pilot"].includes(authMode)) throw new Error(`AUTH_MODE must be entra, dev or pilot, not "${authMode}"`);
  const pilotPassword = env("PILOT_PASSWORD", "");
  if (authMode === "pilot" && pilotPassword.length < 16) {
    throw new Error("AUTH_MODE=pilot needs PILOT_PASSWORD of at least 16 characters (e.g. openssl rand -base64 24)");
  }
  if (nodeEnv === "production" && authMode === "dev") {
    throw new Error("AUTH_MODE=dev is not allowed when NODE_ENV=production");
  }
  return {
    env: nodeEnv,
    port: Number(env("PORT", "8080")),
    databaseUrl: env("DATABASE_URL", "postgres://postgres@localhost:5433/afm_connect"),
    databaseSsl: env("DATABASE_SSL", "false") === "true",
    publicBaseUrl: env("PUBLIC_BASE_URL", "http://localhost:8080").replace(/\/$/, ""),
    sessionSecret: env("SESSION_SECRET", nodeEnv === "production" ? undefined : "dev-session-secret-change-me-0123456789"),
    encryptionKey: env("ENCRYPTION_KEY", nodeEnv === "production" ? undefined : "dev-encryption-key-change-me-0123456789"),
    authMode,
    pilotPassword,
    entra: {
      tenantId: env("ENTRA_TENANT_ID", ""),
      clientId: env("ENTRA_CLIENT_ID", ""),
      clientSecret: env("ENTRA_CLIENT_SECRET", ""),
      allowedDomain: env("ALLOWED_EMAIL_DOMAIN", "apostolicfaith.org.uk").toLowerCase(),
    },
    runWorker: env("RUN_WORKER", "true") === "true",
    workerIntervalSeconds: Number(env("WORKER_INTERVAL_SECONDS", "60")),
    website: {
      liveStatusUrl: env("WEBSITE_LIVE_STATUS_URL", "https://apostolicfaith.org.uk/wp-json/afm/v1/live"),
      sundaySchoolFeedUrl: env("SUNDAY_SCHOOL_FEED_URL", "https://apostolicfaith.org.uk/feed/?post_type=sunday-school"),
      sundaySchoolPageUrl: env("SUNDAY_SCHOOL_PAGE_URL", "https://apostolicfaith.org.uk/sunday-school/"),
    },
    // One Meta app (created once by whoever installs AFM Connect) turns on the
    // one-click "Continue with Facebook" and WhatsApp sign-up buttons.
    meta: {
      appId: env("META_APP_ID", ""),
      appSecret: env("META_APP_SECRET", ""),
      whatsappConfigId: env("META_WHATSAPP_CONFIG_ID", ""),
      apiVersion: env("META_API_VERSION", "v21.0"),
    },
    mediaBaseUrl: env("MEDIA_BASE_URL", env("PUBLIC_BASE_URL", "http://localhost:8080")).replace(/\/$/, ""),
    storage: {
      driver: env("STORAGE_DRIVER", "local") === "s3" ? "s3" : "local",
      dir: env("STORAGE_DIR", "./data/files"),
      s3: {
        bucket: env("S3_BUCKET", ""), endpoint: env("S3_ENDPOINT", "") || undefined, region: env("S3_REGION", "auto"),
        accessKeyId: env("S3_ACCESS_KEY_ID", ""), secretAccessKey: env("S3_SECRET_ACCESS_KEY", ""),
        forcePathStyle: env("S3_FORCE_PATH_STYLE", "false") === "true",
      },
    },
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
  };
}
