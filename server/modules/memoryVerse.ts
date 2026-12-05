import { XMLParser } from "fast-xml-parser";
import { parse } from "node-html-parser";
import type { Db } from "../db.js";
import { formatLocal, fromWallTime, toWallTime } from "../lib/time.js";
import { renderVerseCard } from "./verseCard.js";

// The church website publishes Sunday School lessons every week (Bible Study,
// Answer, Search, Primary Pals…). Each lesson page has a "Key Verse". We use
// it as the week's memory verse: import → admin approves → posted everywhere.

export const SERIES = ["Bible Study", "Answer", "Search", "Primary Pals", "Elementary"];

export interface FeedItem { title: string; link: string; published: Date }

export function parseFeed(xml: string): FeedItem[] {
  const doc = new XMLParser({ ignoreAttributes: true }).parse(xml);
  const items = doc?.rss?.channel?.item ?? [];
  return (Array.isArray(items) ? items : [items]).map((i: any) => ({
    title: decode(String(i.title ?? "")),
    link: String(i.link ?? ""),
    published: new Date(i.pubDate),
  }));
}

function decode(s: string): string {
  return parse(`<p>${s}</p>`).text.trim();
}

/** Latest lesson whose title starts with the chosen series, e.g. "Bible Study – LIVING HOLY". */
export function pickLesson(items: FeedItem[], series: string): FeedItem | undefined {
  const s = series.toLowerCase();
  return items
    .filter((i) => i.title.toLowerCase().startsWith(s))
    .sort((a, b) => b.published.getTime() - a.published.getTime())[0];
}

/** Finds the "Key Verse" block on a lesson page: the verse and its reference. */
export function extractKeyVerse(html: string): { verse: string; reference: string } | null {
  const root = parse(html);
  root.querySelectorAll("script,style,nav,header,footer").forEach((n) => n.remove());
  const lines = root.structuredText.split("\n").map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    if (!/^(key|memory) verse:?$/i.test(lines[i])) continue;
    const verseParts: string[] = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
      const m = lines[j].match(/^[—–-]\s*(.+)$/);
      if (m) return verseParts.length ? { verse: verseParts.join(" "), reference: m[1].trim() } : null;
      verseParts.push(lines[j]);
    }
  }
  return null;
}

/** Monday of the week containing `date`, in London time, as YYYY-MM-DD. */
export function weekOf(date: Date, tz = "Europe/London"): string {
  const w = toWallTime(date, tz);
  const back = (w.weekday + 6) % 7; // days since Monday
  const monday = new Date(Date.UTC(w.year, w.month - 1, w.day - back));
  return monday.toISOString().slice(0, 10);
}

export async function makeVerseImage(db: Db, verse: string, reference: string, week: string): Promise<string> {
  const subtitle = "Week of " + formatLocal(new Date(week + "T12:00:00Z"), "Europe/London", { day: "numeric", month: "long", year: "numeric" });
  const png = await renderVerseCard({ verse, reference, subtitle });
  const r = await db.query(
    `insert into media (filename, content_type, bytes, width, height) values ($1,'image/png',$2,1080,1080) returning id`,
    [`memory-verse-${week}.png`, png],
  );
  return r.rows[0].id;
}

/**
 * Imports this week's key verse if it is not there yet. Returns the verse id,
 * or null when nothing new was found.
 */
export async function importWeeklyVerse(db: Db, opts: { feedUrl: string; series: string; fetch?: typeof fetch; now?: Date }): Promise<string | null> {
  const f = opts.fetch ?? fetch;
  const week = weekOf(opts.now ?? new Date());
  const exists = await db.query(`select id from memory_verses where week_of = $1 and series = $2`, [week, opts.series]);
  if (exists.rowCount) return null;

  const feed = await f(opts.feedUrl, { headers: { "User-Agent": "AFM-Connect/1.0" } });
  if (!feed.ok) throw new Error(`Sunday School feed returned ${feed.status}`);
  const lesson = pickLesson(parseFeed(await feed.text()), opts.series);
  if (!lesson) return null;

  const page = await f(lesson.link, { headers: { "User-Agent": "AFM-Connect/1.0" } });
  if (!page.ok) throw new Error(`Lesson page returned ${page.status}`);
  const kv = extractKeyVerse(await page.text());
  if (!kv) return null;

  const imageId = await makeVerseImage(db, kv.verse, kv.reference, week);
  const r = await db.query(
    `insert into memory_verses (week_of, series, reference, verse_text, lesson_title, source_url, image_id)
     values ($1,$2,$3,$4,$5,$6,$7) on conflict (week_of, series) do nothing returning id`,
    [week, opts.series, kv.reference, kv.verse, lesson.title, lesson.link, imageId],
  );
  return r.rows[0]?.id ?? null;
}

/** When an approved verse should go out: the configured weekday/time in its week (or now, if that has passed). */
export function verseSendTime(week: string, weekday: number, time: string, now = new Date()): Date {
  const [h, m] = time.split(":").map(Number);
  const monday = new Date(week + "T00:00:00Z");
  const offset = (weekday + 6) % 7; // 1 = Monday → 0 days
  const d = new Date(monday.getTime() + offset * 86_400_000);
  const at = fromWallTime(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), h, m, "Europe/London");
  return at < now ? now : at;
}
