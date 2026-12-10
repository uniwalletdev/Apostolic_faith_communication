import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError, locationsFor, requireCan } from "../auth.js";
import { isWindowOpen, normalisePhone, windowClosesAt } from "../lib/messaging.js";
import type { Deps } from "../services/publish.js";
import { readSpreadsheet, guessColumns, SpreadsheetError } from "../lib/spreadsheet.js";
import { audit, bind, nullableUuid, rowOr404, scopeFilter, user, uuid } from "./util.js";

// Members' details reveal their faith, which UK GDPR treats as special
// category data. Only admins and pastors of the member's location can see them,
// every change is logged, and members can be erased completely on request.

const MAX_IMPORT = 5000;

export function peopleRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;

  app.get<{ Querystring: { location?: string; q?: string; status?: string } }>("/api/members", async (req) => {
    const u = user(req);
    const s = req.query.location
      ? (requireCan(req, "members", uuid.parse(req.query.location)), { sql: "m.location_id = $X", params: [req.query.location] as unknown[] })
      : scopeFilter(u, "members", "m.location_id", false);
    const params = [...s.params];
    let where = bind(s.sql, 1);
    if (req.query.q) { params.push(`%${req.query.q}%`); where += ` and (m.name ilike $${params.length} or m.phone_e164 like $${params.length})`; }
    const rows = (await db.query(
      `select m.*, l.name as location_name, l.code as location_code from members m left join locations l on l.id = m.location_id
        where ${where} order by m.created_at desc limit 500`,
      params,
    )).rows;
    const out = rows.map((m) => ({
      ...m,
      window_open: isWindowOpen(m.last_inbound_at),
      window_closes_at: windowClosesAt(m.last_inbound_at),
      state: m.opted_out_at ? "opted_out" : isWindowOpen(m.last_inbound_at) ? "active" : "lapsed",
    }));
    return req.query.status ? out.filter((m) => m.state === req.query.status) : out;
  });

  const memberBody = z.object({
    location_id: nullableUuid,
    name: z.string().max(120).nullish(),
    phone: z.string().min(7),
    email: z.string().email().nullish().or(z.literal("")),
    lists: z.array(z.string()).min(1).default(["everyone"]),
    consent_confirmed: z.literal(true, { errorMap: () => ({ message: "Please confirm the person agreed to receive messages" }) }),
  });

  app.post("/api/members", async (req) => {
    const b = memberBody.parse(req.body);
    const u = requireCan(req, "members", b.location_id);
    const phone = normalisePhone(b.phone);
    if (!phone) throw new HttpError(400, "That phone number doesn't look right. Include the country code, e.g. +44 7700 900123");
    const r = await db.query(
      `insert into members (location_id, name, phone_e164, email, lists, consent_at, consent_source)
       values ($1,$2,$3,$4,$5,now(),'admin')
       on conflict (phone_e164) do update set name = coalesce(excluded.name, members.name), location_id = excluded.location_id,
         lists = excluded.lists, email = coalesce(excluded.email, members.email), opted_out_at = null, consent_at = now(), consent_source = 'admin'
       returning *`,
      [b.location_id, b.name ?? null, phone, b.email || null, b.lists],
    );
    await audit(deps, u, "save", "member", r.rows[0].id, { location_id: b.location_id });
    return r.rows[0];
  });

  // ---- importing a contact list (Excel, CSV or phone contacts) ----
  // Step 1 reads the file and shows it back; step 2 saves the rows staff chose.

  app.post("/api/members/import/read", { bodyLimit: 15 * 1024 * 1024 }, async (req) => {
    const u = user(req);
    const mine = locationsFor(u, "members");
    if (mine !== null && mine.length === 0) throw new HttpError(403, "You don't have permission for this");
    const b = z.object({ filename: z.string().max(200), data: z.string().max(14 * 1024 * 1024) }).parse(req.body);
    let grid;
    try { grid = readSpreadsheet(b.filename, Buffer.from(b.data, "base64")); }
    catch (e) { throw new HttpError(400, e instanceof SpreadsheetError ? e.message : "We couldn't read that file. Save it as Excel (.xlsx) or CSV and try again."); }
    if (!grid.length) throw new HttpError(400, "That file has no rows in it.");
    if (grid.length > MAX_IMPORT + 1) throw new HttpError(400, `That file has ${grid.length} rows. Please import up to ${MAX_IMPORT} at a time.`);
    return { rows: grid, guess: guessColumns(grid) };
  });

  const importBody = z.object({
    location_id: nullableUuid,
    lists: z.array(z.string()).min(1).default(["everyone"]),
    consent_confirmed: z.literal(true, { errorMap: () => ({ message: "Please confirm everyone on the list agreed to receive messages" }) }),
    members: z.array(z.object({ row: z.number().int(), name: z.string().max(200).nullish(), phone: z.string().max(60), email: z.string().max(200).nullish() })).min(1).max(MAX_IMPORT),
  });

  app.post("/api/members/import", { bodyLimit: 10 * 1024 * 1024 }, async (req) => {
    const b = importBody.parse(req.body);
    const u = requireCan(req, "members", b.location_id);
    const result = { added: 0, updated: 0, opted_out: 0, duplicates: 0, invalid: [] as { row: number; phone: string; reason: string }[] };
    const seen = new Set<string>();
    const client = await db.connect();
    try {
      await client.query("begin");
      for (const m of b.members) {
        const phone = normalisePhone(m.phone);
        if (!phone) { result.invalid.push({ row: m.row, phone: m.phone, reason: m.phone ? "not a phone number" : "no number" }); continue; }
        if (seen.has(phone)) { result.duplicates++; continue; }
        seen.add(phone);
        const email = m.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.email) ? m.email : null;
        const name = m.name?.trim() || null;
        const existing = (await client.query(`select id, opted_out_at from members where phone_e164 = $1`, [phone])).rows[0];
        if (existing?.opted_out_at) { result.opted_out++; continue; } // never re-subscribe someone who said STOP
        if (existing) {
          await client.query(
            `update members set name = coalesce(name, $2), email = coalesce(email, $3), location_id = coalesce(location_id, $4),
               lists = array(select distinct unnest(lists || $5::text[])) where id = $1`,
            [existing.id, name, email, b.location_id, b.lists],
          );
          result.updated++;
        } else {
          await client.query(
            `insert into members (location_id, name, phone_e164, email, lists, consent_at, consent_source) values ($1,$2,$3,$4,$5,now(),'admin')`,
            [b.location_id, name, phone, email, b.lists],
          );
          result.added++;
        }
      }
      await client.query("commit");
    } catch (e) { await client.query("rollback"); throw e; }
    finally { client.release(); }
    // Counts only: never put members' details in the audit log.
    await audit(deps, u, "import", "member", null, { location_id: b.location_id, lists: b.lists, added: result.added, updated: result.updated, opted_out: result.opted_out, invalid: result.invalid.length });
    return result;
  });

  app.patch<{ Params: { id: string } }>("/api/members/:id", async (req) => {
    const id = uuid.parse(req.params.id);
    const m = await rowOr404(deps, `select location_id from members where id = $1`, [id], "Member");
    requireCan(req, "members", m.location_id);
    const b = z.object({ name: z.string().max(120).nullish(), lists: z.array(z.string()).min(1).optional(), location_id: nullableUuid.optional() }).parse(req.body);
    if (b.location_id !== undefined) requireCan(req, "members", b.location_id);
    const r = await db.query(
      `update members set name = coalesce($2, name), lists = coalesce($3, lists), location_id = case when $5 then $4 else location_id end where id = $1 returning *`,
      [id, b.name ?? null, b.lists ?? null, b.location_id ?? null, b.location_id !== undefined],
    );
    await audit(deps, req.user, "update", "member", id, b);
    return r.rows[0];
  });

  app.post<{ Params: { id: string } }>("/api/members/:id/opt-out", async (req) => {
    const id = uuid.parse(req.params.id);
    const m = await rowOr404(deps, `select location_id from members where id = $1`, [id], "Member");
    const u = requireCan(req, "members", m.location_id);
    await db.query(`update members set opted_out_at = now() where id = $1`, [id]);
    await audit(deps, u, "opt_out", "member", id);
    return { ok: true };
  });

  /** Right to erasure: removes the member and their prayer requests and messages. */
  app.delete<{ Params: { id: string } }>("/api/members/:id", async (req) => {
    const id = uuid.parse(req.params.id);
    const m = await rowOr404(deps, `select location_id, phone_e164 from members where id = $1`, [id], "Member");
    const u = requireCan(req, "members", m.location_id);
    await db.query(`delete from prayer_requests where member_id = $1`, [id]);
    await db.query(`delete from inbound_messages where from_phone = $1`, [m.phone_e164]);
    await db.query(`delete from members where id = $1`, [id]);
    await audit(deps, u, "erase", "member", id);
    return { ok: true };
  });

  // ---- prayer requests (private to admins and pastors) ----
  app.get<{ Querystring: { status?: string } }>("/api/prayer-requests", async (req) => {
    const u = user(req);
    const s = scopeFilter(u, "members", "p.location_id", false);
    const params = [...s.params];
    let where = bind(s.sql, 1);
    if (req.query.status) { params.push(req.query.status); where += ` and p.status = $${params.length}`; }
    return (await db.query(
      `select p.*, m.name as member_name, m.phone_e164, l.name as location_name from prayer_requests p
         left join members m on m.id = p.member_id left join locations l on l.id = p.location_id
        where ${where} order by p.created_at desc limit 300`,
      params,
    )).rows;
  });

  app.patch<{ Params: { id: string } }>("/api/prayer-requests/:id", async (req) => {
    const id = uuid.parse(req.params.id);
    const p = await rowOr404(deps, `select location_id from prayer_requests where id = $1`, [id], "Prayer request");
    const u = requireCan(req, "members", p.location_id);
    const b = z.object({ status: z.enum(["new", "prayed", "closed"]) }).parse(req.body);
    await db.query(`update prayer_requests set status = $2 where id = $1`, [id, b.status]);
    await audit(deps, u, "status", "prayer_request", id, b);
    return { ok: true };
  });
}
