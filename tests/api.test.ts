import { createHmac } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../server/app.js";
import { loadConfig } from "../server/config.js";
import { createPool, migrate, type Db } from "../server/db.js";
import { encryptJson } from "../server/lib/crypto.js";
import { seed } from "../server/seed.js";
import { createEventReminders, tick } from "../server/services/worker.js";
import type { Deps } from "../server/services/publish.js";

// Integration tests against a real PostgreSQL database.
// Set TEST_DATABASE_URL, or a local server on port 5433 with afm_connect_test is used.

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/afm_connect_test";
const APP_SECRET = "test-app-secret";

/** Fake platform APIs: records every call and answers like Meta would. */
const calls: { url: string; body: any }[] = [];
const fakeFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  let body: any = init?.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { /* text */ } }
  if (body instanceof URLSearchParams) body = Object.fromEntries(body);
  calls.push({ url, body });
  if (url.includes("graph.facebook.com") && url.includes("/PNID?fields=")) return Response.json({ display_phone_number: "+44 7868 630451", verified_name: "AFM UK" });
  if (url.includes("graph.facebook.com") && url.endsWith("/messages")) return Response.json({ messages: [{ id: "wamid." + calls.length }] });
  if (url.includes("graph.facebook.com") && url.includes("/photos")) return Response.json({ id: "1", post_id: "111_222" });
  if (url.includes("graph.facebook.com") && url.includes("/feed")) return Response.json({ id: "111_333" });
  if (url.includes("/afm/v1/live")) return Response.json({ live: true, id: "abc123XYZ" });
  return new Response("not found", { status: 404 });
};

let db: Db;
let app: FastifyInstance;
let deps: Deps;
let adminCookie: string;
let bexleyId: string;
let peckhamId: string;

async function login(email: string): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/auth/dev-login", payload: { email } });
  expect(res.statusCode).toBe(200);
  return String(res.headers["set-cookie"]).split(";")[0];
}

function waWebhook(from: string, msg: Record<string, unknown>) {
  const payload = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "PNID" }, messages: [{ id: "m" + Math.random(), from, ...msg }] } }] }] });
  const sig = "sha256=" + createHmac("sha256", APP_SECRET).update(payload).digest("hex");
  return app.inject({ method: "POST", url: "/webhooks/whatsapp", payload, headers: { "content-type": "application/json", "x-hub-signature-256": sig } });
}


/** Webhooks are handled after Meta gets its reply, so wait until the effect shows (slow CI machines included). */
async function eventually<T>(check: () => Promise<T> | T, timeoutMs = 5000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try { return await check(); }
    catch (e) { if (Date.now() > end) throw e; await new Promise((r) => setTimeout(r, 50)); }
  }
}

beforeAll(async () => {
  db = createPool(TEST_DB, false);
  await db.query("drop schema public cascade; create schema public;");
  await migrate(db, () => {});
  await seed(db, { adminEmail: "admin@apostolicfaith.org.uk" });
  process.env.AUTH_MODE = "dev";
  const cfg = { ...loadConfig(), databaseUrl: TEST_DB, publicBaseUrl: "https://connect.example.org" };
  const built = buildApp({ db, cfg, fetch: fakeFetch });
  app = built.app;
  deps = built.deps;
  await app.ready();
  adminCookie = await login("admin@apostolicfaith.org.uk");
  bexleyId = (await db.query(`select id from locations where code='BEXLEY'`)).rows[0].id;
  peckhamId = (await db.query(`select id from locations where code='PECKHAM'`)).rows[0].id;
});

afterAll(async () => {
  await app?.close();
  await db?.end();
});

describe("sign-in and permissions", () => {
  it("rejects requests without a session", async () => {
    expect((await app.inject({ url: "/api/me" })).statusCode).toBe(401);
  });

  it("lets a national admin add staff with roles, and limits what they see", async () => {
    const save = await app.inject({
      method: "POST", url: "/api/users", headers: { cookie: adminCookie },
      payload: { email: "media.peckham@apostolicfaith.org.uk", roles: [{ location_id: peckhamId, role: "media" }] },
    });
    expect(save.statusCode).toBe(200);
    const media = await login("media.peckham@apostolicfaith.org.uk");
    expect((await app.inject({ url: "/api/members", headers: { cookie: media } })).json()).toEqual([]);
    // A media volunteer cannot add members, manage connections or create national events.
    expect((await app.inject({ method: "POST", url: "/api/members", headers: { cookie: media }, payload: { location_id: peckhamId, phone: "07700900001", consent_confirmed: true } })).statusCode).toBe(403);
    expect((await app.inject({ method: "PUT", url: "/api/connections", headers: { cookie: media }, payload: { location_id: peckhamId, channel: "facebook" } })).statusCode).toBe(403);
    const nat = await app.inject({ method: "POST", url: "/api/events", headers: { cookie: media }, payload: { location_id: null, title: "National", start_date: "2027-01-01", start_time: "10:00" } });
    expect(nat.statusCode).toBe(403);
    // …but their posts for Peckham wait for approval.
    const post = await app.inject({ method: "POST", url: "/api/posts", headers: { cookie: media }, payload: { location_id: peckhamId, title: "Youth night", body: "Friday 7pm", channels: ["facebook"], action: "schedule" } });
    expect(post.json().status).toBe("pending_approval");
  });
});

describe("locations", () => {
  it("lists the 18 locations from the website", async () => {
    const res = await app.inject({ url: "/api/locations", headers: { cookie: adminCookie } });
    const rows = res.json();
    expect(rows).toHaveLength(18);
    expect(rows[0].code).toBe("BEXLEY");
  });
});

describe("schedule and calendar", () => {
  it("creates a repeating event and publishes it in the phone calendar feed", async () => {
    const res = await app.inject({
      method: "POST", url: "/api/events", headers: { cookie: adminCookie },
      payload: { location_id: null, title: "Morning prayer", join_url: "https://zoom.us/j/123", start_date: "2026-12-01", start_time: "06:00", repeat_preset: "weekdays", channels: ["whatsapp"], reminder_offsets: [30] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().repeat_text).toMatch(/weekday|Monday/i);
    const ics = await app.inject({ url: "/calendar/BEXLEY.ics" });
    expect(ics.statusCode).toBe(200);
    expect(ics.headers["content-type"]).toContain("text/calendar");
    expect(ics.body).toContain("SUMMARY:Morning prayer");
    expect((await app.inject({ url: "/calendar/NOWHERE.ics" })).statusCode).toBe(404);
  });

  it("rejects an invalid custom repeat rule", async () => {
    const res = await app.inject({ method: "POST", url: "/api/events", headers: { cookie: adminCookie },
      payload: { location_id: bexleyId, title: "Odd", start_date: "2027-01-01", start_time: "10:00", repeat_preset: "custom", repeat_rule: "nonsense" } });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
  });
});

describe("posts", () => {
  it("publishes now: unconnected channels become volunteer tasks", async () => {
    const res = await app.inject({
      method: "POST", url: "/api/posts", headers: { cookie: adminCookie },
      payload: { location_id: bexleyId, title: "Carol Service", body: "Sunday 20 Dec, 6pm", channels: ["facebook", "tiktok"], action: "publish_now" },
    });
    const post = res.json();
    expect(post.status).toBe("published");
    expect(post.deliveries.map((d: any) => d.status).sort()).toEqual(["manual", "manual"]);
    const outbox = (await app.inject({ url: "/api/outbox", headers: { cookie: adminCookie } })).json();
    expect(outbox.length).toBeGreaterThanOrEqual(2);
    const done = await app.inject({ method: "POST", url: `/api/deliveries/${outbox[0].id}/mark-posted`, headers: { cookie: adminCookie }, payload: {} });
    expect(done.statusCode).toBe(200);
  });

  it("posts to a connected Facebook Page", async () => {
    const save = await app.inject({ method: "PUT", url: "/api/connections", headers: { cookie: adminCookie },
      payload: { location_id: null, channel: "facebook", config: { page_id: "111" }, secrets: { page_token: "fb-secret-token" } } });
    expect(save.statusCode).toBe(200);
    const list = (await app.inject({ url: "/api/connections", headers: { cookie: adminCookie } })).json();
    expect(JSON.stringify(list)).not.toContain("fb-secret-token"); // secrets never leave the server
    const res = await app.inject({ method: "POST", url: "/api/posts", headers: { cookie: adminCookie },
      payload: { location_id: bexleyId, title: "Welcome", body: "All are welcome", channels: ["facebook"], action: "publish_now" } });
    const d = res.json().deliveries[0];
    expect(d.status).toBe("sent");
    expect(d.external_url).toBe("https://www.facebook.com/111_333");
  });
});

describe("WhatsApp: JOIN, keywords and the free daily loop", () => {
  beforeAll(async () => {
    const res = await app.inject({ method: "PUT", url: "/api/connections", headers: { cookie: adminCookie },
      payload: { location_id: null, channel: "whatsapp", config: { phone_number_id: "PNID", display_number: "447868630451" }, secrets: { access_token: "wa-token", app_secret: APP_SECRET, verify_token: "verify-me" } } });
    expect(res.statusCode).toBe(200);
  });

  it("answers Meta's webhook verification", async () => {
    const ok = await app.inject({ url: "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42" });
    expect(ok.body).toBe("42");
    expect((await app.inject({ url: "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42" })).statusCode).toBe(403);
  });

  it("refuses webhooks without a valid signature", async () => {
    const res = await app.inject({ method: "POST", url: "/webhooks/whatsapp", payload: { entry: [] }, headers: { "x-hub-signature-256": "sha256=00" } });
    expect(res.statusCode).toBe(401);
  });

  it("JOIN BEXLEY creates a consented member and replies", async () => {
    calls.length = 0;
    expect((await waWebhook("447700900123", { type: "text", text: { body: "JOIN BEXLEY" } })).statusCode).toBe(200);
    await eventually(async () => {
      const m = (await db.query(`select m.*, l.code from members m join locations l on l.id = m.location_id where phone_e164 = '447700900123'`)).rows[0];
      expect(m?.code).toBe("BEXLEY");
      expect(m.consent_source).toBe("whatsapp_join");
      expect(calls.some((c) => c.body?.to === "447700900123" && c.body?.text?.body.includes("Welcome"))).toBe(true);
    });
  });

  it("does not reply to ordinary conversation (it is the pastor's number)", async () => {
    calls.length = 0;
    await waWebhook("447700900123", { type: "text", text: { body: "Good morning Pastor, how are you?" } });
    await new Promise((r) => setTimeout(r, 600));
    expect(calls).toHaveLength(0);
  });

  it("PRAY saves a private prayer request", async () => {
    await waWebhook("447700900123", { type: "text", text: { body: "PRAY for my exams" } });
    await eventually(async () => {
      const list = (await app.inject({ url: "/api/prayer-requests", headers: { cookie: adminCookie } })).json();
      expect(list[0]?.request).toBe("for my exams");
    });
  });

  it("sends event reminders free to active members, with a Join button that returns the link", async () => {
    const ev = (await db.query(`select id, starts_at from events where title = 'Morning prayer'`)).rows[0];
    // Pretend it is 05:30 on a weekday morning: the 30-minute reminder is due.
    const occ = new Date("2026-12-02T06:00:00Z");
    // The member tapped recently (real clock), so the free 24-hour window is open when the reminder is sent.
    await db.query(`update members set last_inbound_at = now() where phone_e164 = '447700900123'`);
    calls.length = 0;
    const made = await createEventReminders(deps, new Date(occ.getTime() - 30 * 60_000));
    expect(made).toBe(1);
    // Running again does not duplicate it.
    expect(await createEventReminders(deps, new Date(occ.getTime() - 29 * 60_000))).toBe(0);
    await tick(deps, new Date(occ.getTime() - 29 * 60_000));
    const sent = calls.find((c) => c.body?.type === "interactive");
    expect(sent?.body.to).toBe("447700900123");
    const buttons = sent?.body.interactive.action.buttons;
    expect(buttons[0].reply.id).toBe(`JOIN_EVENT:${ev.id}`);
    for (const b of buttons) expect([...b.reply.title].length).toBeLessThanOrEqual(20);
    // The link only comes after tapping Join; the reminder has a picture instead.
    expect(JSON.stringify(sent?.body)).not.toContain("zoom.us");
    const card = await app.inject({ url: new URL(sent?.body.interactive.header.image.link).pathname });
    expect(card.headers["content-type"]).toBe("image/png");

    calls.length = 0;
    await waWebhook("447700900123", { type: "interactive", interactive: { button_reply: { id: `JOIN_EVENT:${ev.id}`, title: "Join" } } });
    await eventually(() => expect(calls.find((c) => c.body?.to === "447700900123")?.body.interactive.action.parameters).toEqual({ display_text: "Open Zoom", url: "https://zoom.us/j/123" }));

    // The next day's reminder reuses the same picture.
    await createEventReminders(deps, new Date(occ.getTime() + 86_400_000 - 30 * 60_000));
    expect((await db.query(`select count(*)::int as n from media where filename like 'meeting-%'`)).rows[0].n).toBe(1);
  });

  it("reaches members outside the 24-hour window only with approved wording, once turned on", async () => {
    const tpl: any[] = [];
    let status = "PENDING";
    const real = deps.fetch;
    deps.fetch = (async (input: any, init: any) => {
      const url = String(input);
      if (url.includes("/debug_token")) return Response.json({ data: { granular_scopes: [{ scope: "whatsapp_business_management", target_ids: ["WABA"] }] } });
      if (url.includes("/WABA/phone_numbers")) return Response.json({ data: [{ id: "PNID" }] });
      if (url.includes("/WABA/message_templates") && init?.method === "POST") { tpl.push(JSON.parse(init.body)); return Response.json({ id: "1" }); }
      if (url.includes("/WABA/message_templates")) return Response.json({ data: tpl.map((t) => ({ name: t.name, language: t.language, category: "MARKETING", status })) });
      if (url.includes("/uploads?")) return Response.json({ id: "upload:X" });
      if (url.includes("/upload:X")) return Response.json({ h: "4::handle" });
      return real(input, init);
    }) as typeof fetch;
    try {
      const headers = { cookie: adminCookie };
      await db.query(`insert into settings (key, value) values ('meta_app', $1) on conflict (key) do update set value = excluded.value`, [JSON.stringify({ app_id: "APP", secret_enc: encryptJson({ secret: APP_SECRET }, deps.cfg.encryptionKey) })]);
      const id = (await db.query(`select id from connections where channel = 'whatsapp' and location_id is null`)).rows[0].id;
      const sub = await app.inject({ method: "POST", url: `/api/connections/${id}/reach/submit`, headers, payload: {} });
      expect(sub.statusCode, sub.body).toBe(200);
      expect(tpl.map((t) => t.name).sort()).toEqual(["afm_meeting_reminder", "afm_new_message"]);
      expect(tpl.find((t) => t.name === "afm_meeting_reminder").components[0].example.header_handle).toEqual(["4::handle"]);
      await app.inject({ method: "POST", url: `/api/connections/${id}/reach/submit`, headers, payload: {} });
      expect(tpl).toHaveLength(2); // never sent twice

      await db.query(`update members set last_inbound_at = now() - interval '3 days' where phone_e164 = '447700900123'`);
      const publish = async () => (await app.inject({ method: "POST", url: "/api/posts", headers, payload: { location_id: bexleyId, title: "Carols\ntonight", body: "Full details here", channels: ["whatsapp"], action: "publish_now" } })).json();
      await app.inject({ method: "PUT", url: `/api/connections/${id}/reach`, headers, payload: { on: true } });
      expect((await publish()).deliveries[0].status).toBe("skipped"); // on, but not approved yet

      status = "APPROVED";
      await app.inject({ method: "PUT", url: `/api/connections/${id}/reach`, headers, payload: { on: false } });
      await app.inject({ url: `/api/connections/${id}/reach`, headers });
      expect((await publish()).deliveries[0].status).toBe("skipped"); // approved, but off

      await app.inject({ method: "PUT", url: `/api/connections/${id}/reach`, headers, payload: { on: true } });
      calls.length = 0;
      const post = await publish();
      expect(post.deliveries[0].status).toBe("sent");
      const t = calls.find((c) => c.body?.type === "template")!.body.template;
      expect(t.name).toBe("afm_new_message");
      expect(t.components[0].parameters[0].text).toBe("Carols tonight");

      calls.length = 0;
      await waWebhook("447700900123", { type: "button", button: { payload: `READ_POST:${post.id}`, text: "Read message" } });
      await eventually(() => expect(JSON.stringify(calls)).toContain("Full details here"));

      // A meeting reminder uses its own wording, with the picture and the Join button.
      await db.query(`update members set last_inbound_at = now() - interval '3 days' where phone_e164 = '447700900123'`);
      const at = new Date("2026-12-08T05:30:00Z");
      calls.length = 0;
      await createEventReminders(deps, at);
      await tick(deps, at);
      const r = calls.find((c) => c.body?.template?.name === "afm_meeting_reminder")!.body.template;
      expect(r.components[0].parameters[0].image.link).toContain("/media/");
      expect(r.components[2].parameters[0].payload).toMatch(/^JOIN_EVENT:/);
      expect(JSON.stringify(r)).not.toContain("zoom.us");
      await app.inject({ method: "PUT", url: `/api/connections/${id}/reach`, headers, payload: { on: false } });
    } finally { deps.fetch = real; await db.query(`delete from settings where key = 'meta_app'`); }
  });

  it("STOP opts the member out", async () => {
    await waWebhook("447700900123", { type: "text", text: { body: "STOP" } });
    await eventually(async () => {
      const m = (await db.query(`select opted_out_at from members where phone_e164 = '447700900123'`)).rows[0];
      expect(m.opted_out_at).not.toBeNull();
    });
  });
});

describe("live alerts and memory verse", () => {
  it("creates a 'We're live' post when the website says the webcast started", async () => {
    await tick(deps);
    const p = (await db.query(`select * from posts where source = 'live_alert'`)).rows[0];
    expect(p.link_url).toBe("https://www.youtube.com/watch?v=abc123XYZ");
  });

  it("sends a verse to another channel later, keeping the planned posts, and can include new channels", async () => {
    const headers = { cookie: adminCookie };
    const v = (await app.inject({ method: "POST", url: "/api/verses", headers, payload: { series: "Bible Study", reference: "Psalm 91:1", verse_text: "He that dwelleth in the secret place of the most High" } })).json();
    const later = new Date(Date.now() + 86_400_000);
    await app.inject({ method: "POST", url: `/api/verses/${v.id}/approve`, headers, payload: { publish_at: later.toISOString(), channels: ["telegram", "facebook"] } });
    const now = (await app.inject({ method: "POST", url: `/api/verses/${v.id}/post-now`, headers, payload: { channels: ["facebook"] } })).json();
    expect(now.deliveries.map((d: any) => [d.channel, d.status])).toEqual([["facebook", "sent"]]);
    const planned = () => db.query(`select channels, status from posts where source_ref = $1 and publish_at > now()`, [v.id]).then((r) => r.rows[0]);
    expect(await planned()).toEqual({ channels: ["telegram"], status: "scheduled" });
    const week = (await app.inject({ url: "/api/verses/this-week", headers })).json();
    const g = week.groups.find((x: any) => x.name === "Bible Study");
    expect(g.verse.sent_channels).toEqual(["facebook"]);
    expect(g.verse.status).toBe("approved");
    expect(week.connected).toEqual(["whatsapp", "facebook"]);

    const set = (await app.inject({ url: "/api/settings/memory_verse", headers })).json();
    await app.inject({ method: "PUT", url: "/api/settings/memory_verse", headers, payload: { ...set, all_connected: true } });
    await db.query(`update posts set publish_at = $2 where source_ref = $1 and status = 'scheduled'`, [v.id, new Date(Date.now() - 1000)]);
    await tick(deps);
    const sent = (await db.query(`select channels from posts where source_ref = $1 order by created_at limit 1`, [v.id])).rows[0].channels;
    expect(sent).toContain("whatsapp");
    expect(sent).not.toContain("facebook"); // already has it
  });

  it("adds a manual memory verse with a card image and schedules it on approval", async () => {
    const v = (await app.inject({ method: "POST", url: "/api/verses", headers: { cookie: adminCookie },
      payload: { reference: "1 Corinthians 15:57", verse_text: "Thanks be to God, which giveth us the victory through our Lord Jesus Christ." } })).json();
    expect(v.image_id).toBeTruthy();
    const img = await app.inject({ url: `/media/${v.image_id}` });
    expect(img.headers["content-type"]).toBe("image/png");
    const ok = (await app.inject({ method: "POST", url: `/api/verses/${v.id}/approve`, headers: { cookie: adminCookie }, payload: {} })).json();
    const post = (await db.query(`select * from posts where id = $1`, [ok.post_id])).rows[0];
    expect(post.status).toBe("scheduled");
    expect(post.image_id).toBe(v.image_id);
  });
});

describe("dashboard and GDPR", () => {
  it("summarises the week", async () => {
    const d = (await app.inject({ url: "/api/dashboard", headers: { cookie: adminCookie } })).json();
    expect(d.pendingApprovals).toBeGreaterThanOrEqual(1);
    expect(d.upcoming.length).toBeGreaterThan(0);
  });

  it("erases a member completely on request", async () => {
    const m = (await db.query(`select id from members where phone_e164 = '447700900123'`)).rows[0];
    expect((await app.inject({ method: "DELETE", url: `/api/members/${m.id}`, headers: { cookie: adminCookie } })).statusCode).toBe(200);
    expect((await db.query(`select count(*)::int n from prayer_requests`)).rows[0].n).toBe(0);
    expect((await db.query(`select count(*)::int n from inbound_messages where from_phone = '447700900123'`)).rows[0].n).toBe(0);
  });
});

describe("importing members from a spreadsheet", () => {
  it("reads an Excel file, guesses the columns, and imports without re-subscribing anyone who said STOP", async () => {
    const xlsx = makeXlsx([["First name", "Surname", "Mobile", "Email"], ["Grace", "Adeyemi", 7700900501, "grace@example.com"], ["Tunde", "Bello", "+44 7700 900502", ""], ["No", "Number", "", ""], ["Repeat", "Person", "07700900501", ""], ["Stopped", "Before", "07700 900503", ""]]);
    await db.query(`insert into members (phone_e164, opted_out_at) values ('447700900503', now())`);
    const read = await app.inject({ method: "POST", url: "/api/members/import/read", headers: { cookie: adminCookie }, payload: { filename: "members.xlsx", data: xlsx.toString("base64") } });
    expect(read.statusCode).toBe(200);
    const { rows, guess } = read.json();
    expect(guess).toMatchObject({ hasHeader: true, first: 0, last: 1, phone: 2, email: 3, name: -1 });
    expect(rows[1]).toEqual(["Grace", "Adeyemi", "7700900501", "grace@example.com"]);

    const members = rows.slice(1).map((r: string[], i: number) => ({ row: i + 2, name: `${r[0]} ${r[1]}`, phone: r[2], email: r[3] }));
    const res = await app.inject({ method: "POST", url: "/api/members/import", headers: { cookie: adminCookie }, payload: { location_id: bexleyId, lists: ["everyone", "youth"], consent_confirmed: true, members } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ added: 2, updated: 0, opted_out: 1, duplicates: 1, invalid: [{ row: 4, reason: "no number" }] });
    const grace = (await db.query(`select name, email, lists, consent_source from members where phone_e164 = '447700900501'`)).rows[0];
    expect(grace).toEqual({ name: "Grace Adeyemi", email: "grace@example.com", lists: ["everyone", "youth"], consent_source: "admin" });
    expect((await db.query(`select opted_out_at from members where phone_e164 = '447700900503'`)).rows[0].opted_out_at).not.toBeNull();
    const log = (await db.query(`select detail from audit_log where action = 'import' order by created_at desc limit 1`)).rows[0].detail;
    expect(JSON.stringify(log)).not.toContain("Grace");
  });

  it("reads CSV and phone contacts, and explains old .xls files", async () => {
    const csv = Buffer.from('Name;Phone\n"Smith, Ann";07700 900601\n');
    const r1 = (await app.inject({ method: "POST", url: "/api/members/import/read", headers: { cookie: adminCookie }, payload: { filename: "list.csv", data: csv.toString("base64") } })).json();
    expect(r1.rows).toEqual([["Name", "Phone"], ["Smith, Ann", "07700 900601"]]);
    const vcf = Buffer.from("BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Ruth Okafor\r\nTEL;TYPE=CELL:+447700900602\r\nEND:VCARD\r\n");
    const r2 = (await app.inject({ method: "POST", url: "/api/members/import/read", headers: { cookie: adminCookie }, payload: { filename: "contacts.vcf", data: vcf.toString("base64") } })).json();
    expect(r2.rows[1]).toEqual(["Ruth Okafor", "+447700900602", ""]);
    const xls = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
    const r3 = await app.inject({ method: "POST", url: "/api/members/import/read", headers: { cookie: adminCookie }, payload: { filename: "old.xls", data: xls.toString("base64") } });
    expect(r3.statusCode).toBe(400);
    expect(r3.json().error).toMatch(/Save As/);
  });

  it("does not let a media volunteer import members", async () => {
    const media = await login("media.peckham@apostolicfaith.org.uk");
    const res = await app.inject({ method: "POST", url: "/api/members/import", headers: { cookie: media }, payload: { location_id: peckhamId, consent_confirmed: true, members: [{ row: 2, phone: "07700900700" }] } });
    expect(res.statusCode).toBe(403);
  });
});

/** A minimal real .xlsx (zip of XML, deflated) like Excel writes: shared strings and numeric cells. */
function makeXlsx(rows: (string | number)[][]): Buffer {
  const strings: string[] = [];
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const sheetRows = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    const ref = String.fromCharCode(65 + ci) + (ri + 1);
    if (v === "") return "";
    if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
    strings.push(v);
    return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`;
  }).join("")}</row>`).join("");
  const files: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns:r="r"><sheets><sheet name="Members" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<?xml version="1.0"?><sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join("")}</sst>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0"?><worksheet><sheetData>${sheetRows}</sheetData></worksheet>`,
  };
  const locals: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), comp = deflateRawSync(raw), n = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, comp); central.push(ch, n);
    offset += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

describe("Test sign-in (AUTH_MODE=pilot)", () => {
  const PASSWORD = "a-long-test-password-123";
  let pilot: FastifyInstance;
  const attempt = (email: string, password: string) =>
    pilot.inject({ method: "POST", url: "/auth/pilot-login", payload: { email, password } });

  beforeAll(async () => {
    await db.query(`insert into users (email, is_national_admin, active) values ('tester@example.com', true, true) on conflict do nothing`);
    const cfg = { ...loadConfig(), databaseUrl: TEST_DB, authMode: "pilot" as const, pilotPassword: PASSWORD };
    pilot = buildApp({ db, cfg, fetch: fakeFetch }).app;
    await pilot.ready();
  });
  afterAll(async () => { await pilot?.close(); });

  it("signs in an added user with any email domain and the test password", async () => {
    const res = await attempt("Tester@Example.com", PASSWORD);
    expect(res.statusCode).toBe(200);
    const cookie = String(res.headers["set-cookie"]).split(";")[0];
    const me = await pilot.inject({ url: "/api/me", headers: { cookie } });
    expect(me.json().email).toBe("tester@example.com");
  });

  it("refuses a wrong password, an unknown email, and the email-only sign-in", async () => {
    expect((await attempt("tester@example.com", "wrong")).statusCode).toBe(403);
    expect((await attempt("nobody@example.com", PASSWORD)).statusCode).toBe(403);
    expect((await pilot.inject({ method: "POST", url: "/auth/dev-login", payload: { email: "tester@example.com" } })).statusCode).toBe(404);
  });

  it("locks out after 5 failed attempts", async () => {
    for (let i = 0; i < 5; i++) await attempt("locked@example.com", "wrong");
    expect((await attempt("locked@example.com", PASSWORD)).statusCode).toBe(429);
  });

  it("refuses to start in pilot mode without a long enough password", () => {
    const saved = { ...process.env };
    Object.assign(process.env, { AUTH_MODE: "pilot", PILOT_PASSWORD: "short" });
    try { expect(() => loadConfig()).toThrow(/PILOT_PASSWORD/); } finally { process.env = saved; }
  });
});
