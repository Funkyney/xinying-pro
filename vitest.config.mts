import { defineConfig } from "vitest/config";
import { availableParallelism } from "node:os";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./tests/dom-environment.ts"],
    server: { deps: { inline: ["@liqui-design/glass"] } },
    include: ["tests/**/*.test.ts"],
    // Cold CI runners also share CPU across full-stylesheet JSDOM projections
    // and SQLite/fsync fixtures. Serialize files there, retaining every case
    // and the existing timeout; developer machines keep bounded parallelism.
    maxWorkers: Math.min(process.env.CI ? 1 : 4, availableParallelism()),
    coverage: {
      reporter: ["text", "json-summary"],
    },
  },
});
