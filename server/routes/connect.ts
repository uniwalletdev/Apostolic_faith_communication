import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { HttpError, requireCan } from "../auth.js";
import { plugin } from "../channels/index.js";
import { lookupNumber } from "../channels/whatsapp.js";
import { callJson } from "../channels/types.js";
import { decryptJson, encryptJson } from "../lib/crypto.js";
import { clearMetaApp, metaApp, metaReady, saveMetaApp, setWhatsAppWebhook } from "../lib/metaApp.js";
import type { Deps } from "../services/publish.js";
import { audit, nullableUuid, user, uuid } from "./util.js";

// One-click connections. Instead of copying IDs and tokens out of developer
// dashboards, staff press "Connect", sign in to the platform and pick the
// church account. AFM Connect fetches the IDs and long-lasting tokens itself.
//
//   Facebook + Instagram  Facebook sign-in, then pick the church Page
//   WhatsApp              Meta's Embedded Signup pop-up (keeps the Business app)
//   Website (WordPress)   WordPress's own "Approve" screen for app passwords
//   Telegram              paste the bot token; we find the channel ourselves
//   YouTube / TikTok / X  sign in to the church account (OAuth); we keep a refresh token
//
// Facebook and WhatsApp need one Meta app, set up once when AFM Connect is
// installed: its keys are pasted on the Connections page (or set as META_APP_ID /
// META_APP_SECRET in Railway); see docs/CONNECTIONS.md.

const enc = (s: string) => new TextEncoder().encode(s);
type Social = "youtube" | "tiktok" | "x";
const SOCIALS = ["youtube", "tiktok", "x"] as const;
const META_SCOPES = ["pages_show_list", "pages_manage_posts", "pages_read_engagement", "business_management", "instagram_basic", "instagram_content_publish"];
const WP_APP_ID = "7f4a6c1e-2b0d-4a8e-9c53-afc0c0ec7e01"; // fixed id so WordPress groups AFM Connect's passwords

interface MetaPage { id: string; name: string; access_token: string; picture?: { data?: { url?: string } }; instagram_business_account?: { id: string; username?: string } }

export function connectRoutes(app: FastifyInstance, deps: Deps) {
  const { db, cfg } = deps;
  const graph = `https://graph.facebook.com/${cfg.meta.apiVersion}`;
  const meta = () => metaApp(db, cfg);

  // ---------------------------------------------------------------- The church's Meta app keys (pasted once)

  app.get("/api/connect/meta-app", async (req) => {
    requireCan(req, "manage", null);
    const m = await meta();
    return { app_id: m.appId, has_secret: !!m.appSecret, whatsapp_config_id: m.whatsappConfigId, source: m.source, ready: metaReady(m) };
  });

  app.put("/api/connect/meta-app", async (req) => {
    const u = requireCan(req, "manage", null);
    const b = z.object({
      app_id: z.string().trim().regex(/^\d{5,30}$/, "The App ID is a long number, found in App settings › Basic."),
      app_secret: z.string().trim().max(200).optional(),
      whatsapp_config_id: z.string().trim().regex(/^\d*$/, "The Configuration ID is a long number, found in WhatsApp › Embedded Signup.").optional(),
    }).parse(req.body);
    if (b.app_secret && !/^[0-9a-f]{32}$/i.test(b.app_secret)) throw new HttpError(400, "That doesn't look like an App secret. It is 32 letters and numbers, under App settings › Basic › App secret › Show.");
    // Check the ID and secret belong together before saving them.
    const cur = await meta();
    const secret = b.app_secret || (cur.appId === b.app_id ? cur.appSecret : "");
    if (!secret) throw new HttpError(400, "Paste the App secret too.");
    try {
      await callJson(deps.fetch, `${graph}/${b.app_id}?fields=id&access_token=${encodeURIComponent(`${b.app_id}|${secret}`)}`);
    } catch {
      throw new HttpError(400, "Meta didn't accept that App ID and App secret together. Copy both again from App settings › Basic.");
    }
    await saveMetaApp(db, cfg, { app_id: b.app_id, app_secret: b.app_secret, whatsapp_config_id: b.whatsapp_config_id });
    await audit(deps, u, "update", "app_keys", "meta", { app_id: b.app_id });
    return { ok: true };
  });

  app.delete("/api/connect/meta-app", async (req) => {
    const u = requireCan(req, "manage", null);
    await clearMetaApp(db);
    await audit(deps, u, "delete", "app_keys", "meta");
    return { ok: true };
  });

  // ---------------------------------------------------------------- Developer app keys for YouTube, TikTok and X
  // A national admin can paste them on the Connections page (secret stored encrypted);
  // otherwise the Railway variables are used.
  type AppKeys = { id: string; secret: string; source: "page" | "railway" | null };
  const SOCIAL_APPS = "social_apps";
  const savedApps = async (): Promise<Record<string, { client_id: string; secret_enc?: string; updated_at?: string }>> =>
    (await db.query(`select value from settings where key = $1`, [SOCIAL_APPS])).rows[0]?.value ?? {};
  async function appKeys(p: Social): Promise<AppKeys> {
    const saved = (await savedApps())[p];
    if (saved?.client_id) {
      const secret = saved.secret_enc ? decryptJson<{ secret: string }>(saved.secret_enc, cfg.encryptionKey).secret : "";
      return { id: saved.client_id, secret, source: "page" };
    }
    const [id, secret] = p === "youtube" ? [cfg.google.clientId, cfg.google.clientSecret]
      : p === "tiktok" ? [cfg.tiktok.clientKey, cfg.tiktok.clientSecret] : [cfg.xapi.clientId, cfg.xapi.clientSecret];
    return { id, secret, source: id ? "railway" : null };
  }
  const ready = (p: Social, k: AppKeys) => !!k.id && (p === "x" || !!k.secret);

  app.get("/api/connect/apps", async (req) => {
    requireCan(req, "manage", null);
    const out: Record<string, { client_id: string; has_secret: boolean; source: AppKeys["source"]; ready: boolean }> = {};
    for (const p of SOCIALS) {
      const k = await appKeys(p);
      out[p] = { client_id: k.id, has_secret: !!k.secret, source: k.source, ready: ready(p, k) };
    }
    return out;
  });

  app.put<{ Params: { provider: string } }>("/api/connect/apps/:provider", async (req) => {
    const u = requireCan(req, "manage", null);
    const p = z.enum(SOCIALS).parse(req.params.provider);
    const b = z.object({ client_id: z.string().trim().min(4, "Paste the client ID").max(300), client_secret: z.string().trim().max(500).optional() }).parse(req.body);
    const all = await savedApps();
    const prev = all[p];
    let secret_enc = prev?.secret_enc;
    if (b.client_secret) secret_enc = encryptJson({ secret: b.client_secret }, cfg.encryptionKey);
    else if (prev?.client_id !== b.client_id) secret_enc = undefined; // a new app needs its own secret
    if (p !== "x" && !secret_enc) throw new HttpError(400, "Paste the client secret too.");
    all[p] = { client_id: b.client_id, ...(secret_enc ? { secret_enc } : {}), updated_at: new Date().toISOString() };
    await db.query(`insert into settings (key, value) values ($1,$2) on conflict (key) do update set value = excluded.value`, [SOCIAL_APPS, JSON.stringify(all)]);
    await audit(deps, u, "update", "app_keys", p, { client_id: b.client_id, secret: secret_enc ? "set" : "none" });
    return { ok: true };
  });

  app.delete<{ Params: { provider: string } }>("/api/connect/apps/:provider", async (req) => {
    const u = requireCan(req, "manage", null);
    const p = z.enum(SOCIALS).parse(req.params.provider);
    const all = await savedApps();
    delete all[p];
    await db.query(`insert into settings (key, value) values ($1,$2) on conflict (key) do update set value = excluded.value`, [SOCIAL_APPS, JSON.stringify(all)]);
    await audit(deps, u, "delete", "app_keys", p);
    return { ok: true };
  });

  const signState = (data: Record<string, unknown>) =>
    new SignJWT(data).setProtectedHeader({ alg: "HS256" }).setExpirationTime("20m").sign(enc(cfg.sessionSecret));
  async function readState(req: FastifyRequest, state: string | undefined, kind: string) {
    if (!state) throw new HttpError(400, "The sign-in link is incomplete. Please try again.");
    let payload;
    try { payload = (await jwtVerify(state, enc(cfg.sessionSecret))).payload; }
    catch { throw new HttpError(400, "That sign-in took too long. Please press Connect again."); }
    if (payload.kind !== kind) throw new HttpError(400, "Wrong sign-in link");
    const u = req.user;
    if (!u || u.id !== payload.uid) throw new HttpError(401, "Please sign in to AFM Connect in this browser, then press Connect again.");
    const location = (payload.location as string | null) ?? null;
    requireCan(req, "manage", location);
    return { u, location, site: payload.site as string | undefined };
  }
  /** Sends the browser back to the Connections page with a message. */
  const back = (reply: FastifyReply, q: Record<string, string>) =>
    reply.redirect(`${cfg.publicBaseUrl}/connections?${new URLSearchParams(q)}`);
  const fail = (reply: FastifyReply, e: unknown) =>
    back(reply, { connect_error: e instanceof Error ? e.message.replace(/^\d{3} /, "") : "Something went wrong" });

  /** Saves (or replaces) a connection and checks it works. */
  async function save(u: Parameters<typeof audit>[1], location: string | null, channel: string, label: string, config: Record<string, string>, secrets: Record<string, string>) {
    const r = await db.query(
      `insert into connections (location_id, channel, label, config, secret_enc, status) values ($1,$2,$3,$4,$5,'connected')
       on conflict (coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), channel)
       do update set label = excluded.label, config = excluded.config, secret_enc = excluded.secret_enc, status = 'connected', last_error = null
       returning id`,
      [location, channel, label, config, encryptJson(secrets, cfg.encryptionKey)],
    );
    const id = r.rows[0].id as string;
    await audit(deps, u, "connect", "connection", id, { channel, location_id: location, label });
    const p = plugin(channel as never);
    if (p?.test) {
      try {
        await p.test({ db, publicBaseUrl: cfg.publicBaseUrl, fetch: deps.fetch, connection: { config, secrets } });
        await db.query(`update connections set last_checked_at = now() where id = $1`, [id]);
      } catch (e) {
        await db.query(`update connections set status = 'error', last_checked_at = now(), last_error = $2 where id = $1`, [id, (e as Error).message]);
      }
    }
    return id;
  }

  // What can be connected with one click on this installation.
  app.get("/api/connect/options", async (req) => {
    user(req);
    const m = await meta();
    return {
      meta: metaReady(m),
      whatsapp: metaReady(m) && !!m.whatsappConfigId,
      metaAppId: m.appId || null,
      whatsappConfigId: m.whatsappConfigId || null,
      apiVersion: m.apiVersion,
      youtube: ready("youtube", await appKeys("youtube")),
      tiktok: ready("tiktok", await appKeys("tiktok")),
      x: ready("x", await appKeys("x")),
      // Shown to whoever sets up the Meta app, so they can paste them in.
      setup: {
        facebookRedirect: `${cfg.publicBaseUrl}/api/connect/meta/callback`, appDomain: new URL(cfg.publicBaseUrl).hostname,
        youtubeRedirect: `${cfg.publicBaseUrl}/api/connect/youtube/callback`, tiktokRedirect: `${cfg.publicBaseUrl}/api/connect/tiktok/callback`, xRedirect: `${cfg.publicBaseUrl}/api/connect/x/callback`,
      },
    };
  });

  // ---------------------------------------------------------------- Facebook + Instagram

  app.post("/api/connect/meta/start", async (req) => {
    const b = z.object({ location_id: nullableUuid }).parse(req.body);
    const u = requireCan(req, "manage", b.location_id);
    const m = await meta();
    if (!metaReady(m)) throw new HttpError(400, "One-click Facebook isn't set up on this installation yet. Use \"Enter details by hand\", or ask whoever installed AFM Connect to add the Meta app (docs/CONNECTIONS.md).");
    const state = await signState({ kind: "meta", uid: u.id, location: b.location_id });
    const url = `https://www.facebook.com/${cfg.meta.apiVersion}/dialog/oauth?` + new URLSearchParams({
      client_id: m.appId, redirect_uri: `${cfg.publicBaseUrl}/api/connect/meta/callback`, state, response_type: "code", scope: META_SCOPES.join(","),
    });
    return { url };
  });

  app.get<{ Querystring: Record<string, string> }>("/api/connect/meta/callback", async (req, reply) => {
    try {
      if (req.query.error) return back(reply, { connect_error: "Facebook sign-in was cancelled." });
      const { u, location } = await readState(req, req.query.state, "meta");
      const m = await meta();
      const short = await callJson<{ access_token: string }>(deps.fetch, `${graph}/oauth/access_token?` + new URLSearchParams({
        client_id: m.appId, client_secret: m.appSecret, redirect_uri: `${cfg.publicBaseUrl}/api/connect/meta/callback`, code: req.query.code ?? "",
      }));
      // A long-lived user token gives Page tokens that do not expire.
      const long = await callJson<{ access_token: string }>(deps.fetch, `${graph}/oauth/access_token?` + new URLSearchParams({
        grant_type: "fb_exchange_token", client_id: m.appId, client_secret: m.appSecret, fb_exchange_token: short.access_token,
      }));
      const pages = await callJson<{ data: MetaPage[] }>(deps.fetch, `${graph}/me/accounts?` + new URLSearchParams({
        fields: "id,name,access_token,picture{url},instagram_business_account{id,username}", limit: "100", access_token: long.access_token,
      }));
      if (!pages.data?.length) return back(reply, { connect_error: "Your Facebook account doesn't manage any Pages, or you didn't tick the church Page. Ask a Page admin to add you, then try again." });
      const s = await db.query(`insert into connect_sessions (user_id, location_id, provider, data_enc) values ($1,$2,'meta',$3) returning id`,
        [u.id, location, encryptJson({ pages: pages.data }, cfg.encryptionKey)]);
      return back(reply, { pick: s.rows[0].id });
    } catch (e) { return fail(reply, e); }
  });

  async function loadSession(req: FastifyRequest, id: string) {
    const u = user(req);
    const s = (await db.query(`select * from connect_sessions where id = $1 and user_id = $2 and expires_at > now()`, [uuid.parse(id), u.id])).rows[0];
    if (!s) throw new HttpError(404, "This sign-in has expired. Please press Connect again.");
    return { u, s, data: decryptJson<{ pages: MetaPage[] }>(s.data_enc, cfg.encryptionKey) };
  }

  /** The Pages to choose from (never the tokens). */
  app.get<{ Params: { id: string } }>("/api/connect/sessions/:id", async (req) => {
    const { s, data } = await loadSession(req, req.params.id);
    return {
      location_id: s.location_id,
      pages: data.pages.map((p) => ({ id: p.id, name: p.name, picture: p.picture?.data?.url ?? null, instagram: p.instagram_business_account ? { id: p.instagram_business_account.id, username: p.instagram_business_account.username ?? null } : null })),
    };
  });

  app.post<{ Params: { id: string } }>("/api/connect/sessions/:id/choose", async (req) => {
    const b = z.object({ page_id: z.string(), facebook: z.boolean().default(true), instagram: z.boolean().default(true) }).parse(req.body);
    const { u, s, data } = await loadSession(req, req.params.id);
    requireCan(req, "manage", s.location_id);
    const page = data.pages.find((p) => p.id === b.page_id);
    if (!page) throw new HttpError(400, "Choose one of the Pages listed");
    const done: string[] = [];
    if (b.facebook) {
      await save(u, s.location_id, "facebook", page.name, { page_id: page.id, api_version: cfg.meta.apiVersion }, { page_token: page.access_token });
      done.push("facebook");
    }
    const ig = page.instagram_business_account;
    if (b.instagram && ig) {
      await save(u, s.location_id, "instagram", ig.username ? `@${ig.username}` : page.name, { ig_user_id: ig.id, api_version: cfg.meta.apiVersion }, { access_token: page.access_token });
      done.push("instagram");
    }
    await db.query(`delete from connect_sessions where id = $1 or expires_at < now()`, [s.id]);
    return { connected: done, instagramMissing: b.instagram && !ig };
  });

  // ---------------------------------------------------------------- YouTube, TikTok and X (OAuth sign-in)

  const SOCIAL = {
    youtube: {
      name: "YouTube", authorize: "https://accounts.google.com/o/oauth2/v2/auth",
      params: (k: AppKeys) => ({ client_id: k.id, scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly", access_type: "offline", prompt: "consent", include_granted_scopes: "true" }),
    },
    tiktok: {
      name: "TikTok", authorize: "https://www.tiktok.com/v2/auth/authorize/",
      params: (k: AppKeys) => ({ client_key: k.id, scope: "user.info.basic,video.upload" }),
    },
    x: {
      name: "X", authorize: "https://x.com/i/oauth2/authorize",
      params: (k: AppKeys) => ({ client_id: k.id, scope: "tweet.read tweet.write users.read media.write offline.access" }),
    },
  } as const;
  const redirect = (p: Social) => `${cfg.publicBaseUrl}/api/connect/${p}/callback`;

  app.post<{ Params: { provider: string } }>("/api/connect/:provider/start", async (req) => {
    const p = z.enum(["youtube", "tiktok", "x"]).parse(req.params.provider) as Social;
    const b = z.object({ location_id: nullableUuid }).parse(req.body);
    const u = requireCan(req, "manage", b.location_id);
    const sp = SOCIAL[p];
    const keys = await appKeys(p);
    if (!ready(p, keys)) throw new HttpError(400, `One-click ${sp.name} isn't set up yet: a national admin needs to add the ${sp.name} app keys (press Connect on the ${sp.name} card for the steps).`);
    // X uses PKCE: the secret half stays on our server, keyed by a short-lived session.
    let sid: string | null = null, challenge: string | undefined;
    if (p === "x") {
      const verifier = randomBytes(32).toString("base64url");
      challenge = createHash("sha256").update(verifier).digest("base64url");
      sid = (await db.query(`insert into connect_sessions (user_id, location_id, provider, data_enc) values ($1,$2,'x_pkce',$3) returning id`,
        [u.id, b.location_id, encryptJson({ verifier }, cfg.encryptionKey)])).rows[0].id;
    }
    const state = await signState({ kind: p, uid: u.id, location: b.location_id, sid });
    const q: Record<string, string> = { ...sp.params(keys), redirect_uri: redirect(p), response_type: "code", state };
    if (challenge) Object.assign(q, { code_challenge: challenge, code_challenge_method: "S256" });
    return { url: `${sp.authorize}?${new URLSearchParams(q)}` };
  });

  app.get<{ Params: { provider: string }; Querystring: Record<string, string> }>("/api/connect/:provider/callback", async (req, reply) => {
    const parsed = z.enum(["youtube", "tiktok", "x"]).safeParse(req.params.provider);
    if (!parsed.success) return back(reply, { connect_error: "Unknown sign-in" });
    const p = parsed.data as Social;
    try {
      if (req.query.error) return back(reply, { connect_error: `${SOCIAL[p].name} sign-in was cancelled.` });
      const { u, location } = await readState(req, req.query.state, p);
      const keys = await appKeys(p);
      const code = req.query.code ?? "";
      const post = (url: string, body: Record<string, string>, headers: Record<string, string> = {}) =>
        callJson<{ access_token: string; refresh_token?: string }>(deps.fetch, url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(body) });
      let label: string, secrets: Record<string, string>, config: Record<string, string> = {};
      if (p === "youtube") {
        const t = await post("https://oauth2.googleapis.com/token", { code, client_id: keys.id, client_secret: keys.secret, redirect_uri: redirect(p), grant_type: "authorization_code" });
        if (!t.refresh_token) throw new Error("Google didn't give a lasting sign-in. Remove AFM Connect at myaccount.google.com › Security › Third-party access, then press Connect again.");
        const ch = await callJson<{ items?: { id: string; snippet: { title: string } }[] }>(deps.fetch, "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: `Bearer ${t.access_token}` } });
        if (!ch.items?.length) throw new Error("That Google account has no YouTube channel. Sign in with the account (or Brand Account) that owns the church channel.");
        label = ch.items[0].snippet.title; config = { channel_id: ch.items[0].id, privacy: "public" };
        secrets = { refresh_token: t.refresh_token, client_id: keys.id, client_secret: keys.secret };
      } else if (p === "tiktok") {
        const t = await post("https://open.tiktokapis.com/v2/oauth/token/", { code, client_key: keys.id, client_secret: keys.secret, redirect_uri: redirect(p), grant_type: "authorization_code" });
        if (!t.refresh_token) throw new Error("TikTok didn't give a lasting sign-in. Please try again.");
        const me = await callJson<{ data?: { user?: { display_name?: string } } }>(deps.fetch, "https://open.tiktokapis.com/v2/user/info/?fields=display_name", { headers: { Authorization: `Bearer ${t.access_token}` } }).catch(() => null);
        label = me?.data?.user?.display_name ?? "TikTok"; config = { mode: "inbox" };
        secrets = { refresh_token: t.refresh_token, client_key: keys.id, client_secret: keys.secret };
      } else {
        const sid = ((await jwtVerify(req.query.state!, enc(cfg.sessionSecret))).payload.sid as string) ?? "";
        const row = (await db.query(`delete from connect_sessions where id = $1 and user_id = $2 returning data_enc`, [sid, u.id])).rows[0];
        if (!row) throw new Error("That sign-in took too long. Please press Connect again.");
        const { verifier } = decryptJson<{ verifier: string }>(row.data_enc, cfg.encryptionKey);
        const basic: Record<string, string> = keys.secret ? { Authorization: "Basic " + Buffer.from(`${keys.id}:${keys.secret}`).toString("base64") } : {};
        const t = await post("https://api.x.com/2/oauth2/token", { code, grant_type: "authorization_code", client_id: keys.id, redirect_uri: redirect(p), code_verifier: verifier }, basic);
        if (!t.refresh_token) throw new Error("X didn't give a lasting sign-in. Please try again.");
        const me = await callJson<{ data: { username: string } }>(deps.fetch, "https://api.x.com/2/users/me", { headers: { Authorization: `Bearer ${t.access_token}` } });
        label = `@${me.data.username}`;
        secrets = { refresh_token: t.refresh_token, client_id: keys.id, client_secret: keys.secret };
      }
      await save(u, location, p, label, config, secrets);
      return back(reply, { connected: p });
    } catch (e) { return fail(reply, e); }
  });

  // ---------------------------------------------------------------- WhatsApp (Embedded Signup)

  app.post("/api/connect/whatsapp", async (req) => {
    const b = z.object({
      location_id: nullableUuid,
      code: z.string().min(4),
      phone_number_id: z.string().regex(/^\d+$/),
      waba_id: z.string().regex(/^\d+$/),
      /** true when the number stays on the WhatsApp Business app too (Coexistence). */
      coexistence: z.boolean().default(true),
    }).parse(req.body);
    const u = requireCan(req, "manage", b.location_id);
    const m = await meta();
    if (!metaReady(m) || !m.whatsappConfigId) throw new HttpError(400, "One-click WhatsApp isn't set up on this installation yet. Use \"Enter details by hand\".");
    const f = deps.fetch;
    const token = (await callJson<{ access_token: string }>(f, `${graph}/oauth/access_token?` + new URLSearchParams({
      client_id: m.appId, client_secret: m.appSecret, code: b.code,
    }))).access_token;
    const auth = { Authorization: `Bearer ${token}` };
    // Let our app receive this number's messages.
    await callJson(f, `${graph}/${b.waba_id}/subscribed_apps`, { method: "POST", headers: auth });
    // A brand-new Cloud API number must be registered; a Coexistence number already is.
    if (!b.coexistence) {
      const pin = String(100000 + (randomBytes(4).readUInt32BE(0) % 900000));
      await callJson(f, `${graph}/${b.phone_number_id}/register`, {
        method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", pin }),
      });
    }
    const info = await lookupNumber(f, graph, b.phone_number_id, token, b.waba_id);
    const verifyToken = randomBytes(18).toString("base64url");
    const id = await save(u, b.location_id, "whatsapp", info.verified_name ?? "WhatsApp",
      { phone_number_id: info.id, waba_id: b.waba_id, display_number: (info.display_phone_number ?? "").replace(/\D/g, ""), api_version: cfg.meta.apiVersion },
      { access_token: token, app_secret: m.appSecret, verify_token: verifyToken });
    // Point the Meta app's webhook at AFM Connect. Meta checks it straight away,
    // which works because the connection (with its verify token) is saved above.
    let webhook = "Webhook set automatically.";
    try {
      await setWhatsAppWebhook(f, cfg, m, verifyToken);
    } catch (e) {
      webhook = `Connected, but the webhook could not be set automatically (${(e as Error).message}). Members' replies won't arrive until it is; see docs/CONNECTIONS.md.`;
      await db.query(`update connections set last_error = $2 where id = $1`, [id, webhook]);
    }
    return { id, name: info.verified_name ?? null, number: info.display_phone_number ?? null, webhook };
  });

  // ---------------------------------------------------------------- Website (WordPress)

  app.post("/api/connect/website/start", async (req) => {
    const b = z.object({ location_id: nullableUuid, site_url: z.string().min(4) }).parse(req.body);
    const u = requireCan(req, "manage", b.location_id);
    let site = b.site_url.trim().replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(site)) site = `https://${site}`;
    let authUrl: string | undefined;
    try {
      const res = await deps.fetch(`${site}/wp-json/`, { headers: { Accept: "application/json" } });
      const data = res.ok ? await res.json() as any : null;
      authUrl = data?.authentication?.["application-passwords"]?.endpoints?.authorization;
      if (data?.url) site = String(data.url).replace(/\/+$/, "");
    } catch { /* not reachable or not WordPress */ }
    if (!authUrl) throw new HttpError(400, "That website doesn't offer WordPress sign-in (it may not be WordPress, or application passwords are switched off). You can still enter details by hand.");
    const state = await signState({ kind: "website", uid: u.id, location: b.location_id, site });
    const cb = `${cfg.publicBaseUrl}/api/connect/website/callback?state=${encodeURIComponent(state)}`;
    return { url: `${authUrl}?` + new URLSearchParams({ app_name: "AFM Connect", app_id: WP_APP_ID, success_url: cb, reject_url: `${cb}&rejected=1` }) };
  });

  app.get<{ Querystring: Record<string, string> }>("/api/connect/website/callback", async (req, reply) => {
    try {
      if (req.query.rejected || req.query.success === "false") return back(reply, { connect_error: "The website connection was not approved." });
      const { u, location, site } = await readState(req, req.query.state, "website");
      if (!req.query.user_login || !req.query.password) throw new Error("WordPress did not send the app password back. Please try again.");
      const host = new URL(site!).hostname;
      await save(u, location, "website", host, { site_url: (req.query.site_url || site!).replace(/\/+$/, ""), username: req.query.user_login }, { app_password: req.query.password });
      return back(reply, { connected: "website" });
    } catch (e) { return fail(reply, e); }
  });

  // ---------------------------------------------------------------- Telegram

  const tg = (token: string, method: string) => callJson<any>(deps.fetch, `https://api.telegram.org/bot${encodeURIComponent(token).replace(/%3A/gi, ":")}/${method}`);

  app.post("/api/connect/telegram/check", async (req) => {
    user(req);
    const b = z.object({ token: z.string().trim().regex(/^\d+:[\w-]{20,}$/, "That doesn't look like a bot token. It looks like 123456789:AAH…") }).parse(req.body);
    let me;
    try { me = (await tg(b.token, "getMe")).result; }
    catch { throw new HttpError(400, "Telegram didn't accept that token. Copy it again from @BotFather."); }
    // Channels and groups the bot has been added to, newest first.
    const updates = (await tg(b.token, `getUpdates?allowed_updates=${encodeURIComponent(JSON.stringify(["my_chat_member", "channel_post", "message"]))}`).catch(() => ({ result: [] }))).result as any[];
    const chats = new Map<string, { id: string; title: string; type: string; username: string | null; admin: boolean }>();
    for (const up of [...updates].reverse()) {
      const m = up.my_chat_member, chat = m?.chat ?? up.channel_post?.chat ?? up.message?.chat;
      if (!chat || chat.type === "private") continue;
      const key = String(chat.id);
      if (chats.has(key)) continue;
      chats.set(key, { id: key, title: chat.title ?? chat.username ?? key, type: chat.type, username: chat.username ?? null, admin: m ? ["administrator", "creator"].includes(m.new_chat_member?.status) : chat.type === "channel" });
    }
    return { bot: { username: me.username, name: me.first_name }, chats: [...chats.values()] };
  });
}
