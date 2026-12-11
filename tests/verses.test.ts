import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, migrate, type Db } from "../server/db.js";
import { seed } from "../server/seed.js";
import { DEFAULT_GROUPS, describeDays, importThisWeek, normaliseVerseSettings, parseThisWeek, scheduleVerse, verseMessage } from "../server/modules/sundaySchool.js";
import { verseSendTimes } from "../server/modules/memoryVerse.js";

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/afm_connect_test";

// Shaped like apostolicfaith.org.uk/sunday-school/ (checked December 2026).
const PAGE = `<html><body>
<nav><a href="https://apostolicfaith.org.uk/sunday-school/">Sunday School</a></nav>
<p>Study materials for all ages.</p>
<h4>Elementary</h4><h5>(2 to 5 Years)</h5>
<a href="https://site/sunday-school/primary-pals-lesson-28c-a-special-tree/">A Special Tree</a><a href="https://cdn/pp.pdf">Lesson PDF</a>
<h4>Primary Pals</h4><h5>(6 to 8 Years)</h5>
<a href="https://site/sunday-school/primary-pals-lesson-28c-a-special-tree/">A Special Tree</a>
<h4>Answer</h4><h5>(9 to 12 Years)</h5>
<a href="https://site/sunday-school/answer-119/">Warning Signs</a><a href="https://cdn/answer.pdf">Answer Lesson 119</a>
<h4>Search Junior</h4><h5>(13 – 17 Years)</h5>
<a href="https://site/sunday-school/search-119/">Submission to Spiritual Leaders</a>
<h4>Search Senior</h4><h5>(18+ Years)</h5>
<a href="https://site/sunday-school/search-119/">Submission to Spiritual Leaders</a>
<h4>Bible Study</h4>
<h4>Physical Meetings</h4><a href="https://site/sunday-school/answer-121/">Latest lesson</a>
</body></html>`;

const lesson = (verse: string, ref: string) => `<html><body><h3>Key Verse</h3><p>${verse}</p><p>— ${ref}</p></body></html>`;
const FEED = `<?xml version="1.0"?><rss><channel>
<item><title>Answer 121 &#8211; GETTING ALONG</title><link>https://site/sunday-school/answer-121/</link><pubDate>Sun, 29 Nov 2026 10:00:00 +0000</pubDate></item>
<item><title>Bible Study &#8211; LIVING HOLY</title><link>https://site/sunday-school/bible-study-9/</link><pubDate>Wed, 25 Nov 2026 10:00:00 +0000</pubDate></item>
</channel></rss>`;
const PAGES: Record<string, string> = {
  "https://apostolicfaith.org.uk/sunday-school/": PAGE,
  "https://feed": FEED,
  "https://site/sunday-school/primary-pals-lesson-28c-a-special-tree/": lesson("For unto you is born this day in the city of David a Saviour, which is Christ the Lord.", "Luke 2:11"),
  "https://site/sunday-school/answer-119/": lesson("Children, obey your parents in the Lord: for this is right.", "Ephesians 6:1"),
  "https://site/sunday-school/search-119/": lesson("Obey them that have the rule over you.", "Hebrews 13:17"),
  "https://site/sunday-school/bible-study-9/": lesson("I beseech you therefore, brethren, by the mercies of God.", "Romans 12:1"),
};
const fetched: string[] = [];
const fakeFetch: typeof fetch = async (input) => {
  const url = String(input);
  fetched.push(url);
  return PAGES[url] ? new Response(PAGES[url]) : new Response("not found", { status: 404 });
};

describe("Sunday School page", () => {
  it("finds this week's lesson for each age group, ignoring links after the section", () => {
    const tw = parseThisWeek(PAGE, DEFAULT_GROUPS.map((g) => g.name));
    expect(Object.keys(tw).sort()).toEqual(["Answer", "Elementary", "Primary Pals", "Search Junior", "Search Senior"]);
    expect(tw["Answer"]).toEqual({ group: "Answer", ages: "9 to 12 Years", title: "Warning Signs", url: "https://site/sunday-school/answer-119/" });
    expect(tw["Bible Study"]).toBeUndefined(); // no link on the page: the feed is used instead
  });

  it("upgrades older single-series settings", () => {
    const s = normaliseVerseSettings({ series: "Bible Study", post_weekday: 0, post_time: "09:30", channels: ["telegram"] });
    expect(s.check_every_hours).toBe(6);
    expect(s.groups).toHaveLength(6);
    expect(s.groups.find((g) => g.key === "bible_study")).toMatchObject({ post_weekday: 0, post_time: "09:30", channels: ["telegram"] });
  });

  it("speaks to parents for children and challenges youth", () => {
    const kids = verseMessage({ name: "Primary Pals", ages: "Ages 6–8", theme: "children" }, "Be ye kind", "Ephesians 4:32");
    expect(kids.body).toContain("Parents, say it together at home");
    const youth = verseMessage({ name: "Search Junior", ages: "Ages 13–17", theme: "youth" }, "Be ye kind", "Ephesians 4:32");
    expect(youth.body).toContain("Can you say it by heart");
  });
});

describe("memory verse days", () => {
  it("keeps older one-day settings and cleans chosen days", () => {
    const s = normaliseVerseSettings({ groups: [{ key: "bible_study", post_weekday: 3 }, { key: "answer", post_days: [5, 1, 1, 9, 3] }] });
    expect(s.groups.find((g) => g.key === "bible_study")!.post_days).toEqual([3]);
    expect(s.groups.find((g) => g.key === "answer")!.post_days).toEqual([1, 3, 5]);
  });
  it("describes days in plain words", () => {
    expect(describeDays([0, 1, 2, 3, 4, 5, 6])).toBe("Every day");
    expect(describeDays([5, 4, 3, 2, 1])).toBe("Weekdays");
    expect(describeDays([1])).toBe("Mondays");
    expect(describeDays([5, 1, 3])).toBe("Mon, Wed and Fri");
  });
  it("sends on each chosen day still ahead this week, or once now if all have passed", () => {
    const wed = new Date("2026-12-09T10:00:00Z");
    expect(verseSendTimes("2026-12-07", [1, 3, 5], "07:00", wed).map((d) => d.toISOString())).toEqual(["2026-12-11T07:00:00.000Z"]);
    expect(verseSendTimes("2026-12-07", [0, 1, 2, 3, 4, 5, 6], "18:00", wed)).toHaveLength(5); // Wed–Sun
    expect(verseSendTimes("2026-12-07", [1], "07:00", wed)).toEqual([wed]);
  });
});

describe("importing memory verses for every age group", () => {
  let db: Db;
  beforeAll(async () => {
    db = createPool(TEST_DB, false);
    await db.query("drop schema public cascade; create schema public;");
    await migrate(db, () => {});
    await seed(db);
  });
  afterAll(async () => { await db?.end(); });

  const settings = normaliseVerseSettings({
    groups: [{ key: "primary_pals", auto_approve: true }, { key: "search_senior", enabled: true }],
  });
  const now = new Date("2026-12-09T10:00:00Z"); // Wednesday; week of Monday 7 December

  it("imports each enabled group once, using this week's lessons and the feed for Bible Study", async () => {
    const res = await importThisWeek(db, { pageUrl: "https://apostolicfaith.org.uk/sunday-school/", feedUrl: "https://feed", settings, fetch: fakeFetch, now });
    const by = Object.fromEntries(res.map((r) => [r.group, r]));
    expect(by["Bible Study"]).toMatchObject({ status: "imported", reference: "Romans 12:1" });
    expect(by["Answer"]).toMatchObject({ status: "imported", reference: "Ephesians 6:1" }); // this week's 119, not the newer 121
    expect(by["Search Junior"].reference).toBe("Hebrews 13:17");
    expect(by["Search Senior"].reference).toBe("Hebrews 13:17");
    expect(by["Primary Pals"]).toMatchObject({ status: "scheduled", reference: "Luke 2:11" }); // auto-approve
    expect(by["Elementary"]).toBeUndefined(); // switched off by default
    expect(fetched.filter((u) => u.endsWith("search-119/"))).toHaveLength(1); // shared lesson fetched once

    const rows = (await db.query(`select series, week_of::text as week, status, image_id from memory_verses order by series`)).rows;
    expect(rows.every((r) => r.week === "2026-12-07" && r.image_id)).toBe(true);
    const post = (await db.query(`select p.* from posts p join memory_verses v on v.post_id = p.id where v.series = 'Primary Pals'`)).rows[0];
    expect(post.audience_lists).toEqual(["sunday_school"]);
    expect(post.body).toContain("Parents, say it together at home");
    expect(new Date(post.publish_at).toISOString()).toBe("2026-12-10T16:00:00.000Z"); // Thursday 4pm London
  });

  it("does not import the same week twice", async () => {
    const res = await importThisWeek(db, { pageUrl: "https://apostolicfaith.org.uk/sunday-school/", feedUrl: "https://feed", settings, fetch: fakeFetch, now });
    expect(res.every((r) => r.status === "already_have")).toBe(true);
    expect((await db.query(`select count(*)::int n from memory_verses`)).rows[0].n).toBe(5);
  });

  it("schedules one post per chosen day: the verse first, then reminders", async () => {
    const daily = normaliseVerseSettings({ groups: [{ key: "bible_study", post_days: [0, 1, 2, 3, 4, 5, 6], post_time: "18:00" }] });
    const v = (await db.query(`select id from memory_verses where series = 'Bible Study'`)).rows[0];
    const r = await scheduleVerse(db, v.id, { userId: null, settings: daily, now });
    expect(r.postIds).toHaveLength(5); // Wednesday to Sunday
    const posts = (await db.query(`select title, body from posts where source = 'memory_verse' and source_ref = $1 order by publish_at`, [v.id])).rows;
    expect(posts[0].title).toBe("Memory verse: Romans 12:1");
    expect(posts.slice(1).every((p) => p.title.startsWith("Memory verse reminder"))).toBe(true);
  });
});
