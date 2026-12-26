import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { clockTime, textBetween, type Segment } from "./captions.js";

// Finds the strongest short moments in a sermon transcript.
//  • With ANTHROPIC_API_KEY set: Claude reads the whole transcript and picks moments.
//  • Without it: a simple keyword method, so the module still works for free.
// Either way a pastor approves every clip before anything is posted.

export interface Suggestion { start: number; end: number; hook: string; caption: string; reason: string; score: number }
export interface SuggestOptions { count: number; minSeconds: number; maxSeconds: number; sermonTitle: string; preacher?: string | null }

const SYSTEM = `You help the media team of the Apostolic Faith Mission UK, a conservative holiness Pentecostal church, turn Sunday sermons into short vertical video clips for WhatsApp, Instagram Reels, Facebook, YouTube Shorts and TikTok. Each clip invites viewers to watch the full sermon.

Choose moments that:
- stand on their own: a viewer who has not heard the rest of the sermon understands the point,
- start at the beginning of a sentence and end when the thought is complete,
- have a strong opening line in the first few seconds,
- carry the heart of the message: the gospel, a clear explanation of scripture, encouragement, a call to prayer, holiness or salvation.

The recording is often a whole service. Choose only from the preaching, never from songs, choir items, congregational prayers or other people's testimonies.

Never choose: announcements, offering appeals, greetings, private details about named people (health, family, money), jokes that need context, or anything that changes the preacher's meaning when cut out. Keep the preacher's wording; do not invent quotes.

For each clip write:
- hook: 3 to 9 words shown on screen at the top, in plain English, faithful to what was said (no clickbait, no emojis),
- caption: one or two warm sentences for social media that summarise the moment (no hashtags, no links; they are added later),
- reason: one short sentence on why this moment works.`;

const ClipSchema = z.object({
  clips: z.array(z.object({
    first_segment: z.number().int(),
    last_segment: z.number().int(),
    hook: z.string(),
    caption: z.string(),
    reason: z.string(),
    score: z.number().int(),
  })),
});

const JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["clips"],
  properties: {
    clips: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["first_segment", "last_segment", "hook", "caption", "reason", "score"],
        properties: {
          first_segment: { type: "integer", description: "Number of the transcript line where the clip starts" },
          last_segment: { type: "integer", description: "Number of the transcript line where the clip ends (inclusive)" },
          hook: { type: "string" },
          caption: { type: "string" },
          reason: { type: "string" },
          score: { type: "integer", description: "0-100: how strong and self-contained the moment is" },
        },
      },
    },
  },
} as const;

/** Keeps a suggestion inside the sermon, at least minSeconds and at most maxSeconds, on line boundaries. */
export function fitWindow(segs: Segment[], first: number, last: number, min: number, max: number): { start: number; end: number } | null {
  if (!segs.length) return null;
  let a = Math.max(0, Math.min(first, segs.length - 1));
  let b = Math.max(a, Math.min(last, segs.length - 1));
  while (segs[b].end - segs[a].start < min && b < segs.length - 1) b++;
  while (segs[b].end - segs[a].start > max && b > a) b--;
  const start = segs[a].start, end = segs[b].end;
  if (end - start < Math.min(min, 10)) return null;
  return { start, end: Math.min(end, start + max) };
}

function dropOverlaps(list: Suggestion[], count: number): Suggestion[] {
  const out: Suggestion[] = [];
  for (const s of [...list].sort((x, y) => y.score - x.score)) {
    if (out.some((o) => s.start < o.end && s.end > o.start)) continue;
    out.push(s);
    if (out.length >= count) break;
  }
  return out.sort((x, y) => x.start - y.start);
}

export async function suggestWithClaude(segs: Segment[], opts: SuggestOptions, model: string, effort: "low" | "medium" | "high", client = new Anthropic()): Promise<Suggestion[]> {
  const transcript = segs.map((s, i) => `#${i} [${clockTime(s.start)}] ${s.text}`).join("\n");
  const stream = client.beta.messages.stream({
    model,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // if the model declines, the API retries on a fallback model
    system: SYSTEM,
    output_config: { effort, format: { type: "json_schema", schema: JSON_SCHEMA as unknown as Record<string, unknown> } },
    messages: [{
      role: "user",
      content: `Sermon: "${opts.sermonTitle}"${opts.preacher ? ` by ${opts.preacher}` : ""}.\n\n` +
        `Pick the ${opts.count} best moments, each between ${opts.minSeconds} and ${opts.maxSeconds} seconds long, not overlapping. ` +
        `Refer to transcript lines by their # number.\n\n<transcript>\n${transcript}\n</transcript>`,
    }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("The AI declined to suggest clips for this sermon; add clips by hand.");
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  const parsed = ClipSchema.parse(JSON.parse(text));
  const out: Suggestion[] = [];
  for (const c of parsed.clips) {
    const w = fitWindow(segs, c.first_segment, c.last_segment, opts.minSeconds, opts.maxSeconds);
    if (!w) continue;
    out.push({ ...w, hook: c.hook.trim().slice(0, 90), caption: c.caption.trim().slice(0, 500), reason: c.reason.trim().slice(0, 300), score: Math.max(0, Math.min(100, c.score)) });
  }
  return dropOverlaps(out, opts.count);
}

// ---------------------------------------------------------------------------
// Keyword method (no AI): scores windows of the transcript.

const STRONG = /\b(god|jesus|christ|lord|holy spirit|spirit|faith|pray|prayer|salvation|saved|sin|grace|mercy|heaven|cross|blood|holiness|holy|repent|forgive|love|hope|peace|bible|scripture|word|believe|power|healing|eternal|soul|righteous)\w*/gi;
const SCRIPTURE = /\b(genesis|exodus|psalms?|proverbs|isaiah|jeremiah|matthew|mark|luke|john|acts|romans|corinthians|galatians|ephesians|philippians|hebrews|james|peter|revelation)\s+\d+/gi;
const AVOID = /\b(offering|tithes?|announcements?|notices?|birthdays?|car park|parking|collection|bank|account number|sort code|stewards?|good morning|good evening|be seated|welcome to|thank you for coming|housekeeping)\b/i;

/** The strongest sentence in the moment, shortened to a title of at most 9 words. */
function bestHook(t: string): string {
  const sentences = t.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter((x) => x.split(/\s+/).length >= 3);
  const scored = sentences.map((x) => { const len = x.split(/\s+/).length; const strong = (x.match(STRONG) ?? []).length; return { x, n: strong * 2 + (strong && len <= 9 ? 3 : 0) - Math.max(0, len - 12) / 4 }; });
  const best = scored.sort((a, b) => b.n - a.n)[0]?.x ?? t;
  let words = best.replace(/[.!?]+$/, "").split(/\s+/);
  if (words.length > 9) {
    // Use the strongest clause (between commas) when the sentence is long.
    const clause = best.split(/,\s+/).map((c) => c.replace(/[.!?]+$/, "").trim())
      .filter((c) => { const n = c.split(/\s+/).length; return n >= 3 && n <= 9; })
      .sort((x, y) => (y.match(STRONG) ?? []).length - (x.match(STRONG) ?? []).length)[0];
    if (clause) words = clause.split(/\s+/);
  }
  const hook = words.length <= 9 ? words.join(" ") : words.slice(0, 8).join(" ").replace(/[,;:]$/, "") + "…";
  return hook.charAt(0).toUpperCase() + hook.slice(1);
}

export function suggestWithKeywords(segs: Segment[], opts: SuggestOptions): Suggestion[] {
  const cands: Suggestion[] = [];
  for (let a = 0; a < segs.length; a++) {
    let b = a;
    while (b < segs.length - 1 && segs[b].end - segs[a].start < opts.minSeconds) b++;
    if (segs[b].end - segs[a].start < opts.minSeconds * 0.8) break;
    while (b > a && segs[b].end - segs[a].start > opts.maxSeconds) b--;
    if (segs[b].end - segs[a].start < opts.minSeconds * 0.8) continue; // cannot fit without cutting into the next line
    const text = textBetween(segs, segs[a].start, segs[b].end);
    if (AVOID.test(text)) continue;
    const words = text.split(/\s+/).length || 1;
    const strong = (text.match(STRONG) ?? []).length;
    const refs = (text.match(SCRIPTURE) ?? []).length;
    const you = (text.match(/\byou\b/gi) ?? []).length;
    const startsClean = /^[A-Z"“]/.test(segs[a].text) ? 1 : 0;
    const score = Math.round(Math.min(100, ((strong * 3 + refs * 8 + you) / words) * 120 + startsClean * 5));
    cands.push({
      start: segs[a].start, end: segs[b].end,
      hook: bestHook(text) || opts.sermonTitle,
      caption: text.length > 220 ? text.slice(0, 217).replace(/\s+\S*$/, "") + "…" : text,
      reason: `Found by keywords: ${strong} faith words${refs ? `, ${refs} scripture reference${refs > 1 ? "s" : ""}` : ""}.`,
      score,
    });
  }
  return dropOverlaps(cands, opts.count);
}
