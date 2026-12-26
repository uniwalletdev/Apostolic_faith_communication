import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { Readable } from "node:stream";
import type { Queryable } from "../db.js";
import { parseCaptions, type Segment } from "../modules/sermons/captions.js";
import { probe } from "../modules/sermons/ffmpeg.js";
import { readThumb, renderClip } from "../modules/sermons/render.js";
import { suggestWithClaude, suggestWithKeywords, type Suggestion } from "../modules/sermons/suggest.js";
import { RateLimitError, transcribe } from "../modules/sermons/transcribe.js";
import type { Storage } from "../storage.js";
import type { Deps } from "./publish.js";

// Background work for sermon clips. Jobs live in the database, so they survive
// restarts, and only one copy of AFM Connect picks up each job (SKIP LOCKED).
// Video work is heavy, so jobs run one at a time.

export type JobKind = "fetch_source" | "transcribe" | "suggest" | "render_clip";
export interface JobDeps extends Deps {
  storage: Storage;
  /** Injected in tests; defaults to Claude or keywords depending on settings. */
  suggest?: (segs: Segment[], opts: Parameters<typeof suggestWithKeywords>[1]) => Promise<{ list: Suggestion[]; by: "ai" | "keywords" }>;
}

const MAX_ATTEMPTS = 3;
const MAX_WAIT_MS = 48 * 3600_000;

export async function enqueue(db: Queryable, kind: JobKind, refId: string, delaySeconds = 0): Promise<void> {
  await db.query(`insert into jobs (kind, ref_id, run_after) values ($1,$2, now() + ($3 || ' seconds')::interval)`, [kind, refId, String(delaySeconds)]);
}

/** An error that retrying will not fix (e.g. a web page instead of a video): fail at once. */
export class PermanentJobError extends Error {}

/** Picks up and runs the next waiting job. Returns false when there is nothing to do. */
export async function runNextJob(deps: JobDeps): Promise<boolean> {
  const job = (await deps.db.query(
    `update jobs set status = 'running', locked_at = now(), attempts = attempts + 1, updated_at = now()
      where id = (select id from jobs where (status = 'queued' and run_after <= now())
                     or (status = 'running' and locked_at < now() - interval '45 minutes')
                   order by run_after limit 1 for update skip locked)
      returning *`,
  )).rows[0];
  if (!job) return false;
  try {
    await HANDLERS[job.kind as JobKind](deps, job.ref_id);
    await deps.db.query(`update jobs set status = 'done', last_error = null, updated_at = now() where id = $1`, [job.id]);
  } catch (e) {
    const msg = (e as Error).message.slice(0, 1000);
    // A usage limit is not a failure: wait as long as the service asks, without using up an attempt.
    if (e instanceof RateLimitError && Date.now() - new Date(job.created_at).getTime() < MAX_WAIT_MS) {
      deps.log.info({ job: job.kind, ref: job.ref_id, wait: e.retryAfterSeconds }, "job waiting for a usage limit");
      await deps.db.query(
        `update jobs set status = 'queued', attempts = attempts - 1, last_error = $2, run_after = now() + ($3 || ' seconds')::interval, updated_at = now() where id = $1`,
        [job.id, msg, String(Math.ceil(e.retryAfterSeconds))],
      );
      return true;
    }
    deps.log.error({ job: job.kind, ref: job.ref_id, err: msg }, "job failed");
    const final = job.attempts >= MAX_ATTEMPTS || e instanceof PermanentJobError;
    await deps.db.query(
      `update jobs set status = $2, last_error = $3, run_after = now() + (attempts * interval '2 minutes'), updated_at = now() where id = $1`,
      [job.id, final ? "failed" : "queued", msg],
    );
    if (final) await markFailed(deps, job.kind, job.ref_id, msg);
  }
  return true;
}

async function markFailed(deps: JobDeps, kind: JobKind, ref: string, msg: string) {
  if (kind === "render_clip") await deps.db.query(`update sermon_clips set status = 'failed', error = $2 where id = $1`, [ref, msg]);
  else await deps.db.query(`update sermons set status = 'failed', error = $2 where id = $1`, [ref, msg]);
}

async function sermonInput(deps: JobDeps, sermon: any): Promise<string> {
  if (!sermon.source_file_id) throw new Error("This sermon has no video yet");
  const f = (await deps.db.query(`select storage_key, status from files where id = $1`, [sermon.source_file_id])).rows[0];
  if (!f || f.status !== "ready") throw new Error("The sermon video has not finished uploading");
  return deps.storage.ffmpegInput(f.storage_key);
}

async function setting(deps: JobDeps, key: string): Promise<any> {
  return (await deps.db.query(`select value from settings where key = $1`, [key])).rows[0]?.value ?? {};
}

/** After the video is in place: use captions if we have them, otherwise speech-to-text. */
export async function nextStepAfterSource(deps: JobDeps, sermonId: string) {
  const s = (await deps.db.query(`select transcript from sermons where id = $1`, [sermonId])).rows[0];
  if (s?.transcript?.length) {
    await deps.db.query(`update sermons set status = 'suggesting' where id = $1`, [sermonId]);
    await enqueue(deps.db, "suggest", sermonId);
  } else if (deps.cfg.transcription.apiKey) {
    await deps.db.query(`update sermons set status = 'transcribing' where id = $1`, [sermonId]);
    await enqueue(deps.db, "transcribe", sermonId);
  } else {
    await deps.db.query(`update sermons set status = 'needs_transcript', transcript_source = 'none' where id = $1`, [sermonId]);
  }
}

const HANDLERS: Record<JobKind, (deps: JobDeps, ref: string) => Promise<void>> = {
  /** Downloads a sermon from a direct video link into storage. */
  async fetch_source(deps, sermonId) {
    const s = (await deps.db.query(`select * from sermons where id = $1`, [sermonId])).rows[0];
    if (!s?.source_url) throw new Error("No video link to fetch");
    await deps.db.query(`update sermons set status = 'fetching', error = null where id = $1`, [sermonId]);
    const res = await deps.fetch(s.source_url, { headers: { "User-Agent": "AFM-Connect/1.0" } });
    if (!res.ok || !res.body) throw new Error(`Could not download the video (${res.status})`);
    const type = res.headers.get("content-type") ?? "video/mp4";
    if (type.startsWith("text/html")) throw new PermanentJobError("That link opens a web page, not a video file. Upload the video file on this page instead.");
    const key = `sermons/${sermonId}/source-${randomUUID()}.mp4`;
    const size = await deps.storage.putStream(key, Readable.fromWeb(res.body as any), type);
    const file = await deps.db.query(`insert into files (storage_key, filename, content_type, size_bytes, status) values ($1,$2,$3,$4,'ready') returning id`, [key, "sermon.mp4", type, size]);
    await deps.db.query(`update sermons set source_file_id = $2 where id = $1`, [sermonId, file.rows[0].id]);
    const info = await probe(deps.cfg.ffprobePath, await deps.storage.ffmpegInput(key));
    await deps.db.query(`update sermons set duration_seconds = $2 where id = $1`, [sermonId, info.duration]);
    await nextStepAfterSource(deps, sermonId);
  },

  async transcribe(deps, sermonId) {
    const s = (await deps.db.query(`select * from sermons where id = $1`, [sermonId])).rows[0];
    await deps.db.query(`update sermons set status = 'transcribing', error = null where id = $1`, [sermonId]);
    const saved = s.transcript_progress?.file === s.source_file_id ? s.transcript_progress : null;
    const segs = await transcribe(deps.cfg, await sermonInput(deps, s), deps.fetch, {
      parts: saved?.parts,
      onPart: async (parts, total) => {
        await deps.db.query(`update sermons set transcript_progress = $2 where id = $1`, [sermonId, JSON.stringify({ file: s.source_file_id, total, parts })]);
      },
    });
    if (!segs.length) throw new Error("No speech was found in the video");
    await deps.db.query(`update sermons set transcript = $2, transcript_source = 'ai', transcript_progress = null, status = 'suggesting' where id = $1`, [sermonId, JSON.stringify(segs)]);
    await enqueue(deps.db, "suggest", sermonId);
  },

  /** Picks the best moments and starts rendering them so the pastor can watch them. */
  async suggest(deps, sermonId) {
    const s = (await deps.db.query(`select * from sermons where id = $1`, [sermonId])).rows[0];
    const segs = (s.transcript ?? []) as Segment[];
    if (!segs.length) throw new Error("There is no transcript to choose moments from");
    const conf = await setting(deps, "sermon_clips");
    const opts = { count: conf.clips_per_sermon ?? 4, minSeconds: conf.min_seconds ?? 30, maxSeconds: conf.max_seconds ?? 60, sermonTitle: s.title, preacher: s.preacher };
    const pick = deps.suggest ?? (async (sg: Segment[], o: typeof opts) => {
      if (deps.cfg.ai.enabled) {
        try { return { list: await suggestWithClaude(sg, o, deps.cfg.ai.model, deps.cfg.ai.effort), by: "ai" as const }; }
        catch (e) { deps.log.error({ err: (e as Error).message }, "AI suggestions failed; using keywords"); }
      }
      return { list: suggestWithKeywords(sg, o), by: "keywords" as const };
    });
    const { list, by } = await pick(segs, opts);
    for (const c of list) {
      const clip = await deps.db.query(
        `insert into sermon_clips (sermon_id, start_seconds, end_seconds, hook, caption, reason, score, style, suggested_by, status)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'rendering') returning id`,
        [sermonId, c.start, c.end, c.hook, c.caption, c.reason, c.score, conf.style ?? "blur", by],
      );
      await enqueue(deps.db, "render_clip", clip.rows[0].id);
    }
    await deps.db.query(`update sermons set status = 'ready', error = null where id = $1`, [sermonId]);
  },

  async render_clip(deps, clipId) {
    const c = (await deps.db.query(`select c.*, s.transcript, s.source_file_id, s.id as sid from sermon_clips c join sermons s on s.id = c.sermon_id where c.id = $1`, [clipId])).rows[0];
    if (!c) return;
    await deps.db.query(`update sermon_clips set status = 'rendering', error = null where id = $1`, [clipId]);
    const out = await renderClip({
      ffmpeg: deps.cfg.ffmpegPath, ffprobe: deps.cfg.ffprobePath, input: await sermonInput(deps, c),
      start: Number(c.start_seconds), end: Number(c.end_seconds), hook: c.hook, transcript: c.transcript ?? [], style: c.style,
    });
    try {
      const key = `sermons/${c.sid}/clips/${clipId}-${Date.now()}.mp4`;
      const size = await deps.storage.putFile(key, out.videoPath, "video/mp4");
      const file = await deps.db.query(`insert into files (storage_key, filename, content_type, size_bytes, status) values ($1,$2,'video/mp4',$3,'ready') returning id`, [key, `clip-${clipId.slice(0, 8)}.mp4`, size]);
      const thumb = await deps.db.query(`insert into media (filename, content_type, bytes) values ($1,'image/jpeg',$2) returning id`, [`clip-${clipId.slice(0, 8)}.jpg`, await readThumb(out)]);
      const old = (await deps.db.query(`select f.id, f.storage_key from sermon_clips c join files f on f.id = c.video_file_id where c.id = $1`, [clipId])).rows[0];
      await deps.db.query(`update sermon_clips set status = 'rendered', video_file_id = $2, thumb_id = $3 where id = $1`, [clipId, file.rows[0].id, thumb.rows[0].id]);
      if (old) { await deps.storage.remove(old.storage_key).catch(() => {}); await deps.db.query(`delete from files where id = $1`, [old.id]).catch(() => {}); }
    } finally {
      await rm(out.dir, { recursive: true, force: true });
    }
  },
};

/** Turns an uploaded caption file into the sermon's transcript. */
export function transcriptFromCaptions(text: string): Segment[] {
  const segs = parseCaptions(text);
  if (!segs.length) throw new Error("No captions found in that file. Use an .srt or .vtt file.");
  return segs;
}
