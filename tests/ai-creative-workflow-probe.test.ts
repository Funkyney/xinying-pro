import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

const helpers = createRequire(import.meta.url)("../scripts/fixtures/ai-creative-workflow-assertions.cjs");
const verify = helpers as (result: any) => any;

function evidence() {
  const exactPrompt = "  @图1 产品，@图2 场景。\r\n", hash = createHash("sha256").update(exactPrompt).digest("hex");
  const settings = { modelName: "Seedance 2.5 全能参考(海外版)", mode: "reference-to-video", aspectRatio: "9:16", duration: 12,
    resolution: "1080p", videoFormat: "mov", audioEnabled: true, networkEnabled: true, autoPortraitAudit: true };
  return {
    composition: { modelRequests: 9, nativeConfirmations: 0, dispatches: 0, jobs: 0, workbenchUnchanged: true, platformUploadAllowed: false,
      sourceTools: [["read_file", "brief"], ["read_file", "child"], ["read_file", "reference"], ["view_image", "image-one"],
        ["view_image", "image-two"], ["save_text", "save"], ["get_generation_context", "context"], ["save_generation_plan", "plan"]].map(([name, label]) => ({ name, label })),
      images: [{ path: "second.png", width: 60, height: 90, previewSha256: "a".repeat(64) }, { path: "first.png", width: 90, height: 60, previewSha256: "b".repeat(64) }] },
    submitted: { modelRequests: 2, nativeConfirmations: 1, dispatches: 3, submission: { id: "batch", count: 3, target: { sessionId: "fixture-session" },
      generationJobIds: ["job-0", "job-1", "job-2"], jobs: [0, 1, 2].map(index => ({ id: `job-${index}`, status: "running", receiptConfirmed: true, engine: "official-mcp" })),
      status: "submitted", successBoundary: "heart-generating" },
      jobs: [0, 1, 2].map(index => ({ id: `job-${index}`, prompt: exactPrompt, parameters: { ...settings, platformUrl: "https://blueaivideo.com/agentlab?sessionId=fixture-session" },
        names: ["second.png", "first.png"], task: `official:fixture-${index}` })) },
    replay: { modelRequests: 2, nativeConfirmations: 1, dispatches: 3, submissionId: "batch", jobIds: ["job-0", "job-1", "job-2"] },
    exactPrompt, settings, materialLabels: ["@图1", "@图2"], sessionId: "fixture-session", savedPromptSha256: hash, promptSha256: hash,
    sameNativeThread: true, defaultSkillUsed: true, selectedSkillFilesUnchanged: true, sourceBriefUnchanged: true,
    receiptInspections: 0, confirmations: 1, connectorApprovals: ["request_generation", "request_generation"], fixtureOnlySkill: true, creativeQualityVerified: false,
  };
}

describe("combined native creative-workflow evidence assertions", () => {
  it.each([1, 2, 3])("recognizes exact native text through %i JSON string layers without normalizing it", layers => {
    const text = "  @图1 产品。\r\n保留换行。\r\n";
    let encoded: unknown = { text };
    for (let i = 0; i < layers; i++) encoded = JSON.stringify(encoded);
    expect(helpers.containsNativeText([{ type: "function_call", arguments: encoded }], text)).toBe(true);
    expect(helpers.containsNativeText([{ text: text.trim().replaceAll("\r\n", "\n") }], text)).toBe(false);
  });
  it("requires the complete composed → confirmed → replayed workflow", () => {
    const result = evidence(); expect(verify(result)).toBe(result);
  });
  const cases: Array<[string, (result: any) => void]> = [
    ["missing default skill", result => { result.defaultSkillUsed = false; }],
    ["missing child reference", result => { result.composition.sourceTools.splice(2, 1); }],
    ["no actual image pixels", result => { result.composition.images[0].previewSha256 = "metadata-only"; }],
    ["duplicate preview", result => { result.composition.images[1].previewSha256 = result.composition.images[0].previewSha256; }],
    ["early submission", result => { result.composition.dispatches = 1; }],
    ["analysis permission treated as upload permission", result => { result.composition.platformUploadAllowed = true; }],
    ["overwritten original workbench", result => { result.composition.workbenchUnchanged = false; }],
    ["saved prompt changed", result => { result.savedPromptSha256 = "c".repeat(64); }],
    ["trimmed task prompt", result => { result.submitted.jobs[1].prompt = result.exactPrompt.trim(); }],
    ["wrong reference order", result => { result.submitted.jobs[2].names.reverse(); }],
    ["dropped MOV parameter", result => { result.submitted.jobs[0].parameters.videoFormat = "mp4"; }],
    ["wrong official session", result => { result.submitted.jobs[1].parameters.platformUrl = "https://blueaivideo.com/agentlab?sessionId=other"; }],
    ["missing accepted task", result => { result.submitted.jobs[0].task = "official-pending:job"; }],
    ["unconfirmed batch receipt", result => { result.submitted.submission.jobs[1].receiptConfirmed = false; }],
    ["mismatched batch task", result => { result.submitted.submission.generationJobIds[1] = "other-task"; }],
    ["too few generated tasks", result => { result.submitted.jobs.pop(); }],
    ["duplicate job identity", result => { result.submitted.jobs[1].id = result.submitted.jobs[0].id; }],
    ["new batch on replay", result => { result.replay.submissionId = "another-batch"; }],
    ["repeated dispatch", result => { result.replay.dispatches++; }],
    ["extra fee confirmation", result => { result.replay.nativeConfirmations++; }],
    ["result polling", result => { result.receiptInspections++; }],
    ["changed native conversation", result => { result.sameNativeThread = false; }],
    ["claiming real creative quality", result => { result.creativeQualityVerified = true; }],
  ];
  for (const [name, tamper] of cases) it(`rejects ${name}`, () => {
    const result = evidence(); tamper(result); expect(() => verify(result)).toThrow();
  });
});
