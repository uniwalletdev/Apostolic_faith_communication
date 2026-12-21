import type { Db } from "../db.js";
import type { Channel } from "../lib/format.js";

export interface PostRow {
  id: string;
  location_id: string | null;
  title: string;
  body: string;
  link_url: string | null;
  image_id: string | null;
  video_file_id?: string | null;
  channels: string[];
  audience_lists: string[];
  whatsapp_buttons: { id: string; title: string }[] | null;
  expires_at: Date | null;
}

export interface Connection {
  config: Record<string, string>;
  secrets: Record<string, string>;
}

export interface PublishContext {
  db: Db;
  publicBaseUrl: string;
  connection: Connection;
  fetch: typeof fetch;
  /** Stores updated secrets (e.g. a rotated refresh token) on this connection. */
  saveSecrets?: (patch: Record<string, string>) => Promise<void>;
}

export interface PublishVideo {
  /** Public URL platforms download the video from. */
  url: string;
  filename: string;
  contentType: string;
  size: number | null;
  read: () => Promise<Buffer>;
}

export interface PublishInput {
  post: PostRow;
  imageUrl: string | null;
  image: { bytes: Buffer; contentType: string; filename: string } | null;
  video?: PublishVideo | null;
}

export interface PublishResult {
  status: "sent" | "manual" | "skipped" | "failed";
  detail?: string;
  externalId?: string;
  externalUrl?: string;
  recipients?: number;
}

export interface FieldSpec {
  key: string; label: string; help?: string; placeholder?: string;
  /** Where to find the value: opens the page that shows it. "{site}" is replaced with the website address entered. */
  link?: { href: string; text: string };
  /** Filled in automatically when left blank: shown under "More settings". */
  advanced?: boolean;
}

/** A channel plug-in. Adding a channel means writing one of these and registering it. */
export interface ChannelPlugin {
  key: Channel;
  label: string;
  /** How a church admin connects it, shown on the Connections screen. */
  howToConnect: string;
  configFields: FieldSpec[];
  secretFields: FieldSpec[];
  /** Publishes a post. Throwing marks the delivery as failed and it is retried. */
  publish(ctx: PublishContext, input: PublishInput): Promise<PublishResult>;
  /** Checks the stored details work; returns a short success message. */
  test?(ctx: PublishContext): Promise<string>;
}

export class ChannelError extends Error {}

/** fetch wrapper that throws a readable error on non-2xx responses and returns JSON. */
export async function callJson<T = any>(f: typeof fetch, url: string, init: RequestInit = {}): Promise<T> {
  const res = await f(url, init);
  const text = await res.text();
  let data: any = undefined;
  try { data = text ? JSON.parse(text) : undefined; } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = data?.error?.message ?? data?.message ?? data?.description ?? text.slice(0, 300);
    throw new ChannelError(`${res.status} ${msg}`);
  }
  return data as T;
}
