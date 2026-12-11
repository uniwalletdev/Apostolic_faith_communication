import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createClerkClient, verifyToken } from "@clerk/backend";
import { createRemoteJWKSet, jwtVerify, SignJWT } from "jose";
import type { ClerkCheck, Deps } from "./services/publish.js";

// Staff sign in with their church Microsoft 365 account (Microsoft Entra ID).
// Access is then decided by the roles given in the back office.

export type Role = "location_admin" | "pastor" | "media";
export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  is_national_admin: boolean;
  roles: { location_id: string; role: Role }[];
}

declare module "fastify" {
  interface FastifyRequest { user?: SessionUser }
}

const SESSION_COOKIE = "afm_session";
const OIDC_COOKIE = "afm_oidc";
const enc = (s: string) => new TextEncoder().encode(s);

export async function signSession(secret: string, userId: string): Promise<string> {
  return new SignJWT({ uid: userId }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("12h").sign(enc(secret));
}

export async function loadUser(deps: Deps, id: string): Promise<SessionUser | null> {
  const u = (await deps.db.query(`select id, email, name, is_national_admin from users where id = $1 and active`, [id])).rows[0];
  if (!u) return null;
  const roles = (await deps.db.query(`select location_id, role from role_assignments where user_id = $1`, [id])).rows;
  return { ...u, roles };
}

// ---- permissions -----------------------------------------------------------

export type Action = "view" | "edit_content" | "approve" | "members" | "manage";
const ALLOWED: Record<Action, Role[]> = {
  view: ["location_admin", "pastor", "media"],
  edit_content: ["location_admin", "pastor", "media"],
  approve: ["location_admin", "pastor"],
  members: ["location_admin", "pastor"],
  manage: ["location_admin"],
};

/** Can this user do `action` for a location? `null` means national (all locations), which needs a national admin. */
export function can(u: SessionUser, action: Action, locationId: string | null): boolean {
  if (u.is_national_admin) return true;
  if (locationId === null) return action === "view";
  return u.roles.some((r) => r.location_id === locationId && ALLOWED[action].includes(r.role));
}

/** Location ids the user can act on, or null for all. */
export function locationsFor(u: SessionUser, action: Action): string[] | null {
  if (u.is_national_admin) return null;
  return [...new Set(u.roles.filter((r) => ALLOWED[action].includes(r.role)).map((r) => r.location_id))];
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function requireCan(req: FastifyRequest, action: Action, locationId: string | null): SessionUser {
  const u = req.user;
  if (!u) throw new HttpError(401, "Please sign in");
  if (!can(u, action, locationId)) throw new HttpError(403, "You don't have permission for this");
  return u;
}

// ---- routes ------------------------------------------------------------------

function cookieOpts(deps: Deps) {
  return { path: "/", httpOnly: true, sameSite: "lax" as const, secure: deps.cfg.publicBaseUrl.startsWith("https://") };
}

async function startSession(deps: Deps, reply: FastifyReply, userId: string) {
  await deps.db.query(`update users set last_login_at = now() where id = $1`, [userId]);
  reply.setCookie(SESSION_COOKIE, await signSession(deps.cfg.sessionSecret, userId), { ...cookieOpts(deps), maxAge: 12 * 3600 });
}

export function registerAuth(app: FastifyInstance, deps: Deps) {
  const { cfg } = deps;

  app.addHook("onRequest", async (req) => {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return;
    try {
      const { payload } = await jwtVerify(token, enc(cfg.sessionSecret));
      req.user = (await loadUser(deps, String(payload.uid))) ?? undefined;
    } catch { /* expired or invalid: treated as signed out */ }
  });

  const clerkOn = !!(cfg.clerk.publishableKey && cfg.clerk.secretKey);
  app.get("/auth/config", async () => ({ mode: cfg.authMode, domain: cfg.entra.allowedDomain, clerk: clerkOn ? cfg.clerk.publishableKey : null }));

  // ---- Clerk: a second way in, alongside the main sign-in ----
  // Clerk proves who someone is (with a verified email); AFM Connect still decides
  // what they can do, so only people a national admin has added can get in.
  if (clerkOn) {
    const check = deps.clerk ?? clerkChecker(cfg.clerk.secretKey);
    const tries = new Map<string, { count: number; until: number }>();
    app.post<{ Body: { token?: string } }>("/auth/clerk", async (req, reply) => {
      const now = Date.now(), t = tries.get(req.ip);
      if (t && t.count >= 20 && t.until > now) throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
      tries.set(req.ip, { count: (t && t.until > now ? t.count : 0) + 1, until: now + 15 * 60_000 });
      const token = String(req.body?.token ?? "");
      if (!token) throw new HttpError(400, "Missing sign-in token");
      let who: Awaited<ReturnType<ClerkCheck>>;
      try { who = await check(token); } catch { throw new HttpError(401, "Clerk sign-in could not be checked. Please sign in again."); }
      if (!who.email || !who.verified) throw new HttpError(403, "Please verify your email address with Clerk first.");
      const u = (await deps.db.query(`select id from users where lower(email) = lower($1) and active`, [who.email])).rows[0];
      if (!u) throw new HttpError(403, `${who.email} has not been given access yet. Ask a national admin to add you under Staff & roles.`);
      if (who.name) await deps.db.query(`update users set name = coalesce(name, $2) where id = $1`, [u.id, who.name]);
      tries.delete(req.ip);
      await startSession(deps, reply, u.id);
      return { ok: true };
    });
  }

  app.post("/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  if (cfg.authMode === "dev") {
    // Development only: sign in as any existing user without Microsoft.
    app.post<{ Body: { email: string } }>("/auth/dev-login", async (req, reply) => {
      const u = (await deps.db.query(`select id from users where lower(email) = lower($1) and active`, [req.body?.email ?? ""])).rows[0];
      if (!u) throw new HttpError(403, "No active user with that email. Run the seed with ADMIN_EMAIL, or add the user first.");
      await startSession(deps, reply, u.id);
      return { ok: true };
    });
    return;
  }

  if (cfg.authMode === "pilot") {
    // Testing before Microsoft sign-in is set up: any email that a national admin has added,
    // plus the shared PILOT_PASSWORD. Switch to AUTH_MODE=entra before real member data goes in.
    const hash = (s: string) => createHash("sha256").update(s).digest();
    const expected = hash(cfg.pilotPassword);
    const failures = new Map<string, { count: number; until: number }>();
    const LIMIT = 5, LOCK_MS = 15 * 60_000;
    app.post<{ Body: { email?: string; password?: string } }>("/auth/pilot-login", async (req, reply) => {
      const email = String(req.body?.email ?? "").trim().toLowerCase();
      const key = `${req.ip}|${email}`;
      const now = Date.now();
      const f = failures.get(key);
      if (f && f.count >= LIMIT && f.until > now) throw new HttpError(429, "Too many attempts. Try again in 15 minutes.");
      const passwordOk = timingSafeEqual(hash(String(req.body?.password ?? "")), expected);
      const u = passwordOk
        ? (await deps.db.query(`select id from users where lower(email) = $1 and active`, [email])).rows[0]
        : undefined;
      if (!u) {
        const prev = f && f.until > now ? f.count : 0;
        failures.set(key, { count: prev + 1, until: now + LOCK_MS });
        throw new HttpError(403, "Email or test password not recognised.");
      }
      failures.delete(key);
      await startSession(deps, reply, u.id);
      return { ok: true };
    });
    return;
  }

  // ---- Microsoft Entra ID (OpenID Connect, authorization code flow) ----
  const tenant = cfg.entra.tenantId;
  const authority = `https://login.microsoftonline.com/${tenant}`;
  const jwks = createRemoteJWKSet(new URL(`${authority}/discovery/v2.0/keys`));
  const redirectUri = `${cfg.publicBaseUrl}/auth/callback`;

  app.get("/auth/login", async (_req, reply) => {
    const state = randomBytes(16).toString("hex");
    const nonce = randomBytes(16).toString("hex");
    const tmp = await new SignJWT({ state, nonce }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("10m").sign(enc(cfg.sessionSecret));
    reply.setCookie(OIDC_COOKIE, tmp, { ...cookieOpts(deps), maxAge: 600 });
    const q = new URLSearchParams({
      client_id: cfg.entra.clientId, response_type: "code", redirect_uri: redirectUri, response_mode: "query",
      scope: "openid profile email", state, nonce, domain_hint: cfg.entra.allowedDomain,
    });
    return reply.redirect(`${authority}/oauth2/v2.0/authorize?${q}`);
  });

  app.get<{ Querystring: { code?: string; state?: string; error_description?: string } }>("/auth/callback", async (req, reply) => {
    const fail = (why: string) => reply.redirect(`/login?error=${encodeURIComponent(why)}`);
    if (req.query.error_description) return fail(req.query.error_description);
    const tmp = req.cookies[OIDC_COOKIE];
    reply.clearCookie(OIDC_COOKIE, { path: "/" });
    if (!tmp || !req.query.code) return fail("Sign-in expired, please try again");
    const { payload: saved } = await jwtVerify(tmp, enc(cfg.sessionSecret));
    if (saved.state !== req.query.state) return fail("Sign-in check failed, please try again");

    const tokenRes = await deps.fetch(`${authority}/oauth2/v2.0/token`, {
      method: "POST",
      body: new URLSearchParams({
        client_id: cfg.entra.clientId, client_secret: cfg.entra.clientSecret, grant_type: "authorization_code",
        code: req.query.code, redirect_uri: redirectUri, scope: "openid profile email",
      }),
    });
    const tokens = (await tokenRes.json()) as { id_token?: string; error_description?: string };
    if (!tokens.id_token) return fail(tokens.error_description ?? "Microsoft sign-in failed");
    const { payload } = await jwtVerify(tokens.id_token, jwks, { audience: cfg.entra.clientId });
    // Single-tenant: the token must come from the church's tenant. Multi-tenant ("organizations"):
    // the token must come from Microsoft for the tenant it names; the email domain check below still applies.
    const multiTenant = ["organizations", "common"].includes(tenant);
    const expectedIss = `https://login.microsoftonline.com/${multiTenant ? payload.tid : tenant}/v2.0`;
    if (payload.iss !== expectedIss) return fail("Sign-in came from an unexpected Microsoft directory");
    if (payload.nonce !== saved.nonce) return fail("Sign-in check failed, please try again");

    const email = String(payload.email ?? payload.preferred_username ?? "").toLowerCase();
    if (!email.endsWith("@" + cfg.entra.allowedDomain)) return fail(`Please sign in with your @${cfg.entra.allowedDomain} account`);
    const u = (await deps.db.query(`select id from users where lower(email) = $1 and active`, [email])).rows[0];
    if (!u) return fail("Your account has not been given access yet. Ask a national admin to add you.");
    if (payload.name) await deps.db.query(`update users set name = coalesce(name, $2) where id = $1`, [u.id, String(payload.name)]);
    await startSession(deps, reply, u.id);
    return reply.redirect("/");
  });
}

/** Verifies a Clerk session token, then looks up the user's primary email and whether it is verified. */
function clerkChecker(secretKey: string): ClerkCheck {
  const client = createClerkClient({ secretKey });
  return async (token) => {
    const { sub } = await verifyToken(token, { secretKey });
    const user = await client.users.getUser(sub);
    const primary = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId) ?? user.emailAddresses[0];
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || null;
    return { email: primary?.emailAddress?.toLowerCase() ?? "", verified: primary?.verification?.status === "verified", name };
  };
}
