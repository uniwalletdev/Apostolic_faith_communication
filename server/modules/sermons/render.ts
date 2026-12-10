import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { logoPath } from "../../brand.js";
import { buildAss, clipCaptions, type Segment } from "./captions.js";
import { probe, run } from "./ffmpeg.js";

// Cuts one clip from the sermon video as a 1080×1920 (9:16) MP4 with burned-in
// captions, ready for Reels, Shorts, TikTok and WhatsApp (kept under 16 MB).
//
// Styles:
//  • "blur": the whole wide picture in the middle, with a blurred copy filling
//    the top and bottom. Best for wide shots of the pulpit.
//  • "crop": fills the screen by cropping the centre. Best for close-ups.

export interface RenderInput {
  ffmpeg: string;
  ffprobe: string;
  input: string;            // path or URL of the sermon video
  start: number;
  end: number;
  hook: string;
  transcript: Segment[];
  style: "blur" | "crop";
  footer?: string;
}

export interface RenderOutput { videoPath: string; thumbPath: string; dir: string; duration: number }

export async function renderClip(r: RenderInput): Promise<RenderOutput> {
  const dir = await mkdtemp(path.join(tmpdir(), "afm-clip-"));
  try {
    const duration = Math.max(1, r.end - r.start);
    const info = await probe(r.ffprobe, r.input);
    await writeFile(path.join(dir, "subs.ass"), buildAss({
      hook: r.hook,
      captions: clipCaptions(r.transcript, r.start, r.end),
      duration,
      footer: r.footer ?? "Apostolic Faith Mission UK · Watch the full sermon",
    }));
    // The church logo sits between the captions and the footer line.
    const logo = "[1:v]scale=300:-1[logo];";
    // A soft navy panel keeps it readable over bright footage.
    const withLogo = "drawbox=x=(iw-350)/2:y=ih-175-158:w=350:h=172:color=0x192441@0.6:t=fill[cb];[cb][logo]overlay=(W-w)/2:H-h-175";
    const graph = r.style === "crop"
      ? logo + "[0:v]scale=-2:1920,crop=1080:1920,setsar=1,ass=subs.ass[c];[c]" + withLogo + "[v]"
      : logo + "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=30:3,eq=brightness=-0.12[bg];" +
        "[0:v]scale=1080:-2,setsar=1[fg];[bg][fg]overlay=0:(H-h)/2,ass=subs.ass[c];[c]" + withLogo + "[v]";
    const args = [
      "-hide_banner", "-loglevel", "error", "-y",
      "-ss", r.start.toFixed(2), "-t", duration.toFixed(2), "-i", r.input, "-i", logoPath("light"),
      "-filter_complex", graph, "-map", "[v]",
    ];
    if (info.hasAudio) args.push("-map", "0:a:0", "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-af", "loudnorm=I=-16:TP=-1.5:LRA=11");
    args.push(
      "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", "30",
      "-b:v", "1700k", "-maxrate", "1900k", "-bufsize", "3800k", "-movflags", "+faststart", "clip.mp4",
    );
    await run(r.ffmpeg, args, { cwd: dir, timeoutMs: 20 * 60_000 });
    await run(r.ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-ss", String(Math.min(2, duration / 2)), "-i", "clip.mp4", "-frames:v", "1", "-vf", "scale=540:-2", "-q:v", "4", "thumb.jpg"], { cwd: dir, timeoutMs: 60_000 });
    return { videoPath: path.join(dir, "clip.mp4"), thumbPath: path.join(dir, "thumb.jpg"), dir, duration };
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}

export async function readThumb(out: RenderOutput): Promise<Buffer> {
  return readFile(out.thumbPath);
}
