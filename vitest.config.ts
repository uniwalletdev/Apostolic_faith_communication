import { defineConfig } from "vitest/config";

export default defineConfig({
  root: __dirname,
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    fileParallelism: false, // integration tests share one test database
    testTimeout: 20000,
  },
});
