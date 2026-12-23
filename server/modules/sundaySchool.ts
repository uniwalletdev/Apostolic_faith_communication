import { parse } from "node-html-parser";
import type { Db } from "../db.js";
import { formatLocal } from "../lib/time.js";
import { extractKeyVerse, parseFeed, pickLesson, verseSendTimes, weekOf, type FeedItem } from "./memoryVerse.js";
import { renderVerseCard, type CardTheme } from "./verseCard.js";

// Memory verses for every Sunday School age group.
//
// apostolicfaith.org.uk/sunday-school/ lists THIS WEEK's lesson for each age group
// (Elementary 2–5, Primary Pals 6–8, Answer 9–12, Search Junior 13–17,
// Search Senior 18+, Bible Study). Each lesson page carries a "Key Verse".
// The newest lessons in the feed run ahead of the calendar, so the Sunday School
// page is used first and the feed only as a fallback (e.g. Bible Study).

export interface VerseGroup {
  key: string;
  name: string;            // heading on the Sunday School page, e.g. "Primary Pals"
  ages: string;            // e.g. "Ages 6–8"
  feed_series: string;     // title prefix in the lesson feed, e.g. "Search"
  enabled: boolean;
  theme: CardTheme;
  lists: string[];         // who gets it on WhatsApp
  channels: string[];
  post_weekday: number;    // 0 = Sunday … 6 = Saturday (the first day, kept for older settings)
  post_days: number[];     // every day of the week the verse goes out, e.g. [1] weekly, [0..6] daily
  post_time: string;       // "HH:MM" UK time
  auto_approve: boolean;   // schedule without waiting for a pastor (handy for testing)
}

export interface VerseSettings {
  check_every_hours: number;
  /** Also send approved verses to channels connected later, without editing each age group. */
  all_connected: boolean;
  groups: VerseGroup[];
}

/** Channels a verse card can go to (YouTube and TikTok need a video). */
export const VERSE_CHANNELS = ["whatsapp", "facebook", "instagram", "website", "telegram", "email", "x"];

/** The church's national accounts that are connected and can carry a verse card. */
export async function connectedVerseChannels(db: Pick<Db, "query">): Promise<string[]> {
  const rows = (await db.query(`select distinct channel from connections where location_id is null and status = 'connected'`)).rows;
  return VERSE_CHANNELS.filter((c) => rows.some((r) => r.channel === c));
}

export const DEFAULT_GROUPS: VerseGroup[] = [
  { key: "bible_study", name: "Bible Study", ages: "Adults", feed_series: "Bible Study", enabled: true, theme: "adults", lists: ["everyone"], channels: ["whatsapp", "facebook", "instagram", "website", "telegram"], post_weekday: 1, post_days: [1], post_time: "07:00", auto_approve: false },
  { key: "search_junior", name: "Search Junior", ages: "Ages 13–17", feed_series: "Search", enabled: true, theme: "youth", lists: ["youth"], channels: ["whatsapp", "instagram", "telegram"], post_weekday: 2, post_days: [2], post_time: "17:00", auto_approve: false },
  { key: "search_senior", name: "Search Senior", ages: "Ages 18+", feed_series: "Search", enabled: false, theme: "youth", lists: ["youth"], channels: ["whatsapp", "telegram"], post_weekday: 2, post_days: [2], post_time: "17:00", auto_approve: false },
  { key: "answer", name: "Answer", ages: "Ages 9–12", feed_series: "Answer", enabled: true, theme: "juniors", lists: ["sunday_school"], channels: ["whatsapp", "facebook", "telegram"], post_weekday: 3, post_days: [3], post_time: "16:00", auto_approve: false },
  { key: "primary_pals", name: "Primary Pals", ages: "Ages 6–8", feed_series: "Primary Pals", enabled: true, theme: "children", lists: ["sunday_school"], channels: ["whatsapp", "facebook", "telegram"], post_weekday: 4, post_days: [4], post_time: "16:00", auto_approve: false },
  { key: "elementary", name: "Elementary", ages: "Ages 2–5", feed_series: "Elementary", enabled: false, theme: "children", lists: ["sunday_school"], channels: ["whatsapp", "telegram"], post_weekday: 4, post_days: [4], post_time: "16:00", auto_approve: false },
];

/** Fills in any missing groups or fields, so older saved settings keep working. */
export function normaliseVerseSettings(raw: any): VerseSettings {
  const saved: any[] = Array.isArray(raw?.groups) ? raw.groups : [];
  const groups = DEFAULT_GROUPS.map((d) => {
    const s = saved.find((g) => g.key === d.key) ?? {};
    const g: VerseGroup = { ...d, ...s, key: d.key };
    // Older single-series settings: carry their channels/time over to that series.
    if (!saved.length && raw?.series && raw.series === d.feed_series) {
      if (Array.isArray(raw.channels)) g.channels = raw.channels;
      if (typeof raw.post_weekday === "number") g.post_weekday = raw.post_weekday;
      if (typeof raw.post_time === "string") g.post_time = raw.post_time;
    }
    const days = Array.isArray(s.post_days) ? s.post_days : [g.post_weekday];
    g.post_days = cleanDays(days, g.post_weekday);
    g.post_weekday = g.post_days[0];
    return g;
  });
  const hours = Number(raw?.check_every_hours);
  return { check_every_hours: Number.isFinite(hours) && hours >= 1 ? Math.min(hours, 168) : 6, all_connected: raw?.all_connected === true, groups };
}

/** Unique days 0–6, in week order starting Monday; falls back to one day. */
export function cleanDays(days: unknown[], fallback: number): number[] {
  const set = [...new Set(days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
  const order = (d: number) => (d + 6) % 7;
  return set.length ? set.sort((a, b) => order(a) - order(b)) : [fallback];
}

/** "Every day", "Weekdays", "Mondays", "Mon, Wed and Fri". */
export function describeDays(days: number[]): string {
  const NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const FULL = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
  const d = cleanDays(days, 1);
  if (d.length === 7) return "Every day";
  if (d.length === 5 && [1, 2, 3, 4, 5].every((x) => d.includes(x))) return "Weekdays";
  if (d.length === 1) return FULL[d[0]];
  const n = d.map((x) => NAMES[x]);
  return `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

export interface ThisWeekLesson { group: string; ages: string | null; title: string; url: string }

/** Reads "this week's" lesson per age group from the Sunday School page. */
export function parseThisWeek(html: string, groupNames: string[]): Record<string, ThisWeekLesson> {
  const root = parse(html);
  const wanted = new Map(groupNames.map((n) => [n.toLowerCase(), n]));
  const out: Record<string, ThisWeekLesson> = {};
  let current: string | null = null;
  for (const el of root.querySelectorAll("h1,h2,h3,h4,h5,h6,a")) {
    const text = el.text.replace(/\s+/g, " ").trim();
    if (el.tagName !== "A") {
      const name = wanted.get(text.toLowerCase());
      if (name) current = name;
      else if (current && /^\(.*years?\)$/i.test(text) && out[current]) out[current].ages = text.replace(/[()]/g, "");
      else if (current && /^\(.*years?\)$/i.test(text)) out[current] = { group: current, ages: text.replace(/[()]/g, ""), title: "", url: "" };
      else if (text) current = null; // any other heading ends the age-group section
      continue;
    }
    if (!current) continue;
    const href = el.getAttribute("href") ?? "";
    if (!/\/sunday-school\/[^/?#]+\/?$/.test(href)) continue;
    const entry = out[current] ?? { group: current, ages: null, title: "", url: "" };
    if (!entry.url) { entry.url = href; entry.title = text; out[current] = entry; }
  }
  for (const k of Object.keys(out)) if (!out[k].url) delete out[k];
  return out;
}

export async function makeGroupVerseImage(db: Db, verse: string, reference: string, week: string, group: Pick<VerseGroup, "name" | "ages" | "theme">): Promise<string> {
  const when = formatLocal(new Date(week + "T12:00:00Z"), "Europe/London", { day: "numeric", month: "long" });
  const png = await renderVerseCard({ verse, reference, theme: group.theme, subtitle: `${group.name} · ${group.ages} · Week of ${when}` });
  const r = await db.query(
    `insert into media (filename, content_type, bytes, width, height) values ($1,'image/png',$2,1080,1080) returning id`,
    [`memory-verse-${group.name.toLowerCase().replace(/\W+/g, "-")}-${week}.png`, png],
  );
  return r.rows[0].id;
}

/** Wording per age group: parents for the little ones, a challenge for youth. */
export function verseMessage(group: Pick<VerseGroup, "name" | "ages" | "theme">, verse: string, reference: string): { title: string; body: string } {
  const quote = `“${verse}”\n— ${reference}`;
  if (group.theme === "children" || group.theme === "juniors") {
    return {
      title: `Memory verse for ${group.name} (${group.ages})`,
      body: `This week's memory verse for ${group.name} (${group.ages}):\n\n${quote}\n\nParents, say it together at home this week, ready for Sunday School! #MemoryVerse`,
    };
  }
  if (group.theme === "youth") {
    return { title: `Memory verse: ${reference}`, body: `This week's memory verse (${group.name}, ${group.ages}):\n\n${quote}\n\nCan you say it by heart by Sunday? #MemoryVerse` };
  }
  return { title: `Memory verse: ${reference}`, body: `${quote}\n\nLearn it with us this week. #MemoryVerse` };
}

/** Later posts of the same verse in a week: a short reminder rather than a repeat. */
export function verseReminder(group: Pick<VerseGroup, "name" | "ages" | "theme">, verse: string, reference: string): { title: string; body: string } {
  const quote = `“${verse}”\n— ${reference}`;
  const who = group.theme === "children" || group.theme === "juniors" ? `${group.name} (${group.ages}) ` : "";
  return { title: `Memory verse reminder: ${reference}`, body: `Keep going with this week's ${who}memory verse:\n\n${quote}\n\n#MemoryVerse` };
}

export function groupForSeries(settings: VerseSettings, series: string): VerseGroup {
  return settings.groups.find((g) => g.name === series)
    ?? { ...DEFAULT_GROUPS[0], key: "manual", name: series, ages: "All ages" };
}

/** Turns a verse into a scheduled post for its age group. */
export async function scheduleVerse(db: Db, verseId: string, opts: { userId: string | null; settings: VerseSettings; publishAt?: Date; channels?: string[]; now?: Date }) {
  const v = (await db.query(`select * from memory_verses where id = $1`, [verseId])).rows[0];
  if (!v) throw new Error("Verse not found");
  const g = groupForSeries(opts.settings, v.series);
  const week = v.week_of instanceof Date ? v.week_of.toISOString().slice(0, 10) : String(v.week_of).slice(0, 10);
  // One post per chosen day still ahead this week; the first introduces the verse, the rest remind.
  const times = opts.publishAt ? [opts.publishAt] : verseSendTimes(week, g.post_days, g.post_time, opts.now ?? new Date());
  const ids: string[] = [];
  for (const [i, at] of times.entries()) {
    const msg = i === 0 ? verseMessage(g, v.verse_text, v.reference) : verseReminder(g, v.verse_text, v.reference);
    const post = await db.query(
      `insert into posts (location_id, title, body, link_url, image_id, channels, audience_lists, status, publish_at, source, source_ref, approved_by, approved_at, created_by, whatsapp_buttons)
       values (null, $1, $2, $3, $4, $5, $6, 'scheduled', $7, 'memory_verse', $8, $9, now(), $9, $10) returning id`,
      [msg.title, msg.body, v.source_url, v.image_id, opts.channels ?? g.channels, g.lists.length ? g.lists : ["everyone"], at, verseId, opts.userId,
        JSON.stringify([{ id: "AMEN", title: "Amen" }])],
    );
    ids.push(post.rows[0].id);
  }
  await db.query(`update memory_verses set status = 'approved', post_id = $2, approved_by = $3 where id = $1`, [verseId, ids[0], opts.userId]);
  return { postId: ids[0], publishAt: times[0], postIds: ids, times };
}

export interface ImportResult { group: string; status: "imported" | "scheduled" | "already_have" | "no_lesson" | "no_key_verse" | "error"; reference?: string; id?: string; detail?: string }

/**
 * Checks the website for this week's lesson in every switched-on age group and
 * adds any verse not imported yet. Groups set to auto-approve are scheduled straight away.
 */
export async function importThisWeek(db: Db, opts: { pageUrl: string; feedUrl: string; settings: VerseSettings; fetch?: typeof fetch; now?: Date }): Promise<ImportResult[]> {
  const f = opts.fetch ?? fetch;
  const now = opts.now ?? new Date();
  const week = weekOf(now);
  const groups = opts.settings.groups.filter((g) => g.enabled);
  const get = async (url: string) => {
    const r = await f(url, { headers: { "User-Agent": "AFM-Connect/1.0 (+memory verse)" } });
    if (!r.ok) throw new Error(`${url} returned ${r.status}`);
    return r.text();
  };

  let thisWeek: Record<string, ThisWeekLesson> = {};
  try { thisWeek = parseThisWeek(await get(opts.pageUrl), groups.map((g) => g.name)); } catch { /* fall back to the feed */ }
  let feed: FeedItem[] | null = null;
  const fromFeed = async (series: string) => {
    if (!feed) {
      feed = [];
      for (let page = 1; page <= 3; page++) {
        try { feed.push(...parseFeed(await get(page === 1 ? opts.feedUrl : `${opts.feedUrl}${opts.feedUrl.includes("?") ? "&" : "?"}paged=${page}`))); } catch { break; }
      }
    }
    return pickLesson(feed, series);
  };

  const pages = new Map<string, string>();
  const results: ImportResult[] = [];
  for (const g of groups) {
    try {
      const have = (await db.query(`select id from memory_verses where week_of = $1 and series = $2`, [week, g.name])).rows[0];
      if (have) { results.push({ group: g.name, status: "already_have", id: have.id }); continue; }
      const lesson = thisWeek[g.name] ?? (await fromFeed(g.feed_series).then((l) => (l ? { group: g.name, ages: null, title: l.title, url: l.link } : null)));
      if (!lesson) { results.push({ group: g.name, status: "no_lesson" }); continue; }
      if (!pages.has(lesson.url)) pages.set(lesson.url, await get(lesson.url));
      const kv = extractKeyVerse(pages.get(lesson.url)!);
      if (!kv) { results.push({ group: g.name, status: "no_key_verse", detail: lesson.url }); continue; }
      const imageId = await makeGroupVerseImage(db, kv.verse, kv.reference, week, g);
      const ins = await db.query(
        `insert into memory_verses (week_of, series, reference, verse_text, lesson_title, source_url, image_id)
         values ($1,$2,$3,$4,$5,$6,$7) on conflict (week_of, series) do nothing returning id`,
        [week, g.name, kv.reference, kv.verse, lesson.title, lesson.url, imageId],
      );
      const id = ins.rows[0]?.id;
      if (!id) { results.push({ group: g.name, status: "already_have" }); continue; }
      if (g.auto_approve) {
        await scheduleVerse(db, id, { userId: null, settings: opts.settings, now });
        results.push({ group: g.name, status: "scheduled", reference: kv.reference, id });
      } else results.push({ group: g.name, status: "imported", reference: kv.reference, id });
    } catch (e) {
      results.push({ group: g.name, status: "error", detail: (e as Error).message.slice(0, 200) });
    }
  }
  return results;
}
