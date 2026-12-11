import { XMLParser } from "fast-xml-parser";
import { parse } from "node-html-parser";
import type { Db } from "../db.js";
import { formatLocal, fromWallTime, toWallTime } from "../lib/time.js";
import { renderVerseCard } from "./verseCard.js";

// The church website publishes Sunday School lessons every week (Bible Study,
// Answer, Search, Primary Pals…). Each lesson page has a "Key Verse". We use
// it as the week's memory verse: import → admin approves → posted everywhere.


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

/** When an approved verse should go out: the configured weekday/time in its week (or now, if that has passed). */
export function verseSendTime(week: string, weekday: number, time: string, now = new Date()): Date {
  const [h, m] = time.split(":").map(Number);
  const monday = new Date(week + "T00:00:00Z");
  const offset = (weekday + 6) % 7; // 1 = Monday → 0 days
  const d = new Date(monday.getTime() + offset * 86_400_000);
  const at = fromWallTime(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), h, m, "Europe/London");
  return at < now ? now : at;
}

/** Send times for each chosen day still ahead in the week (Monday first). If all have passed, send once now. */
export function verseSendTimes(week: string, days: number[], time: string, now = new Date()): Date[] {
  const order = (d: number) => (d + 6) % 7;
  const ahead = [...days].sort((a, b) => order(a) - order(b))
    .map((d) => verseSendTime(week, d, time, new Date(0)))
    .filter((t) => t >= now);
  return ahead.length ? ahead : [now];
}
