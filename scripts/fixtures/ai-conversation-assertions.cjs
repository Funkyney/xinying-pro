// Shared by source-window and actual-packaged-executable probes. All provider,
// native choices and platform dispatches remain synthetic in both harnesses.
const assert = require("node:assert/strict");

module.exports = async function verifyConversationGeneration(run) {
  const outcomes = []; let totals;
  for (const mode of ["cancel", "change", "stop", "approve", "partial"]) {
    const result = await run(mode);
    totals = result.totals;
    assert.equal(result.dialogs, 1); assert.equal(result.plan.revision, 1);
    assert.deepEqual(result.plan.materialLabels, ["@图1", "@图2"]);
    if (["cancel", "change", "stop"].includes(mode)) {
      assert.equal(result.jobs.length, 0); assert.equal(result.dispatches, 0); assert.equal(result.submission, null);
      assert.equal(result.messages.at(-1).status, mode === "stop" ? "interrupted" : "completed");
    } else {
      assert.equal(result.jobs.length, 2); assert.equal(result.dispatches, 2); assert.equal(result.requests, 4);
      for (const job of result.jobs) {
        assert.equal(job.prompt, result.plan.manifest.prompt);
        assert.deepEqual(job.names, ["second.png", "first.png"]);
      }
      assert.equal(result.submission.status, mode === "approve" ? "submitted" : "attention");
      assert.equal(result.submission.successBoundary, mode === "approve" ? "heart-generating" : null);
      const again = await run(mode, true);
      totals = again.totals;
      assert.equal(again.requests, 2); assert.equal(again.dialogs, 1); assert.equal(again.dispatches, 2);
      assert.equal(again.submission.id, result.submission.id); assert.deepEqual(again.jobs, result.jobs);
    }
    assert.equal(result.totals.receiptInspections, 0);
    outcomes.push({ mode, modelRequests: result.requests, nativeConfirmations: result.dialogs,
      fakeDispatches: result.dispatches, status: result.submission?.status || "not-submitted" });
  }
  assert.equal(totals.connectorApprovals.length, 7);
  assert.ok(totals.connectorApprovals.every(name => name === "request_generation"));
  assert.equal(totals.requests, 23);
  assert.equal(totals.dialogs, 5); assert.equal(totals.dispatches, 4);
  assert.equal(totals.receiptInspections, 0);
  return { outcomes, totals };
};
