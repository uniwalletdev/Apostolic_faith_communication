import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../server/app.js";
import { loadConfig } from "../server/config.js";
import { createPool, migrate, type Db } from "../server/db.js";
import { decryptJson } from "../server/lib/crypto.js";
import { seed } from "../server/seed.js";

// One-click connections, against fake Facebook, WordPress and Telegram servers.

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/afm_connect_test";
const BASE = "https://connect.example.org";
const calls: { url: string; method: string; body: string }[] = [];
const TG = "123456789:AAH-test-token-abcdefghijklmnop";

const fakeFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  calls.push({ url, method: init?.method ?? "GET", body: init?.body ? String(init.body) : "" });
  const u = new URL(url);
  if (u.hostname === "graph.facebook.com") {
    const p = u.pathname.replace(/^\/v[\d.]+/, "");
    if (p === "/oauth/access_token" && u.searchParams.get("grant_type") === "fb_exchange_token") return Response.json({ access_token: "LONG-USER" });
    if (p === "/oauth/access_token" && u.searchParams.get("code") === "WA-CODE") return Response.json({ access_token: "WA-BUSINESS-TOKEN" });
    if (p === "/oauth/access_token") return Response.json({ access_token: "SHORT-USER" });
    if (p === "/me/accounts") return Response.json({ data: [
      { id: "111", name: "AFM UK Bexley", access_token: "PAGE-TOKEN-111", instagram_business_account: { id: "999", username: "afmuk" } },
      { id: "222", name: "Choir Page", access_token: "PAGE-TOKEN-222" },
    ] });
    if (p === "/111") return Response.json({ name: "AFM UK Bexley" });
    if (p === "/999") return Response.json({ username: "afmuk" });
    if (p === "/555/subscribed_apps") return Response.json({ success: true });
    if (p === "/777" ) return Response.json({ display_phone_number: "+44 7868 630451", verified_name: "AFM UK" });
    if (p === "/APPID/subscriptions" || p === "/NEWAPP1/subscriptions") return Response.json({ success: true });
    if (p === "/11111111" && u.searchParams.get("access_token") === "11111111|" + "a".repeat(32)) return Response.json({ id: "11111111" });
    if (p === "/11111111") return Response.json({ error: { message: "Invalid OAuth access token" } }, { status: 400 });
  }
  if (url === "https://church.example/wp-json/") return Response.json({ url: "https://church.example", authentication: { "application-passwords": { endpoints: { authorization: "https://church.example/wp-admin/authorize-application.php" } } } });
  if (url.startsWith("https://church.example/wp-json/wp/v2/users/me")) return Response.json({ id: 1, name: "Editor" });
  if (url === "https://not-wordpress.example/wp-json/") return new Response("nope", { status: 404 });
  if (u.hostname === "api.telegram.org") {
    if (u.pathname.endsWith("/getMe")) return Response.json({ ok: true, result: { username: "afm_posts_bot", first_name: "AFM Posts" } });
    if (u.pathname.endsWith("/getUpdates")) return Response.json({ ok: true, result: [
      { update_id: 1, my_chat_member: { chat: { id: -100123, title: "AFM UK News", type: "channel", username: "afmuknews" }, new_chat_member: { status: "administrator" } } },
    ] });
  }
  return new Response("not found", { status: 404 });
};

let db: Db;
let app: FastifyInstance;
let cookie: string;
let encKey: string;
let bexleyId: string;

beforeAll(async () => {
  db = createPool(TEST_DB, false);
  await db.query("drop schema public cascade; create schema public;");
  await migrate(db, () => {});
  await seed(db, { adminEmail: "admin@apostolicfaith.org.uk" });
  process.env.AUTH_MODE = "dev";
  const base = loadConfig();
  const cfg = { ...base, databaseUrl: TEST_DB, publicBaseUrl: BASE, mediaBaseUrl: "https://api.example.org", meta: { appId: "APPID", appSecret: "APPSECRET", whatsappConfigId: "CFG", apiVersion: "v21.0" } };
  encKey = cfg.encryptionKey;
  app = buildApp({ db, cfg, fetch: fakeFetch }).app;
  await app.ready();
  const res = await app.inject({ method: "POST", url: "/auth/dev-login", payload: { email: "admin@apostolicfaith.org.uk" } });
  cookie = String(res.headers["set-cookie"]).split(";")[0];
  bexleyId = (await db.query(`select id from locations where code='BEXLEY'`)).rows[0].id;
});
afterAll(async () => { await app?.close(); await db?.end(); });

const conn = async (channel: string) => {
  const r = (await db.query(`select * from connections where channel = $1 and location_id = $2`, [channel, bexleyId])).rows[0];
  return r && { ...r, secrets: decryptJson(r.secret_enc, encKey) };
};
const stateOf = (url: string) => new URL(url).searchParams.get("state")!;

describe("one-click connections", () => {
  it("says what can be connected with one click", async () => {
    const o = (await app.inject({ url: "/api/connect/options", headers: { cookie } })).json();
    expect(o).toMatchObject({ meta: true, whatsapp: true, setup: { facebookRedirect: `${BASE}/api/connect/meta/callback` } });
  });

  it("connects Facebook and Instagram from a Facebook sign-in, keeping tokens out of the browser", async () => {
    const start = (await app.inject({ method: "POST", url: "/api/connect/meta/start", headers: { cookie }, payload: { location_id: bexleyId } })).json();
    expect(start.url).toMatch(/^https:\/\/www\.facebook\.com\/v21\.0\/dialog\/oauth\?/);
    expect(new URL(start.url).searchParams.get("scope")).toContain("pages_manage_posts");

    const cb = await app.inject({ url: `/api/connect/meta/callback?code=abc&state=${encodeURIComponent(stateOf(start.url))}`, headers: { cookie } });
    expect(cb.statusCode).toBe(302);
    const pick = new URL(String(cb.headers.location)).searchParams.get("pick")!;
    expect(pick).toBeTruthy();

    const s = await app.inject({ url: `/api/connect/sessions/${pick}`, headers: { cookie } });
    expect(s.json().pages.map((p: any) => p.name)).toEqual(["AFM UK Bexley", "Choir Page"]);
    expect(s.body).not.toContain("PAGE-TOKEN");

    const choose = await app.inject({ method: "POST", url: `/api/connect/sessions/${pick}/choose`, headers: { cookie }, payload: { page_id: "111" } });
    expect(choose.json()).toEqual({ connected: ["facebook", "instagram"], instagramMissing: false });
    const fb = await conn("facebook"), ig = await conn("instagram");
    expect(fb).toMatchObject({ label: "AFM UK Bexley", status: "connected", config: { page_id: "111" }, secrets: { page_token: "PAGE-TOKEN-111" } });
    expect(ig).toMatchObject({ label: "@afmuk", config: { ig_user_id: "999" }, secrets: { access_token: "PAGE-TOKEN-111" } });
    // The choice can only be used once.
    expect((await app.inject({ url: `/api/connect/sessions/${pick}`, headers: { cookie } })).statusCode).toBe(404);
  });

  it("refuses a sign-in that comes back to a different (or no) AFM Connect user", async () => {
    const start = (await app.inject({ method: "POST", url: "/api/connect/meta/start", headers: { cookie }, payload: { location_id: bexleyId } })).json();
    const cb = await app.inject({ url: `/api/connect/meta/callback?code=abc&state=${encodeURIComponent(stateOf(start.url))}` });
    expect(String(cb.headers.location)).toContain("connect_error=");
    const forged = await app.inject({ url: `/api/connect/meta/callback?code=abc&state=not-a-real-state`, headers: { cookie } });
    expect(String(forged.headers.location)).toContain("connect_error=");
  });

  it("connects WhatsApp from Embedded Signup and points the webhook at AFM Connect", async () => {
    calls.length = 0;
    const r = await app.inject({ method: "POST", url: "/api/connect/whatsapp", headers: { cookie }, payload: { location_id: bexleyId, code: "WA-CODE", phone_number_id: "777", waba_id: "555", coexistence: true } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ name: "AFM UK", webhook: "Webhook set automatically." });
    const wa = await conn("whatsapp");
    expect(wa).toMatchObject({ config: { phone_number_id: "777", waba_id: "555", display_number: "447868630451" }, secrets: { access_token: "WA-BUSINESS-TOKEN", app_secret: "APPSECRET" } });
    expect(calls.some((c) => c.url.includes("/register"))).toBe(false); // Coexistence numbers are already registered
    const sub = calls.find((c) => c.url.includes("/APPID/subscriptions"))!;
    expect(new URLSearchParams(sub.body).get("callback_url")).toBe("https://api.example.org/webhooks/whatsapp");
    // The verify token we chose answers Meta's webhook check.
    const token = new URLSearchParams(sub.body).get("verify_token");
    const verify = await app.inject({ url: `/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=42` });
    expect(verify.body).toBe("42");
  });

  it("connects a WordPress website through its Approve screen", async () => {
    const bad = await app.inject({ method: "POST", url: "/api/connect/website/start", headers: { cookie }, payload: { location_id: bexleyId, site_url: "not-wordpress.example" } });
    expect(bad.statusCode).toBe(400);
    const start = (await app.inject({ method: "POST", url: "/api/connect/website/start", headers: { cookie }, payload: { location_id: bexleyId, site_url: "church.example/" } })).json();
    const u = new URL(start.url);
    expect(u.origin + u.pathname).toBe("https://church.example/wp-admin/authorize-application.php");
    const success = new URL(u.searchParams.get("success_url")!);
    const cb = await app.inject({ url: `${success.pathname}${success.search}&site_url=https%3A%2F%2Fchurch.example&user_login=editor&password=abcd+efgh+ijkl`, headers: { cookie } });
    expect(String(cb.headers.location)).toBe(`${BASE}/connections?connected=website`);
    expect(await conn("website")).toMatchObject({ label: "church.example", config: { site_url: "https://church.example", username: "editor" }, secrets: { app_password: "abcd efgh ijkl" } });
  });

  it("finds the Telegram channel the bot was added to", async () => {
    const r = (await app.inject({ method: "POST", url: "/api/connect/telegram/check", headers: { cookie }, payload: { token: TG } })).json();
    expect(r).toEqual({ bot: { username: "afm_posts_bot", name: "AFM Posts" }, chats: [{ id: "-100123", title: "AFM UK News", type: "channel", username: "afmuknews", admin: true }] });
    const bad = await app.inject({ method: "POST", url: "/api/connect/telegram/check", headers: { cookie }, payload: { token: "hello" } });
    expect(bad.statusCode).toBe(400);
  });

  it("saves the church's Meta app keys on the page after checking them with Meta", async () => {
    const bad = await app.inject({ method: "PUT", url: "/api/connect/meta-app", headers: { cookie }, payload: { app_id: "11111111", app_secret: "b".repeat(32) } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/didn't accept/);
    const ok = await app.inject({ method: "PUT", url: "/api/connect/meta-app", headers: { cookie }, payload: { app_id: "11111111", app_secret: "a".repeat(32), whatsapp_config_id: "4242" } });
    expect(ok.statusCode).toBe(200);
    const got = (await app.inject({ url: "/api/connect/meta-app", headers: { cookie } })).json();
    expect(got).toEqual({ app_id: "11111111", has_secret: true, whatsapp_config_id: "4242", source: "page", ready: true });
    expect(JSON.stringify(got)).not.toContain("aaaa");
    const o = (await app.inject({ url: "/api/connect/options", headers: { cookie } })).json();
    expect(o).toMatchObject({ meta: true, whatsapp: true, metaAppId: "11111111", whatsappConfigId: "4242" });
    await app.inject({ method: "DELETE", url: "/api/connect/meta-app", headers: { cookie } });
    expect((await app.inject({ url: "/api/connect/meta-app", headers: { cookie } })).json()).toMatchObject({ app_id: "APPID", source: "railway" });
  });

  it("connects WhatsApp by hand with only the Phone number ID and a token", async () => {
    calls.length = 0;
    const r = await app.inject({ method: "PUT", url: "/api/connections", headers: { cookie }, payload: { location_id: bexleyId, channel: "whatsapp", config: { phone_number_id: "777" }, secrets: { access_token: "HAND-TOKEN" } } });
    expect(r.statusCode).toBe(200);
    expect(r.json().note).toBe("Webhook set automatically.");
    const wa = await conn("whatsapp");
    expect(wa).toMatchObject({ label: "AFM UK", config: { phone_number_id: "777", display_number: "447868630451", api_version: "v21.0" }, secrets: { access_token: "HAND-TOKEN", app_secret: "APPSECRET" } });
    expect(wa.secrets.verify_token).toBeTruthy();
    const sub = calls.find((c) => c.url.includes("/APPID/subscriptions"))!;
    expect(new URLSearchParams(sub.body).get("verify_token")).toBe(wa.secrets.verify_token);
    // A wrong ID is refused straight away with a plain explanation.
    const wrong = await app.inject({ method: "PUT", url: "/api/connections", headers: { cookie }, payload: { location_id: bexleyId, channel: "whatsapp", config: { phone_number_id: "31337" }, secrets: { access_token: "HAND-TOKEN" } } });
    expect(wrong.statusCode).toBe(400);
  });
});
