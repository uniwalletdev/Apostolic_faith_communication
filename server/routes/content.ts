import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { z } from "zod";
import { can, HttpError, requireCan } from "../auth.js";
import { CHANNELS } from "../lib/format.js";
import { describeRule, occurrences, presetToRule, validateRule, type RepeatPreset } from "../lib/recurrence.js";
import { fromWallTime } from "../lib/time.js";
import { weekOf } from "../modules/memoryVerse.js";
import { connectedVerseChannels, groupForSeries, importThisWeek, makeGroupVerseImage, normaliseVerseSettings, scheduleVerse } from "../modules/sundaySchool.js";
import { publishPost, type Deps } from "../services/publish.js";
import { audit, bind, nullableUuid, rowOr404, scopeFilter, user, uuid } from "./util.js";

const channelList = z.array(z.enum(CHANNELS)).default([]);

export function contentRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;

  // ======================= Schedule (events) =======================
  const eventBody = z.object({
    location_id: nullableUuid,
    title: z.string().min(2).max(140),
    description: z.string().max(2000).nullish(),
    venue: z.string().max(300).nullish(),
    join_url: z.string().url().nullish().or(z.literal("")),
    start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    start_time: z.string().regex(/^\d{2}:\d{2}$/),
    timezone: z.string().default("Europe/London"),
    duration_minutes: z.number().int().min(5).max(60 * 24 * 14).default(60),
    repeat_preset: z.enum(["none", "daily", "weekdays", "weekly", "fortnightly", "monthly_day", "monthly_weekday", "quarterly_weekday", "yearly", "custom"]).default("none"),
    repeat_rule: z.string().nullish(),
    audience_lists: z.array(z.string()).min(1).default(["everyone"]),
    channels: channelList,
    reminder_offsets: z.array(z.number().int().min(0).max(60 * 24 * 60)).max(6).default([]),
    status: z.enum(["active", "paused", "cancelled"]).default("active"),
  });

  function eventValues(b: z.infer<typeof eventBody>) {
    const [y, m, d] = b.start_date.split("-").map(Number);
    const [hh, mm] = b.start_time.split(":").map(Number);
    const startsAt = fromWallTime(y, m, d, hh, mm, b.timezone);
    const rule = b.repeat_preset === "custom"
      ? validateRule(b.repeat_rule ?? "")
      : presetToRule(b.repeat_preset as RepeatPreset, startsAt, b.timezone);
    return [b.location_id, b.title, b.description ?? null, b.venue ?? null, b.join_url || null, startsAt, b.duration_minutes, rule, b.timezone,
      b.audience_lists, b.channels, b.reminder_offsets, b.status];
  }

  const decorate = (e: any) => {
    const next = occurrences(e, new Date(), new Date(Date.now() + 400 * 86_400_000), 1)[0];
    return { ...e, repeat_text: describeRule(e.repeat_rule), next_at: next?.start ?? null };
  };

  app.get<{ Querystring: { location?: string } }>("/api/events", async (req) => {
    const u = user(req);
    const s = req.query.location ? { sql: "(location_id = $X or location_id is null)", params: [uuid.parse(req.query.location)] } : scopeFilter(u, "view");
    const rows = (await db.query(`select * from events where status <> 'cancelled' and ${bind(s.sql, 1)} order by starts_at`, s.params)).rows;
    return rows.map(decorate);
  });

  app.get<{ Querystring: { location?: string; days?: string } }>("/api/events/upcoming", async (req) => {
    const u = user(req);
    const days = Math.min(Number(req.query.days ?? 31), 400);
    const s = req.query.location ? { sql: "(location_id = $X or location_id is null)", params: [uuid.parse(req.query.location)] } : scopeFilter(u, "view");
    const rows = (await db.query(`select * from events where status = 'active' and ${bind(s.sql, 1)}`, s.params)).rows;
    const from = new Date(), to = new Date(Date.now() + days * 86_400_000);
    return rows.flatMap((e) => occurrences(e, from, to, 200).map((o) => ({ event_id: e.id, title: e.title, location_id: e.location_id, start: o.start, end: o.end, channels: e.channels })))
      .sort((a, b) => a.start.getTime() - b.start.getTime());
  });

  app.post("/api/events", async (req) => {
    const b = eventBody.parse(req.body);
    const u = requireCan(req, "edit_content", b.location_id);
    const r = await db.query(
      `insert into events (location_id, title, description, venue, join_url, starts_at, duration_minutes, repeat_rule, timezone, audience_lists, channels, reminder_offsets, status, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning *`,
      [...eventValues(b), u.id],
    );
    await audit(deps, u, "create", "event", r.rows[0].id, { title: b.title });
    return decorate(r.rows[0]);
  });

  app.put<{ Params: { id: string } }>("/api/events/:id", async (req) => {
    const id = uuid.parse(req.params.id);
    const existing = await rowOr404(deps, `select location_id from events where id = $1`, [id], "Event");
    requireCan(req, "edit_content", existing.location_id);
    const b = eventBody.parse(req.body);
    const u = requireCan(req, "edit_content", b.location_id);
    const r = await db.query(
      `update events set location_id=$1, title=$2, description=$3, venue=$4, join_url=$5, starts_at=$6, duration_minutes=$7, repeat_rule=$8,
              timezone=$9, audience_lists=$10, channels=$11, reminder_offsets=$12, status=$13, updated_at=now() where id=$14 returning *`,
      [...eventValues(b), id],
    );
    await audit(deps, u, "update", "event", id, { title: b.title });
    return decorate(r.rows[0]);
  });

  app.delete<{ Params: { id: string } }>("/api/events/:id", async (req) => {
    const id = uuid.parse(req.params.id);
    const ev = await rowOr404(deps, `select location_id from events where id = $1`, [id], "Event");
    const u = requireCan(req, "edit_content", ev.location_id);
    await db.query(`update events set status = 'cancelled', updated_at = now() where id = $1`, [id]);
    await audit(deps, u, "cancel", "event", id);
    return { ok: true };
  });

  // ======================= Posts =======================
  const postBody = z.object({
    location_id: nullableUuid,
    title: z.string().min(2).max(200),
    body: z.string().max(5000).default(""),
    link_url: z.string().url().nullish().or(z.literal("")),
    image_id: z.string().uuid().nullish(),
    channels: channelList,
    audience_lists: z.array(z.string()).min(1).default(["everyone"]),
    publish_at: z.string().datetime({ offset: true }).nullish(),
    expires_at: z.string().datetime({ offset: true }).nullish(),
    action: z.enum(["draft", "submit", "schedule", "publish_now"]).default("draft"),
  });

  async function savePost(req: any, id: string | null) {
    const b = postBody.parse(req.body);
    const u = requireCan(req, "edit_content", b.location_id);
    if (["schedule", "publish_now"].includes(b.action) && !b.channels.length) throw new HttpError(400, "Choose at least one place to publish");
    const canApprove = can(u, "approve", b.location_id);
    const status = b.action === "draft" ? "draft"
      : b.action === "submit" || !canApprove ? "pending_approval" : "scheduled";
    const publishAt = b.action === "publish_now" ? new Date() : b.publish_at ? new Date(b.publish_at) : status === "scheduled" ? new Date() : null;
    const vals = [b.location_id, b.title, b.body, b.link_url || null, b.image_id ?? null, b.channels, b.audience_lists, status, publishAt,
      b.expires_at ? new Date(b.expires_at) : null, status === "scheduled" ? u.id : null];
    let row;
    if (id) {
      const prev = await rowOr404(deps, `select location_id, status from posts where id = $1`, [id], "Post");
      requireCan(req, "edit_content", prev.location_id);
      if (!["draft", "pending_approval", "scheduled"].includes(prev.status)) throw new HttpError(409, "This post has already been published");
      row = (await db.query(
        `update posts set location_id=$1, title=$2, body=$3, link_url=$4, image_id=$5, channels=$6, audience_lists=$7, status=$8, publish_at=$9,
                expires_at=$10, approved_by=$11, approved_at=case when $11::uuid is null then null else now() end, updated_at=now() where id=$12 returning *`,
        [...vals, id],
      )).rows[0];
    } else {
      row = (await db.query(
        `insert into posts (location_id, title, body, link_url, image_id, channels, audience_lists, status, publish_at, expires_at, approved_by, approved_at, created_by, whatsapp_buttons)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,case when $11::uuid is null then null else now() end,$12,
                 '[{"id":"AMEN","title":"Amen"}]') returning *`,
        [...vals, u.id],
      )).rows[0];
    }
    await audit(deps, u, id ? "update" : "create", "post", row.id, { title: b.title, status });
    if (b.action === "publish_now" && status === "scheduled") await publishPost(deps, row.id);
    return getPost(row.id);
  }

  async function getPost(id: string) {
    const post = await rowOr404(deps, `select p.*, u.email as created_by_email from posts p left join users u on u.id = p.created_by where p.id = $1`, [id], "Post");
    const deliveries = (await db.query(`select * from deliveries where post_id = $1 order by channel`, [id])).rows;
    return { ...post, deliveries };
  }

  app.get<{ Querystring: { status?: string; location?: string } }>("/api/posts", async (req) => {
    const u = user(req);
    const s = req.query.location ? { sql: "(p.location_id = $X or p.location_id is null)", params: [uuid.parse(req.query.location)] } : scopeFilter(u, "view", "p.location_id");
    const params: unknown[] = [...s.params];
    let where = bind(s.sql, 1);
    if (req.query.status) { params.push(req.query.status.split(",")); where += ` and p.status = any($${params.length}::text[])`; }
    return (await db.query(
      `select p.id, p.location_id, p.title, p.body, p.status, p.publish_at, p.channels, p.source, p.image_id, p.created_at, p.link_url, p.audience_lists, p.expires_at,
              coalesce((select json_agg(json_build_object('channel', d.channel, 'status', d.status, 'detail', d.detail, 'external_url', d.external_url)) from deliveries d where d.post_id = p.id), '[]') as deliveries
         from posts p where ${where} order by coalesce(p.publish_at, p.created_at) desc limit 200`,
      params,
    )).rows;
  });

  app.get<{ Params: { id: string } }>("/api/posts/:id", async (req) => {
    const p = await getPost(uuid.parse(req.params.id));
    requireCan(req, "view", p.location_id);
    return p;
  });
  app.post("/api/posts", async (req) => savePost(req, null));
  app.put<{ Params: { id: string } }>("/api/posts/:id", async (req) => savePost(req, uuid.parse(req.params.id)));

  app.post<{ Params: { id: string }; Body: { publish_at?: string } }>("/api/posts/:id/approve", async (req) => {
    const id = uuid.parse(req.params.id);
    const p = await rowOr404(deps, `select location_id, status, publish_at from posts where id = $1`, [id], "Post");
    const u = requireCan(req, "approve", p.location_id);
    if (!["pending_approval", "draft"].includes(p.status)) throw new HttpError(409, "Only drafts or posts waiting for approval can be approved");
    const at = req.body?.publish_at ? new Date(req.body.publish_at) : p.publish_at && new Date(p.publish_at) > new Date() ? p.publish_at : new Date();
    await db.query(`update posts set status='scheduled', publish_at=$2, approved_by=$3, approved_at=now(), updated_at=now() where id=$1`, [id, at, u.id]);
    await audit(deps, u, "approve", "post", id);
    return getPost(id);
  });

  app.post<{ Params: { id: string } }>("/api/posts/:id/cancel", async (req) => {
    const id = uuid.parse(req.params.id);
    const p = await rowOr404(deps, `select location_id, status from posts where id = $1`, [id], "Post");
    const u = requireCan(req, "edit_content", p.location_id);
    if (!["draft", "pending_approval", "scheduled"].includes(p.status)) throw new HttpError(409, "Already published");
    await db.query(`update posts set status='cancelled', updated_at=now() where id=$1`, [id]);
    await audit(deps, u, "cancel", "post", id);
    return getPost(id);
  });

  // Volunteer-assisted channels: mark the post as done by hand.
  app.post<{ Params: { id: string }; Body: { url?: string } }>("/api/deliveries/:id/mark-posted", async (req) => {
    const id = uuid.parse(req.params.id);
    const d = await rowOr404(deps, `select d.id, p.location_id from deliveries d join posts p on p.id = d.post_id where d.id = $1`, [id], "Delivery");
    const u = requireCan(req, "edit_content", d.location_id);
    await db.query(`update deliveries set status='manual', detail=$2, external_url=coalesce($3, external_url), updated_at=now() where id=$1`,
      [id, `Marked as posted by ${u.email}`, req.body?.url || null]);
    return { ok: true };
  });

  app.get<{ Querystring: { location?: string } }>("/api/outbox", async (req) => {
    const u = user(req);
    const s = scopeFilter(u, "edit_content", "p.location_id");
    return (await db.query(
      `select d.*, p.title, p.body, p.link_url, p.image_id, p.video_file_id, p.location_id from deliveries d join posts p on p.id = d.post_id
        where (d.status = 'failed' or (d.status = 'manual' and d.detail not like 'Marked as posted%')) and ${bind(s.sql, 1)}
        order by d.updated_at desc limit 100`,
      s.params,
    )).rows;
  });

  // ======================= Images =======================
  app.post("/api/media", { bodyLimit: 12 * 1024 * 1024 }, async (req) => {
    user(req);
    const b = z.object({ filename: z.string().max(200), data_base64: z.string() }).parse(req.body);
    const input = Buffer.from(b.data_base64, "base64");
    // Re-encode: strips location data (EXIF) from phone photos and limits size.
    const img = sharp(input).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true });
    const bytes = await img.jpeg({ quality: 85 }).toBuffer();
    const meta = await sharp(bytes).metadata();
    const name = b.filename.replace(/\.[a-z0-9]+$/i, "") + ".jpg";
    const r = await db.query(`insert into media (filename, content_type, bytes, width, height) values ($1,'image/jpeg',$2,$3,$4) returning id`, [name, bytes, meta.width, meta.height]);
    return { id: r.rows[0].id, url: `${deps.cfg.publicBaseUrl}/media/${r.rows[0].id}` };
  });

  // ======================= Memory verse =======================
  // The memory verse is national. National admins, and admins/pastors at HQ, look after it.
  async function requireHq(req: any, action: "edit_content" | "approve") {
    const u = user(req);
    const hq = (await db.query(`select id from locations where kind = 'hq' limit 1`)).rows[0]?.id ?? null;
    if (!(can(u, action, null) || (hq && can(u, action, hq)))) throw new HttpError(403, "Only national admins or HQ admins and pastors can do this");
    return u;
  }
  const verseSettings = async () => normaliseVerseSettings((await db.query(`select value from settings where key = 'memory_verse'`)).rows[0]?.value ?? {});

  app.get("/api/verses", async (req) => {
    user(req);
    return (await db.query(`select * from memory_verses order by week_of desc, series limit 120`)).rows;
  });

  /** Cancels every still-waiting post of a verse (one per chosen day). */
  const cancelVersePosts = (verseId: string) =>
    db.query(`update posts set status = 'cancelled' where source = 'memory_verse' and source_ref = $1 and status = 'scheduled'`, [verseId]);

  /** This week's verse for each age group, with that group's settings. */
  app.get("/api/verses/this-week", async (req) => {
    user(req);
    const settings = await verseSettings();
    const week = weekOf(new Date());
    const rows = (await db.query(
      `select v.*, p.publish_at, p.status as post_status,
              coalesce((select json_agg(x.publish_at order by x.publish_at) from posts x
                         where x.source = 'memory_verse' and x.source_ref = v.id::text and x.status in ('scheduled','publishing','published','partly_failed')), '[]') as send_times,
              coalesce((select json_agg(distinct d.channel) from deliveries d join posts x on x.id = d.post_id
                         where x.source = 'memory_verse' and x.source_ref = v.id::text and d.status = 'sent'), '[]') as sent_channels
         from memory_verses v left join posts p on p.id = v.post_id where v.week_of = $1`, [week],
    )).rows;
    return {
      week, check_every_hours: settings.check_every_hours, connected: await connectedVerseChannels(db),
      last_checked: (await db.query(`select value from settings where key = 'memory_verse_checked'`)).rows[0]?.value?.at ?? null,
      groups: settings.groups.map((g) => ({ ...g, verse: rows.find((r) => r.series === g.name) ?? null })),
      other: rows.filter((r) => !settings.groups.some((g) => g.name === r.series)),
    };
  });

  app.post("/api/verses", async (req) => {
    const u = await requireHq(req, "edit_content");
    const b = z.object({ reference: z.string().min(3), verse_text: z.string().min(5).max(600), week_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), series: z.string().default("Manual") }).parse(req.body);
    const week = b.week_of ?? weekOf(new Date());
    const g = groupForSeries(await verseSettings(), b.series);
    const imageId = await makeGroupVerseImage(db, b.verse_text, b.reference, week, g);
    const r = await db.query(
      `insert into memory_verses (week_of, series, reference, verse_text, image_id) values ($1,$2,$3,$4,$5)
       on conflict (week_of, series) do update set reference=excluded.reference, verse_text=excluded.verse_text, image_id=excluded.image_id, status='suggested', post_id=null
       returning *`,
      [week, b.series, b.reference, b.verse_text, imageId],
    );
    await audit(deps, u, "create", "memory_verse", r.rows[0].id, { reference: b.reference, series: b.series });
    return r.rows[0];
  });

  /** Checks the website now for every switched-on age group. */
  app.post("/api/verses/import", async (req) => {
    const u = await requireHq(req, "edit_content");
    const settings = await verseSettings();
    const results = await importThisWeek(db, { pageUrl: deps.cfg.website.sundaySchoolPageUrl, feedUrl: deps.cfg.website.sundaySchoolFeedUrl, settings, fetch: deps.fetch });
    await db.query(`insert into settings (key, value) values ('memory_verse_checked', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify({ at: new Date().toISOString() })]);
    await audit(deps, u, "import", "memory_verse", null, results);
    return { results };
  });

  app.post<{ Params: { id: string } }>("/api/verses/:id/approve", async (req) => {
    const id = uuid.parse(req.params.id);
    const u = await requireHq(req, "approve");
    const v = await rowOr404(deps, `select status from memory_verses where id = $1`, [id], "Verse");
    if (!["suggested", "rejected"].includes(v.status)) throw new HttpError(409, "This verse is already scheduled");
    const b = z.object({ publish_at: z.string().datetime({ offset: true }).nullish(), channels: channelList.optional() }).parse(req.body ?? {});
    const r = await scheduleVerse(db, id, { userId: u.id, settings: await verseSettings(), publishAt: b.publish_at ? new Date(b.publish_at) : undefined, channels: b.channels });
    await audit(deps, u, "approve", "memory_verse", id);
    return { ok: true, post_id: r.postId, publish_at: r.publishAt };
  });

  /** For testing: send this verse straight away (to the group's channels, or the ones chosen). */
  app.post<{ Params: { id: string } }>("/api/verses/:id/post-now", async (req) => {
    const id = uuid.parse(req.params.id);
    const u = await requireHq(req, "approve");
    const v = await rowOr404(deps, `select post_id, status from memory_verses where id = $1`, [id], "Verse");
    const b = z.object({ channels: channelList.optional() }).parse(req.body ?? {});
    // Sending to chosen channels leaves the planned posts for the other channels in place.
    if (v.status === "approved") {
      if (!b.channels) await cancelVersePosts(id);
      else {
        await db.query(
          `update posts set channels = array(select c from unnest(channels) c where not (c = any($2::text[])))
            where id = (select id from posts where source = 'memory_verse' and source_ref = $1 and status = 'scheduled' order by publish_at limit 1)`, [id, b.channels]);
        await db.query(`update posts set status = 'cancelled' where source = 'memory_verse' and source_ref = $1 and status = 'scheduled' and cardinality(channels) = 0`, [id]);
      }
    }
    const r = await scheduleVerse(db, id, { userId: u.id, settings: await verseSettings(), publishAt: new Date(), channels: b.channels });
    const result = await publishPost(deps, r.postId);
    const next = (await db.query(`select id from posts where source = 'memory_verse' and source_ref = $1 and status = 'scheduled' order by publish_at limit 1`, [id])).rows[0];
    if (next) await db.query(`update memory_verses set status = 'approved', post_id = $2 where id = $1`, [id, next.id]);
    else await db.query(`update memory_verses set status = 'posted' where id = $1 and $2 <> 'failed'`, [id, result]);
    await audit(deps, u, "post_now", "memory_verse", id, { result });
    const deliveries = (await db.query(`select channel, status, detail from deliveries where post_id = $1 order by channel`, [r.postId])).rows;
    return { result, post_id: r.postId, deliveries };
  });

  app.post<{ Params: { id: string } }>("/api/verses/:id/reject", async (req) => {
    const id = uuid.parse(req.params.id);
    const u = await requireHq(req, "approve");
    const v = await rowOr404(deps, `select post_id from memory_verses where id = $1`, [id], "Verse");
    if (v.post_id) await cancelVersePosts(id);
    await db.query(`update memory_verses set status='rejected', post_id = null where id=$1`, [id]);
    await audit(deps, u, "reject", "memory_verse", id);
    return { ok: true };
  });
}
