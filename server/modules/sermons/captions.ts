// Transcripts are lists of segments: [{start, end, text}] in seconds.
// They come from caption files (YouTube Studio lets the church download
// captions for its own videos as .srt or .vtt) or from speech-to-text.

export interface Segment { start: number; end: number; text: string }

function toSeconds(ts: string): number {
  const m = ts.trim().replace(",", ".").match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (!m) return NaN;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** Reads SRT or WebVTT caption text. Removes styling tags and merges YouTube's rolling duplicate lines. */
export function parseCaptions(raw: string): Segment[] {
  const blocks = raw.replace(/\r/g, "").split(/\n\s*\n/);
  const segs: Segment[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) continue;
    const [a, b] = lines[i].split("-->");
    const start = toSeconds(a);
    const end = toSeconds(b.trim().split(/\s+/)[0]);
    const text = lines.slice(i + 1).join(" ").replace(/<[^>]+>/g, "").replace(/\{[^}]*\}/g, "").replace(/\s+/g, " ").trim();
    if (!Number.isFinite(start) || !Number.isFinite(end) || !text) continue;
    const prev = segs[segs.length - 1];
    if (prev && (prev.text === text || prev.text.endsWith(text))) { prev.end = Math.max(prev.end, end); continue; }
    if (prev && text.startsWith(prev.text)) { prev.text = text; prev.end = Math.max(prev.end, end); continue; }
    segs.push({ start, end: Math.max(end, start + 0.2), text });
  }
  return segs.sort((x, y) => x.start - y.start);
}

export function clockTime(s: number): string {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return (h ? `${h}:${String(m).padStart(2, "0")}` : String(m)) + ":" + String(sec).padStart(2, "0");
}

/** Text of the transcript between two times. */
export function textBetween(segs: Segment[], start: number, end: number): string {
  return segs.filter((s) => s.end > start && s.start < end).map((s) => s.text).join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Captions for a clip, re-timed from 0 and split into short phrases (about 5 words)
 * so they read like modern short-video captions.
 */
export function clipCaptions(segs: Segment[], start: number, end: number, wordsPerChunk = 5): Segment[] {
  const out: Segment[] = [];
  for (const s of segs) {
    if (s.end <= start || s.start >= end) continue;
    const words = s.text.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const chunks = Math.ceil(words.length / wordsPerChunk);
    const per = (s.end - s.start) / chunks;
    for (let c = 0; c < chunks; c++) {
      const cs = s.start + c * per, ce = cs + per;
      if (ce <= start || cs >= end) continue;
      out.push({ start: Math.max(0, cs - start), end: Math.min(end, ce) - start, text: words.slice(c * wordsPerChunk, (c + 1) * wordsPerChunk).join(" ") });
    }
  }
  return out;
}

function assTime(s: number): string {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), sec = Math.floor((cs % 6000) / 100), c = cs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(c).padStart(2, "0")}`;
}

function assText(t: string): string {
  return t.replace(/[{}]/g, "").replace(/\\/g, "/").replace(/\n/g, "\\N");
}

/** Wraps a title into at most 3 lines for the top of the clip. */
export function wrapTitle(t: string, max = 22): string {
  const words = t.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (line && (line + " " + w).length > max) { lines.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines.slice(0, 3).join("\n");
}

/**
 * An ASS subtitle script drawn onto the 1080×1920 clip: the hook at the top,
 * spoken captions in the lower third, and a church footer with the full-sermon pointer.
 */
export function buildAss(opts: { hook: string; captions: Segment[]; duration: number; footer: string }): string {
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Hook,DejaVu Sans,64,&H00FFFFFF,&H00FFFFFF,&H00561B2B,&H00561B2B,1,0,0,0,100,100,0,0,3,18,0,8,70,70,150,1
Style: Caption,DejaVu Sans,70,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,1,0,0,0,100,100,0,0,1,6,3,2,80,80,430,1
Style: Footer,DejaVu Sans,34,&H0026A5E0,&H0026A5E0,&H00000000,&H64000000,1,0,0,0,100,100,0,0,1,3,0,2,60,60,110,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const end = assTime(opts.duration);
  const lines = [
    `Dialogue: 1,${assTime(0)},${end},Hook,,0,0,0,,${assText(wrapTitle(opts.hook))}`,
    `Dialogue: 0,${assTime(0)},${end},Footer,,0,0,0,,${assText(opts.footer)}`,
    ...opts.captions.map((c) => `Dialogue: 2,${assTime(c.start)},${assTime(c.end)},Caption,,0,0,0,,${assText(c.text)}`),
  ];
  return header + lines.join("\n") + "\n";
}
