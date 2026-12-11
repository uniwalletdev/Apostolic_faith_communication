import type { ChannelPlugin, PublishContext } from "./types.js";
import { callJson, ChannelError } from "./types.js";
import { caption } from "../lib/format.js";

// YouTube, TikTok and X. Staff press "Connect" and sign in to the church
// account; AFM Connect keeps a refresh token (encrypted) and gets a fresh
// access token each time it posts. Each platform reviews apps before they can
// post publicly, so until then:
//   YouTube  uploads work; Google keeps them private until the app is verified
//   TikTok   clips go to the church's TikTok inbox; tap the notification to post
//   X        posts work on the free API plan (limited posts per month)

const form = (o: Record<string, string>) => new URLSearchParams(o);

/** Swaps the stored refresh token for an access token, saving a new refresh token if the platform rotates it. */
async function refresh(ctx: PublishContext, url: string, body: Record<string, string>, headers: Record<string, string> = {}): Promise<string> {
  const s = ctx.connection.secrets;
  if (!s.refresh_token) throw new ChannelError("Not connected: press Connect on the Connections page and sign in again.");
  const t = await callJson<{ access_token: string; refresh_token?: string }>(ctx.fetch, url, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: form({ grant_type: "refresh_token", refresh_token: s.refresh_token, ...body }),
  });
  if (t.refresh_token && t.refresh_token !== s.refresh_token) {
    s.refresh_token = t.refresh_token;
    await ctx.saveSecrets?.({ refresh_token: t.refresh_token });
  }
  return t.access_token;
}

// ---------------------------------------------------------------- YouTube

export const youtubeToken = (ctx: PublishContext) =>
  refresh(ctx, "https://oauth2.googleapis.com/token", { client_id: ctx.connection.secrets.client_id ?? "", client_secret: ctx.connection.secrets.client_secret ?? "" });

export const youtube: ChannelPlugin = {
  key: "youtube",
  label: "YouTube",
  howToConnect: "Press Connect and sign in with the Google account that owns the church YouTube channel. Sermon clips are uploaded as Shorts.",
  configFields: [{ key: "privacy", label: "Upload as (public, unlisted or private)", placeholder: "public" }],
  secretFields: [
    { key: "refresh_token", label: "Refresh token", help: "Filled in when you press Connect." },
    { key: "client_id", label: "Google OAuth client ID", link: { href: "https://console.cloud.google.com/apis/credentials", text: "Google Cloud credentials" } },
    { key: "client_secret", label: "Google OAuth client secret" },
  ],

  async publish(ctx, { post, video }) {
    if (!video) return { status: "manual", detail: "YouTube takes videos. Ready for a volunteer to post this as a Community post by hand." };
    const token = await youtubeToken(ctx);
    const title = `${post.title}`.slice(0, 90) + " #Shorts";
    const description = [post.body, post.link_url ?? ""].filter(Boolean).join("\n\n").slice(0, 4900);
    const meta = JSON.stringify({
      snippet: { title, description, categoryId: "29" },
      status: { privacyStatus: ctx.connection.config.privacy || "public", selfDeclaredMadeForKids: false },
    });
    const boundary = "afm" + Date.now().toString(36);
    const bytes = await video.read();
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${video.contentType}\r\n\r\n`),
      bytes, Buffer.from(`\r\n--${boundary}--`),
    ]);
    const r = await callJson<{ id: string; status?: { privacyStatus?: string } }>(ctx.fetch,
      "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` }, body: new Uint8Array(body),
      });
    const priv = r.status?.privacyStatus;
    return { status: "sent", externalId: r.id, externalUrl: `https://youtube.com/shorts/${r.id}`, detail: priv && priv !== "public" ? `Uploaded as ${priv}` : undefined };
  },

  async test(ctx) {
    const token = await youtubeToken(ctx);
    const r = await callJson<{ items?: { snippet: { title: string } }[] }>(ctx.fetch, "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { Authorization: `Bearer ${token}` } });
    if (!r.items?.length) throw new ChannelError("This Google account has no YouTube channel.");
    return `Connected to ${r.items[0].snippet.title}`;
  },
};

// ---------------------------------------------------------------- TikTok

export const tiktokToken = (ctx: PublishContext) =>
  refresh(ctx, "https://open.tiktokapis.com/v2/oauth/token/", { client_key: ctx.connection.secrets.client_key ?? "", client_secret: ctx.connection.secrets.client_secret ?? "" });

export const tiktok: ChannelPlugin = {
  key: "tiktok",
  label: "TikTok",
  howToConnect: "Press Connect and sign in to the church TikTok account. Clips arrive in the TikTok app's inbox; tap the notification to add sounds and post.",
  configFields: [{ key: "mode", label: "inbox (you finish in the app) or direct (needs TikTok's audit)", placeholder: "inbox" }],
  secretFields: [
    { key: "refresh_token", label: "Refresh token", help: "Filled in when you press Connect." },
    { key: "client_key", label: "TikTok client key", link: { href: "https://developers.tiktok.com/apps/", text: "TikTok developer apps" } },
    { key: "client_secret", label: "TikTok client secret" },
  ],

  async publish(ctx, { post, video }) {
    if (!video) return { status: "manual", detail: "TikTok takes videos. Ready for a volunteer to post this by hand." };
    const token = await tiktokToken(ctx);
    const bytes = await video.read();
    const direct = ctx.connection.config.mode === "direct";
    const source_info = { source: "FILE_UPLOAD", video_size: bytes.length, chunk_size: bytes.length, total_chunk_count: 1 };
    const init = await callJson<{ data: { publish_id: string; upload_url: string }; error?: { code: string; message: string } }>(ctx.fetch,
      `https://open.tiktokapis.com/v2/post/publish/${direct ? "" : "inbox/"}video/init/`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" },
        body: JSON.stringify(direct
          ? { post_info: { title: caption(post, "tiktok").slice(0, 2200), privacy_level: "PUBLIC_TO_EVERYONE", disable_comment: false }, source_info }
          : { source_info }),
      });
    if (init.error && init.error.code !== "ok") throw new ChannelError(`TikTok: ${init.error.message}`);
    const put = await ctx.fetch(init.data.upload_url, {
      method: "PUT", headers: { "Content-Type": video.contentType || "video/mp4", "Content-Range": `bytes 0-${bytes.length - 1}/${bytes.length}` }, body: new Uint8Array(bytes),
    });
    if (!put.ok) throw new ChannelError(`TikTok upload failed (${put.status})`);
    return { status: "sent", externalId: init.data.publish_id, detail: direct ? undefined : "Sent to the TikTok inbox: open TikTok, tap the notification and press Post" };
  },

  async test(ctx) {
    const token = await tiktokToken(ctx);
    const r = await callJson<{ data?: { user?: { display_name?: string } } }>(ctx.fetch, "https://open.tiktokapis.com/v2/user/info/?fields=display_name", { headers: { Authorization: `Bearer ${token}` } });
    return `Connected to ${r.data?.user?.display_name ?? "TikTok"}`;
  },
};

// ---------------------------------------------------------------- X

export const xToken = (ctx: PublishContext) => {
  const { client_id = "", client_secret = "" } = ctx.connection.secrets;
  return refresh(ctx, "https://api.x.com/2/oauth2/token", { client_id },
    client_secret ? { Authorization: "Basic " + Buffer.from(`${client_id}:${client_secret}`).toString("base64") } : {});
};

export const x: ChannelPlugin = {
  key: "x",
  label: "X (Twitter)",
  howToConnect: "Press Connect and sign in to the church X account. Posts go out with their picture; videos are shared as a link.",
  configFields: [],
  secretFields: [
    { key: "refresh_token", label: "Refresh token", help: "Filled in when you press Connect." },
    { key: "client_id", label: "X OAuth 2.0 client ID", link: { href: "https://developer.x.com/en/portal/dashboard", text: "X developer portal" } },
    { key: "client_secret", label: "X OAuth 2.0 client secret" },
  ],

  async publish(ctx, { post, image }) {
    const token = await xToken(ctx);
    const auth = { Authorization: `Bearer ${token}` };
    let media_ids: string[] | undefined;
    if (image) {
      try {
        const fd = new FormData();
        fd.set("media", new Blob([new Uint8Array(image.bytes)], { type: image.contentType }), image.filename);
        fd.set("media_category", "tweet_image");
        const m = await callJson<{ data?: { id: string }; media_id_string?: string }>(ctx.fetch, "https://api.x.com/2/media/upload", { method: "POST", headers: auth, body: fd });
        const id = m.data?.id ?? m.media_id_string;
        if (id) media_ids = [id];
      } catch { /* post the text without the picture rather than not at all */ }
    }
    const r = await callJson<{ data: { id: string } }>(ctx.fetch, "https://api.x.com/2/tweets", {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ text: caption(post, "x"), ...(media_ids ? { media: { media_ids } } : {}) }),
    });
    return { status: "sent", externalId: r.data.id, externalUrl: `https://x.com/i/web/status/${r.data.id}`, detail: image && !media_ids ? "Posted without the picture" : undefined };
  },

  async test(ctx) {
    const token = await xToken(ctx);
    const r = await callJson<{ data: { username: string } }>(ctx.fetch, "https://api.x.com/2/users/me", { headers: { Authorization: `Bearer ${token}` } });
    return `Connected to @${r.data.username}`;
  },
};
