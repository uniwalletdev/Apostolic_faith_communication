import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { HttpError, requireCan } from "../auth.js";
import { CHANNELS } from "../lib/format.js";
import { fromWallTime, toWallTime } from "../lib/time.js";
import { probe } from "../modules/sermons/ffmpeg.js";
import { enqueue, nextStepAfterSource, transcriptFromCaptions } from "../services/jobs.js";
import type { Deps } from "../services/publish.js";
import { audit, bind, nullableUuid, rowOr404, scopeFilter, user, uuid } from "./util.js";

// Sermon clips: upload a sermon → transcript → suggested moments → rendered
// vertical clips → pastor approves → posted everywhere, linking to the full sermon.

const enc = (s: string) => new TextEncoder().encode(s);
const safeName = (n: string) => n.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80) || "video.mp4";

export function sermonRoutes(app: FastifyInstance, deps: Deps) {
  const { db, cfg, storage } = deps;

  // ---------------------------------------------------------------- uploads
  // Big videos go straight to storage: either a pre-signed S3 URL, or AFM Connect's
  // own /uploads endpoint on the API server (MEDIA_BASE_URL), never through Vercel.
  app.post("/api/uploads", async (req) => {
    const u = user(req);
    if (!u.is_national_admin && !u.roles.length) throw new HttpError(403, "No permission to upload");
    const b = z.object({ filename: z.string().max(200), content_type: z.string().max(100).default("video/mp4") }).parse(req.body);
    if (!/^(video|audio)\//.test(b.content_type)) throw new HttpError(400, "Please upload a video or audio file");
    const key = `uploads/${randomUUID()}/${safeName(b.filename)}`;
    const f = await db.query(`insert into files (storage_key, filename, content_type, created_by) values ($1,$2,$3,$4) returning id`, [key, b.filename, b.content_type, u.id]);
    const fileId = f.rows[0].id;
    const presigned = await storage.presignedUpload(key, b.content_type);
    const token = await new SignJWT({ fid: fileId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("6h").sign(enc(cfg.sessionSecret));
    return { file_id: fileId, upload_url: presigned ?? `${cfg.mediaBaseUrl}/uploads/${token}`, headers: { "Content-Type": b.content_type } };
  });

  app.register(async (sub) => {
    // Leave the body as a stream: videos can be several gigabytes.
    sub.addContentTypeParser("*", { bodyLimit: 30 * 1024 ** 3 }, (_req, payload, done) => done(null, payload));
    const cors = (reply: FastifyReply) => reply
      .header("Access-Control-Allow-Origin", cfg.publicBaseUrl)
      .header("Access-Control-Allow-Methods", "PUT, OPTIONS")
      .header("Access-Control-Allow-Headers", "Content-Type")
      .header("Access-Control-Max-Age", "3600");
    sub.options("/uploads/:token", async (_req, reply) => cors(reply).code(204).send());
    sub.put<{ Params: { token: string } }>("/uploads/:token", { bodyLimit: 30 * 1024 ** 3 }, async (req, reply) => {
      cors(reply);
      let fid: string;
      try { fid = String((await jwtVerify(req.params.token, enc(cfg.sessionSecret))).payload.fid); }
      catch { return reply.code(401).send({ error: "Upload link expired. Start the upload again." }); }
      const f = (await db.query(`select storage_key, content_type, status from files where id = $1`, [fid])).rows[0];
      if (!f || f.status !== "pending") return reply.code(409).send({ error: "This upload is already finished" });
      const size = await storage.putStream(f.storage_key, (req.body as Readable | undefined) ?? req.raw, f.content_type);
      await db.query(`update files set status = 'ready', size_bytes = $2 where id = $1`, [fid, size]);
      return { ok: true, size };
    });
  });

  app.post<{ Params: { id: string } }>("/api/files/:id/complete", async (req) => {
    user(req);
    const id = uuid.parse(req.params.id);
    const f = await rowOr404(deps, `select storage_key, status from files where id = $1`, [id], "File");
    if (f.status === "ready") return { ok: true };
    const size = await storage.size(f.storage_key);
    if (size === null) throw new HttpError(400, "The upload did not arrive. Please try again.");
    await db.query(`update files set status = 'ready', size_bytes = $2 where id = $1`, [id, size]);
    return { ok: true, size };
  });

  // Public file download with seeking (Range), so browsers can play and platforms can fetch clips.
  app.get<{ Params: { id: string } }>("/files/:id", async (req: FastifyRequest<{ Params: { id: string } }>, reply) => {
    const parsed = uuid.safeParse(req.params.id.replace(/\.[a-z0-9]+$/i, ""));
    if (!parsed.success) return reply.code(404).send();
    const f = (await db.query(`select storage_key, content_type, filename, size_bytes from files where id = $1 and status = 'ready'`, [parsed.data])).rows[0];
    if (!f) return reply.code(404).send();
    const size = Number(f.size_bytes ?? (await storage.size(f.storage_key)) ?? 0);
    reply.header("Content-Type", f.content_type).header("Accept-Ranges", "bytes").header("Cache-Control", "public, max-age=86400")
      .header("Content-Disposition", `inline; filename="${safeName(f.filename)}"`);
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
    if (range && size) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) return reply.code(416).header("Content-Range", `bytes */${size}`).send();
      reply.code(206).header("Content-Range", `bytes ${start}-${end}/${size}`).header("Content-Length", end - start + 1);
      return reply.send(await storage.read(f.storage_key, { start, end }));
    }
    if (size) reply.header("Content-Length", size);
    return reply.send(await storage.read(f.storage_key));
  });

  // ---------------------------------------------------------------- sermons
  app.get("/api/sermons/capabilities", async (req) => {
    user(req);
    return { ai: cfg.ai.enabled, ai_model: cfg.ai.model, transcription: !!cfg.transcription.apiKey, storage: storage.driver };
  });

  app.get<{ Querystring: { location?: string } }>("/api/sermons", async (req) => {
    const u = user(req);
    const s = req.query.location ? { sql: "(s.location_id = $X or s.location_id is null)", params: [uuid.parse(req.query.location)] } : scopeFilter(u, "view", "s.location_id");
    return (await db.query(
      `select s.id, s.location_id, s.title, s.preacher, s.preached_on, s.status, s.error, s.duration_seconds, s.created_at, s.full_sermon_url,
              count(c.*) filter (where c.status <> 'rejected')::int as clip_count,
              count(c.*) filter (where c.status = 'rendered')::int as to_review,
              (select c2.thumb_id from sermon_clips c2 where c2.sermon_id = s.id and c2.thumb_id is not null order by c2.score desc nulls last limit 1) as thumb_id
         from sermons s left join sermon_clips c on c.sermon_id = s.id
        where ${bind(s.sql, 1)} group by s.id order by coalesce(s.preached_on, s.created_at::date) desc, s.created_at desc limit 100`,
      s.params,
    )).rows;
  });

  const sermonBody = z.object({
    location_id: nullableUuid,
    title: z.string().min(2).max(200),
    preacher: z.string().max(120).nullish(),
    preached_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
    full_sermon_url: z.string().url().nullish().or(z.literal("")),
    file_id: z.string().uuid().nullish(),
    source_url: z.string().url().nullish().or(z.literal("")),
    captions: z.string().max(5_000_000).nullish(),
  });

  app.post("/api/sermons", async (req) => {
    const b = sermonBody.parse(req.body);
    const u = requireCan(req, "edit_content", b.location_id);
    if (!b.file_id && !b.source_url) throw new HttpError(400, "Upload the sermon video, or give a direct link to it");
    if (b.source_url && pageLink(b.source_url)) throw new HttpError(400, pageLinkMessage(b.source_url));
    const transcript = b.captions?.trim() ? transcriptFromCaptions(b.captions) : null;
    let duration: number | null = null;
    if (b.file_id) {
      const f = await rowOr404(deps, `select storage_key, status from files where id = $1`, [b.file_id], "Upload");
      if (f.status !== "ready") throw new HttpError(400, "The video has not finished uploading");
      try { duration = (await probe(cfg.ffprobePath, await storage.ffmpegInput(f.storage_key))).duration; }
      catch (e) { throw new HttpError(400, `That file doesn't look like a video we can read (${(e as Error).message.slice(0, 120)})`); }
    }
    const s = (await db.query(
      `insert into sermons (location_id, title, preacher, preached_on, full_sermon_url, source_file_id, source_url, duration_seconds, transcript, transcript_source, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
      [b.location_id, b.title, b.preacher ?? null, b.preached_on ?? null, b.full_sermon_url || null, b.file_id ?? null, b.source_url || null, duration,
        transcript ? JSON.stringify(transcript) : null, transcript ? "captions" : null, u.id],
    )).rows[0];
    if (b.file_id) await nextStepAfterSource(deps, s.id);
    else await enqueue(db, "fetch_source", s.id);
    await audit(deps, u, "create", "sermon", s.id, { title: b.title });
    return (await db.query(`select * from sermons where id = $1`, [s.id])).rows[0];
  });

  // Puts a video on a sermon that has none yet (e.g. after a link that could not be downloaded).
  app.post<{ Params: { id: string } }>("/api/sermons/:id/video", async (req) => {
    const id = uuid.parse(req.params.id);
    const s = await rowOr404(deps, `select location_id from sermons where id = $1`, [id], "Sermon");
    const u = requireCan(req, "edit_content", s.location_id);
    const b = z.object({ file_id: uuid }).parse(req.body);
    const f = await rowOr404(deps, `select storage_key, status from files where id = $1`, [b.file_id], "Upload");
    if (f.status !== "ready") throw new HttpError(400, "The video has not finished uploading");
    let duration: number;
    try { duration = (await probe(cfg.ffprobePath, await storage.ffmpegInput(f.storage_key))).duration; }
    catch (e) { throw new HttpError(400, `That file doesn't look like a video we can read (${(e as Error).message.slice(0, 120)})`); }
    // Stop any download still being retried from the old link.
    await db.query(`update jobs set status = 'done', last_error = 'replaced by an uploaded video' where ref_id = $1 and kind = 'fetch_source' and status in ('queued','failed')`, [id]);
    await db.query(`update sermons set source_file_id = $2, source_url = null, duration_seconds = $3, error = null where id = $1`, [id, b.file_id, duration]);
    await nextStepAfterSource(deps, id);
    await audit(deps, u, "video", "sermon", id, {});
    return getSermon(id);
  });

  async function getSermon(id: string) {
    const s = await rowOr404(deps, `select * from sermons where id = $1`, [id], "Sermon");
    const clips = (await db.query(`select * from sermon_clips where sermon_id = $1 order by start_seconds`, [id])).rows;
    const jobs = (await db.query(`select kind, status, attempts, last_error from jobs where ref_id = any($1::uuid[]) and status in ('queued','running','failed') order by created_at desc`, [[id, ...clips.map((c) => c.id)]])).rows;
    const { transcript_progress: tp, ...rest } = s;
    return { ...rest, transcript_parts: tp ? { done: tp.parts.length, total: tp.total } : null, clips, jobs, video_url: s.source_file_id ? `/files/${s.source_file_id}.mp4` : null };
  }

  app.get<{ Params: { id: string } }>("/api/sermons/:id", async (req) => {
    const s = await getSermon(uuid.parse(req.params.id));
    requireCan(req, "view", s.location_id);
    return s;
  });

  app.post<{ Params: { id: string } }>("/api/sermons/:id/captions", async (req) => {
    const id = uuid.parse(req.params.id);
    const s = await rowOr404(deps, `select location_id, source_file_id from sermons where id = $1`, [id], "Sermon");
    const u = requireCan(req, "edit_content", s.location_id);
    const b = z.object({ captions: z.string().min(10).max(5_000_000) }).parse(req.body);
    const segs = transcriptFromCaptions(b.captions);
    await db.query(`update sermons set transcript = $2, transcript_source = 'captions', status = 'suggesting', error = null where id = $1`, [id, JSON.stringify(segs)]);
    await enqueue(db, "suggest", id);
    await audit(deps, u, "captions", "sermon", id, { segments: segs.length });
    return getSermon(id);
  });

  // Writes the transcript for a sermon that has none: uploaded before speech-to-text
  // was switched on, or after an attempt that failed. Finding moments follows by itself.
  app.post<{ Params: { id: string } }>("/api/sermons/:id/transcribe", async (req) => {
    const id = uuid.parse(req.params.id);
    const s = await rowOr404(deps, `select location_id from sermons where id = $1`, [id], "Sermon");
    const u = requireCan(req, "edit_content", s.location_id);
    if (!cfg.transcription.apiKey) throw new HttpError(400, "Automatic transcripts are not switched on yet. Add TRANSCRIBE_API_KEY to the server's settings, or upload a captions file.");
    // One statement, so pressing the button twice cannot start (and pay for) two transcripts.
    const started = await db.query(
      `update sermons set status = 'transcribing', error = null
        where id = $1 and status in ('needs_transcript','failed') and source_file_id is not null
          and jsonb_array_length(coalesce(transcript, '[]'::jsonb)) = 0 returning id`, [id]);
    if (!started.rowCount) throw new HttpError(409, "This sermon already has a transcript, is still being worked on, or has no video yet");
    await enqueue(db, "transcribe", id);
    await audit(deps, u, "transcribe", "sermon", id);
    return getSermon(id);
  });

  app.post<{ Params: { id: string } }>("/api/sermons/:id/suggest", async (req) => {
    const id = uuid.parse(req.params.id);
    const s = await rowOr404(deps, `select location_id, transcript from sermons where id = $1`, [id], "Sermon");
    requireCan(req, "edit_content", s.location_id);
    if (!s.transcript?.length) throw new HttpError(400, "Add captions first, or pick moments by hand");
    await db.query(`update sermons set status = 'suggesting', error = null where id = $1`, [id]);
    await enqueue(db, "suggest", id);
    return getSermon(id);
  });

  app.delete<{ Params: { id: string } }>("/api/sermons/:id", async (req) => {
    const id = uuid.parse(req.params.id);
    const s = await rowOr404(deps, `select location_id, source_file_id from sermons where id = $1`, [id], "Sermon");
    const u = requireCan(req, "edit_content", s.location_id);
    const files = (await db.query(
      `select f.id, f.storage_key from files f where f.id = $1 or f.id in (select video_file_id from sermon_clips where sermon_id = $2 and post_id is null)`,
      [s.source_file_id, id],
    )).rows;
    await db.query(`delete from sermons where id = $1`, [id]);
    for (const f of files) { await storage.remove(f.storage_key).catch(() => {}); await db.query(`delete from files where id = $1`, [f.id]).catch(() => {}); }
    await audit(deps, u, "delete", "sermon", id);
    return { ok: true };
  });

  // ---------------------------------------------------------------- clips
  const clipBody = z.object({
    start_seconds: z.number().min(0),
    end_seconds: z.number().positive(),
    hook: z.string().min(2).max(90),
    caption: z.string().max(1000).default(""),
    style: z.enum(["blur", "crop"]).default("blur"),
  }).refine((c) => c.end_seconds - c.start_seconds >= 5 && c.end_seconds - c.start_seconds <= 180, "A clip must be between 5 seconds and 3 minutes");

  app.post<{ Params: { id: string } }>("/api/sermons/:id/clips", async (req) => {
    const id = uuid.parse(req.params.id);
    const s = await rowOr404(deps, `select location_id from sermons where id = $1`, [id], "Sermon");
    requireCan(req, "edit_content", s.location_id);
    const b = clipBody.parse(req.body);
    const c = await db.query(
      `insert into sermon_clips (sermon_id, start_seconds, end_seconds, hook, caption, style, suggested_by, status) values ($1,$2,$3,$4,$5,$6,'manual','rendering') returning id`,
      [id, b.start_seconds, b.end_seconds, b.hook, b.caption, b.style],
    );
    await enqueue(db, "render_clip", c.rows[0].id);
    return getSermon(id);
  });

  async function clipWithSermon(id: string) {
    return rowOr404(deps, `select c.*, s.location_id, s.full_sermon_url, s.title as sermon_title from sermon_clips c join sermons s on s.id = c.sermon_id where c.id = $1`, [id], "Clip");
  }

  app.put<{ Params: { id: string } }>("/api/clips/:id", async (req) => {
    const id = uuid.parse(req.params.id);
    const c = await clipWithSermon(id);
    requireCan(req, "edit_content", c.location_id);
    if (["approved", "posted"].includes(c.status)) throw new HttpError(409, "This clip has already been approved");
    const b = clipBody.parse(req.body);
    await db.query(`update sermon_clips set start_seconds=$2, end_seconds=$3, hook=$4, caption=$5, style=$6, status='rendering', error=null where id=$1`,
      [id, b.start_seconds, b.end_seconds, b.hook, b.caption, b.style]);
    await enqueue(db, "render_clip", id);
    return getSermon(c.sermon_id);
  });

  app.post<{ Params: { id: string } }>("/api/clips/:id/reject", async (req) => {
    const id = uuid.parse(req.params.id);
    const c = await clipWithSermon(id);
    const u = requireCan(req, "approve", c.location_id);
    await db.query(`update sermon_clips set status = 'rejected' where id = $1`, [id]);
    await audit(deps, u, "reject", "sermon_clip", id);
    return getSermon(c.sermon_id);
  });

  /** Next free posting slot: one clip a day at the configured time (London). */
  async function nextSlot(postTime: string): Promise<Date> {
    const [h, m] = postTime.split(":").map(Number);
    const taken = new Set((await db.query(
      `select publish_at from posts where source = 'sermon_clip' and status in ('scheduled','publishing','published') and publish_at > now() - interval '1 day'`,
    )).rows.map((r) => { const w = toWallTime(new Date(r.publish_at), "Europe/London"); return `${w.year}-${w.month}-${w.day}`; }));
    const now = new Date();
    const w = toWallTime(now, "Europe/London");
    for (let d = 0; d < 60; d++) {
      const at = fromWallTime(w.year, w.month, w.day + d, h, m, "Europe/London");
      const lw = toWallTime(at, "Europe/London");
      if (at > now && !taken.has(`${lw.year}-${lw.month}-${lw.day}`)) return at;
    }
    return new Date(now.getTime() + 3600_000);
  }

  app.post<{ Params: { id: string } }>("/api/clips/:id/approve", async (req) => {
    const id = uuid.parse(req.params.id);
    const c = await clipWithSermon(id);
    const u = requireCan(req, "approve", c.location_id);
    if (c.status !== "rendered" || !c.video_file_id) throw new HttpError(409, "The clip must finish rendering before it can be approved");
    const b = z.object({ publish_at: z.string().datetime({ offset: true }).nullish(), channels: z.array(z.enum(CHANNELS)).optional() }).parse(req.body ?? {});
    const conf = (await db.query(`select value from settings where key = 'sermon_clips'`)).rows[0]?.value ?? {};
    const at = b.publish_at ? new Date(b.publish_at) : await nextSlot(conf.post_time ?? "12:00");
    const channels = b.channels ?? conf.channels ?? ["whatsapp", "facebook", "instagram", "youtube", "tiktok"];
    const body = [c.caption, c.full_sermon_url ? `Watch the full sermon: ${c.full_sermon_url}` : ""].filter(Boolean).join("\n\n");
    const post = await db.query(
      `insert into posts (location_id, title, body, link_url, image_id, video_file_id, channels, status, publish_at, source, source_ref, approved_by, approved_at, created_by, whatsapp_buttons)
       values ($1,$2,$3,$4,$5,$6,$7,'scheduled',$8,'sermon_clip',$9,$10,now(),$10,$11) returning id`,
      [c.location_id, c.hook, body, c.full_sermon_url, c.thumb_id, c.video_file_id, channels, at, id, u.id, JSON.stringify([{ id: "AMEN", title: "Amen" }])],
    );
    await db.query(`update sermon_clips set status = 'approved', post_id = $2 where id = $1`, [id, post.rows[0].id]);
    await audit(deps, u, "approve", "sermon_clip", id, { publish_at: at });
    return { ...(await getSermon(c.sermon_id)), scheduled_for: at };
  });
}

/** Links to a video's web page (YouTube, Facebook, Vimeo, Google Drive…), which can't be downloaded as a file. */
export function pageLink(url: string): string | null {
  let host: string;
  try { host = new URL(url).hostname.replace(/^(www|m)\./, ""); } catch { return null; }
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) return "YouTube";
  if (/(^|\.)(facebook\.com|fb\.watch)$/.test(host)) return "Facebook";
  if (/(^|\.)vimeo\.com$/.test(host)) return "Vimeo";
  if (/^drive\.google\.com$/.test(host)) return "Google Drive";
  return null;
}

export function pageLinkMessage(url: string): string {
  const site = pageLink(url);
  return site === "YouTube"
    ? "That is a YouTube page, not a video file, so it can't be downloaded. Put it in “Full sermon link”, and upload the video: YouTube Studio → Content → ⋮ next to the sermon → Download."
    : `That is a ${site} page, not a video file. Download the video from ${site} and upload the file instead.`;
}
