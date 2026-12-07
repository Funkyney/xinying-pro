import assert from "node:assert/strict";

/** Advisory preflight only. This cannot supply save/exit consent, stop work,
 * approve a native prompt, skip the app's graceful drain or request a quit. */
export function assertPreviewSwitchIdle(status) {
  assert.ok(status && typeof status === "object" && !Array.isArray(status), "Preview status is unavailable; did not request quit");
  assert.equal(status.busy, false, "Official operation is active or unknown; did not request quit");
  assert.equal(typeof status.aiRunning, "boolean", "AI engine state is unknown; did not request quit");
  if (status.aiOperationInProgress === undefined) {
    // Old packages expose only process presence. Never conclude that a
    // resident engine has no active work by scanning a bounded chat page.
    assert.equal(status.aiRunning, false, "旧体验版未提供 AI 活动状态；请先在 APP 正常退出，未自动关闭或重启");
  } else {
    assert.equal(status.aiOperationInProgress, false, "AI operation is active or unknown; did not request quit");
  }
}
