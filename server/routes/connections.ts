import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError, requireCan } from "../auth.js";
import { randomBytes } from "node:crypto";
import { plugin } from "../channels/index.js";
import { lookupNumber } from "../channels/whatsapp.js";
import { decryptJson, encryptJson, mask } from "../lib/crypto.js";
import { CHANNELS } from "../lib/format.js";
import { metaApp, metaReady, setWhatsAppWebhook } from "../lib/metaApp.js";
import type { Deps } from "../services/publish.js";
import { getReach, patchReach, refreshReach, submitTemplates, TEMPLATES } from "../services/reach.js";
import { audit, bind, nullableUuid, rowOr404, scopeFilter, user, uuid } from "./util.js";

// Connections hold each platform account. Secrets are encrypted at rest and
// never sent back to the browser in full (only the last 4 characters).

export function connectionRoutes(app: FastifyInstance, deps: Deps) {
  const { db, cfg } = deps;

  app.get("/api/connections", async (req) => {
    const u = user(req);
    const s = scopeFilter(u, "manage");
    const rows = (await db.query(`select * from connections where ${bind(s.sql, 1)} order by location_id nulls first, channel`, s.params)).rows;
    return rows.map((r) => {
      let secrets: Record<string, string> = {};
      try { secrets = r.secret_enc ? decryptJson(r.secret_enc, cfg.encryptionKey) : {}; } catch { /* wrong key */ }
      const { secret_enc, ...rest } = r;
      return { ...rest, secrets: Object.fromEntries(Object.entries(secrets).map(([k, v]) => [k, mask(v)])) };
    });
  });

  app.put("/api/connections", async (req) => {
    const b = z.object({
      location_id: nullableUuid,
      channel: z.enum(CHANNELS),
      label: z.string().max(100).nullish(),
      config: z.record(z.string()).default({}),
      secrets: z.record(z.string()).default({}), // blank values keep what is stored
    }).parse(req.body);
    const u = requireCan(req, "manage", b.location_id);
    const p = plugin(b.channel);
    if (!p) throw new HttpError(400, "Unknown channel");
    const existing = (await db.query(
      `select id, secret_enc from connections where coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce($1::uuid, '00000000-0000-0000-0000-000000000000'::uuid) and channel = $2`,
      [b.location_id, b.channel],
    )).rows[0];
    const old = existing?.secret_enc ? decryptJson(existing.secret_enc, cfg.encryptionKey) : {};
    const merged = { ...old };
    for (const f of p.secretFields) if (b.secrets[f.key]?.trim()) merged[f.key] = b.secrets[f.key].trim();
    const config: Record<string, string> = Object.fromEntries(p.configFields.map((f) => [f.key, (b.config[f.key] ?? "").trim()]).filter(([, v]) => v));
    let label = b.label ?? null;
    // WhatsApp by hand needs only the Phone number ID and a token: the rest is worked out here.
    const m = b.channel === "whatsapp" ? await metaApp(db, cfg) : null;
    if (m) {
      if (!merged.access_token) throw new HttpError(400, "Paste the System User access token.");
      if (!config.phone_number_id) throw new HttpError(400, "Paste the Phone number ID (WhatsApp Manager › Phone numbers, under the number).");
      if (!merged.app_secret && m.appSecret) merged.app_secret = m.appSecret;
      if (!merged.app_secret) throw new HttpError(400, "Paste the App secret too (App settings › Basic), or save the church's Meta app keys on this page first so it is filled in for you.");
      merged.verify_token ||= randomBytes(18).toString("base64url");
      config.api_version ||= m.apiVersion;
      try {
        const n = await lookupNumber(deps.fetch, `https://graph.facebook.com/${config.api_version}`, config.phone_number_id, merged.access_token);
        config.phone_number_id = n.id;
        config.display_number ||= (n.display_phone_number ?? "").replace(/\D/g, "");
        label ||= n.verified_name ?? null;
      } catch (e) { throw new HttpError(400, (e as Error).message); }
    }
    const secretEnc = Object.keys(merged).length ? encryptJson(merged, cfg.encryptionKey) : null;
    const r = existing
      ? await db.query(`update connections set label=$2, config=$3, secret_enc=$4, status='connected', last_error=null where id=$1 returning id`, [existing.id, label, config, secretEnc])
      : await db.query(`insert into connections (location_id, channel, label, config, secret_enc, status) values ($1,$2,$3,$4,$5,'connected') returning id`, [b.location_id, b.channel, label, config, secretEnc]);
    await audit(deps, u, "save", "connection", r.rows[0].id, { channel: b.channel, location_id: b.location_id, config });
    let note: string | undefined;
    // With the church's Meta app saved, point its webhook here too, so members' replies arrive.
    if (m && metaReady(m) && merged.app_secret === m.appSecret) {
      try { await setWhatsAppWebhook(deps.fetch, cfg, m, merged.verify_token); note = "Webhook set automatically."; }
      catch (e) { note = `Saved, but the webhook could not be set automatically (${(e as Error).message}).`; }
    } else if (m) {
      note = `Set the webhook in the Meta app (WhatsApp › Configuration): URL ${cfg.mediaBaseUrl}/webhooks/whatsapp, verify token ${merged.verify_token}, field "messages".`;
    }
    return { id: r.rows[0].id, note };
  });

  app.post<{ Params: { id: string } }>("/api/connections/:id/test", async (req) => {
    const id = uuid.parse(req.params.id);
    const c = await rowOr404(deps, `select * from connections where id = $1`, [id], "Connection");
    requireCan(req, "manage", c.location_id);
    const p = plugin(c.channel);
    if (!p?.test) return { ok: true, message: "Saved. This channel has no automatic test; send a test post to check it." };
    try {
      const message = await p.test({ db, publicBaseUrl: cfg.publicBaseUrl, fetch: deps.fetch, connection: { config: c.config, secrets: c.secret_enc ? decryptJson(c.secret_enc, cfg.encryptionKey) : {} } });
      await db.query(`update connections set status='connected', last_checked_at=now(), last_error=null where id=$1`, [id]);
      return { ok: true, message };
    } catch (e) {
      await db.query(`update connections set status='error', last_checked_at=now(), last_error=$2 where id=$1`, [id, (e as Error).message]);
      return { ok: false, message: (e as Error).message };
    }
  });

  // ---- WhatsApp: reaching members outside the 24-hour window ----
  async function whatsappRow(req: any) {
    const c = await rowOr404(deps, `select * from connections where id = $1 and channel = 'whatsapp'`, [uuid.parse(req.params.id)], "WhatsApp connection");
    const u = requireCan(req, "manage", c.location_id);
    return { u, id: c.id as string, conn: { config: c.config as Record<string, string>, secrets: c.secret_enc ? decryptJson(c.secret_enc, cfg.encryptionKey) as Record<string, string> : {} } };
  }
  const wording = Object.fromEntries(Object.entries(TEMPLATES).map(([k, t]) => [k, { body: t.body, example: t.example, buttons: t.buttons, picture: t.picture }]));

  app.get<{ Params: { id: string } }>("/api/connections/:id/reach", async (req) => {
    const { conn } = await whatsappRow(req);
    let error: string | undefined, reach = await getReach(db, conn.config.phone_number_id);
    try { reach = await refreshReach(deps.fetch, db, cfg, conn); } catch (e) { error = (e as Error).message; }
    return { ...reach, wording, error };
  });

  app.post<{ Params: { id: string } }>("/api/connections/:id/reach/submit", async (req) => {
    const { u, id, conn } = await whatsappRow(req);
    const b = z.object({ waba_id: z.string().trim().regex(/^\d*$/, "The WhatsApp Business Account ID is a long number.").optional() }).parse(req.body ?? {});
    let reach;
    try { reach = await submitTemplates(deps.fetch, db, cfg, conn, await metaApp(db, cfg), b.waba_id || undefined); }
    catch (e) { throw new HttpError(400, (e as Error).message); }
    await audit(deps, u, "submit_templates", "connection", id);
    return { ...reach, wording };
  });

  app.put<{ Params: { id: string } }>("/api/connections/:id/reach", async (req) => {
    const { u, id, conn } = await whatsappRow(req);
    const b = z.object({ on: z.boolean() }).parse(req.body);
    const reach = await patchReach(db, conn.config.phone_number_id, { on: b.on });
    await audit(deps, u, b.on ? "reach_on" : "reach_off", "connection", id);
    return { ...reach, wording };
  });

  app.delete<{ Params: { id: string } }>("/api/connections/:id", async (req) => {
    const id = uuid.parse(req.params.id);
    const c = await rowOr404(deps, `select location_id from connections where id = $1`, [id], "Connection");
    const u = requireCan(req, "manage", c.location_id);
    await db.query(`delete from connections where id = $1`, [id]);
    await audit(deps, u, "delete", "connection", id);
    return { ok: true };
  });
}
