import type { Channel } from "../lib/format.js";
import { facebook, instagram } from "./meta.js";
import { email, telegram } from "./others.js";
import { tiktok, x, youtube } from "./social.js";
import type { ChannelPlugin } from "./types.js";
import { whatsapp } from "./whatsapp.js";
import { website } from "./wordpress.js";

/** Every channel AFM Connect can post to. Register new plug-ins here. */
export const PLUGINS: Record<Channel, ChannelPlugin> = { whatsapp, website, facebook, instagram, telegram, email, youtube, tiktok, x };

export function plugin(key: string): ChannelPlugin | undefined {
  return (PLUGINS as Record<string, ChannelPlugin>)[key];
}
