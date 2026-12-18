import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parseOfficialTaskResult } from "../src/main/official-mcp/results";
import type { Job } from "../src/shared/contracts";

// Observed task_detail SUCCESS + ready artifacts for exactly one accepted
// minimal task per current model. Task IDs and URLs are replaced; no account,
// project, signed URL or runtime credential is contained in this fixture.
// This proves result-contract compatibility, not every parameter combination.
const matrix = JSON.parse(fs.readFileSync(new URL("./fixtures/official-model-live-matrix-20261218.json", import.meta.url), "utf8"));
describe("December 18 real model output contracts (offline replay)", () => {
  it("contains all 49 distinct observed task results and 56 ready originals", () => {
    expect(matrix).toHaveLength(49);
    expect(new Set(matrix.map((row: any) => row.model)).size).toBe(49);
    expect(matrix.flatMap((row: any) => row.detail.data[0].artifacts)).toHaveLength(56);
  });
  it.each(matrix)("accepts $model's actual normalized originals, never raw preview fields", (row: any) => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("Offline receipt replay only"); }));
    try {
      const job = { parameters: { mode: row.mode, modelName: row.model } } as unknown as Job;
      const task = row.detail.data[0];
      const receipt = { taskId: task.task_id, projectId: "audit-project" };
      const running = { status: "running" as const, message: "Read-only result verification" };
      const before = JSON.stringify(row);
      const parsed = parseOfficialTaskResult(job, receipt, row.detail, running);
      expect(parsed.outcome.status).toBe("completed");
      expect(parsed.outputs).toHaveLength(task.artifacts.length);
      expect(parsed.outputs?.every(output => output.mediaKind === (row.mode === "image-generation" ? "image" : "video"))).toBe(true);
      expect(JSON.stringify(row)).toBe(before);
      expect(fetch).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
});
