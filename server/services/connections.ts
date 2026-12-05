import type { Queryable } from "../db.js";
import { decryptJson } from "../lib/crypto.js";
import type { Connection } from "../channels/types.js";

/**
 * Finds the account to use for a channel: the location's own account first,
 * otherwise the shared national account (e.g. the AFM UK YouTube channel).
 */
export async function findConnection(db: Queryable, encKey: string, locationId: string | null, channel: string): Promise<(Connection & { id: string }) | null> {
  const r = await db.query(
    `select id, config, secret_enc from connections
      where channel = $2 and status <> 'not_connected' and (location_id = $1 or location_id is null)
      order by location_id nulls last limit 1`,
    [locationId, channel],
  );
  const row = r.rows[0];
  if (!row) return null;
  return { id: row.id, config: row.config ?? {}, secrets: row.secret_enc ? decryptJson(row.secret_enc, encKey) : {} };
}

/** Channels that map to a location module switch. YouTube/TikTok/X are always allowed (volunteer-assisted). */
const MODULE_FOR_CHANNEL: Record<string, string> = {
  whatsapp: "whatsapp", website: "website", facebook: "facebook", instagram: "instagram", telegram: "telegram", email: "email",
};

export async function channelEnabled(db: Queryable, locationId: string | null, channel: string): Promise<boolean> {
  const mod = MODULE_FOR_CHANNEL[channel];
  if (!locationId || !mod) return true;
  const r = await db.query(`select enabled from location_modules where location_id = $1 and module_key = $2`, [locationId, mod]);
  return r.rows[0]?.enabled === true;
}

export async function moduleEnabled(db: Queryable, locationId: string, moduleKey: string): Promise<boolean> {
  const r = await db.query(`select enabled from location_modules where location_id = $1 and module_key = $2`, [locationId, moduleKey]);
  return r.rows[0]?.enabled === true;
}
