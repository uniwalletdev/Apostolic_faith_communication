import { caption, reminderCaption } from "../lib/format.js";
import { isWindowOpen } from "../lib/messaging.js";
import { getReach, templatePayload } from "../services/reach.js";
import { callJson, ChannelError, type ChannelPlugin, type Connection, type PostRow, type PublishVideo } from "./types.js";

// WhatsApp Cloud API (Meta). Works with the pastor's existing number through
// "Coexistence". Members who wrote in the last 24 hours get the full message;
// the others only get wording approved by Meta, when that is turned on (reach.ts).

function base(conn: Connection): string {
  const version = conn.config.api_version || "v21.0";
  if (!conn.config.phone_number_id) throw new ChannelError("WhatsApp phone number ID is missing");
  return `https://graph.facebook.com/${version}/${conn.config.phone_number_id}/messages`;
}

async function send(f: typeof fetch, conn: Connection, payload: Record<string, unknown>): Promise<string | undefined> {
  if (!conn.secrets.access_token) throw new ChannelError("WhatsApp access token is missing");
  const data = await callJson<{ messages?: { id: string }[] }>(f, base(conn), {
    method: "POST",
    headers: { Authorization: `Bearer ${conn.secrets.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...payload }),
  });
  return data?.messages?.[0]?.id;
}

export function sendText(f: typeof fetch, conn: Connection, to: string, text: string) {
  return send(f, conn, { to, type: "text", text: { body: text, preview_url: true } });
}

/** Up to 3 quick-reply buttons; tapping one counts as a reply and reopens the free window. */
export function sendButtons(f: typeof fetch, conn: Connection, to: string, body: string, buttons: { id: string; title: string }[], header?: { type: "image" | "video"; link: string } | null) {
  return send(f, conn, {
    to,
    type: "interactive",
    interactive: {
      type: "button",
      ...(header ? { header: { type: header.type, [header.type]: { link: header.link } } } : {}),
      body: { text: body.slice(0, 1024) },
      action: { buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) },
    },
  });
}

/** A message with one button that opens a web address (e.g. Zoom), so members never see a long link. */
export function sendLinkButton(f: typeof fetch, conn: Connection, to: string, body: string, title: string, url: string) {
  return send(f, conn, {
    to,
    type: "interactive",
    interactive: {
      type: "cta_url",
      body: { text: body.slice(0, 1024) },
      action: { name: "cta_url", parameters: { display_text: title.slice(0, 20), url } },
    },
  });
}

export function sendVideo(f: typeof fetch, conn: Connection, to: string, videoUrl: string, text: string) {
  return send(f, conn, { to, type: "video", video: { link: videoUrl, caption: text.slice(0, 1024) } });
}

export function sendImage(f: typeof fetch, conn: Connection, to: string, imageUrl: string, text: string) {
  return send(f, conn, { to, type: "image", image: { link: imageUrl, caption: text.slice(0, 1024) } });
}

const joinButton = (post: PostRow) => post.whatsapp_buttons?.find((b) => b.id.startsWith("JOIN_EVENT:"));

/** Sends one member the full post. Only allowed while their 24-hour window is open. */
export function sendPost(f: typeof fetch, conn: Connection, to: string, post: PostRow, imageUrl: string | null, video: Pick<PublishVideo, "url"> | null | undefined) {
  const text = joinButton(post) ? reminderCaption(post) : caption(post, "whatsapp");
  const header = video ? { type: "video" as const, link: video.url } : imageUrl ? { type: "image" as const, link: imageUrl } : null;
  if (post.whatsapp_buttons?.length) return sendButtons(f, conn, to, text, post.whatsapp_buttons, header);
  if (video) return sendVideo(f, conn, to, video.url, text);
  if (imageUrl) return sendImage(f, conn, to, imageUrl, text);
  return sendText(f, conn, to, text);
}

export type WhatsAppNumber = { id: string; display_phone_number?: string; verified_name?: string };

/**
 * Looks up a WhatsApp phone number. Meta answers "(#100) Tried accessing
 * nonexisting field (display_phone_number)" when the ID is not a phone number,
 * most often because the WhatsApp Business Account ID or the App ID was used.
 * With `wabaId` (Embedded Signup) the account's own number is used instead;
 * without it, the error says which Phone number ID to enter.
 */
export async function lookupNumber(f: typeof fetch, graph: string, id: string, token: string, wabaId?: string): Promise<WhatsAppNumber> {
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  try {
    const n = await callJson<Omit<WhatsAppNumber, "id">>(f, `${graph}/${id}?fields=display_phone_number,verified_name`, auth);
    return { id, ...n };
  } catch (e) {
    const msg = (e as Error).message;
    // The ID is real but this token can't see it.
    if (/Unsupported get request|does not exist|missing permissions/i.test(msg)) {
      throw new ChannelError(`The access token can't reach Phone number ID ${id}. Give the token access to the WhatsApp Business account that owns this number: Business settings › Users › System users › Assign assets › WhatsApp accounts (full control), then generate a new token with whatsapp_business_management and whatsapp_business_messaging. The token, app and number must all be in the same Meta business.`);
    }
    if (!/nonexisting field/i.test(msg)) throw e;
    let numbers: WhatsAppNumber[] = [];
    try {
      numbers = (await callJson<{ data?: WhatsAppNumber[] }>(f, `${graph}/${wabaId ?? id}/phone_numbers?fields=id,display_phone_number,verified_name`, auth)).data ?? [];
    } catch { /* not a business account either */ }
    if (wabaId && numbers.length) return numbers.find((n) => n.id === id) ?? numbers[0];
    const list = numbers.map((n) => `${n.id} (${n.display_phone_number ?? "number"})`).join(", ");
    throw new ChannelError(list
      ? `${id} is your WhatsApp Business Account ID, not the Phone number ID. Enter the Phone number ID instead: ${list}.`
      : `${id} isn't a WhatsApp Phone number ID (it may be the App ID or Business ID). Copy the Phone number ID from WhatsApp › API Setup in the Meta app.`);
  }
}

export const whatsapp: ChannelPlugin = {
  key: "whatsapp",
  label: "WhatsApp",
  howToConnect:
    "Only two things are needed: the Phone number ID and a permanent System User token. AFM Connect finds the number and name, and sets the webhook itself once the church's Meta app keys are saved on this page.",
  configFields: [
    { key: "phone_number_id", label: "Phone number ID", placeholder: "e.g. 945671151973686", help: "WhatsApp Manager › Phone numbers: click the number; the Phone number ID is under it.", link: { href: "https://business.facebook.com/wa/manage/phone-numbers/", text: "Open WhatsApp Manager" } },
    { key: "display_number", label: "WhatsApp number (shown to members)", placeholder: "found automatically", help: "Leave blank: AFM Connect reads it from Meta.", advanced: true },
    { key: "api_version", label: "Graph API version", placeholder: "v21.0", help: "Leave blank unless told otherwise.", advanced: true },
  ],
  secretFields: [
    { key: "access_token", label: "System User access token", help: "Business settings › System users › pick the user › Assign assets: give it the church app and the WhatsApp account (full control). Then Generate new token: choose the app, tick whatsapp_business_messaging and whatsapp_business_management, expiry Never.", link: { href: "https://business.facebook.com/settings/system-users", text: "Open System users" } },
    { key: "app_secret", label: "App secret (checks members' replies are really from Meta)", help: "Leave blank if the church's Meta app keys are saved on the Connections page. Otherwise: App settings › Basic › App secret › Show.", link: { href: "https://developers.facebook.com/apps/", text: "Open your Meta apps" }, advanced: true },
    { key: "verify_token", label: "Webhook verify token", help: "Leave blank: AFM Connect makes one.", advanced: true },
  ],

  async publish(ctx, { post, imageUrl, video }) {
    const lists = post.audience_lists.length ? post.audience_lists : ["everyone"];
    const members = (await ctx.db.query(
      `select phone_e164, last_inbound_at from members
        where opted_out_at is null and consent_at is not null
          and ($1::uuid is null or location_id = $1)
          and lists && $2::text[]`,
      [post.location_id, lists],
    )).rows as { phone_e164: string; last_inbound_at: Date | null }[];

    const join = joinButton(post);
    // Outside the window only wording approved by Meta may be sent, if an admin turned that on.
    const reach = await getReach(ctx.db, ctx.connection.config.phone_number_id);
    const kind = join && imageUrl ? "reminder" as const : "message" as const;
    const canReach = !!reach.on && reach.templates?.[kind]?.status === "APPROVED";
    const template = !canReach ? null : kind === "reminder"
      ? templatePayload("reminder", post.body.trim().split("\n")[0] || post.title, [join!.id, "AMEN"], imageUrl)
      : templatePayload("message", post.title, [`READ_POST:${post.id}`]);

    let sent = 0, reached = 0, skipped = 0;
    const errors: string[] = [];
    for (const m of members) {
      const open = isWindowOpen(m.last_inbound_at);
      if (!open && !template) { skipped++; continue; }
      try {
        if (open) { await sendPost(ctx.fetch, ctx.connection, m.phone_e164, post, imageUrl, video); sent++; }
        else { await send(ctx.fetch, ctx.connection, { to: m.phone_e164, ...template! }); reached++; }
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    const total = sent + reached;
    const detail = [
      `${sent} sent`,
      ...(reached ? [`${reached} reached with approved wording`] : []),
      ...(skipped ? [`${skipped} not sent: no message from them in the last 24 hours`] : []),
      ...(errors.length ? [`${errors.length} failed: ${errors[0]}`] : []),
    ].join(" · ");
    if (errors.length && total === 0) return { status: "failed", detail, recipients: 0 };
    return { status: total > 0 ? "sent" : "skipped", detail, recipients: total };
  },

  async test(ctx) {
    const version = ctx.connection.config.api_version || "v21.0";
    if (!ctx.connection.config.phone_number_id) throw new ChannelError("WhatsApp phone number ID is missing");
    const data = await lookupNumber(ctx.fetch, `https://graph.facebook.com/${version}`, ctx.connection.config.phone_number_id, ctx.connection.secrets.access_token);
    return `Connected to ${data.verified_name ?? "WhatsApp"} (${data.display_phone_number ?? "number"})`;
  },
};
