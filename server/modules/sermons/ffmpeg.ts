import { spawn } from "node:child_process";

/** Runs ffmpeg/ffprobe and resolves with stdout, or rejects with the end of stderr. */
export function run(cmd: string, args: string[], opts: { cwd?: string; timeoutMs?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err = (err + d).slice(-4000); });
    const timer = opts.timeoutMs ? setTimeout(() => p.kill("SIGKILL"), opts.timeoutMs) : null;
    p.on("error", (e) => { if (timer) clearTimeout(timer); reject(new Error(`${cmd} could not start: ${e.message}. Is ffmpeg installed?`)); });
    p.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${cmd} failed (${code}): ${err.split("\n").filter(Boolean).slice(-3).join(" | ")}`));
    });
  });
}

export interface Probe { duration: number; width: number | null; height: number | null; hasAudio: boolean }

export async function probe(ffprobe: string, input: string): Promise<Probe> {
  const json = JSON.parse(await run(ffprobe, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", input], { timeoutMs: 120_000 }));
  const video = (json.streams ?? []).find((s: any) => s.codec_type === "video");
  return {
    duration: Number(json.format?.duration ?? 0),
    width: video ? Number(video.width) : null,
    height: video ? Number(video.height) : null,
    hasAudio: (json.streams ?? []).some((s: any) => s.codec_type === "audio"),
  };
}
