import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../server/app.js";
import { loadConfig } from "../server/config.js";
import { createPool, migrate, type Db } from "../server/db.js";
import { seed } from "../server/seed.js";
import { buildAss, clipCaptions, parseCaptions, wrapTitle } from "../server/modules/sermons/captions.js";
import { fitWindow, suggestWithClaude, suggestWithKeywords } from "../server/modules/sermons/suggest.js";
import { RateLimitError, transcribe } from "../server/modules/sermons/transcribe.js";
import { runNextJob, type JobDeps } from "../server/services/jobs.js";
import { publishPost } from "../server/services/publish.js";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/afm_connect_test";

// A 40-second sermon transcript in SRT form (with YouTube-style rolling duplicates).
function srt(): string {
  const lines = [
    "Good morning church, please be seated.",
    "Our text today is John 3:16.",
    "For God so loved the world that he gave his only begotten Son.",
    "That whosoever believeth in him should not perish.",
    "But have everlasting life. Hallelujah.",
    "Friends, God's love reaches you today, wherever you are.",
    "Jesus Christ died on the cross for your sin, and his grace is enough.",
    "Pray with me, and believe the Word of the Lord.",
  ];
  const t = (s: number) => `00:00:${String(s).padStart(2, "0")},000`;
  let out = "";
  lines.forEach((l, i) => { out += `${i + 1}\n${t(i * 5)} --> ${t(i * 5 + 5)}\n${l}\n\n`; });
  out += `9\n${t(39)} --> 00:00:39,900\nPray with me, and believe the Word of the Lord.\n\n`;
  return out;
}

describe("captions", () => {
  it("reads SRT and merges rolling duplicates", () => {
    const segs = parseCaptions(srt());
    expect(segs).toHaveLength(8);
    expect(segs[2]).toEqual({ start: 10, end: 15, text: "For God so loved the world that he gave his only begotten Son." });
    expect(segs[7].end).toBe(40);
  });

  it("reads WebVTT with styling tags", () => {
    const vtt = "WEBVTT\n\n00:01.000 --> 00:03.500 align:start\n<c>Blessed are</c> the pure in heart\n\n00:03.500 --> 00:05.000\nfor they shall see God\n";
    expect(parseCaptions(vtt)).toEqual([
      { start: 1, end: 3.5, text: "Blessed are the pure in heart" },
      { start: 3.5, end: 5, text: "for they shall see God" },
    ]);
  });

  it("re-times captions for a clip and builds the ASS script", () => {
    const segs = parseCaptions(srt());
    const caps = clipCaptions(segs, 10, 20);
    expect(caps[0].start).toBe(0);
    expect(caps.every((c) => c.text.split(" ").length <= 5)).toBe(true);
    const ass = buildAss({ hook: "God's love {reaches} you", captions: caps, duration: 10, footer: "AFM UK" });
    expect(ass).toContain("PlayResY: 1920");
    expect(ass).toContain("Dialogue: 1,0:00:00.00,0:00:10.00,Hook,,0,0,0,,God's love reaches\\Nyou");
    expect(wrapTitle("one two three four five six seven eight nine ten eleven twelve", 10).split("\n")).toHaveLength(3);
  });
});

describe("choosing moments", () => {
  const segs = parseCaptions(srt());
  const opts = { count: 2, minSeconds: 10, maxSeconds: 20, sermonTitle: "God's love" };

  it("keeps windows within the length limits and on line boundaries", () => {
    expect(fitWindow(segs, 2, 2, 10, 20)).toEqual({ start: 10, end: 20 });
    expect(fitWindow(segs, 0, 7, 10, 20)).toEqual({ start: 0, end: 20 });
  });

  it("finds faith-filled moments by keywords and skips announcements", () => {
    const withOffering = [...segs, { start: 40, end: 60, text: "Now the offering and the announcements about the car park." }];
    const list = suggestWithKeywords(withOffering, opts);
    expect(list.length).toBeGreaterThan(0);
    for (const c of list) {
      expect(c.end - c.start).toBeGreaterThanOrEqual(10);
      expect(c.end - c.start).toBeLessThanOrEqual(20);
      expect(c.caption).not.toMatch(/offering/i);
    }
  });

  it("uses Claude's structured answer, mapped back to times", async () => {
    let request: any;
    const fakeClient = {
      beta: { messages: { stream: (req: any) => { request = req; return { finalMessage: async () => ({
        stop_reason: "end_turn",
        content: [{ type: "text", text: JSON.stringify({ clips: [
          { first_segment: 2, last_segment: 4, hook: "God so loved the world", caption: "The heart of the gospel.", reason: "Clear gospel", score: 95 },
          { first_segment: 3, last_segment: 4, hook: "Overlapping", caption: "x", reason: "y", score: 10 },
        ] }) }],
      }) }; } } },
    };
    const list = await suggestWithClaude(segs, opts, "claude-opus-5-5", "medium", fakeClient as any);
    expect(list).toEqual([{ start: 10, end: 25, hook: "God so loved the world", caption: "The heart of the gospel.", reason: "Clear gospel", score: 95 }]);
    expect(request.model).toBe("claude-opus-5-5");
    expect(request.output_config.format.type).toBe("json_schema");
    expect(request.fallbacks).toBe("default");
    expect(request.messages[0].content).toContain("#2 [0:10] For God so loved");
  });
});

describe("sermon clips end to end (real ffmpeg)", () => {
  let db: Db;
  let app: FastifyInstance;
  let deps: JobDeps;
  let cookie: string;
  let video: Buffer;
  const calls: { url: string; body: any }[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init?.body;
    calls.push({ url, body });
    if (url.includes("/videos")) return Response.json({ id: "vid_1" });
    return new Response("not found", { status: 404 });
  };

  beforeAll(async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "afm-test-"));
    const file = path.join(dir, "sermon.mp4");
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25", "-f", "lavfi", "-i", "sine=frequency=330",
      "-t", "40", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", file]);
    video = readFileSync(file);

    db = createPool(TEST_DB, false);
    await db.query("drop schema public cascade; create schema public;");
    await migrate(db, () => {});
    await seed(db, { adminEmail: "admin@apostolicfaith.org.uk" });
    await db.query(`update settings set value = value || '{"clips_per_sermon": 1, "min_seconds": 10, "max_seconds": 15, "style": "crop"}'::jsonb where key = 'sermon_clips'`);
    process.env.AUTH_MODE = "dev";
    process.env.STORAGE_DIR = path.join(dir, "files");
    const cfg = { ...loadConfig(), databaseUrl: TEST_DB, publicBaseUrl: "https://connect.example.org", mediaBaseUrl: "https://api.example.org" };
    cfg.ai.enabled = false;
    cfg.transcription.apiKey = "";
    const built = buildApp({ db, cfg, fetch: fakeFetch });
    app = built.app;
    deps = built.deps;
    await app.ready();
    const res = await app.inject({ method: "POST", url: "/auth/dev-login", payload: { email: "admin@apostolicfaith.org.uk" } });
    cookie = String(res.headers["set-cookie"]).split(";")[0];
  });

  afterAll(async () => { await app?.close(); await db?.end(); });

  let sermonId: string;
  let clipId: string;

  it("uploads a sermon video directly and creates the sermon with captions", async () => {
    const up = (await app.inject({ method: "POST", url: "/api/uploads", headers: { cookie }, payload: { filename: "Sunday 30 Nov.mp4", content_type: "video/mp4" } })).json();
    expect(up.upload_url).toMatch(/^https:\/\/api\.example\.org\/uploads\//);
    const put = await app.inject({ method: "PUT", url: new URL(up.upload_url).pathname, payload: video, headers: { "content-type": "video/mp4" } });
    expect(put.statusCode).toBe(200);
    expect(put.headers["access-control-allow-origin"]).toBe("https://connect.example.org");
    expect((await app.inject({ method: "PUT", url: new URL(up.upload_url).pathname, payload: video, headers: { "content-type": "video/mp4" } })).statusCode).toBe(409);

    const s = await app.inject({ method: "POST", url: "/api/sermons", headers: { cookie }, payload: {
      location_id: null, title: "God's love for you", preacher: "Pastor", preached_on: "2026-11-29",
      full_sermon_url: "https://www.youtube.com/watch?v=FULLSERMON", file_id: up.file_id, captions: srt(),
    } });
    expect(s.statusCode).toBe(200);
    expect(s.json().status).toBe("suggesting");
    expect(Number(s.json().duration_seconds)).toBeCloseTo(40, 0);
    sermonId = s.json().id;
  });

  it("suggests a moment and renders it as a 1080×1920 clip", async () => {
    expect(await runNextJob(deps)).toBe(true); // suggest
    let s = (await app.inject({ url: `/api/sermons/${sermonId}`, headers: { cookie } })).json();
    expect(s.status).toBe("ready");
    expect(s.clips).toHaveLength(1);
    expect(s.clips[0].suggested_by).toBe("keywords");
    clipId = s.clips[0].id;

    expect(await runNextJob(deps)).toBe(true); // render
    s = (await app.inject({ url: `/api/sermons/${sermonId}`, headers: { cookie } })).json();
    expect(s.clips[0].status).toBe("rendered");
    const fileUrl = `/files/${s.clips[0].video_file_id}.mp4`;
    const full = await app.inject({ url: fileUrl });
    expect(full.headers["content-type"]).toBe("video/mp4");
    const out = path.join(mkdtempSync(path.join(tmpdir(), "afm-out-")), "clip.mp4");
    writeFileSync(out, full.rawPayload);
    const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", out]).toString());
    const dur = Number(probe.format.duration);
    expect(dur).toBeGreaterThanOrEqual(9.9);
    expect(dur).toBeLessThanOrEqual(15.1);
    expect(probe.streams.find((x: any) => x.codec_type === "video")).toMatchObject({ width: 1080, height: 1920 });
    const ranged = await app.inject({ url: fileUrl, headers: { range: "bytes=0-99" } });
    expect(ranged.statusCode).toBe(206);
    expect(ranged.rawPayload.length).toBe(100);
  }, 120_000);

  it("re-renders after the times are edited", async () => {
    const res = await app.inject({ method: "PUT", url: `/api/clips/${clipId}`, headers: { cookie }, payload: { start_seconds: 5, end_seconds: 17, hook: "God so loved the world", caption: "The heart of the gospel.", style: "crop" } });
    expect(res.json().clips[0].status).toBe("rendering");
    expect(await runNextJob(deps)).toBe(true);
    const c = (await db.query(`select * from sermon_clips where id = $1`, [clipId])).rows[0];
    expect(c.status).toBe("rendered");
    expect(Number(c.end_seconds)).toBe(17);
    expect((await db.query(`select count(*)::int n from files where storage_key like '%/clips/%'`)).rows[0].n).toBe(1); // old render removed
  }, 120_000);

  it("approves the clip into a scheduled post and publishes the video to Facebook", async () => {
    await app.inject({ method: "PUT", url: "/api/connections", headers: { cookie }, payload: { location_id: null, channel: "facebook", config: { page_id: "111" }, secrets: { page_token: "t" } } });
    const ok = await app.inject({ method: "POST", url: `/api/clips/${clipId}/approve`, headers: { cookie }, payload: { channels: ["facebook", "tiktok"] } });
    expect(ok.statusCode).toBe(200);
    expect(new Date(ok.json().scheduled_for).getTime()).toBeGreaterThan(Date.now());
    const post = (await db.query(`select * from posts where source = 'sermon_clip'`)).rows[0];
    expect(post.body).toContain("Watch the full sermon: https://www.youtube.com/watch?v=FULLSERMON");
    await db.query(`update posts set publish_at = now() where id = $1`, [post.id]);
    expect(await publishPost(deps, post.id)).toBe("published");
    const fb = calls.find((c) => c.url.endsWith("/111/videos"));
    expect(fb?.body.file_url).toBe(`https://api.example.org/files/${post.video_file_id}.mp4`);
    const tiktok = (await db.query(`select status from deliveries where post_id = $1 and channel = 'tiktok'`, [post.id])).rows[0];
    expect(tiktok.status).toBe("manual"); // volunteer posts it from the Outbox
    expect((await db.query(`select status from sermon_clips where id = $1`, [clipId])).rows[0].status).toBe("posted");
  });

  it("says a transcript is needed when there are no captions and no speech-to-text", async () => {
    const up = (await app.inject({ method: "POST", url: "/api/uploads", headers: { cookie }, payload: { filename: "b.mp4", content_type: "video/mp4" } })).json();
    await app.inject({ method: "PUT", url: new URL(up.upload_url).pathname, payload: video, headers: { "content-type": "video/mp4" } });
    const s = (await app.inject({ method: "POST", url: "/api/sermons", headers: { cookie }, payload: { location_id: null, title: "No captions", file_id: up.file_id } })).json();
    expect(s.status).toBe("needs_transcript");
  });

  it("refuses a YouTube page as the video, and takes an upload on an existing sermon", async () => {
    const yt = await app.inject({ method: "POST", url: "/api/sermons", headers: { cookie }, payload: { location_id: null, title: "The power of one day", source_url: "https://www.youtube.com/watch?v=6U0dq1u44AY" } });
    expect(yt.statusCode).toBe(400);
    expect(yt.json().error).toMatch(/YouTube page/);
    const failed = (await db.query(`insert into sermons (title, source_url, status, error) values ('Old link', 'https://example.org/page', 'failed', 'That link opens a web page') returning id`)).rows[0];
    await db.query(`insert into jobs (kind, ref_id, status) values ('fetch_source', $1, 'queued')`, [failed.id]);
    const up = (await app.inject({ method: "POST", url: "/api/uploads", headers: { cookie }, payload: { filename: "c.mp4", content_type: "video/mp4" } })).json();
    await app.inject({ method: "PUT", url: new URL(up.upload_url).pathname, payload: video, headers: { "content-type": "video/mp4" } });
    const s = (await app.inject({ method: "POST", url: `/api/sermons/${failed.id}/video`, headers: { cookie }, payload: { file_id: up.file_id } })).json();
    expect(s.video_url).toBeTruthy();
    expect(s.status).toBe("needs_transcript");
    expect(s.error).toBeNull();
    expect((await db.query(`select count(*)::int n from jobs where ref_id = $1 and status = 'queued'`, [failed.id])).rows[0].n).toBe(0);
  });

  it("writes the transcript itself for a sermon that was waiting, then finds and cuts a clip", async () => {
    const id = (await db.query(`select id from sermons where title = 'No captions'`)).rows[0].id;
    const go = () => app.inject({ method: "POST", url: `/api/sermons/${id}/transcribe`, headers: { cookie } });
    expect((await go()).statusCode).toBe(400); // no key yet

    deps.cfg.transcription.apiKey = "test-key";
    const realFetch = deps.fetch;
    let sent: FormData | undefined;
    deps.fetch = async (url, init) => {
      expect(String(url)).toBe(deps.cfg.transcription.url);
      sent = init?.body as FormData;
      return Response.json({ segments: parseCaptions(srt()) });
    };
    try {
      const started = await go();
      expect(started.statusCode).toBe(200);
      expect(started.json().status).toBe("transcribing");
      expect((await go()).statusCode).toBe(409); // a second press does not pay twice
      while (await runNextJob(deps)) { /* transcribe, suggest, render */ }
    } finally {
      deps.fetch = realFetch;
      deps.cfg.transcription.apiKey = "";
    }
    expect((sent!.get("file") as File).size).toBeGreaterThan(0);
    const s = (await app.inject({ url: `/api/sermons/${id}`, headers: { cookie } })).json();
    expect(s).toMatchObject({ status: "ready", transcript_source: "ai" });
    expect(s.clips[0].status).toBe("rendered");
  }, 120_000);

  it("waits for a usage limit and carries on from the saved parts", async () => {
    const id = (await db.query(`select id from sermons where title = 'No captions'`)).rows[0].id;
    const file = (await db.query(`select source_file_id from sermons where id = $1`, [id])).rows[0].source_file_id;
    // As if part 1 of a longer sermon was written before the limit was reached.
    const progress = { file, total: 2, parts: [] as unknown[] };
    await db.query(`update sermons set transcript = null, status = 'needs_transcript', transcript_progress = $2 where id = $1`, [id, JSON.stringify(progress)]);
    await db.query(`delete from sermon_clips where sermon_id = $1`, [id]);
    deps.cfg.transcription.apiKey = "test-key";
    const realFetch = deps.fetch;
    let calls = 0;
    deps.fetch = async () => {
      calls++;
      return calls === 1 ? new Response("Rate limit reached", { status: 429, headers: { "retry-after": "900" } }) : Response.json({ segments: parseCaptions(srt()) });
    };
    try {
      await app.inject({ method: "POST", url: `/api/sermons/${id}/transcribe`, headers: { cookie } });
      expect(await runNextJob(deps)).toBe(true);
      const job = (await db.query(`select *, extract(epoch from run_after - now())::int wait from jobs where ref_id = $1 and kind = 'transcribe' order by created_at desc limit 1`, [id])).rows[0];
      expect(job).toMatchObject({ status: "queued", attempts: 0 });
      expect(job.wait).toBeGreaterThan(850);
      expect(await runNextJob(deps)).toBe(false); // not due yet
      let s = (await app.inject({ url: `/api/sermons/${id}`, headers: { cookie } })).json();
      expect(s.status).toBe("transcribing");
      expect(s.transcript_parts).toEqual({ done: 0, total: 2 });
      await db.query(`update jobs set run_after = now() where id = $1`, [job.id]);
      while (await runNextJob(deps)) { /* finish */ }
      s = (await app.inject({ url: `/api/sermons/${id}`, headers: { cookie } })).json();
      expect(s).toMatchObject({ status: "ready", transcript_parts: null });
      expect(calls).toBe(2);
    } finally {
      deps.fetch = realFetch;
      deps.cfg.transcription.apiKey = "";
    }
  }, 120_000);

  it("does not send parts again that are already written, and keeps their timings", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "afm-long-"));
    const long = path.join(dir, "long.mp3");
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=16000", "-t", "1500", "-b:a", "32k", long]);
    const cfg = { ...deps.cfg, transcription: { ...deps.cfg.transcription, apiKey: "test-key" } };
    let saved: any[] = [], sent = 0, limit = 2;
    const f: typeof fetch = async () => sent++ < limit ? Response.json({ segments: [{ start: 1, end: 2, text: `piece ${sent}` }] }) : new Response("", { status: 429 });
    const resume = () => ({ parts: saved, onPart: async (p: any[]) => { saved = [...p]; } });
    await expect(transcribe(cfg, long, f, resume())).rejects.toBeInstanceOf(RateLimitError);
    expect(saved).toHaveLength(2);
    sent = 2; limit = 9;
    expect((await transcribe(cfg, long, f, resume())).map((x) => [x.start, x.text])).toEqual([[1, "piece 1"], [601, "piece 2"], [1201, "piece 3"]]);
    expect(sent).toBe(3);
  }, 60_000);
});
