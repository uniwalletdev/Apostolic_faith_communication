import { encryptJson } from "../lib/crypto.js";
import type { Config } from "../config.js";
import type { Db } from "../db.js";
import { plugin } from "../channels/index.js";
import type { PostRow, PublishResult, PublishVideo } from "../channels/types.js";
import type { Storage } from "../storage.js";
import { channelEnabled, findConnection } from "./connections.js";

export interface Deps {
  db: Db;
  cfg: Config;
  fetch: typeof fetch;
  storage: Storage;
  log: { info: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void };
  /** Checks a Clerk session token and returns who signed in (replaced in tests). */
  clerk?: ClerkCheck;
}

export type ClerkCheck = (token: string) => Promise<{ email: string; verified: boolean; name: string | null }>;

export const MAX_ATTEMPTS = 3;
const FINAL = new Set(["sent", "manual", "skipped"]);

export function mediaUrl(cfg: Config, imageId: string | null): string | null {
  return imageId ? `${cfg.mediaBaseUrl}/media/${imageId}` : null;
}

export function fileUrl(cfg: Config, fileId: string): string {
  return `${cfg.mediaBaseUrl}/files/${fileId}.mp4`;
}

/**
 * Publishes a post to each of its channels and records a delivery per channel.
 * Safe to call again: channels that already succeeded are not repeated.
 */
export async function publishPost(deps: Deps, postId: string): Promise<string> {
  const { db, cfg } = deps;
  const claim = await db.query(
    `update posts set status = 'publishing', updated_at = now()
      where id = $1 and status in ('scheduled', 'failed', 'partly_failed') returning *`,
    [postId],
  );
  const post = claim.rows[0] as PostRow | undefined;
  if (!post) return "not_due";

  const img = post.image_id
    ? (await db.query(`select bytes, content_type, filename from media where id = $1`, [post.image_id])).rows[0]
    : null;
  const image = img ? { bytes: img.bytes as Buffer, contentType: img.content_type as string, filename: img.filename as string } : null;
  const imageUrl = mediaUrl(cfg, post.image_id);
  let video: PublishVideo | null = null;
  if (post.video_file_id) {
    const f = (await db.query(`select id, storage_key, filename, content_type, size_bytes from files where id = $1 and status = 'ready'`, [post.video_file_id])).rows[0];
    if (f) video = { url: fileUrl(cfg, f.id), filename: f.filename, contentType: f.content_type, size: f.size_bytes ? Number(f.size_bytes) : null, read: () => deps.storage.readBuffer(f.storage_key) };
  }

  const existing = new Map<string, { status: string; attempts: number }>(
    (await db.query(`select channel, status, attempts from deliveries where post_id = $1`, [postId])).rows.map((r) => [r.channel, r]),
  );

  for (const channel of post.channels) {
    const prev = existing.get(channel);
    if (prev && (FINAL.has(prev.status) || prev.attempts >= MAX_ATTEMPTS)) continue;

    let result: PublishResult;
    const p = plugin(channel);
    try {
      if (!p) result = { status: "failed", detail: `Unknown channel “${channel}”` };
      else if (!(await channelEnabled(db, post.location_id, channel))) result = { status: "skipped", detail: "Switched off for this location (Modules)" };
      else {
        const conn = await findConnection(db, cfg.encryptionKey, post.location_id, channel);
        if (!conn && p.secretFields.length > 0) {
          result = { status: "manual", detail: `${p.label} is not connected yet. Ready for a volunteer to post by hand.` };
        } else {
          const saveSecrets = conn ? async (patch: Record<string, string>) => {
            await db.query(`update connections set secret_enc = $2 where id = $1`, [conn.id, encryptJson({ ...conn.secrets, ...patch }, cfg.encryptionKey)]);
          } : undefined;
          result = await p.publish({ db, publicBaseUrl: cfg.publicBaseUrl, connection: conn ?? { config: {}, secrets: {} }, fetch: deps.fetch, saveSecrets }, { post, imageUrl, image, video });
        }
      }
    } catch (e) {
      result = { status: "failed", detail: (e as Error).message };
      deps.log.error({ postId, channel, err: (e as Error).message }, "delivery failed");
    }

    await db.query(
      `insert into deliveries (post_id, channel, status, detail, external_id, external_url, recipients, attempts, last_error)
       values ($1,$2,$3,$4,$5,$6,$7,1,$8)
       on conflict (post_id, channel) do update set status = excluded.status, detail = excluded.detail,
         external_id = coalesce(excluded.external_id, deliveries.external_id),
         external_url = coalesce(excluded.external_url, deliveries.external_url),
         recipients = excluded.recipients, attempts = deliveries.attempts + 1,
         last_error = excluded.last_error, updated_at = now()`,
      [postId, channel, result.status, result.detail ?? null, result.externalId ?? null, result.externalUrl ?? null,
        result.recipients ?? null, result.status === "failed" ? result.detail ?? "failed" : null],
    );
  }

  const statuses = (await db.query(`select status from deliveries where post_id = $1`, [postId])).rows.map((r) => r.status as string);
  const failed = statuses.filter((s) => s === "failed").length;
  const final = failed === 0 ? "published" : failed === statuses.length ? "failed" : "partly_failed";
  await db.query(`update posts set status = $2, updated_at = now() where id = $1`, [postId, final]);
  if (final !== "failed") await db.query(`update sermon_clips set status = 'posted' where post_id = $1 and status = 'approved'`, [postId]);
  if (final !== "failed") await db.query(`update memory_verses set status = 'posted' where post_id = $1 and status = 'approved'`, [postId]);
  deps.log.info({ postId, final }, "post published");
  return final;
}
