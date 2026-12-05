import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError, requireCan } from "../auth.js";
import { plugin } from "../channels/index.js";
import { decryptJson, encryptJson, mask } from "../lib/crypto.js";
import { CHANNELS } from "../lib/format.js";
import type { Deps } from "../services/publish.js";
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
    const config = Object.fromEntries(p.configFields.map((f) => [f.key, (b.config[f.key] ?? "").trim()]).filter(([, v]) => v));
    const secretEnc = Object.keys(merged).length ? encryptJson(merged, cfg.encryptionKey) : null;
    const r = existing
      ? await db.query(`update connections set label=$2, config=$3, secret_enc=$4, status='connected', last_error=null where id=$1 returning id`, [existing.id, b.label ?? null, config, secretEnc])
      : await db.query(`insert into connections (location_id, channel, label, config, secret_enc, status) values ($1,$2,$3,$4,$5,'connected') returning id`, [b.location_id, b.channel, b.label ?? null, config, secretEnc]);
    await audit(deps, u, "save", "connection", r.rows[0].id, { channel: b.channel, location_id: b.location_id, config });
    return { id: r.rows[0].id };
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

  app.delete<{ Params: { id: string } }>("/api/connections/:id", async (req) => {
    const id = uuid.parse(req.params.id);
    const c = await rowOr404(deps, `select location_id from connections where id = $1`, [id], "Connection");
    const u = requireCan(req, "manage", c.location_id);
    await db.query(`delete from connections where id = $1`, [id]);
    await audit(deps, u, "delete", "connection", id);
    return { ok: true };
  });
}
