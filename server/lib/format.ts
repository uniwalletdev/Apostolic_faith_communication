// Turns one post into the right shape for each channel.

export interface PostContent {
  title: string;
  body: string;
  link_url: string | null;
}

export const CHANNELS = ["whatsapp", "website", "facebook", "instagram", "telegram", "email", "youtube", "tiktok", "x"] as const;
export type Channel = (typeof CHANNELS)[number];

export const CHANNEL_LABELS: Record<Channel, string> = {
  whatsapp: "WhatsApp", website: "Website", facebook: "Facebook", instagram: "Instagram", telegram: "Telegram",
  email: "Email", youtube: "YouTube", tiktok: "TikTok", x: "X (Twitter)",
};

const LIMITS: Partial<Record<Channel, number>> = { whatsapp: 1024, instagram: 2200, telegram: 1024, x: 280 };

function clip(text: string, max: number | undefined): string {
  if (!max || text.length <= max) return text;
  return text.slice(0, max - 1).trimEnd() + "…";
}

export function caption(post: PostContent, channel: Channel, opts: { websiteUrl?: string } = {}): string {
  const title = post.title.trim();
  const body = post.body.trim();
  const link = post.link_url?.trim();
  let out: string;
  switch (channel) {
    case "whatsapp":
      out = [`*${title}*`, body, link ?? ""].filter(Boolean).join("\n\n");
      break;
    case "instagram":
    case "tiktok":
      // Links in captions are not clickable on Instagram or TikTok.
      out = [title, body, link ? "Full details: link in bio" : ""].filter(Boolean).join("\n\n");
      break;
    case "x": {
      const head = [title, body].filter(Boolean).join(" — ");
      out = link ? `${clip(head, 280 - 25)} ${link}` : head;
      break;
    }
    default:
      out = [title, body, link ?? ""].filter(Boolean).join("\n\n");
  }
  if (channel === "instagram" && opts.websiteUrl && !link) out += `\n\n${opts.websiteUrl}`;
  return clip(out, LIMITS[channel]);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * The WhatsApp text for a meeting reminder with a Join button: the link is left
 * out, even when it was typed into the message, because tapping Join sends it
 * (and that tap also keeps the member's free 24-hour window open).
 */
export function reminderCaption(post: PostContent): string {
  const link = post.link_url?.trim();
  const bare = link?.replace(/^https?:\/\//i, "").replace(/\/$/, "").toLowerCase();
  const body = bare
    ? post.body.split("\n").filter((l) => !l.toLowerCase().includes(bare)).join("\n").replace(/\n{3,}/g, "\n\n").trim()
    : post.body.trim();
  const cta = "👇 Tap *Join* and we'll send you the link.";
  const head = clip([`*${post.title.trim()}*`, body].filter(Boolean).join("\n\n"), LIMITS.whatsapp! - cta.length - 2);
  return `${head}\n\n${cta}`;
}

/** Simple HTML for the website and email: paragraphs, line breaks and a link button. */
export function toHtml(post: PostContent, imageUrl?: string): string {
  const paras = post.body.trim().split(/\n{2,}/).filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("\n");
  const img = imageUrl ? `<p><img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(post.title)}" style="max-width:100%;height:auto"></p>\n` : "";
  const link = post.link_url ? `\n<p><a href="${escapeHtml(post.link_url)}">Find out more</a></p>` : "";
  return img + paras + link;
}
