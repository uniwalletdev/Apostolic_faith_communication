import { createHash } from "node:crypto";
import { occurrences } from "../lib/recurrence.js";
import { friendlyTime, toWallTime } from "../lib/time.js";
import { renderMeetingCard } from "../modules/meetingCard.js";
import { connectedVerseChannels, importThisWeek, normaliseVerseSettings } from "../modules/sundaySchool.js";
import { unpublishWebsitePost } from "../channels/wordpress.js";
import { findConnection, moduleEnabled } from "./connections.js";
import { MAX_ATTEMPTS, publishPost, type Deps } from "./publish.js";

// The scheduler runs every minute (WORKER_INTERVAL_SECONDS). Each step is
// independent, so one problem (e.g. a platform being down) never stops the rest.
// A database lock makes sure only one copy runs a tick, even with several servers.

const LOCK_ID = 727_001;
const REMINDER_CHANNELS = new Set(["whatsapp", "telegram", "facebook", "email"]);
const CATCH_UP_MS = 15 * 60_000;

export async function tick(deps: Deps, now = new Date()): Promise<Record<string, number | string>> {
  const client = await deps.db.connect();
  const out: Record<string, number | string> = {};
  try {
    const got = (await client.query(`select pg_try_advisory_lock($1) as ok`, [LOCK_ID])).rows[0].ok;
    if (!got) return { skipped: "another worker is running" };
    try {
      for (const [name, step] of Object.entries(STEPS)) {
        try { out[name] = await step(deps, now); }
        catch (e) { out[name] = `error: ${(e as Error).message}`; deps.log.error({ step: name, err: (e as Error).message }, "worker step failed"); }
      }
    } finally {
      await client.query(`select pg_advisory_unlock($1)`, [LOCK_ID]);
    }
  } finally {
    client.release();
  }
  return out;
}

const STEPS: Record<string, (d: Deps, now: Date) => Promise<number | string>> = {
  reminders: createEventReminders,
  publish: publishDue,
  retry: retryFailed,
  verse: importVerseDaily,
  live: checkLive,
  expire: expireWebsitePosts,
};

async function publishDue(deps: Deps, now: Date): Promise<number> {
  const due = (await deps.db.query(`select id, source from posts where status = 'scheduled' and publish_at <= $1 order by publish_at limit 25`, [now])).rows;
  if (due.some((p) => p.source === "memory_verse") && normaliseVerseSettings(await getSetting(deps, "memory_verse", {})).all_connected) {
    // Decided at sending time, so a channel connected after approval is included.
    const extra = await connectedVerseChannels(deps.db);
    await deps.db.query(
      `update posts set channels = channels || array(select c from unnest($2::text[]) c where not (c = any(channels))
          and not exists (select 1 from deliveries d join posts x on x.id = d.post_id
                           where x.source = 'memory_verse' and x.source_ref = posts.source_ref and d.channel = c and d.status = 'sent' and d.updated_at > $3::timestamptz - interval '20 hours'))
        where id = any($1::uuid[]) and source = 'memory_verse'`,
      [due.filter((p) => p.source === "memory_verse").map((p) => p.id), extra, now],
    );
  }
  for (const p of due) await publishPost(deps, p.id);
  return due.length;
}

async function retryFailed(deps: Deps): Promise<number> {
  const rows = (await deps.db.query(
    `select distinct p.id from posts p join deliveries d on d.post_id = p.id
      where p.status in ('failed','partly_failed') and d.status = 'failed' and d.attempts < $1
        and d.updated_at < now() - (d.attempts * interval '10 minutes') limit 10`,
    [MAX_ATTEMPTS],
  )).rows;
  for (const r of rows) await publishPost(deps, r.id);
  return rows.length;
}

function reminderText(title: string, start: Date, tz: string, offset: number, now: Date): string {
  const a = toWallTime(start, tz), b = toWallTime(now, tz);
  const sameDay = a.year === b.year && a.month === b.month && a.day === b.day;
  if (offset <= 90) return `${title} starts at ${friendlyTime(start, tz)}${offset ? ` (in ${offset} minutes)` : ""}.`;
  if (offset <= 24 * 60 && !sameDay) return `Tomorrow: ${title} at ${friendlyTime(start, tz)}.`;
  if (offset <= 24 * 60) return `Today: ${title} at ${friendlyTime(start, tz)}.`;
  const days = Math.round(offset / 1440);
  return `Coming up in ${days} days: ${title}, ${new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "long", day: "numeric", month: "long" }).format(start)} at ${friendlyTime(start, tz)}.`;
}

/** Turns event reminder times into posts (each reminder exactly once). */
export async function createEventReminders(deps: Deps, now: Date): Promise<number> {
  const events = (await deps.db.query(
    `select * from events where status = 'active' and cardinality(reminder_offsets) > 0 and cardinality(channels) > 0`,
  )).rows;
  let created = 0;
  for (const ev of events) {
    const channels = (ev.channels as string[]).filter((c) => REMINDER_CHANNELS.has(c));
    if (!channels.length) continue;
    const maxOffset = Math.max(...(ev.reminder_offsets as number[]));
    const occs = occurrences(ev, new Date(now.getTime() - CATCH_UP_MS), new Date(now.getTime() + maxOffset * 60_000 + 60_000));
    for (const occ of occs) {
      for (const offset of ev.reminder_offsets as number[]) {
        const at = new Date(occ.start.getTime() - offset * 60_000);
        if (at > now || at.getTime() < now.getTime() - CATCH_UP_MS) continue;
        const run = await deps.db.query(
          `insert into reminder_runs (event_id, occurrence_at, offset_minutes) values ($1,$2,$3) on conflict do nothing returning event_id`,
          [ev.id, occ.start, offset],
        );
        if (!run.rowCount) continue;
        const body = [reminderText(ev.title, occ.start, ev.timezone, offset, now), ev.description ?? ""].filter(Boolean).join("\n\n");
        const buttons = ev.join_url
          ? [{ id: `JOIN_EVENT:${ev.id}`, title: "✅ Join" }, { id: "AMEN", title: "🙏 Amen" }]
          : [{ id: "AMEN", title: "🙏 Amen" }];
        const imageId = await meetingCard(deps, ev, occ.start);
        const post = await deps.db.query(
          `insert into posts (location_id, title, body, link_url, channels, audience_lists, status, publish_at, source, source_ref, whatsapp_buttons, image_id)
           values ($1,$2,$3,$4,$5,$6,'scheduled',$7,'event_reminder',$8,$9,$10) returning id`,
          [ev.location_id, ev.title, body, ev.join_url, channels, ev.audience_lists, now, `${ev.id}@${occ.start.toISOString()}`, JSON.stringify(buttons), imageId],
        );
        await deps.db.query(`update reminder_runs set post_id = $4 where event_id = $1 and occurrence_at = $2 and offset_minutes = $3`, [ev.id, occ.start, offset, post.rows[0].id]);
        created++;
      }
    }
  }
  return created;
}

/** The picture for a meeting's reminders. Drawn once, then reused until the title or time changes. */
async function meetingCard(deps: Deps, ev: any, start: Date): Promise<string | null> {
  try {
    const end = new Date(start.getTime() + (ev.duration_minutes ?? 60) * 60_000);
    const input = {
      title: ev.title as string, hour: toWallTime(start, ev.timezone).hour, online: !!ev.join_url,
      time: `${friendlyTime(start, ev.timezone)} – ${friendlyTime(end, ev.timezone)}`,
    };
    const filename = `meeting-${createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 24)}.png`;
    const old = (await deps.db.query(`select id from media where filename = $1 limit 1`, [filename])).rows[0];
    if (old) return old.id;
    const png = await renderMeetingCard(input);
    return (await deps.db.query(`insert into media (filename, content_type, bytes, width, height) values ($1,'image/png',$2,1200,628) returning id`, [filename, png])).rows[0].id;
  } catch (e) {
    // A reminder without a picture is better than no reminder.
    deps.log.error({ event: ev.id, err: (e as Error).message }, "meeting card failed");
    return null;
  }
}

async function getSetting<T>(deps: Deps, key: string, fallback: T): Promise<T> {
  const r = await deps.db.query(`select value from settings where key = $1`, [key]);
  return (r.rows[0]?.value as T) ?? fallback;
}
async function setSetting(deps: Deps, key: string, value: unknown) {
  await deps.db.query(`insert into settings (key, value) values ($1,$2) on conflict (key) do update set value = excluded.value`, [key, JSON.stringify(value)]);
}

async function hq(deps: Deps): Promise<string | null> {
  return (await deps.db.query(`select id from locations where kind = 'hq' limit 1`)).rows[0]?.id ?? null;
}

/** Checks the website every few hours for this week's memory verse in every age group. */
async function importVerseDaily(deps: Deps, now: Date): Promise<string> {
  const hqId = await hq(deps);
  if (!hqId || !(await moduleEnabled(deps.db, hqId, "memory_verse"))) return "off";
  const settings = normaliseVerseSettings(await getSetting(deps, "memory_verse", {}));
  const state = await getSetting(deps, "memory_verse_checked", { at: "" as string });
  if (state.at && now.getTime() - new Date(state.at).getTime() < settings.check_every_hours * 3600_000) return "checked recently";
  await setSetting(deps, "memory_verse_checked", { at: now.toISOString() });
  const res = await importThisWeek(deps.db, { pageUrl: deps.cfg.website.sundaySchoolPageUrl, feedUrl: deps.cfg.website.sundaySchoolFeedUrl, settings, fetch: deps.fetch, now });
  const news = res.filter((r) => r.status === "imported" || r.status === "scheduled");
  return news.length ? `imported ${news.map((r) => `${r.group} (${r.reference})`).join(", ")}` : "nothing new";
}

/** Watches the website's live-stream status and alerts members when the service starts. */
async function checkLive(deps: Deps): Promise<string> {
  const hqId = await hq(deps);
  if (!hqId || !(await moduleEnabled(deps.db, hqId, "live_alerts"))) return "off";
  const res = await deps.fetch(deps.cfg.website.liveStatusUrl, { headers: { "User-Agent": "AFM-Connect/1.0" } });
  if (!res.ok) return `status ${res.status}`;
  const now = (await res.json()) as { live?: boolean; id?: string };
  const prev = await getSetting(deps, "live_state", { live: false, id: "" });
  await setSetting(deps, "live_state", { live: !!now.live, id: now.id ?? "" });
  if (!now.live || (prev.live && prev.id === now.id)) return now.live ? "live" : "not live";
  const conf = await getSetting(deps, "live_alerts", { channels: ["whatsapp"], message: "We are live now! Join the service:" });
  const link = now.id ? `https://www.youtube.com/watch?v=${now.id}` : "https://apostolicfaith.org.uk/media/";
  await deps.db.query(
    `insert into posts (location_id, title, body, link_url, channels, status, publish_at, source, source_ref, whatsapp_buttons)
     values (null, $1, $2, $3, $4, 'scheduled', now(), 'live_alert', $5, $6)`,
    ["We're live", conf.message, link, conf.channels, now.id ?? "", JSON.stringify([{ id: "AMEN", title: "Amen" }])],
  );
  return "alert created";
}

/** Takes website posts down after their end date. */
async function expireWebsitePosts(deps: Deps, now: Date): Promise<number> {
  const rows = (await deps.db.query(
    `select p.id, p.location_id, d.external_id from posts p join deliveries d on d.post_id = p.id and d.channel = 'website' and d.status = 'sent'
      where p.expires_at is not null and p.expires_at <= $1 and p.website_removed_at is null and d.external_id is not null limit 20`,
    [now],
  )).rows;
  for (const r of rows) {
    const conn = await findConnection(deps.db, deps.cfg.encryptionKey, r.location_id, "website");
    if (!conn) continue;
    await unpublishWebsitePost(deps.fetch, conn, r.external_id);
    await deps.db.query(`update posts set website_removed_at = now() where id = $1`, [r.id]);
  }
  return rows.length;
}
