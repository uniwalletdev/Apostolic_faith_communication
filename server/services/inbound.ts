import { createHmac, timingSafeEqual } from "node:crypto";
import { decryptJson } from "../lib/crypto.js";
import { parseInbound } from "../lib/messaging.js";
import { sendLinkButton, sendPost, sendText } from "../channels/whatsapp.js";
import type { Connection } from "../channels/types.js";
import { fileUrl, mediaUrl, type Deps } from "./publish.js";

// Handles messages members send to the church WhatsApp number.
//
// IMPORTANT: with Coexistence this is the pastor's own number, so ordinary
// conversations arrive here too. AFM Connect only replies to its keywords
// (JOIN, STOP, AMEN, PRAY, HELP) and button taps. Everything else is left for
// the pastor to answer in the WhatsApp Business app.

export function verifySignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const given = Buffer.from(header.slice(7), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** All WhatsApp connections, so the webhook can find the one a message was sent to. */
export async function whatsappConnections(deps: Deps): Promise<(Connection & { location_id: string | null })[]> {
  const rows = (await deps.db.query(`select location_id, config, secret_enc from connections where channel = 'whatsapp' and status <> 'not_connected'`)).rows;
  return rows.map((r) => ({ location_id: r.location_id, config: r.config ?? {}, secrets: r.secret_enc ? decryptJson(r.secret_enc, deps.cfg.encryptionKey) : {} }));
}

const HELP_TEXT = (codes: string) =>
  "AFM Connect: reply with\n" +
  "• JOIN <church> to get reminders (e.g. JOIN BEXLEY)\n" +
  "• AMEN to keep receiving the daily message\n" +
  "• PRAY <your request> to send a prayer request to the pastoral team\n" +
  "• STOP to stop all messages\n\n" +
  `Churches and groups: ${codes}`;

function linkLabel(url: string): string {
  if (/zoom\.us/i.test(url)) return "Open Zoom";
  if (/youtube\.com|youtu\.be/i.test(url)) return "Watch on YouTube";
  return "Join the meeting";
}

interface WaMessage {
  id: string;
  from: string;
  type: string;
  text?: { body: string };
  interactive?: { button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
  button?: { payload: string; text: string };
}

export async function handleWebhook(deps: Deps, body: any, reply: (conn: Connection, to: string, text: string) => Promise<unknown> = (c, to, t) => sendText(deps.fetch, c, to, t)): Promise<number> {
  const conns = await whatsappConnections(deps);
  let handled = 0;
  for (const entry of body?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      const conn = conns.find((c) => c.config.phone_number_id === value.metadata?.phone_number_id) ?? conns.find((c) => c.location_id === null) ?? conns[0];
      for (const msg of (value.messages ?? []) as WaMessage[]) {
        await handleMessage(deps, msg, conn, reply);
        handled++;
      }
    }
  }
  return handled;
}

async function handleMessage(deps: Deps, msg: WaMessage, conn: Connection | undefined, reply: (conn: Connection, to: string, text: string) => Promise<unknown>) {
  const { db } = deps;
  const text = msg.text?.body ?? msg.button?.text;
  const buttonId = msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id ?? msg.button?.payload;
  const ins = await db.query(
    `insert into inbound_messages (wa_message_id, from_phone, kind, body) values ($1,$2,$3,$4) on conflict (wa_message_id) do nothing returning id`,
    [msg.id, msg.from, msg.type, (text ?? buttonId ?? "").slice(0, 500)],
  );
  if (!ins.rowCount) return; // already handled (Meta can deliver twice)

  // Any message from a member reopens their 24-hour window.
  await db.query(`update members set last_inbound_at = now() where phone_e164 = $1`, [msg.from]);
  const member = (await db.query(`select id, name, location_id, opted_out_at, consent_at from members where phone_e164 = $1`, [msg.from])).rows[0];
  const say = async (t: string) => { if (conn) { try { await reply(conn, msg.from, t); } catch (e) { deps.log.error({ err: (e as Error).message }, "whatsapp reply failed"); } } };
  const inbound = parseInbound(text, buttonId);

  switch (inbound.kind) {
    case "join": {
      const loc = inbound.code
        ? (await db.query(`select id, name, code from locations where code = $1 and active`, [inbound.code])).rows[0]
        : null;
      if (inbound.code && !loc) {
        const codes = (await db.query(`select code from locations where active order by code`)).rows.map((r) => r.code).join(", ");
        await say(`Sorry, we couldn't find “${inbound.code}”. Please reply JOIN followed by one of: ${codes}`);
        return;
      }
      const hq = (await db.query(`select id, name, code from locations where kind = 'hq' limit 1`)).rows[0];
      const chosen = loc ?? (member?.location_id ? null : hq);
      await db.query(
        `insert into members (phone_e164, location_id, consent_at, consent_source, last_inbound_at)
         values ($1,$2,now(),'whatsapp_join',now())
         on conflict (phone_e164) do update set consent_at = now(), consent_source = 'whatsapp_join', opted_out_at = null,
           location_id = coalesce($2, members.location_id), last_inbound_at = now()`,
        [msg.from, chosen?.id ?? null],
      );
      const locName = (chosen ?? (await db.query(`select name, code from locations where id = $1`, [member?.location_id])).rows[0])?.name ?? "Apostolic Faith Mission UK";
      const code = chosen?.code ?? "";
      await say(
        `Welcome to ${locName}! 🙏 You'll receive reminders and the weekly memory verse here.\n\n` +
        `Tap “Amen” or “Join” on a message to keep receiving them.\n` +
        `Add all our meetings to your phone calendar: ${deps.cfg.publicBaseUrl}/calendar/${code || "BEXLEY"}.ics\n\n` +
        `Reply PRAY followed by your request any time. Reply STOP to stop.`,
      );
      return;
    }
    case "stop":
      if (member) await db.query(`update members set opted_out_at = now() where id = $1`, [member.id]);
      await say("You won't receive any more messages from AFM Connect. Reply JOIN any time to start again. God bless you.");
      return;
    case "amen":
      if (member && !member.opted_out_at) await say("Amen! 🙏 We'll send tomorrow's message here.");
      return;
    case "pray":
      await db.query(`insert into prayer_requests (member_id, location_id, request) values ($1,$2,$3)`, [member?.id ?? null, member?.location_id ?? null, inbound.text.slice(0, 2000)]);
      await say("Thank you. Your prayer request has been passed privately to the pastoral team, who will be praying with you. 🙏");
      return;
    case "help": {
      const codes = (await db.query(`select code from locations where active order by code`)).rows.map((r) => r.code).join(", ");
      await say(HELP_TEXT(codes));
      return;
    }
    case "button": {
      if (inbound.id === "AMEN") { if (member) await say("Amen! 🙏"); return; }
      const read = inbound.id.match(/^READ_POST:([0-9a-f-]{36})$/);
      if (read) {
        // Only posts meant for this member: national ones, or their own location's.
        const post = member && (await db.query(
          `select * from posts where id = $1 and 'whatsapp' = any(channels) and status in ('publishing','published','partly_failed')
             and (location_id is null or location_id = $2)`, [read[1], member.location_id])).rows[0];
        if (!post || !conn) return;
        try { await sendPost(deps.fetch, conn, msg.from, post, mediaUrl(deps.cfg, post.image_id), post.video_file_id ? { url: fileUrl(deps.cfg, post.video_file_id) } : null); }
        catch (e) { deps.log.error({ err: (e as Error).message }, "sending the full message failed"); }
        return;
      }
      const m = inbound.id.match(/^JOIN_EVENT:([0-9a-f-]{36})$/);
      if (m) {
        const ev = (await db.query(`select title, join_url from events where id = $1`, [m[1]])).rows[0];
        if (ev?.join_url) {
          const first = (member?.name ?? "").trim().split(/\s+/)[0];
          const hello = `${first ? `Lovely to have you, ${first}!` : "Lovely to have you!"} 🙏`;
          try {
            if (!conn) return;
            await sendLinkButton(deps.fetch, conn, msg.from, `${hello}\n\nTap below to join *${ev.title}*. See you there!`, linkLabel(ev.join_url), ev.join_url);
          } catch (e) {
            // Older WhatsApp apps or an unusual address: send the plain link instead.
            deps.log.error({ err: (e as Error).message }, "link button failed, sending the link as text");
            await say(`${hello}\n\nHere is your link for ${ev.title}:\n${ev.join_url}\n\nSee you there!`);
          }
        }
        return;
      }
      return;
    }
    default:
      return; // ordinary conversation: left for the pastor to answer
  }
}
