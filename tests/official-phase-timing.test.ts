import { describe, expect, it } from "vitest";
import { officialPhaseTimer, type OfficialPhaseTiming } from "../src/main/official-mcp/phase-timing";

describe("client-only official phase timings", () => {
  it("records separate monotonic segments, not cumulative queue/render times", () => {
    let now = 100;
    const rows: OfficialPhaseTiming[] = [], timing = officialPhaseTimer(value => rows.push(value), () => now);
    timing.start("generation-preflight"); now = 141.6;
    timing.start("generation-materials"); now = 641.6;
    timing.start("generation-submit"); now = 701.8;
    timing.finish(); timing.finish("interrupted");
    expect(rows).toEqual([
      { phase: "generation-preflight", elapsedMs: 42, outcome: "completed" },
      { phase: "generation-materials", elapsedMs: 500, outcome: "completed" },
      { phase: "generation-submit", elapsedMs: 60, outcome: "completed" },
    ]);
  });
  it("marks only the active segment interrupted and prevents negative elapsed time", () => {
    let now = 100;
    const rows: OfficialPhaseTiming[] = [], timing = officialPhaseTimer(value => rows.push(value), () => now);
    timing.start("portrait-materials"); now = 90; timing.finish("interrupted"); timing.finish("interrupted");
    expect(rows).toEqual([{ phase: "portrait-materials", elapsedMs: 0, outcome: "interrupted" }]);
  });
});
