import { defineConfig } from "vitest/config";
import { availableParallelism } from "node:os";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Native SQLite, archive and fsync fixtures share one local disk. Bound
    // file workers, not scenario concurrency or timeouts, on many-core hosts.
    maxWorkers: Math.min(4, availableParallelism()),
    coverage: {
      reporter: ["text", "json-summary"],
    },
  },
});
