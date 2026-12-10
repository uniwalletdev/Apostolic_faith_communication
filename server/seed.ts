import type { Db } from "./db.js";
import { AUDIENCE_LISTS, DEFAULT_MODULES, LOCATIONS } from "./data/seed-data.js";

/**
 * Inserts the starting locations, audience lists and modules. Safe to run
 * more than once: existing rows are left as they are, so edits made in the
 * back office are never overwritten.
 */
export async function seed(db: Db, opts: { adminEmail?: string } = {}): Promise<void> {
  const hq = LOCATIONS.find((l) => l.kind === "hq")!;
  for (const l of LOCATIONS) {
    await db.query(
      `insert into locations (code, name, kind, address, email, phone, country, meeting_note, timezone, parent_id)
       values ($1,$2,$3,$4,$5,$6,coalesce($7,'United Kingdom'),$8,coalesce($9,'Europe/London'),
               (select id from locations where code = $10 and $1 <> $10))
       on conflict (code) do nothing`,
      [l.code, l.name, l.kind, l.address, l.email, l.phone, l.country ?? null, l.meetingNote ?? null, l.timezone ?? null, hq.code],
    );
  }
  // Groups and churches hang under HQ.
  await db.query(`update locations set parent_id = (select id from locations where code = $1) where parent_id is null and code <> $1`, [hq.code]);

  for (const a of AUDIENCE_LISTS) {
    await db.query(`insert into audience_lists (key, name, description) values ($1,$2,$3) on conflict (key) do nothing`, [a.key, a.name, a.description]);
  }

  const locs = (await db.query(`select id, kind from locations`)).rows as { id: string; kind: keyof typeof DEFAULT_MODULES }[];
  for (const l of locs) {
    for (const m of DEFAULT_MODULES[l.kind]) {
      await db.query(`insert into location_modules (location_id, module_key, enabled) values ($1,$2,true) on conflict do nothing`, [l.id, m]);
    }
  }

  await db.query(
    `insert into settings (key, value) values
       ('memory_verse', '{"series": "Bible Study", "post_weekday": 1, "post_time": "07:00", "channels": ["whatsapp","facebook","instagram","website","telegram"]}'),
       ('live_alerts', '{"channels": ["whatsapp","facebook","telegram"], "message": "We are live now! Join the service:"}')
     on conflict (key) do nothing`,
  );

  if (opts.adminEmail) {
    await db.query(
      `insert into users (email, name, is_national_admin) values ($1, $2, true)
       on conflict ((lower(email))) do update set is_national_admin = true, active = true`,
      [opts.adminEmail.toLowerCase(), opts.adminEmail.split("@")[0]],
    );
  }
}

/**
 * Runs at every start-up, so a new deployment needs no shell commands:
 *  • an empty database gets the starting data (locations, lists, modules);
 *  • ADMIN_EMAIL becomes a national admin, but only while there is no active
 *    national admin yet (like a one-time setup page). After that, add staff in
 *    the back office, or run the seed command by hand.
 */
export async function firstRunSetup(db: Db, opts: { adminEmail?: string } = {}): Promise<string[]> {
  const done: string[] = [];
  const { rows: [{ n: locations }] } = await db.query(`select count(*)::int as n from locations`);
  if (locations === 0) {
    await seed(db);
    done.push("added the starting locations, lists and modules");
  }
  const email = opts.adminEmail?.trim().toLowerCase();
  if (email) {
    const { rows: [{ n: admins }] } = await db.query(`select count(*)::int as n from users where is_national_admin and active`);
    if (admins === 0) {
      await db.query(
        `insert into users (email, name, is_national_admin) values ($1, $2, true)
         on conflict ((lower(email))) do update set is_national_admin = true, active = true`,
        [email, email.split("@")[0]],
      );
      done.push(`made ${email} a national admin`);
    }
  }
  return done;
}
