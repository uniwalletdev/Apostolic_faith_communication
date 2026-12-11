import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { can, HttpError, requireCan } from "../auth.js";
import { PLUGINS } from "../channels/index.js";
import { AUDIENCE_LISTS, DEFAULT_MODULES, MODULES } from "../data/seed-data.js";
import { isWindowOpen } from "../lib/messaging.js";
import { normaliseVerseSettings } from "../modules/sundaySchool.js";
import { occurrences } from "../lib/recurrence.js";
import type { Deps } from "../services/publish.js";
import { audit, bind, rowOr404, scopeFilter, user, uuid } from "./util.js";

export function adminRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;

  app.get("/api/me", async (req) => {
    const u = user(req);
    return { ...u };
  });

  app.get("/api/lookups", async (req) => {
    user(req);
    const locations = (await db.query(`select id, code, name, kind, country, meeting_note, active from locations order by case kind when 'hq' then 0 when 'church' then 1 when 'group' then 2 else 3 end, name`)).rows;
    const lists = (await db.query(`select key, name, description from audience_lists order by name`)).rows;
    const channels = Object.values(PLUGINS).map((p) => ({
      key: p.key, label: p.label, howToConnect: p.howToConnect, configFields: p.configFields, secretFields: p.secretFields,
      assisted: p.secretFields.length === 0,
    }));
    return { locations, lists, channels, modules: MODULES, publicBaseUrl: deps.cfg.publicBaseUrl, apiBaseUrl: deps.cfg.mediaBaseUrl };
  });

  // ---- locations & modules ----
  app.get("/api/locations", async (req) => {
    user(req);
    const rows = (await db.query(
      `select l.*, (select count(*) from members m where m.location_id = l.id and m.opted_out_at is null)::int as member_count,
              coalesce((select array_agg(module_key) from location_modules lm where lm.location_id = l.id and lm.enabled), '{}') as modules
         from locations l order by case kind when 'hq' then 0 when 'church' then 1 when 'group' then 2 else 3 end, name`,
    )).rows;
    return rows;
  });

  const locationBody = z.object({
    code: z.string().regex(/^[A-Z0-9]{2,20}$/, "Code: 2–20 capital letters or digits"),
    name: z.string().min(2),
    kind: z.enum(["hq", "church", "group", "european_group"]),
    address: z.string().nullish(), email: z.string().nullish(), phone: z.string().nullish(),
    country: z.string().default("United Kingdom"), meeting_note: z.string().nullish(),
    timezone: z.string().default("Europe/London"), active: z.boolean().default(true),
  });

  app.post("/api/locations", async (req) => {
    const u = requireCan(req, "manage", null);
    const b = locationBody.parse(req.body);
    const hq = (await db.query(`select id from locations where kind='hq' limit 1`)).rows[0]?.id ?? null;
    const r = await db.query(
      `insert into locations (code, name, kind, address, email, phone, country, meeting_note, timezone, active, parent_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
      [b.code, b.name, b.kind, b.address ?? null, b.email ?? null, b.phone ?? null, b.country, b.meeting_note ?? null, b.timezone, b.active, b.kind === "hq" ? null : hq],
    );
    for (const m of DEFAULT_MODULES[b.kind]) await db.query(`insert into location_modules values ($1,$2,true) on conflict do nothing`, [r.rows[0].id, m]);
    await audit(deps, u, "create", "location", r.rows[0].id, { code: b.code });
    return r.rows[0];
  });

  app.patch<{ Params: { id: string } }>("/api/locations/:id", async (req) => {
    const id = uuid.parse(req.params.id);
    const u = requireCan(req, "manage", id);
    const b = locationBody.partial().parse(req.body);
    if (!u.is_national_admin && (b.kind || b.code)) throw new HttpError(403, "Only national admins can change a location's code or type");
    const fields = Object.entries(b).filter(([, v]) => v !== undefined);
    if (!fields.length) return rowOr404(deps, `select * from locations where id=$1`, [id]);
    const sets = fields.map(([k], i) => `${k} = $${i + 2}`).join(", ");
    const r = await db.query(`update locations set ${sets} where id = $1 returning *`, [id, ...fields.map(([, v]) => v)]);
    await audit(deps, u, "update", "location", id, b);
    return r.rows[0];
  });

  app.put<{ Params: { id: string } }>("/api/locations/:id/modules", async (req) => {
    const id = uuid.parse(req.params.id);
    const u = requireCan(req, "manage", id);
    const b = z.record(z.boolean()).parse(req.body);
    for (const [key, enabled] of Object.entries(b)) {
      if (!MODULES.some((m) => m.key === key)) throw new HttpError(400, `Unknown module ${key}`);
      await db.query(`insert into location_modules (location_id, module_key, enabled) values ($1,$2,$3)
                      on conflict (location_id, module_key) do update set enabled = excluded.enabled`, [id, key, enabled]);
    }
    await audit(deps, u, "modules", "location", id, b);
    return { ok: true };
  });

  // ---- staff & roles (national admins) ----
  app.get("/api/users", async (req) => {
    requireCan(req, "manage", null);
    return (await db.query(
      `select u.*, coalesce(json_agg(json_build_object('location_id', r.location_id, 'role', r.role)) filter (where r.user_id is not null), '[]') as roles
         from users u left join role_assignments r on r.user_id = u.id group by u.id order by u.email`,
    )).rows;
  });

  const userBody = z.object({
    email: z.string().email(), name: z.string().nullish(), is_national_admin: z.boolean().default(false), active: z.boolean().default(true),
    roles: z.array(z.object({ location_id: uuid, role: z.enum(["location_admin", "pastor", "media"]) })).default([]),
  });

  app.post("/api/users", async (req) => {
    const u = requireCan(req, "manage", null);
    const b = userBody.parse(req.body);
    const r = await db.query(
      `insert into users (email, name, is_national_admin, active) values (lower($1),$2,$3,$4)
       on conflict ((lower(email))) do update set name = coalesce(excluded.name, users.name), is_national_admin = excluded.is_national_admin, active = excluded.active
       returning *`,
      [b.email, b.name ?? null, b.is_national_admin, b.active],
    );
    const id = r.rows[0].id;
    await db.query(`delete from role_assignments where user_id = $1`, [id]);
    for (const role of b.roles) await db.query(`insert into role_assignments values ($1,$2,$3) on conflict do nothing`, [id, role.location_id, role.role]);
    await audit(deps, u, "save", "user", id, { email: b.email, roles: b.roles, national: b.is_national_admin });
    return r.rows[0];
  });

  // ---- settings ----
  const SETTING_KEYS = ["memory_verse", "live_alerts", "sermon_clips"];
  app.get<{ Params: { key: string } }>("/api/settings/:key", async (req) => {
    user(req);
    if (!SETTING_KEYS.includes(req.params.key)) throw new HttpError(404, "Unknown setting");
    const value = (await db.query(`select value from settings where key = $1`, [req.params.key])).rows[0]?.value ?? {};
    return req.params.key === "memory_verse" ? normaliseVerseSettings(value) : value;
  });
  app.put<{ Params: { key: string } }>("/api/settings/:key", async (req) => {
    const u = requireCan(req, "manage", null);
    if (!SETTING_KEYS.includes(req.params.key)) throw new HttpError(404, "Unknown setting");
    const value = z.record(z.unknown()).parse(req.body);
    await db.query(`insert into settings (key, value) values ($1,$2) on conflict (key) do update set value = excluded.value`, [req.params.key, JSON.stringify(value)]);
    await audit(deps, u, "update", "setting", req.params.key, value);
    return value;
  });

  app.get("/api/audit", async (req) => {
    requireCan(req, "manage", null);
    return (await db.query(`select a.*, u.email from audit_log a left join users u on u.id = a.user_id order by a.id desc limit 200`)).rows;
  });

  // ---- dashboard ----
  app.get<{ Querystring: { location?: string } }>("/api/dashboard", async (req) => {
    const u = user(req);
    const loc = req.query.location ? uuid.parse(req.query.location) : null;
    // Members and prayer requests: only for people allowed to see them (admins and pastors).
    const memberScope = loc
      ? (can(u, "members", loc) ? { sql: "location_id = $X", params: [loc] as unknown[] } : { sql: "false", params: [] as unknown[] })
      : scopeFilter(u, "members", "location_id", false);
    const mem = (await db.query(`select last_inbound_at, consent_at from members where opted_out_at is null and ${bind(memberScope.sql, 1)}`, memberScope.params)).rows;
    const weekAgo = Date.now() - 7 * 86_400_000;
    const scope = loc ? { sql: "(location_id = $X or location_id is null)", params: [loc] } : scopeFilter(u, "view");
    const q = (sql: string) => db.query(bind(sql.replace("{scope}", scope.sql), 1), scope.params);
    const pending = (await q(`select count(*)::int as n from posts where status = 'pending_approval' and {scope}`)).rows[0].n;
    const manual = (await q(`select count(*)::int as n from deliveries d join posts p on p.id = d.post_id where d.status = 'manual' and d.detail not like 'Marked%' and {scope}`)).rows[0].n;
    const failed = (await q(`select count(*)::int as n from deliveries d join posts p on p.id = d.post_id where d.status = 'failed' and {scope}`)).rows[0].n;
    const prayers = (await db.query(`select count(*)::int as n from prayer_requests where status = 'new' and ${bind(memberScope.sql, 1)}`, memberScope.params)).rows[0].n;
    const events = (await q(`select * from events where status = 'active' and {scope}`)).rows;
    const now = new Date(), in7 = new Date(Date.now() + 7 * 86_400_000);
    const upcoming = events.flatMap((e) => occurrences(e, now, in7, 30).map((o) => ({ event_id: e.id, title: e.title, location_id: e.location_id, start: o.start, channels: e.channels })))
      .sort((a, b) => a.start.getTime() - b.start.getTime()).slice(0, 8);
    const verse = (await db.query(`select id, reference, verse_text, status, week_of, image_id from memory_verses order by week_of desc, created_at desc limit 1`)).rows[0] ?? null;
    const versesToApprove = (await db.query(`select count(*)::int as n from memory_verses where status = 'suggested' and week_of = (select max(week_of) from memory_verses)`)).rows[0].n;
    const recent = (await q(`select id, title, status, publish_at, channels, source from posts where {scope} order by coalesce(publish_at, created_at) desc limit 6`)).rows;
    return {
      members: { total: mem.length, active: mem.filter((m) => isWindowOpen(m.last_inbound_at)).length, newThisWeek: mem.filter((m) => m.consent_at && new Date(m.consent_at).getTime() > weekAgo).length },
      pendingApprovals: pending, manualTasks: manual, failedDeliveries: failed, newPrayerRequests: prayers,
      upcoming, verse, versesToApprove, recent,
    };
  });

  app.get("/api/audience-lists", async (req) => { user(req); return AUDIENCE_LISTS; });
}
