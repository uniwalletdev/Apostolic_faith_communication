import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { HttpError, locationsFor, type Action, type SessionUser } from "../auth.js";
import type { Deps } from "../services/publish.js";

export const uuid = z.string().uuid();
export const nullableUuid = z.string().uuid().nullable();

export function user(req: FastifyRequest): SessionUser {
  if (!req.user) throw new HttpError(401, "Please sign in");
  return req.user;
}

/** SQL filter for rows a user may see: their locations plus national (null) rows. */
export function scopeFilter(u: SessionUser, action: Action, column = "location_id", includeNational = true): { sql: string; params: unknown[] } {
  const ids = locationsFor(u, action);
  if (ids === null) return { sql: "true", params: [] };
  return { sql: `(${column} = any($X::uuid[])${includeNational ? ` or ${column} is null` : ""})`, params: [ids] };
}

/** Replaces $X placeholders with the next parameter number. */
export function bind(sql: string, start: number): string {
  let n = start;
  return sql.replace(/\$X/g, () => `$${n++}`);
}

export async function audit(deps: Deps, u: SessionUser | undefined, action: string, entity: string, entityId: string | null, detail?: unknown) {
  await deps.db.query(`insert into audit_log (user_id, action, entity, entity_id, detail) values ($1,$2,$3,$4,$5)`, [u?.id ?? null, action, entity, entityId, detail ? JSON.stringify(detail) : null]);
}

export async function rowOr404<T = any>(deps: Deps, sql: string, params: unknown[], what = "Item"): Promise<T> {
  const r = (await deps.db.query(sql, params)).rows[0];
  if (!r) throw new HttpError(404, `${what} not found`);
  return r as T;
}
