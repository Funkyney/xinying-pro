// Validate observed native results, not creative quality or live platform access.
const assert = require("node:assert/strict"), path = require("node:path"), { createHash } = require("node:crypto");

module.exports = function verifyCreativeWorkflow(result) {
  const { composition, submitted, replay } = result;
  assert.equal(result.fixtureOnlySkill, true); assert.equal(result.creativeQualityVerified, false);
  assert.equal(result.defaultSkillUsed, true); assert.equal(result.sameNativeThread, true);
  assert.equal(result.selectedSkillFilesUnchanged, true); assert.equal(result.sourceBriefUnchanged, true);
  assert.equal(composition.modelRequests, 9); assert.equal(composition.nativeConfirmations, 0);
  assert.equal(composition.dispatches, 0); assert.equal(composition.jobs, 0); assert.equal(composition.workbenchUnchanged, true);
  assert.equal(composition.platformUploadAllowed, false);
  assert.deepEqual(composition.sourceTools.map(tool => [tool.name, tool.label]), [
    ["read_file", "brief"], ["read_file", "child"], ["read_file", "reference"], ["view_image", "image-one"],
    ["view_image", "image-two"], ["save_text", "save"], ["get_generation_context", "context"], ["save_generation_plan", "plan"],
  ]);
  assert.equal(composition.images.length, 2);
  assert.deepEqual(composition.images.map(image => [path.basename(image.path), image.width, image.height]), [["second.png", 60, 90], ["first.png", 90, 60]]);
  for (const image of composition.images) assert.match(image.previewSha256, /^[a-f0-9]{64}$/);
  assert.notEqual(composition.images[0].previewSha256, composition.images[1].previewSha256);
  assert.equal(submitted.modelRequests, 2); assert.equal(submitted.nativeConfirmations, 1); assert.equal(submitted.dispatches, 3);
  assert.equal(submitted.submission.status, "submitted"); assert.equal(submitted.submission.successBoundary, "heart-generating");
  assert.equal(submitted.submission.count, 3); assert.equal(submitted.submission.target.sessionId, result.sessionId);
  assert.ok(submitted.submission.id); assert.equal(submitted.jobs.length, 3); assert.equal(new Set(submitted.jobs.map(job => job.id)).size, 3);
  assert.deepEqual([...submitted.submission.generationJobIds].sort(), submitted.jobs.map(job => job.id).sort());
  assert.deepEqual(submitted.submission.jobs.map(job => job.id).sort(), submitted.jobs.map(job => job.id).sort());
  for (const job of submitted.submission.jobs) {
    assert.equal(job.receiptConfirmed, true); assert.equal(job.status, "running"); assert.equal(job.engine, "official-mcp");
  }
  assert.ok(result.exactPrompt.startsWith("  ")); assert.ok(result.exactPrompt.endsWith("\r\n"));
  const promptHash = createHash("sha256").update(result.exactPrompt).digest("hex");
  assert.equal(result.savedPromptSha256, promptHash); assert.equal(result.promptSha256, promptHash);
  assert.deepEqual(result.materialLabels, ["@图1", "@图2"]);
  const settings = { modelName: "Seedance 2.5 全能参考(海外版)", mode: "reference-to-video", aspectRatio: "9:16", duration: 12,
    resolution: "1080p", videoFormat: "mov", audioEnabled: true, networkEnabled: true, autoPortraitAudit: true };
  assert.deepEqual(result.settings, settings);
  for (const job of submitted.jobs) {
    assert.equal(job.prompt, result.exactPrompt); assert.deepEqual(job.names, ["second.png", "first.png"]);
    for (const [key, value] of Object.entries(settings)) assert.equal(job.parameters[key], value);
    assert.equal(new URL(job.parameters.platformUrl).searchParams.get("sessionId"), result.sessionId);
    assert.match(job.task, /^official:fixture-/); assert.ok(!job.task.includes("pending:"));
  }
  assert.equal(replay.modelRequests, 2); assert.equal(replay.nativeConfirmations, 1); assert.equal(replay.dispatches, 3);
  assert.equal(replay.submissionId, submitted.submission.id); assert.deepEqual(replay.jobIds, submitted.jobs.map(job => job.id));
  assert.equal(result.receiptInspections, 0); assert.equal(result.confirmations, 1);
  assert.deepEqual(result.connectorApprovals, ["request_generation", "request_generation"]);
  return result;
};

// Native history includes tool arguments/results encoded as JSON strings.
// Inspect their actual text recursively; JSON.stringify(input).includes(...)
// would confuse double escaping with lost CR/LF or leading whitespace.
module.exports.containsNativeText = function containsNativeText(value, text, depth = 0) {
  if (depth > 12) return false;
  if (typeof value === "string") {
    if (value.includes(text)) return true;
    try { const decoded = JSON.parse(value); return decoded !== value && containsNativeText(decoded, text, depth + 1); }
    catch { return false; }
  }
  return Boolean(value && typeof value === "object" && Object.values(value).some(item => containsNativeText(item, text, depth + 1)));
};
