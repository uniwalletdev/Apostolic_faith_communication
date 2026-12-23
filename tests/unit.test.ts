import { lookupNumber } from "../server/channels/whatsapp.js";
import { describe, expect, it } from "vitest";
import { decryptJson, encryptJson, mask } from "../server/lib/crypto.js";
import { caption, reminderCaption, toHtml } from "../server/lib/format.js";
import { buildCalendar } from "../server/lib/ics.js";
import { isWindowOpen, normalisePhone, parseInbound } from "../server/lib/messaging.js";
import { describeRule, occurrences, presetToRule, validateRule } from "../server/lib/recurrence.js";
import { fromWallTime, toWallTime } from "../server/lib/time.js";
import { extractKeyVerse, parseFeed, pickLesson, verseSendTime, weekOf } from "../server/modules/memoryVerse.js";
import { verseCardSvg, wrap } from "../server/modules/verseCard.js";

const LONDON = "Europe/London";

describe("recurrence", () => {
  it("keeps weekday 6am prayer at 6am London time across the clock change", () => {
    const start = fromWallTime(2027, 3, 22, 6, 0, LONDON); // Monday, winter time
    const ev = { starts_at: start, duration_minutes: 60, repeat_rule: presetToRule("weekdays", start, LONDON), timezone: LONDON };
    const occ = occurrences(ev, start, new Date("2027-04-03T00:00:00Z"));
    expect(occ).toHaveLength(10); // two working weeks
    for (const o of occ) expect(toWallTime(o.start, LONDON).hour).toBe(6);
    expect(occ[0].start.toISOString()).toBe("2027-03-22T06:00:00.000Z"); // GMT
    expect(occ[9].start.toISOString()).toBe("2027-04-02T05:00:00.000Z"); // BST
  });

  it("builds a quarterly first-Sunday rule", () => {
    const start = fromWallTime(2027, 1, 3, 15, 0, LONDON); // first Sunday of January 2027
    const rule = presetToRule("quarterly_weekday", start, LONDON)!;
    expect(rule).toBe("FREQ=MONTHLY;INTERVAL=3;BYDAY=+1SU");
    const occ = occurrences({ starts_at: start, duration_minutes: 90, repeat_rule: rule, timezone: LONDON }, start, new Date("2027-12-31T00:00:00Z"));
    expect(occ.map((o) => o.start.toISOString().slice(0, 10))).toEqual(["2027-01-03", "2027-04-04", "2027-07-04", "2027-10-03"]);
  });

  it("uses 'last' for a final weekday of the month", () => {
    const start = fromWallTime(2027, 1, 31, 10, 0, LONDON); // last Sunday of January
    expect(presetToRule("monthly_weekday", start, LONDON)).toBe("FREQ=MONTHLY;BYDAY=-1SU");
  });

  it("validates and describes custom rules", () => {
    expect(validateRule("rrule:freq=weekly;byday=we")).toBe("FREQ=WEEKLY;BYDAY=WE");
    expect(() => validateRule("not a rule")).toThrow();
    expect(describeRule("FREQ=WEEKLY;BYDAY=WE")).toMatch(/Every week on Wednesday/i);
    expect(describeRule(null)).toBe("Does not repeat");
  });

  it("returns a one-off event only inside the window", () => {
    const s = new Date("2027-05-01T10:00:00Z");
    const ev = { starts_at: s, duration_minutes: 30, repeat_rule: null, timezone: LONDON };
    expect(occurrences(ev, new Date("2027-04-30T00:00:00Z"), new Date("2027-05-02T00:00:00Z"))).toHaveLength(1);
    expect(occurrences(ev, new Date("2027-05-02T00:00:00Z"), new Date("2027-05-03T00:00:00Z"))).toHaveLength(0);
  });
});

describe("WhatsApp rules", () => {
  it("knows when the free 24-hour window is open", () => {
    const now = new Date("2027-01-02T06:00:00Z");
    expect(isWindowOpen(new Date("2027-01-01T06:10:00Z"), now)).toBe(true);
    expect(isWindowOpen(new Date("2027-01-01T06:03:00Z"), now)).toBe(false); // within the 5 minute safety margin
    expect(isWindowOpen(null, now)).toBe(false);
  });

  it("understands member keywords", () => {
    expect(parseInbound("join bexley")).toEqual({ kind: "join", code: "BEXLEY" });
    expect(parseInbound("JOIN")).toEqual({ kind: "join" });
    expect(parseInbound("Stop")).toEqual({ kind: "stop" });
    expect(parseInbound("Amen!")).toEqual({ kind: "amen" });
    expect(parseInbound("PRAY for my mum's surgery")).toEqual({ kind: "pray", text: "for my mum's surgery" });
    expect(parseInbound("Good morning pastor")).toEqual({ kind: "other", text: "Good morning pastor" });
    expect(parseInbound(undefined, "JOIN_EVENT:x")).toEqual({ kind: "button", id: "JOIN_EVENT:x" });
  });

  it("normalises phone numbers", () => {
    expect(normalisePhone("07700 900123")).toBe("447700900123");
    expect(normalisePhone("+44 7700 900123")).toBe("447700900123");
    expect(normalisePhone("0033 6 24 58 38 69")).toBe("33624583869");
    expect(normalisePhone("123")).toBeNull();
  });
});

describe("formatting", () => {
  const post = { title: "Carol Service", body: "Join us for carols.", link_url: "https://apostolicfaith.org.uk/x" };
  it("does not put links in Instagram captions", () => {
    expect(caption(post, "instagram")).not.toContain("https://");
    expect(caption(post, "instagram")).toContain("link in bio");
  });
  it("bolds the WhatsApp title and keeps the link", () => {
    expect(caption(post, "whatsapp")).toBe("*Carol Service*\n\nJoin us for carols.\n\nhttps://apostolicfaith.org.uk/x");
  });
  it("keeps the join link out of reminders, even when typed in the message", () => {
    const t = reminderCaption({ title: "Prayer", body: "Good morning!\n\nJoin here: https://tiny.cc/afmchurch\n\nGod bless.", link_url: "https://tiny.cc/afmchurch" });
    expect(t).not.toContain("tiny.cc");
    expect(t).toContain("Good morning!\n\nGod bless.");
    expect(t).toContain("Tap *Join*");
    expect(reminderCaption({ title: "P", body: "x".repeat(3000), link_url: "https://a.b" }).length).toBeLessThanOrEqual(1024);
  });
  it("escapes HTML for the website", () => {
    expect(toHtml({ ...post, body: "<b>hi</b>" })).toContain("&lt;b&gt;hi&lt;/b&gt;");
  });
});

describe("calendar feed", () => {
  it("writes valid iCalendar with one event per occurrence", () => {
    const start = new Date(Date.now() + 86_400_000);
    const ics = buildCalendar("AFM Bexley", [{
      id: "e1", title: "Bible study, Romans 8", description: "Bring your Bible", venue: null, join_url: "https://zoom.us/j/1",
      starts_at: start, duration_minutes: 60, repeat_rule: "FREQ=WEEKLY", timezone: LONDON, reminder_offsets: [30],
    }]);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect((ics.match(/BEGIN:VEVENT/g) ?? []).length).toBeGreaterThanOrEqual(11);
    expect(ics).toContain("SUMMARY:Bible study\\, Romans 8");
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
  });
});

describe("secrets", () => {
  it("encrypts and decrypts, and masks", () => {
    const enc = encryptJson({ token: "abc123secret" }, "k");
    expect(enc).not.toContain("abc123");
    expect(decryptJson(enc, "k")).toEqual({ token: "abc123secret" });
    expect(() => decryptJson(enc, "wrong")).toThrow();
    expect(mask("abc123secret")).toBe("••••cret");
  });
});

describe("memory verse", () => {
  const lesson = `<html><body><nav>MENU Key Verse</nav><h1>Bible Study – LIVING HOLY</h1>
    <h3>Key Verse</h3><p>I beseech you therefore, brethren, by the mercies of God,</p><p>that ye present your bodies a living sacrifice.</p>
    <p>— Romans 12:1</p><h3>Holiness</h3></body></html>`;

  it("extracts the key verse and reference", () => {
    expect(extractKeyVerse(lesson)).toEqual({
      verse: "I beseech you therefore, brethren, by the mercies of God, that ye present your bodies a living sacrifice.",
      reference: "Romans 12:1",
    });
    expect(extractKeyVerse("<p>No verse here</p>")).toBeNull();
  });

  it("picks the latest lesson of a series from the feed", () => {
    const xml = `<?xml version="1.0"?><rss><channel>
      <item><title>Answer 121 &#8211; GETTING ALONG</title><link>https://x/a121</link><pubDate>Sun, 29 Nov 2026 10:00:00 +0000</pubDate></item>
      <item><title>Bible Study &#8211; LIVING HOLY</title><link>https://x/bs9</link><pubDate>Sat, 28 Nov 2026 10:00:00 +0000</pubDate></item>
      <item><title>Bible Study &#8211; OLDER</title><link>https://x/bs8</link><pubDate>Sat, 21 Nov 2026 10:00:00 +0000</pubDate></item>
    </channel></rss>`;
    const items = parseFeed(xml);
    expect(items[0].title).toBe("Answer 121 – GETTING ALONG");
    expect(pickLesson(items, "Bible Study")?.link).toBe("https://x/bs9");
  });

  it("works out the week and send time in London", () => {
    expect(weekOf(new Date("2026-12-06T22:00:00Z"))).toBe("2026-11-30"); // Sunday evening → that week's Monday
    expect(verseSendTime("2026-11-30", 1, "07:00", new Date("2026-11-29T00:00:00Z")).toISOString()).toBe("2026-11-30T07:00:00.000Z");
  });

  it("draws a card that wraps long verses", () => {
    expect(wrap("one two three four five", 9)).toEqual(["one two", "three", "four five"]);
    const svg = verseCardSvg({ verse: "Thanks be to God, which giveth us the victory", reference: "1 Corinthians 15:57" });
    expect(svg).toContain("1 Corinthians 15:57");
    expect(svg).toContain("MEMORY VERSE");
  });
});

describe("WhatsApp number lookup", () => {
  const G = "https://graph.facebook.com/v21.0";
  const meta: typeof fetch = async (input) => {
    const p = new URL(String(input)).pathname.replace(/^\/v[\d.]+/, "");
    if (p === "/777") return Response.json({ display_phone_number: "+44 7868 630451", verified_name: "AFM UK" });
    if (p === "/946") return Response.json({ error: { message: "Unsupported get request. Object with ID '946' does not exist, cannot be loaded due to missing permissions, or does not support this operation." } }, { status: 400 });
    if (p === "/555/phone_numbers") return Response.json({ data: [{ id: "777", display_phone_number: "+44 7868 630451", verified_name: "AFM UK" }] });
    return Response.json({ error: { message: "(#100) Tried accessing nonexisting field (display_phone_number)" } }, { status: 400 });
  };
  it("finds a phone number ID directly", async () => {
    expect(await lookupNumber(meta, G, "777", "t")).toMatchObject({ id: "777", verified_name: "AFM UK" });
  });
  it("falls back to the business account's number in Embedded Signup", async () => {
    expect(await lookupNumber(meta, G, "555", "t", "555")).toMatchObject({ id: "777" });
  });
  it("explains when the business account ID was entered by hand", async () => {
    await expect(lookupNumber(meta, G, "555", "t")).rejects.toThrow(/Business Account ID.*777/);
  });
  it("explains when the token can't see the number", async () => {
    await expect(lookupNumber(meta, G, "946", "t")).rejects.toThrow(/access token can't reach.*Assign assets/);
  });
  it("explains when the ID is something else", async () => {
    await expect(lookupNumber(meta, G, "999", "t")).rejects.toThrow(/isn't a WhatsApp Phone number ID/);
  });
});
