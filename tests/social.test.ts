import type { FastifyInstance } from "fastify";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../server/app.js";
import { tiktok, x, youtube } from "../server/channels/social.js";
import type { PostRow, PublishContext } from "../server/channels/types.js";
import { loadConfig } from "../server/config.js";
import { createPool, migrate, type Db } from "../server/db.js";
import { decryptJson } from "../server/lib/crypto.js";
import { seed } from "../server/seed.js";

// YouTube, TikTok and X: sign-in and posting, against fake platform servers.

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/afm_connect_test";
const BASE = "https://connect.example.org";
const calls: { url: string; method: string; body: any; headers: Record<string, string> }[] = [];
let rotate = false;

const fakeFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  const headers = Object.fromEntries(new Headers(init?.headers).entries());
  calls.push({ url, method: init?.method ?? "GET", body: init?.body, headers });
  const form = () => new URLSearchParams(String(init?.body));
  if (url === "https://oauth2.googleapis.com/token") return Response.json({ access_token: "G-ACCESS", ...(form().get("code") ? { refresh_token: "G-REFRESH" } : {}) });
  if (url.startsWith("https://www.googleapis.com/youtube/v3/channels")) return Response.json({ items: [{ id: "UC1", snippet: { title: "AFM UK" } }] });
  if (url.startsWith("https://www.googleapis.com/upload/youtube/v3/videos")) return Response.json({ id: "VID1", status: { privacyStatus: "private" } });
  if (url === "https://open.tiktokapis.com/v2/oauth/token/") return Response.json({ access_token: "T-ACCESS", refresh_token: rotate ? "T-REFRESH-2" : "T-REFRESH" });
  if (url.startsWith("https://open.tiktokapis.com/v2/user/info/")) return Response.json({ data: { user: { display_name: "AFM UK TikTok" } } });
  if (url === "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/") return Response.json({ data: { publish_id: "PUB1", upload_url: "https://upload.tiktok.example/put" }, error: { code: "ok", message: "" } });
  if (url === "https://upload.tiktok.example/put") return new Response(null, { status: 201 });
  if (url === "https://api.x.com/2/oauth2/token") return Response.json({ access_token: "X-ACCESS", refresh_token: "X-REFRESH-NEW" });
  if (url === "https://api.x.com/2/users/me") return Response.json({ data: { username: "afmuk" } });
  if (url === "https://api.x.com/2/media/upload") return Response.json({ data: { id: "MEDIA1" } });
  if (url === "https://api.x.com/2/tweets") return Response.json({ data: { id: "TW1" } });
  return new Response("not found", { status: 404 });
};

const post: PostRow = {
  id: "p1", location_id: null, title: "The power of one day", body: "A clip from Sunday's sermon.", link_url: null, image_id: null,
  channels: [], audience_lists: [], whatsapp_buttons: null, expires_at: null,
};
const video = { url: "https://api.example.org/media/v.mp4", filename: "v.mp4", contentType: "video/mp4", size: 4, read: async () => Buffer.from("MP4!") };
const ctx = (secrets: Record<string, string>, config: Record<string, string> = {}) => {
  const saved: Record<string, string>[] = [];
  const c: PublishContext = { db: null as any, publicBaseUrl: BASE, fetch: fakeFetch, connection: { config, secrets }, saveSecrets: async (p) => { saved.push(p); } };
  return { c, saved };
};

describe("posting to YouTube, TikTok and X", () => {
  it("uploads a clip to YouTube as a Short", async () => {
    calls.length = 0;
    const { c } = ctx({ refresh_token: "G-REFRESH", client_id: "gid", client_secret: "gsec" });
    const r = await youtube.publish(c, { post, imageUrl: null, image: null, video });
    expect(r).toMatchObject({ status: "sent", externalId: "VID1", externalUrl: "https://youtube.com/shorts/VID1", detail: "Uploaded as private" });
    const up = calls.find((k) => k.url.includes("/upload/youtube"))!;
    expect(up.headers.authorization).toBe("Bearer G-ACCESS");
    expect(Buffer.from(up.body).toString()).toContain('"title":"The power of one day #Shorts"');
    // Pictures-only posts are left for a volunteer.
    expect((await youtube.publish(c, { post, imageUrl: null, image: null, video: null })).status).toBe("manual");
  });

  it("sends a clip to the TikTok inbox and keeps a rotated refresh token", async () => {
    calls.length = 0; rotate = true;
    const { c, saved } = ctx({ refresh_token: "T-REFRESH", client_key: "tk", client_secret: "ts" });
    const r = await tiktok.publish(c, { post, imageUrl: null, image: null, video });
    rotate = false;
    expect(r).toMatchObject({ status: "sent", externalId: "PUB1" });
    expect(saved).toEqual([{ refresh_token: "T-REFRESH-2" }]);
    const init = calls.find((k) => k.url.includes("video/init"))!;
    expect(JSON.parse(init.body).source_info).toEqual({ source: "FILE_UPLOAD", video_size: 4, chunk_size: 4, total_chunk_count: 1 });
    expect(calls.find((k) => k.method === "PUT")!.headers["content-range"]).toBe("bytes 0-3/4");
  });

  it("posts to X with the picture", async () => {
    calls.length = 0;
    const { c, saved } = ctx({ refresh_token: "X-REFRESH", client_id: "xid", client_secret: "xsec" });
    const image = { bytes: Buffer.from("PNG"), contentType: "image/png", filename: "card.png" };
    const r = await x.publish(c, { post, imageUrl: null, image });
    expect(r).toMatchObject({ status: "sent", externalId: "TW1", externalUrl: "https://x.com/i/web/status/TW1" });
    expect(saved).toEqual([{ refresh_token: "X-REFRESH-NEW" }]);
    expect(calls[0].headers.authorization).toBe("Basic " + Buffer.from("xid:xsec").toString("base64"));
    const tweet = JSON.parse(calls.find((k) => k.url.endsWith("/2/tweets"))!.body);
    expect(tweet.media).toEqual({ media_ids: ["MEDIA1"] });
    expect(tweet.text).toContain("The power of one day");
  });

  it("asks to reconnect when there's no sign-in", async () => {
    await expect(x.publish(ctx({}).c, { post, imageUrl: null, image: null })).rejects.toThrow(/press Connect/);
  });
});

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
  const cfg = {
    ...base, databaseUrl: TEST_DB, publicBaseUrl: BASE,
    google: { clientId: "gid", clientSecret: "gsec" }, tiktok: { clientKey: "tk", clientSecret: "ts" }, xapi: { clientId: "xid", clientSecret: "xsec" },
  };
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
const signIn = async (p: string) => {
  const start = await app.inject({ method: "POST", url: `/api/connect/${p}/start`, headers: { cookie }, payload: { location_id: bexleyId } });
  expect(start.statusCode).toBe(200);
  const url = new URL(start.json().url);
  const cb = await app.inject({ url: `/api/connect/${p}/callback?code=CODE&state=${encodeURIComponent(url.searchParams.get("state")!)}`, headers: { cookie } });
  return { url, location: String(cb.headers.location) };
};

describe("connecting YouTube, TikTok and X", () => {
  it("lists them as one-click with the redirect addresses to register", async () => {
    const o = (await app.inject({ url: "/api/connect/options", headers: { cookie } })).json();
    expect(o).toMatchObject({ youtube: true, tiktok: true, x: true, setup: { youtubeRedirect: `${BASE}/api/connect/youtube/callback`, xRedirect: `${BASE}/api/connect/x/callback` } });
  });

  it("connects YouTube with a lasting Google sign-in", async () => {
    const { url, location } = await signIn("youtube");
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(location).toBe(`${BASE}/connections?connected=youtube`);
    expect(await conn("youtube")).toMatchObject({ label: "AFM UK", status: "connected", config: { channel_id: "UC1" }, secrets: { refresh_token: "G-REFRESH", client_id: "gid" } });
  });

  it("connects TikTok", async () => {
    const { location } = await signIn("tiktok");
    expect(location).toBe(`${BASE}/connections?connected=tiktok`);
    expect(await conn("tiktok")).toMatchObject({ label: "AFM UK TikTok", config: { mode: "inbox" }, secrets: { refresh_token: "T-REFRESH", client_key: "tk" } });
  });

  it("connects X with PKCE, keeping the verifier on the server", async () => {
    calls.length = 0;
    const { url, location } = await signIn("x");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location).toBe(`${BASE}/connections?connected=x`);
    const verifier = new URLSearchParams(String(calls.find((k) => k.url.endsWith("/oauth2/token"))!.body)).get("code_verifier")!;
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(url.searchParams.get("code_challenge"));
    expect(await conn("x")).toMatchObject({ label: "@afmuk", secrets: { refresh_token: "X-REFRESH-NEW" } });
  });

  it("lets a national admin paste app keys on the page, kept encrypted and out of the browser", async () => {
    const bad = await app.inject({ method: "PUT", url: "/api/connect/apps/tiktok", headers: { cookie }, payload: { client_id: "page-tk" } });
    expect(bad.statusCode).toBe(400); // a new app needs its secret
    const put = await app.inject({ method: "PUT", url: "/api/connect/apps/tiktok", headers: { cookie }, payload: { client_id: "page-tk", client_secret: "PAGE-SECRET" } });
    expect(put.statusCode).toBe(200);
    const apps = await app.inject({ url: "/api/connect/apps", headers: { cookie } });
    expect(apps.json().tiktok).toEqual({ client_id: "page-tk", has_secret: true, source: "page", ready: true });
    expect(apps.json().youtube).toMatchObject({ source: "railway" });
    expect(apps.body).not.toContain("PAGE-SECRET");
    const stored = (await db.query(`select value::text as v from settings where key = 'social_apps'`)).rows[0].v;
    expect(stored).not.toContain("PAGE-SECRET");
    // Changing only the ID of the same app keeps the saved secret; sign-in uses the page keys.
    calls.length = 0;
    const { url } = await signIn("tiktok");
    expect(url.searchParams.get("client_key")).toBe("page-tk");
    const tok = new URLSearchParams(String(calls.find((k) => k.url.includes("/oauth/token/"))!.body));
    expect(tok.get("client_secret")).toBe("PAGE-SECRET");
    // Removing them falls back to the Railway variables.
    await app.inject({ method: "DELETE", url: "/api/connect/apps/tiktok", headers: { cookie } });
    expect((await app.inject({ url: "/api/connect/apps", headers: { cookie } })).json().tiktok).toMatchObject({ client_id: "tk", source: "railway" });
  });

  it("refuses a state from another provider or a cancelled sign-in", async () => {
    const start = (await app.inject({ method: "POST", url: "/api/connect/youtube/start", headers: { cookie }, payload: { location_id: bexleyId } })).json();
    const state = new URL(start.url).searchParams.get("state")!;
    const cross = await app.inject({ url: `/api/connect/tiktok/callback?code=C&state=${encodeURIComponent(state)}`, headers: { cookie } });
    expect(String(cross.headers.location)).toContain("connect_error=");
    const cancelled = await app.inject({ url: `/api/connect/x/callback?error=access_denied`, headers: { cookie } });
    expect(String(cancelled.headers.location)).toContain("cancelled");
  });
});
