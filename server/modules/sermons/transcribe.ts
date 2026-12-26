import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Config } from "../../config.js";
import type { Segment } from "./captions.js";
import { run } from "./ffmpeg.js";

// Speech-to-text through any OpenAI-compatible transcription endpoint
// (OpenAI Whisper, Groq Whisper…). The audio is cut into 10-minute MP3 pieces
// (small enough for every provider's upload limit) and the timings are joined up.

const CHUNK_SECONDS = 600;

/** The service's usage limit was reached: wait and carry on, rather than fail. */
export class RateLimitError extends Error {
  constructor(public retryAfterSeconds: number) {
    super("Waiting for the speech-to-text service's usage limit. This carries on by itself.");
  }
}

export interface Resume {
  /** Parts already written in an earlier run. */
  parts?: Segment[][];
  /** Called after each part, so it can be saved. */
  onPart?: (parts: Segment[][], total: number) => Promise<void>;
}

export async function transcribe(cfg: Config, input: string, f: typeof fetch = fetch, resume: Resume = {}): Promise<Segment[]> {
  if (!cfg.transcription.apiKey) throw new Error("Speech-to-text is not set up (TRANSCRIBE_API_KEY)");
  const dir = await mkdtemp(path.join(tmpdir(), "afm-audio-"));
  try {
    await run(cfg.ffmpegPath, [
      "-hide_banner", "-loglevel", "error", "-y", "-i", input, "-vn", "-ac", "1", "-ar", "16000",
      "-c:a", "libmp3lame", "-b:a", "32k", "-f", "segment", "-segment_time", String(CHUNK_SECONDS), path.join(dir, "chunk%03d.mp3"),
    ], { timeoutMs: 60 * 60_000 });
    const chunks = (await readdir(dir)).filter((n) => n.endsWith(".mp3")).sort();
    const parts = [...(resume.parts ?? [])];
    for (let i = parts.length; i < chunks.length; i++) {
      const all: Segment[] = [];
      const form = new FormData();
      form.append("file", new Blob([await readFile(path.join(dir, chunks[i]))], { type: "audio/mpeg" }), chunks[i]);
      form.append("model", cfg.transcription.model);
      form.append("response_format", "verbose_json");
      form.append("timestamp_granularities[]", "segment");
      const res = await f(cfg.transcription.url, { method: "POST", headers: { Authorization: `Bearer ${cfg.transcription.apiKey}` }, body: form });
      if (!res.ok) {
        const detail = await res.text();
        // An empty account also answers 429, but waiting will not fix that.
        if (res.status === 429 && !/insufficient_quota/.test(detail)) {
          const wait = Number(res.headers.get("retry-after"));
          throw new RateLimitError(Math.min(3600, Math.max(30, wait > 0 ? wait : 600)));
        }
        throw new Error(`Speech-to-text failed (${res.status}): ${detail.slice(0, 200)}`);
      }
      const data = (await res.json()) as { segments?: { start: number; end: number; text: string }[]; text?: string };
      const offset = i * CHUNK_SECONDS;
      if (data.segments?.length) {
        for (const s of data.segments) if (s.text?.trim()) all.push({ start: s.start + offset, end: s.end + offset, text: s.text.trim() });
      } else if (data.text) {
        all.push({ start: offset, end: offset + CHUNK_SECONDS, text: data.text.trim() });
      }
      parts.push(all);
      await resume.onPart?.(parts, chunks.length);
    }
    return parts.flat();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
