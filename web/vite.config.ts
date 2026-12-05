import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const api = "http://localhost:8080";

export default defineConfig({
  root: here,
  plugins: [react()],
  css: { postcss: path.resolve(here, "..") },
  build: { outDir: path.resolve(here, "../dist/web"), emptyOutDir: true },
  server: {
    port: 5173,
    proxy: Object.fromEntries(["/api", "/auth", "/media", "/files", "/uploads", "/calendar", "/join", "/webhooks", "/health"].map((p) => [p, api])),
  },
});
