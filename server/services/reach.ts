import { callJson, ChannelError, type Connection } from "../channels/types.js";
import type { Config } from "../config.js";
import type { Queryable } from "../db.js";
import type { MetaApp } from "../lib/metaApp.js";
import { renderMeetingCard } from "../modules/meetingCard.js";

// Reaching members who haven't written in the last 24 hours. WhatsApp only
// allows wording Meta has approved ("templates") for them, and charges for it,
// so this stays off until a national admin turns it on for the number.

const LANG = "en_GB";
export type TemplateKind = "reminder" | "message";
export const TEMPLATES: Record<TemplateKind, { name: string; body: string; example: string; buttons: string[]; picture: boolean }> = {
  reminder: {
    name: "afm_meeting_reminder", picture: true, buttons: ["Join", "Amen"],
    body: "Hello from Apostolic Faith Mission UK. Here is the meeting reminder you asked for:\n\n{{1}}\n\nTap Join and we'll send you the link.",
    example: "Weekday Morning Prayer starts at 6am (in 15 minutes).",
  },
  message: {
    name: "afm_new_message", picture: false, buttons: ["Read message"],
    body: "Hello from Apostolic Faith Mission UK. There is a new message for you as a member:\n\n{{1}}\n\nTap the button below to read it here.",
    example: "Sunday service times this week",
  },
};
const FOOTER = "Reply STOP to stop these messages";

export interface TemplateState { status: string; category?: string; reason?: string }
export interface Reach { waba_id?: string; on?: boolean; templates?: Partial<Record<TemplateKind, TemplateState>> }

// Kept per phone number, so replacing a token never loses it.
const key = (phoneId: string) => `whatsapp_reach:${phoneId}`;
export async function getReach(db: Queryable, phoneId: string | undefined): Promise<Reach> {
  if (!phoneId) return {};
  return (await db.query(`select value from settings where key = $1`, [key(phoneId)])).rows[0]?.value ?? {};
}
export async function patchReach(db: Queryable, phoneId: string, patch: Reach): Promise<Reach> {
  const r = await db.query(
    `insert into settings (key, value) values ($1,$2::jsonb) on conflict (key) do update set value = settings.value || excluded.value returning value`,
    [key(phoneId), JSON.stringify(patch)],
  );
  return r.rows[0].value;
}

/** Template text can't contain line breaks, tabs or long runs of spaces. */
export const oneLine = (s: string, max = 300) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
};

export function templatePayload(kind: TemplateKind, text: string, payloads: string[], imageUrl?: string | null) {
  const t = TEMPLATES[kind];
  return {
    type: "template",
    template: {
      name: t.name, language: { code: LANG },
      components: [
        ...(t.picture ? [{ type: "header", parameters: [{ type: "image", image: { link: imageUrl } }] }] : []),
        { type: "body", parameters: [{ type: "text", text: oneLine(text) }] },
        ...t.buttons.map((_, i) => ({ type: "button", sub_type: "quick_reply", index: String(i), parameters: [{ type: "payload", payload: payloads[i] }] })),
      ],
    },
  };
}

const graph = (cfg: Config, conn: Connection) => `https://graph.facebook.com/${conn.config.api_version || cfg.meta.apiVersion}`;
const auth = (conn: Connection) => ({ Authorization: `Bearer ${conn.secrets.access_token}` });

/** The WhatsApp Business account that owns the number: given, remembered, or read from the token. */
async function findAccount(f: typeof fetch, cfg: Config, conn: Connection, app: MetaApp, given?: string, known?: string): Promise<string> {
  const g = graph(cfg, conn), ids = [given, known].filter(Boolean) as string[];
  if (!given && app.appId && app.appSecret) {
    try {
      const d = await callJson(f, `${g}/debug_token?${new URLSearchParams({ input_token: conn.secrets.access_token, access_token: `${app.appId}|${app.appSecret}` })}`);
      for (const s of d?.data?.granular_scopes ?? []) if (String(s.scope).startsWith("whatsapp_business")) ids.push(...(s.target_ids ?? []));
    } catch { /* ask for it instead */ }
  }
  for (const id of new Set(ids)) {
    try {
      const n = await callJson(f, `${g}/${id}/phone_numbers?fields=id`, { headers: auth(conn) });
      if (n?.data?.some((x: { id: string }) => x.id === conn.config.phone_number_id)) return id;
    } catch { /* not this one */ }
  }
  throw new ChannelError(given
    ? "That account doesn't own this WhatsApp number, or the access token can't see it. Copy the WhatsApp Business Account ID from the Meta app (WhatsApp › API Setup)."
    : "Enter the WhatsApp Business Account ID. It is next to the Phone number ID in the Meta app (WhatsApp › API Setup).");
}

/** Meta wants a sample of the picture with the template. */
async function uploadSample(f: typeof fetch, cfg: Config, conn: Connection, app: MetaApp): Promise<string> {
  if (!app.appId) throw new ChannelError("Save the church's Meta app keys on this page first.");
  const png = await renderMeetingCard({ title: "Weekday Morning Prayer", hour: 6, time: "6am – 6:30am", online: true });
  const g = graph(cfg, conn);
  const s = await callJson(f, `${g}/${app.appId}/uploads?${new URLSearchParams({ file_name: "reminder.png", file_length: String(png.length), file_type: "image/png" })}`, { method: "POST", headers: auth(conn) });
  const up = await callJson(f, `${g}/${s.id}`, { method: "POST", headers: { Authorization: `OAuth ${conn.secrets.access_token}`, file_offset: "0", "Content-Type": "application/octet-stream" }, body: new Uint8Array(png) });
  if (!up?.h) throw new ChannelError("Meta didn't accept the sample picture. Please try again.");
  return up.h;
}

/** Reads each template's approval from Meta. */
export async function refreshReach(f: typeof fetch, db: Queryable, cfg: Config, conn: Connection): Promise<Reach> {
  const saved = await getReach(db, conn.config.phone_number_id);
  if (!saved.waba_id) return saved;
  const list = await callJson(f, `${graph(cfg, conn)}/${saved.waba_id}/message_templates?fields=name,status,category,language,rejected_reason&limit=200`, { headers: auth(conn) });
  const templates: Reach["templates"] = {};
  for (const [kind, t] of Object.entries(TEMPLATES) as [TemplateKind, (typeof TEMPLATES)[TemplateKind]][]) {
    const m = (list?.data ?? []).find((x: any) => x.name === t.name && x.language === LANG);
    if (m) templates[kind] = { status: m.status, category: m.category, ...(m.rejected_reason && m.rejected_reason !== "NONE" ? { reason: m.rejected_reason } : {}) };
  }
  return patchReach(db, conn.config.phone_number_id, { templates });
}

/** Sends the wording to Meta for approval. Wording that is already there is left alone. */
export async function submitTemplates(f: typeof fetch, db: Queryable, cfg: Config, conn: Connection, app: MetaApp, wabaId?: string): Promise<Reach> {
  const phoneId = conn.config.phone_number_id;
  const waba = await findAccount(f, cfg, conn, app, wabaId, (await getReach(db, phoneId)).waba_id);
  await patchReach(db, phoneId, { waba_id: waba });
  const now = await refreshReach(f, db, cfg, conn);
  for (const [kind, t] of Object.entries(TEMPLATES) as [TemplateKind, (typeof TEMPLATES)[TemplateKind]][]) {
    if (now.templates?.[kind]) continue;
    await callJson(f, `${graph(cfg, conn)}/${waba}/message_templates`, {
      method: "POST", headers: { ...auth(conn), "Content-Type": "application/json" },
      body: JSON.stringify({
        name: t.name, language: LANG, category: "UTILITY",
        components: [
          ...(t.picture ? [{ type: "HEADER", format: "IMAGE", example: { header_handle: [await uploadSample(f, cfg, conn, app)] } }] : []),
          { type: "BODY", text: t.body, example: { body_text: [[t.example]] } },
          { type: "FOOTER", text: FOOTER },
          { type: "BUTTONS", buttons: t.buttons.map((text) => ({ type: "QUICK_REPLY", text })) },
        ],
      }),
    });
  }
  return refreshReach(f, db, cfg, conn);
}
