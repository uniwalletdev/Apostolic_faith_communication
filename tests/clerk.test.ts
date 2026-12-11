import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../server/app.js";
import { loadConfig } from "../server/config.js";
import { createPool, migrate, type Db } from "../server/db.js";
import { seed } from "../server/seed.js";
import type { ClerkCheck } from "../server/services/publish.js";

// Clerk sign-in alongside the main sign-in, with a fake Clerk.

const TEST_DB = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/afm_connect_test";
const PEOPLE: Record<string, Awaited<ReturnType<ClerkCheck>>> = {
  "tok-admin": { email: "Admin@ApostolicFaith.org.uk", verified: true, name: "Church Admin" },
  "tok-stranger": { email: "someone@gmail.com", verified: true, name: null },
  "tok-unverified": { email: "admin@apostolicfaith.org.uk", verified: false, name: null },
};
const fakeClerk: ClerkCheck = async (token) => { const p = PEOPLE[token]; if (!p) throw new Error("bad token"); return p; };

let db: Db;
const apps: FastifyInstance[] = [];
const make = async (clerk: { publishableKey: string; secretKey: string }) => {
  process.env.AUTH_MODE = "pilot";
  process.env.PILOT_PASSWORD = "a-long-test-password-123";
  const cfg = { ...loadConfig(), databaseUrl: TEST_DB, clerk };
  const a = buildApp({ db, cfg, fetch, clerk: fakeClerk }).app;
  await a.ready(); apps.push(a);
  return a;
};

beforeAll(async () => {
  db = createPool(TEST_DB, false);
  await db.query("drop schema public cascade; create schema public;");
  await migrate(db, () => {});
  await seed(db, { adminEmail: "admin@apostolicfaith.org.uk" });
});
afterAll(async () => { for (const a of apps) await a.close(); await db?.end(); delete process.env.PILOT_PASSWORD; process.env.AUTH_MODE = "dev"; });

describe("Clerk sign-in", () => {
  it("is offered next to the admin sign-in only when both keys are set", async () => {
    const off = await make({ publishableKey: "pk_test_abc", secretKey: "" });
    expect((await off.inject({ url: "/auth/config" })).json()).toMatchObject({ mode: "pilot", clerk: null });
    expect((await off.inject({ method: "POST", url: "/auth/clerk", payload: { token: "tok-admin" } })).statusCode).toBe(404);
    const on = await make({ publishableKey: "pk_test_abc", secretKey: "sk_test_abc" });
    expect((await on.inject({ url: "/auth/config" })).json()).toMatchObject({ mode: "pilot", clerk: "pk_test_abc" });
  });

  it("lets in staff a national admin has added, with a normal AFM Connect session", async () => {
    const a = await make({ publishableKey: "pk_test_abc", secretKey: "sk_test_abc" });
    const r = await a.inject({ method: "POST", url: "/auth/clerk", payload: { token: "tok-admin" } });
    expect(r.statusCode).toBe(200);
    const cookie = String(r.headers["set-cookie"]).split(";")[0];
    const me = await a.inject({ url: "/api/me", headers: { cookie } });
    expect(me.json()).toMatchObject({ email: "admin@apostolicfaith.org.uk", is_national_admin: true });
    // The admin sign-in still works alongside it.
    const pilot = await a.inject({ method: "POST", url: "/auth/pilot-login", payload: { email: "admin@apostolicfaith.org.uk", password: "a-long-test-password-123" } });
    expect(pilot.statusCode).toBe(200);
  });

  it("refuses people who aren't staff, unverified emails and bad tokens", async () => {
    const a = await make({ publishableKey: "pk_test_abc", secretKey: "sk_test_abc" });
    const stranger = await a.inject({ method: "POST", url: "/auth/clerk", payload: { token: "tok-stranger" } });
    expect(stranger.statusCode).toBe(403);
    expect(stranger.json().error).toContain("Ask a national admin");
    expect(stranger.headers["set-cookie"]).toBeUndefined();
    expect((await a.inject({ method: "POST", url: "/auth/clerk", payload: { token: "tok-unverified" } })).statusCode).toBe(403);
    expect((await a.inject({ method: "POST", url: "/auth/clerk", payload: { token: "forged" } })).statusCode).toBe(401);
  });
});
