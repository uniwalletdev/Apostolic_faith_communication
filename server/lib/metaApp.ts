import { callJson } from "../channels/types.js";
import type { Config } from "../config.js";
import type { Db } from "../db.js";
import { decryptJson, encryptJson } from "./crypto.js";

// The church's one Meta app turns on one-click Facebook, Instagram and WhatsApp.
// A national admin pastes its keys once on the Connections page (the secret is
// stored encrypted); otherwise the Railway variables META_APP_ID etc. are used.

export interface MetaApp {
  appId: string;
  appSecret: string;
  whatsappConfigId: string;
  apiVersion: string;
  source: "page" | "railway" | null;
}

const KEY = "meta_app";
type Saved = { app_id: string; secret_enc?: string; whatsapp_config_id?: string; updated_at?: string };

export async function metaApp(db: Db, cfg: Config): Promise<MetaApp> {
  const saved: Saved | undefined = (await db.query(`select value from settings where key = $1`, [KEY])).rows[0]?.value;
  if (saved?.app_id) {
    const appSecret = saved.secret_enc ? decryptJson<{ secret: string }>(saved.secret_enc, cfg.encryptionKey).secret : "";
    return { appId: saved.app_id, appSecret, whatsappConfigId: saved.whatsapp_config_id ?? "", apiVersion: cfg.meta.apiVersion, source: "page" };
  }
  const m = cfg.meta;
  return { appId: m.appId, appSecret: m.appSecret, whatsappConfigId: m.whatsappConfigId, apiVersion: m.apiVersion, source: m.appId ? "railway" : null };
}

export const metaReady = (m: MetaApp) => !!(m.appId && m.appSecret);

/** Saves the keys. A blank secret keeps the stored one, unless the App ID changed. */
export async function saveMetaApp(db: Db, cfg: Config, b: { app_id: string; app_secret?: string; whatsapp_config_id?: string }) {
  const prev: Saved | undefined = (await db.query(`select value from settings where key = $1`, [KEY])).rows[0]?.value;
  let secret_enc = prev?.app_id === b.app_id ? prev?.secret_enc : undefined;
  if (b.app_secret) secret_enc = encryptJson({ secret: b.app_secret }, cfg.encryptionKey);
  if (!secret_enc) throw new Error("Paste the App secret too.");
  const value: Saved = { app_id: b.app_id, secret_enc, whatsapp_config_id: b.whatsapp_config_id || undefined, updated_at: new Date().toISOString() };
  await db.query(`insert into settings (key, value) values ($1,$2) on conflict (key) do update set value = excluded.value`, [KEY, JSON.stringify(value)]);
}

export async function clearMetaApp(db: Db) {
  await db.query(`delete from settings where key = $1`, [KEY]);
}

/** Points the Meta app's WhatsApp webhook at AFM Connect. Meta calls it straight away to check the verify token. */
export async function setWhatsAppWebhook(f: typeof fetch, cfg: Config, m: MetaApp, verifyToken: string) {
  await callJson(f, `https://graph.facebook.com/${m.apiVersion}/${m.appId}/subscriptions`, {
    method: "POST",
    body: new URLSearchParams({
      object: "whatsapp_business_account", callback_url: `${cfg.mediaBaseUrl}/webhooks/whatsapp`, fields: "messages",
      verify_token: verifyToken, access_token: `${m.appId}|${m.appSecret}`,
    }),
  });
}
