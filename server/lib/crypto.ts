import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Connection secrets (tokens, app passwords) are stored encrypted with
// AES-256-GCM. The key comes from ENCRYPTION_KEY (kept in Azure Key Vault).

function key(secret: string): Buffer {
  return createHash("sha256").update(secret).digest();
}

export function encryptJson(value: unknown, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(secret), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(".");
}

export function decryptJson<T = Record<string, string>>(payload: string, secret: string): T {
  const [v, iv, tag, data] = payload.split(".");
  if (v !== "v1") throw new Error("Unknown secret format");
  const decipher = createDecipheriv("aes-256-gcm", key(secret), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  const out = Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]);
  return JSON.parse(out.toString("utf8")) as T;
}

/** Shows only the last 4 characters of a secret, e.g. "••••3f9a". */
export function mask(value: string | undefined): string {
  if (!value) return "";
  return "••••" + value.slice(-4);
}
