import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const verify = require("../scripts/fixtures/ai-conversation-assertions.cjs") as (run: (mode: string, replay?: boolean) => Promise<any>) => Promise<any>;

function runFixture(tamper?: (result: any, mode: string, replay: boolean) => void) {
  const totals = { dialogs: 0, dispatches: 0, receiptInspections: 0, requests: 0, connectorApprovals: [] as string[] };
  return async (mode: string, replay = false) => {
    const generated = ["approve", "partial"].includes(mode), requests = replay ? 2 : mode === "stop" ? 3 : 4;
    totals.requests += requests; totals.connectorApprovals.push("request_generation");
    if (!replay) { totals.dialogs++; if (generated) totals.dispatches += 2; }
    const result = { dialogs: 1, dispatches: generated ? 2 : 0, requests,
      plan: { revision: 1, materialLabels: ["@图1", "@图2"], manifest: { prompt: "  原始提示词\n" } },
      jobs: generated ? [0, 1].map(index => ({ id: `${mode}-${index}`, prompt: "  原始提示词\n", names: ["second.png", "first.png"] })) : [],
      messages: [{ status: mode === "stop" ? "interrupted" : "completed" }],
      submission: generated ? { id: mode, status: mode === "approve" ? "submitted" : "attention", successBoundary: mode === "approve" ? "heart-generating" : null } : null,
      totals: structuredClone(totals) };
    tamper?.(result, mode, replay); return result;
  };
}

describe("shared source/package conversation evidence assertions", () => {
  it("accepts all five scenarios and both same-plan replays, not just the happy path", async () => {
    const result = await verify(runFixture());
    expect(result.outcomes.map((item: any) => item.mode)).toEqual(["cancel", "change", "stop", "approve", "partial"]);
    expect(result.totals).toMatchObject({ dialogs: 5, dispatches: 4, requests: 23, receiptInspections: 0 });
  });
  const cases: Array<[string, (result: any, mode: string, replay: boolean) => void]> = [
    ["wrong material order", (result, mode) => { if (mode === "approve") result.jobs[0].names.reverse(); }],
    ["prompt trimmed in transit", (result, mode) => { if (mode === "approve") result.jobs[0].prompt = "原始提示词"; }],
    ["dispatch after cancellation", (result, mode) => { if (mode === "cancel") result.dispatches = 1; }],
    ["job after late stopped approval", (result, mode) => { if (mode === "stop") result.jobs.push({}); }],
    ["partial batch incorrectly called successful", (result, mode) => { if (mode === "partial") result.submission.successBoundary = "heart-generating"; }],
    ["new batch on replay", (result, mode, replay) => { if (mode === "approve" && replay) result.submission.id = "duplicate"; }],
    ["new task on replay", (result, mode, replay) => { if (mode === "approve" && replay) result.jobs[0].id = "duplicate"; }],
    ["extra native confirmation on replay", (result, mode, replay) => { if (mode === "approve" && replay) result.dialogs++; }],
    ["result polling", result => { result.totals.receiptInspections = 1; }],
    ["extra model request", (result, mode, replay) => { if (mode === "partial" && replay) result.totals.requests++; }],
    ["broader connector approval", (result, mode, replay) => { if (mode === "partial" && replay) result.totals.connectorApprovals[0] = "shell"; }],
  ];
  for (const [name, tamper] of cases) it(`rejects ${name}`, async () => {
    await expect(verify(runFixture(tamper))).rejects.toThrow();
  });
});
