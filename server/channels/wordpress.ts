import { toHtml } from "../lib/format.js";
import { callJson, ChannelError, type ChannelPlugin, type Connection } from "./types.js";

// The church website (apostolicfaith.org.uk) runs on WordPress. We publish
// through WordPress's built-in REST API using an "application password" for
// a dedicated user (e.g. "AFM Connect", role: Editor). No plugin needed.

function site(conn: Connection): string {
  const url = (conn.config.site_url || "").replace(/\/$/, "");
  if (!url) throw new ChannelError("Website address is missing");
  return url;
}

function auth(conn: Connection): string {
  const { username } = conn.config;
  const pass = conn.secrets.app_password;
  if (!username || !pass) throw new ChannelError("WordPress username or application password is missing");
  return "Basic " + Buffer.from(`${username}:${pass.replace(/\s+/g, "")}`).toString("base64");
}

export async function unpublishWebsitePost(f: typeof fetch, conn: Connection, wpPostId: string): Promise<void> {
  await callJson(f, `${site(conn)}/wp-json/wp/v2/posts/${wpPostId}`, {
    method: "POST",
    headers: { Authorization: auth(conn), "Content-Type": "application/json" },
    body: JSON.stringify({ status: "draft" }),
  });
}

export const website: ChannelPlugin = {
  key: "website",
  label: "Website (WordPress)",
  howToConnect:
    "In WordPress, create a user called “AFM Connect” with the Editor role. On that user's profile, add an Application Password. Enter the site address, the username and the application password here. Optionally choose the category posts should go into (e.g. News & Updates).",
  configFields: [
    { key: "site_url", label: "Website address", placeholder: "https://apostolicfaith.org.uk" },
    { key: "username", label: "WordPress username", placeholder: "afm-connect", help: "Users › All Users in WordPress.", link: { href: "{site}/wp-admin/users.php", text: "Open WordPress users" } },
    { key: "category_id", label: "Category ID (optional)", placeholder: "e.g. 12", help: "Posts › Categories: hover a category and the ID is the tag_ID number in the link.", link: { href: "{site}/wp-admin/edit-tags.php?taxonomy=category", text: "Open WordPress categories" } },
  ],
  secretFields: [{ key: "app_password", label: "Application password", help: "Sign in to WordPress as that user: Profile › Application Passwords › Add New.", link: { href: "{site}/wp-admin/profile.php#application-passwords-section", text: "Open your WordPress profile" } }],

  async publish(ctx, { post, image, imageUrl, video }) {
    const conn = ctx.connection;
    let featured: number | undefined;
    let videoHtml = "";
    if (video) {
      const up = await callJson<{ id: number; source_url: string }>(ctx.fetch, `${site(conn)}/wp-json/wp/v2/media`, {
        method: "POST",
        headers: { Authorization: auth(conn), "Content-Type": video.contentType, "Content-Disposition": `attachment; filename="${video.filename}"` },
        body: new Uint8Array(await video.read()),
      });
      videoHtml = `<figure class="wp-block-video"><video controls playsinline preload="metadata" src="${up.source_url}"></video></figure>\n`;
    }
    if (image) {
      const media = await callJson<{ id: number; source_url?: string }>(ctx.fetch, `${site(conn)}/wp-json/wp/v2/media`, {
        method: "POST",
        headers: {
          Authorization: auth(conn),
          "Content-Type": image.contentType,
          "Content-Disposition": `attachment; filename="${image.filename}"`,
        },
        body: new Uint8Array(image.bytes),
      });
      featured = media.id;
    }
    const payload: Record<string, unknown> = {
      title: post.title,
      content: videoHtml + toHtml(post, featured || video ? undefined : imageUrl ?? undefined),
      status: "publish",
    };
    if (featured) payload.featured_media = featured;
    if (conn.config.category_id) payload.categories = [Number(conn.config.category_id)];
    const created = await callJson<{ id: number; link: string }>(ctx.fetch, `${site(conn)}/wp-json/wp/v2/posts`, {
      method: "POST",
      headers: { Authorization: auth(conn), "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { status: "sent", externalId: String(created.id), externalUrl: created.link };
  },

  async test(ctx) {
    const me = await callJson<{ name: string }>(ctx.fetch, `${site(ctx.connection)}/wp-json/wp/v2/users/me?context=edit`, {
      headers: { Authorization: auth(ctx.connection) },
    });
    return `Connected to the website as “${me.name}”`;
  },
};
