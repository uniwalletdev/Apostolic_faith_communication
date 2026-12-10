import { caption } from "../lib/format.js";
import { callJson, ChannelError, type ChannelPlugin } from "./types.js";

// Facebook Page and Instagram (Business account linked to the Page) through
// the Meta Graph API. One Page access token covers both.

const graph = (v: string | undefined) => `https://graph.facebook.com/${v || "v21.0"}`;

export const facebook: ChannelPlugin = {
  key: "facebook",
  label: "Facebook Page",
  howToConnect:
    "In the church's Meta app, generate a long-lived Page access token for the church Facebook Page (permissions: pages_manage_posts, pages_read_engagement). Paste the Page ID and token here.",
  configFields: [
    { key: "page_id", label: "Facebook Page ID", help: "Business settings › Accounts › Pages: choose the Page; the ID is under its name.", link: { href: "https://business.facebook.com/settings/pages", text: "Open Pages in Business settings" } },
    { key: "api_version", label: "Graph API version", placeholder: "v21.0", help: "Leave as v21.0 unless told otherwise.", link: { href: "https://developers.facebook.com/docs/graph-api/changelog", text: "See current versions" } },
  ],
  secretFields: [{ key: "page_token", label: "Page access token", help: "In Graph API Explorer pick the church app, then User or Page › the church Page, and Generate Access Token. Extend it to long-lived in the Access Token Debugger.", link: { href: "https://developers.facebook.com/tools/explorer/", text: "Open Graph API Explorer" } }],

  async publish(ctx, { post, imageUrl, video }) {
    const { page_id, api_version } = ctx.connection.config;
    const token = ctx.connection.secrets.page_token;
    if (!page_id || !token) throw new ChannelError("Facebook Page ID or token is missing");
    const message = caption(post, "facebook");
    const body = new URLSearchParams({ access_token: token });
    let url: string;
    if (video) {
      // Facebook downloads the video from our public URL.
      url = `${graph(api_version)}/${page_id}/videos`;
      body.set("file_url", video.url);
      body.set("title", post.title.slice(0, 250));
      body.set("description", message);
    } else if (imageUrl) {
      url = `${graph(api_version)}/${page_id}/photos`;
      body.set("url", imageUrl);
      body.set("caption", message);
    } else {
      url = `${graph(api_version)}/${page_id}/feed`;
      body.set("message", message);
      if (post.link_url) body.set("link", post.link_url);
    }
    const data = await callJson<{ id?: string; post_id?: string }>(ctx.fetch, url, { method: "POST", body });
    const id = data.post_id ?? data.id;
    return { status: "sent", externalId: id, externalUrl: id ? `https://www.facebook.com/${id}` : undefined };
  },

  async test(ctx) {
    const { page_id, api_version } = ctx.connection.config;
    const data = await callJson<{ name?: string }>(ctx.fetch, `${graph(api_version)}/${page_id}?fields=name&access_token=${encodeURIComponent(ctx.connection.secrets.page_token)}`);
    return `Connected to the Facebook Page “${data.name}”`;
  },
};

export const instagram: ChannelPlugin = {
  key: "instagram",
  label: "Instagram",
  howToConnect:
    "Switch the Instagram account to a Business account and link it to the church Facebook Page. In the Meta app, use a token with instagram_basic and instagram_content_publish. Paste the Instagram account ID and token here.",
  configFields: [
    { key: "ig_user_id", label: "Instagram business account ID", help: "In Graph API Explorer run: me/accounts?fields=name,instagram_business_account and copy the id next to the church Page.", link: { href: "https://developers.facebook.com/tools/explorer/?method=GET&path=me%2Faccounts%3Ffields%3Dname%2Cinstagram_business_account", text: "Look it up in Graph API Explorer" } },
    { key: "api_version", label: "Graph API version", placeholder: "v21.0", help: "Leave as v21.0 unless told otherwise.", link: { href: "https://developers.facebook.com/docs/graph-api/changelog", text: "See current versions" } },
  ],
  secretFields: [{ key: "access_token", label: "Access token", help: "The church Page's access token, with instagram_basic and instagram_content_publish.", link: { href: "https://developers.facebook.com/tools/explorer/", text: "Open Graph API Explorer" } }],

  async publish(ctx, { post, imageUrl, video }) {
    if (!imageUrl && !video) return { status: "manual", detail: "Instagram posts need an image or video. Add one, or post this by hand." };
    const { ig_user_id, api_version } = ctx.connection.config;
    const token = ctx.connection.secrets.access_token;
    if (!ig_user_id || !token) throw new ChannelError("Instagram account ID or token is missing");
    const params: Record<string, string> = video
      ? { media_type: "REELS", video_url: video.url, caption: caption(post, "instagram"), share_to_feed: "true", access_token: token }
      : { image_url: imageUrl!, caption: caption(post, "instagram"), access_token: token };
    const create = await callJson<{ id: string }>(ctx.fetch, `${graph(api_version)}/${ig_user_id}/media`, { method: "POST", body: new URLSearchParams(params) });
    if (video) {
      // Instagram processes Reels before they can be published: wait for it (up to ~4 minutes).
      for (let i = 0; i < 48; i++) {
        const st = await callJson<{ status_code?: string; status?: string }>(ctx.fetch, `${graph(api_version)}/${create.id}?fields=status_code,status&access_token=${encodeURIComponent(token)}`);
        if (st.status_code === "FINISHED") break;
        if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new ChannelError(`Instagram could not process the video: ${st.status ?? st.status_code}`);
        if (i === 47) throw new ChannelError("Instagram is still processing the video; it will be retried");
        await new Promise((r) => setTimeout(r, Number(process.env.IG_POLL_MS ?? 5000)));
      }
    }
    const published = await callJson<{ id: string }>(ctx.fetch, `${graph(api_version)}/${ig_user_id}/media_publish`, {
      method: "POST",
      body: new URLSearchParams({ creation_id: create.id, access_token: token }),
    });
    return { status: "sent", externalId: published.id };
  },

  async test(ctx) {
    const { ig_user_id, api_version } = ctx.connection.config;
    const data = await callJson<{ username?: string }>(ctx.fetch, `${graph(api_version)}/${ig_user_id}?fields=username&access_token=${encodeURIComponent(ctx.connection.secrets.access_token)}`);
    return `Connected to Instagram @${data.username}`;
  },
};
