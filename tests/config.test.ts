import { afterEach, describe, expect, it } from "vitest";
import { ConfigError, configWarnings, loadConfig, normaliseUrl } from "../server/config.js";

const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

/** Runs loadConfig with only these variables set (plus VITEST, which stops .env being read). */
function withEnv(vars: Record<string, string>) {
  process.env = { VITEST: "true", ...vars };
  return loadConfig();
}

const PROD = {
  NODE_ENV: "production",
  DATABASE_URL: "postgres://u:p@postgres.railway.internal:5432/railway",
  SESSION_SECRET: "a-very-long-session-secret-0123456789",
  ENCRYPTION_KEY: "a-very-long-encryption-key-0123456789",
  AUTH_MODE: "pilot",
  PILOT_PASSWORD: "a-long-test-password-123",
};

describe("settings", () => {
  it("tidies web addresses", () => {
    expect(normaliseUrl("myapp.up.railway.app/")).toBe("https://myapp.up.railway.app");
    expect(normaliseUrl(" https://connect.example.org// ")).toBe("https://connect.example.org");
    expect(normaliseUrl("http://localhost:8080")).toBe("http://localhost:8080");
    expect(() => normaliseUrl("not a url at all")).toThrow();
  });

  it("fills in the address and volume from Railway's own variables", () => {
    const cfg = withEnv({ ...PROD, RAILWAY_ENVIRONMENT: "production", RAILWAY_PUBLIC_DOMAIN: "afm.up.railway.app", RAILWAY_VOLUME_MOUNT_PATH: "/data" });
    expect(cfg.publicBaseUrl).toBe("https://afm.up.railway.app");
    expect(cfg.mediaBaseUrl).toBe("https://afm.up.railway.app");
    expect(cfg.storage.dir).toBe("/data/files");
    expect(configWarnings(cfg).some((w) => w.includes("volume"))).toBe(false);
  });

  it("keeps media on Railway when people use another domain", () => {
    const cfg = withEnv({ ...PROD, RAILWAY_PUBLIC_DOMAIN: "afm.up.railway.app", PUBLIC_BASE_URL: "connect.apostolicfaith.org.uk" });
    expect(cfg.publicBaseUrl).toBe("https://connect.apostolicfaith.org.uk");
    expect(cfg.mediaBaseUrl).toBe("https://afm.up.railway.app");
  });

  it("warns when files would be lost at the next deploy", () => {
    const cfg = withEnv({ ...PROD, RAILWAY_ENVIRONMENT: "production", RAILWAY_PUBLIC_DOMAIN: "afm.up.railway.app" });
    expect(configWarnings(cfg).join(" ")).toMatch(/no Railway volume/);
  });

  it("lists every missing production setting at once", () => {
    try {
      withEnv({ NODE_ENV: "production" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      const text = (e as ConfigError).message;
      for (const name of ["DATABASE_URL", "SESSION_SECRET", "ENCRYPTION_KEY", "PUBLIC_BASE_URL", "ENTRA_CLIENT_ID"]) expect(text).toContain(name);
    }
  });

  it("rejects a bad address, a short secret and S3 without a bucket", () => {
    const attempt = () => withEnv({ ...PROD, PUBLIC_BASE_URL: "not a url", SESSION_SECRET: "short", STORAGE_DRIVER: "s3" });
    expect(attempt).toThrow(/PUBLIC_BASE_URL "not a url"/);
    expect(attempt).toThrow(/SESSION_SECRET is too short/);
    expect(attempt).toThrow(/S3_BUCKET/);
  });

  it("accepts DATABASE_SSL=no-verify for Railway's public database address", () => {
    expect(withEnv({ ...PROD, PUBLIC_BASE_URL: "x.example.org", DATABASE_SSL: "no-verify" }).databaseSsl).toBe("no-verify");
  });

  it("still runs on a developer's computer with nothing set", () => {
    const cfg = withEnv({});
    expect(cfg.authMode).toBe("dev");
    expect(cfg.publicBaseUrl).toBe("http://localhost:8080");
    expect(cfg.storage.dir).toBe("./data/files");
  });
});
