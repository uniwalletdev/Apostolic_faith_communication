import type { FastifyInstance } from "fastify";
import { buildCalendar } from "../lib/ics.js";
import { handleWebhook, verifySignature, whatsappConnections } from "../services/inbound.js";
import type { Deps } from "../services/publish.js";
import { uuid } from "./util.js";

// Public endpoints: no sign-in needed. Nothing here exposes member data.

export function publicRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;

  app.get("/health", async () => {
    await db.query("select 1");
    return { ok: true };
  });

  // Images used in posts (platforms like Instagram fetch them from this URL).
  app.get<{ Params: { id: string } }>("/media/:id", async (req, reply) => {
    const parsed = uuid.safeParse(req.params.id.replace(/\.(png|jpe?g)$/, ""));
    if (!parsed.success) return reply.code(404).send();
    const m = (await db.query(`select bytes, content_type from media where id = $1`, [parsed.data])).rows[0];
    if (!m) return reply.code(404).send();
    return reply.header("Content-Type", m.content_type).header("Cache-Control", "public, max-age=31536000, immutable").send(m.bytes);
  });

  // Phone calendar subscription: national events plus the location's own.
  app.get<{ Params: { code: string } }>("/calendar/:code", async (req, reply) => {
    const code = req.params.code.replace(/\.ics$/i, "").toUpperCase();
    const loc = (await db.query(`select id, name from locations where code = $1 and active`, [code])).rows[0];
    if (!loc) return reply.code(404).send("Calendar not found");
    const events = (await db.query(
      `select * from events where status = 'active' and (location_id = $1 or location_id is null)`, [loc.id],
    )).rows;
    reply.header("Content-Type", "text/calendar; charset=utf-8").header("Cache-Control", "public, max-age=900");
    return buildCalendar(`AFM ${loc.name}`, events);
  });

  // Short JOIN link for posters, slides and pinned messages: /join/BEXLEY → WhatsApp with "JOIN BEXLEY" typed in.
  app.get<{ Params: { code: string } }>("/join/:code", async (req, reply) => {
    const code = req.params.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const conns = await whatsappConnections(deps);
    const number = (conns.find((c) => c.location_id === null) ?? conns[0])?.config.display_number;
    if (!number) return reply.code(503).send("WhatsApp is not connected yet");
    return reply.redirect(`https://wa.me/${number.replace(/\D/g, "")}?text=${encodeURIComponent(`JOIN ${code}`)}`);
  });

  // ---- WhatsApp webhook (set this URL in the Meta app) ----
  app.get<{ Querystring: Record<string, string> }>("/webhooks/whatsapp", async (req, reply) => {
    const q = req.query;
    const conns = await whatsappConnections(deps);
    const ok = q["hub.mode"] === "subscribe" && conns.some((c) => c.secrets.verify_token && c.secrets.verify_token === q["hub.verify_token"]);
    return ok ? reply.type("text/plain").send(q["hub.challenge"]) : reply.code(403).send("Verification failed");
  });

  app.post("/webhooks/whatsapp", async (req, reply) => {
    const raw = (req as any).rawBody as Buffer | undefined;
    const conns = await whatsappConnections(deps);
    const secrets = conns.map((c) => c.secrets.app_secret).filter(Boolean);
    const sig = req.headers["x-hub-signature-256"] as string | undefined;
    if (!raw || !secrets.some((s) => verifySignature(raw, sig, s))) {
      deps.log.error({}, "WhatsApp webhook signature check failed");
      return reply.code(401).send();
    }
    // Answer Meta quickly; handle the messages right after.
    reply.code(200).send("ok");
    handleWebhook(deps, req.body).catch((e) => deps.log.error({ err: (e as Error).message }, "webhook handling failed"));
  });
}
