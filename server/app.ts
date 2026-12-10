import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ZodError } from "zod";
import { HttpError, registerAuth } from "./auth.js";
import { adminRoutes } from "./routes/admin.js";
import { connectionRoutes } from "./routes/connections.js";
import { connectRoutes } from "./routes/connect.js";
import { contentRoutes } from "./routes/content.js";
import { peopleRoutes } from "./routes/people.js";
import { publicRoutes } from "./routes/public.js";
import type { Deps } from "./services/publish.js";
import { createStorage, type Storage } from "./storage.js";
import { sermonRoutes } from "./routes/sermons.js";

export function buildApp(deps: Omit<Deps, "log" | "storage"> & { storage?: Storage }, opts: { logger?: boolean } = {}): { app: FastifyInstance; deps: Deps } {
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true, bodyLimit: 2 * 1024 * 1024, routerOptions: { maxParamLength: 2000 } });
  const full: Deps = { ...deps, storage: deps.storage ?? createStorage(deps.cfg), log: { info: (o, m) => app.log.info(o, m), error: (o, m) => app.log.error(o, m) } };

  // Keep the raw body so the WhatsApp webhook signature can be checked.
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
    (req as any).rawBody = body;
    if (!(body as Buffer).length) return done(null, {});
    try { done(null, JSON.parse((body as Buffer).toString("utf8"))); }
    catch { done(new HttpError(400, "Invalid JSON"), undefined); }
  });

  app.register(cookie);
  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ") });
    }
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    if ((err as any).code === "23505") return reply.code(409).send({ error: "That already exists" });
    if ((err as any).statusCode && (err as any).statusCode < 500) return reply.code((err as any).statusCode).send({ error: err.message });
    app.log.error(err);
    return reply.code(500).send({ error: "Something went wrong. It has been logged." });
  });

  registerAuth(app, full);
  publicRoutes(app, full);
  adminRoutes(app, full);
  contentRoutes(app, full);
  peopleRoutes(app, full);
  connectionRoutes(app, full);
  connectRoutes(app, full);
  sermonRoutes(app, full);

  // The back office screens (built by Vite into dist/web).
  const here = path.dirname(fileURLToPath(import.meta.url));
  const webDir = [path.resolve(here, "../dist/web"), path.resolve(here, "../web")].find((p) => existsSync(path.join(p, "assets")));
  if (webDir) {
    app.register(fastifyStatic, { root: webDir, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/") || req.method !== "GET") return reply.code(404).send({ error: "Not found" });
      return reply.sendFile("index.html");
    });
  }
  return { app, deps: full };
}
