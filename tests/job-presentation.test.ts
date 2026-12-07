import { describe, expect, it } from "vitest";
import { inferJobOrigin, jobPresentation, jobPresentationFromSnapshot } from "../src/shared/job-presentation";

describe("job identity from the frozen task snapshot", () => {
  it.each([
    ["image-generation", 0, "image", "text-to-image"],
    ["image-generation", 2, "image", "image-to-image"],
    ["text-to-video", 0, "video", "text-to-video"],
    ["image-to-video", 1, "video", "image-to-video"],
    ["reference-to-video", 3, "video", "reference-to-video"],
    ["first-last-frame", 2, "video", "first-last-frame"],
    ["future-unknown", 0, "unknown", "unknown"],
  ])("labels %s with %i references correctly", (mode, count, category, method) => {
    expect(jobPresentationFromSnapshot("generation", { mode }, count)).toMatchObject({ category, method });
  });
  it("uses frozen material order for cloud-only image references, not current project media", () => {
    expect(jobPresentationFromSnapshot("generation", { mode: "image-generation", materialOrder: ["cloud:3"] })).toMatchObject({ category: "image", method: "image-to-image" });
    expect(jobPresentationFromSnapshot("generation", { mode: "image-generation", portraitIds: ["original-portrait"] }).method).toBe("image-to-image");
  });
  it("uses only an exact known model for a legacy missing-mode row, without assuming video", () => {
    expect(jobPresentationFromSnapshot("generation", { modelName: "Nanobanana 2.1 稳定版" }).category).toBe("image");
    expect(jobPresentationFromSnapshot("generation", { modelName: "Seedance 2.5 全能参考" }).category).toBe("video");
    expect(jobPresentationFromSnapshot("generation", { modelName: "something-image.png" }).category).toBe("unknown");
    expect(jobPresentationFromSnapshot("generation", {}).category).toBe("unknown");
    expect(jobPresentationFromSnapshot("generation", { mode: "text-to-video", modelName: "Nanobanana 2.1 稳定版" }).category).toBe("video");
  });
  it.each([
    [{ directorRunKey: "ai-plan:11111111-1111-4111-8111-111111111111" }, "ai-director"],
    [{ manualSubmissionRequestId: "saved-human-request" }, "workbench"],
    [{ reuseResultId: "original-result" }, "reuse-edit"],
    [{ conversationHistorySource: { eventId: "original-event" } }, "reuse-edit"],
    [{ manualSubmissionRequestId: "saved-human-request", conversationHistorySource: {} }, "reuse-edit"],
    [{ directorRunKey: "external-director-request" }, "automation"],
    [{ draftUpgrade: { sourceTaskId: 71 } }, "draft-upgrade"],
    [{ generationExecution: { conversationScope: "pro-local" }, executionEngine: "official-mcp" }, "unknown"],
    [{ modelName: "AI导演", prompt: "工作台重新编辑", outputPath: "image.png" }, "unknown"],
    [{ taskOrigin: "workbench", directorRunKey: "ai-plan:11111111-1111-4111-8111-111111111111" }, "workbench"],
    [{ taskOrigin: "not-a-known-origin" }, "unknown"],
  ])("classifies origin from persisted evidence %#", (parameters, origin) => {
    expect(inferJobOrigin("generation", parameters)).toBe(origin);
  });
  it("distinguishes upgrades and portrait review from ordinary video tasks", () => {
    expect(jobPresentationFromSnapshot("generation", { mode: "reference-to-video", draftUpgrade: {} })).toMatchObject({ category: "draft-upgrade", method: "draft-upgrade" });
    expect(jobPresentationFromSnapshot("portrait-review", { mode: "image-generation", modelName: "Nanobanana 2.1 稳定版" })).toMatchObject({ category: "portrait-review", method: "portrait-review", modelName: null });
  });
  it("uses the public projection on lightweight rows, not the intentionally empty parameters", () => {
    const presentation = jobPresentationFromSnapshot("generation", { mode: "image-generation", taskOrigin: "ai-director" });
    expect(jobPresentation({ kind: "generation", parameters: {}, references: [], presentation })).toBe(presentation);
  });
});
