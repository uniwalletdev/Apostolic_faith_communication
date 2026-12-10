import nodemailer from "nodemailer";
import { caption, toHtml } from "../lib/format.js";
import { callJson, ChannelError, type ChannelPlugin } from "./types.js";

export const telegram: ChannelPlugin = {
  key: "telegram",
  label: "Telegram",
  howToConnect:
    "In Telegram, message @BotFather, create a bot and copy its token. Create a channel, add the bot as an administrator, and enter the channel's @name here.",
  configFields: [{ key: "chat_id", label: "Channel (e.g. @afmuk)", help: "The channel's public link name. Add your bot to the channel as an administrator first.", link: { href: "https://telegram.org/faq_channels", text: "How to create a channel" } }],
  secretFields: [{ key: "bot_token", label: "Bot token", help: "Message @BotFather, send /newbot, and copy the token it gives you.", link: { href: "https://t.me/BotFather", text: "Open @BotFather" } }],

  async publish(ctx, { post, imageUrl, video }) {
    const token = ctx.connection.secrets.bot_token;
    const chat = ctx.connection.config.chat_id;
    if (!token || !chat) throw new ChannelError("Telegram bot token or channel is missing");
    const text = caption(post, "telegram");
    const method = video ? "sendVideo" : imageUrl ? "sendPhoto" : "sendMessage";
    const body = video ? { chat_id: chat, video: video.url, caption: text, supports_streaming: true }
      : imageUrl ? { chat_id: chat, photo: imageUrl, caption: text } : { chat_id: chat, text };
    const data = await callJson<{ result?: { message_id: number } }>(ctx.fetch, `https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return { status: "sent", externalId: String(data.result?.message_id ?? "") };
  },

  async test(ctx) {
    const data = await callJson<{ result?: { username: string } }>(ctx.fetch, `https://api.telegram.org/bot${ctx.connection.secrets.bot_token}/getMe`);
    return `Connected as @${data.result?.username}`;
  },
};

export const email: ChannelPlugin = {
  key: "email",
  label: "Email",
  howToConnect:
    "Use a church mailbox (e.g. a Microsoft 365 shared mailbox with SMTP sending allowed) or any email provider. Send to a distribution group so members can be added and removed in one place.",
  configFields: [
    { key: "host", label: "SMTP server", placeholder: "smtp.office365.com", help: "Microsoft 365: smtp.office365.com. Gmail: smtp.gmail.com.", link: { href: "https://support.microsoft.com/office/pop-imap-and-smtp-settings-for-outlook-com-d088b986-291d-42b8-9564-9c414e2aa040", text: "Microsoft SMTP settings" } },
    { key: "port", label: "Port", placeholder: "587" },
    { key: "username", label: "Username" },
    { key: "from", label: "From address", placeholder: "news@apostolicfaith.org.uk" },
    { key: "to", label: "Send to (comma separated)", placeholder: "members-bexley@apostolicfaith.org.uk" },
  ],
  secretFields: [{ key: "password", label: "Password", help: "The mailbox password. Gmail needs an app password; Microsoft 365 needs Authenticated SMTP switched on for the mailbox.", link: { href: "https://admin.microsoft.com/#/users", text: "Microsoft 365 admin: Users" } }],

  async publish(ctx, { post, imageUrl, video }) {
    const c = ctx.connection.config;
    if (!c.host || !c.to || !c.from) throw new ChannelError("Email server, from or to address is missing");
    const transport = nodemailer.createTransport({
      host: c.host, port: Number(c.port || 587), secure: Number(c.port) === 465,
      auth: c.username ? { user: c.username, pass: ctx.connection.secrets.password } : undefined,
    });
    const info = await transport.sendMail({
      from: c.from, to: c.to, subject: post.title,
      text: caption(post, "email") + (video ? `\n\nWatch the clip: ${video.url}` : ""),
      html: toHtml(post, imageUrl ?? undefined) + (video ? `\n<p><a href="${video.url}">▶ Watch the clip</a></p>` : ""),
    });
    return { status: "sent", externalId: info.messageId };
  },

  /** Signs in to the mail server without sending anything. */
  async test(ctx) {
    const c = ctx.connection.config;
    if (!c.host) throw new ChannelError("Email server is missing");
    const transport = nodemailer.createTransport({
      host: c.host, port: Number(c.port || 587), secure: Number(c.port) === 465, connectionTimeout: 15000,
      auth: c.username ? { user: c.username, pass: ctx.connection.secrets.password } : undefined,
    });
    try { await transport.verify(); }
    catch (e) {
      const m = (e as Error).message;
      throw new ChannelError(/auth|535|credentials/i.test(m) ? `The email server didn't accept the address or password (${m.slice(0, 120)})` : `Couldn't reach the email server: ${m.slice(0, 160)}`);
    }
    return `Signed in to ${c.host} as ${c.username || c.from}`;
  },
};

/** Channels whose automatic posting needs a platform review first. Until then a volunteer posts the ready content. */
function assisted(key: "youtube" | "tiktok" | "x", label: string, why: string): ChannelPlugin {
  return {
    key, label, howToConnect: why, configFields: [], secretFields: [],
    async publish() {
      return { status: "manual", detail: `Ready for a volunteer to post on ${label}: copy the caption and download the ${key === "x" ? "image" : "video or image"} from the Outbox.` };
    },
  };
}

export const youtube = assisted("youtube", "YouTube", "Automatic YouTube uploads need Google to review the church's app. Until then, AFM Connect prepares the post and a volunteer uploads it.");
export const tiktok = assisted("tiktok", "TikTok", "Automatic TikTok posting needs TikTok to audit the church's app. Until then, AFM Connect prepares the post and a volunteer publishes it.");
export const x = assisted("x", "X (Twitter)", "Posting to X automatically needs a paid API plan. AFM Connect prepares the post for a volunteer.");
