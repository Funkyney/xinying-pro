import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import type { Job } from "../src/shared/contracts";

describe("durable official accepted generation recovery", () => {
  let temporary: string, database: XinyingDatabase, service: XinyingService;
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-accepted-recovery-"));
    const paths = createAppPaths(temporary);
    database = new XinyingDatabase(paths.databasePath);
    service = new XinyingService(database, paths);
  });
  afterEach(() => {
    database.close();
    const resolved = path.resolve(temporary);
    if (path.dirname(resolved) !== os.tmpdir() || !path.basename(resolved).startsWith("xinying-accepted-recovery-")) throw Error("Unexpected recovery fixture directory");
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  function checkpoint() {
    const project = service.createProject({ name: "已受理恢复", prompt: "固定机位。", mode: "text-to-video",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=original-project&sessionId=original-context" });
    const job = service.submitGeneration(project.id);
    const body = { model_variant: "fixture-model", prompt: job.promptSnapshot };
    const requestDigest = crypto.createHash("sha256").update(JSON.stringify({ project: "original-project", session: "original-context", body })).digest("hex");
    const ids = { taskId: 201, eventId: 101 };
    return service.recordJobExecutionState(job.id, { executionEngine: "official-mcp",
      officialReceipt: { ...ids, projectId: "original-project", contextSessionId: "original-context", conversationScope: "pro-local", targetVerification: "create-response" },
      officialAttempt: { state: "accepted", requestDigest, projectId: "original-project", sessionId: "original-context", contextRef: "original-context-ref",
        body, actor: crypto.createHash("sha256").update("fixture-client").digest("hex"), returnedIds: ids,
        returnedIdEvidence: ids, sentAt: "2026-12-02T01:00:00.000Z" } },
    { status: "submitting", platformTaskId: `official-pending:${job.id}`, submittedAt: "2026-12-02T01:00:00.000Z" });
  }
  function restart() {
    const paths = service.paths;
    database.close(); database = new XinyingDatabase(paths.databasePath); service = new XinyingService(database, paths);
    return service.recoverInterruptedJobs();
  }
  it.each(["pending", "formal"])("restores a verified %s checkpoint by local read only across a real SQLite reopen", source => {
    const job = checkpoint();
    if (source === "formal") service.updateJob(job.id, { platformTaskId: "official:201", platformExecutionId: "201" });
    const snapshot = service.getJob(job.id), project = service.getProject(job.projectId!);
    expect(restart()).toMatchObject([{ id: job.id, status: "running", platformTaskId: "official:201", platformExecutionId: "201",
      automationStage: "submitted", recoveryState: "none", errorCode: null, requiresHumanReason: null }]);
    const restored = service.getJob(job.id);
    expect(restored.parameters).toEqual(snapshot.parameters); expect(restored.promptSnapshot).toBe(snapshot.promptSnapshot);
    expect(restored.references).toEqual(snapshot.references); expect(restored.submittedAt).toBe(snapshot.submittedAt);
    expect(service.getProject(project.id)).toEqual(project); expect(service.nextQueuedJob()).toBeNull();
    expect(service.listJobEvents(job.id).filter(event => event.code === "OFFICIAL_ACCEPTED_RECEIPT_RECOVERED")).toHaveLength(1);
    expect(restart()).toEqual([]); expect(service.getJob(job.id)).toEqual(restored);
  });
  it("repairs only the earlier restart-generated attention state, not unrelated human decisions", () => {
    const job = checkpoint();
    service.updateJob(job.id, { status: "needs-human", automationStage: "attention", recoveryState: "manual",
      lastRecoveryCode: "APP_RESTART_DURING_SUBMIT", errorCode: "APP_RESTART_DURING_SUBMIT", requiresHumanReason: "原重启提示" });
    expect(restart()).toMatchObject([{ id: job.id, status: "running", platformTaskId: "official:201", lastRecoveryCode: null, errorCode: null }]);
    const restored = service.getJob(job.id); expect(restart()).toEqual([]); expect(service.getJob(job.id)).toEqual(restored);
  });
  it.each(["running", "completed", "failed", "cancelled", "needs-login", "needs-human", "queued"] as const)("does not reinterpret an existing %s job as interrupted", status => {
    const job = checkpoint(); service.updateJob(job.id, { status }); const before = service.getJob(job.id);
    expect(restart()).toEqual([]); expect(service.getJob(job.id)).toEqual(before);
  });
  const invalid: Array<[string, (job: Job) => void]> = [
    ["unconfirmed send", job => service.recordJobExecutionState(job.id, { officialAttempt: { ...job.parameters.officialAttempt as object, state: "sending" } })],
    ["rejected response", job => service.recordJobExecutionState(job.id, { officialAttempt: { ...job.parameters.officialAttempt as object, receiptRejected: true } })],
    ["missing attempt", job => service.recordJobExecutionState(job.id, { officialAttempt: null })],
    ["changed digest", job => service.recordJobExecutionState(job.id, { officialAttempt: { ...job.parameters.officialAttempt as object, requestDigest: "0".repeat(64) } })],
    ["changed body", job => service.recordJobExecutionState(job.id, { officialAttempt: { ...job.parameters.officialAttempt as object, body: { prompt: "other" } } })],
    ["other project", job => service.recordJobExecutionState(job.id, { officialReceipt: { ...job.parameters.officialReceipt as object, projectId: "other-project" } })],
    ["other context", job => service.recordJobExecutionState(job.id, { officialReceipt: { ...job.parameters.officialReceipt as object, contextSessionId: "other-context" } })],
    ["other task", job => service.recordJobExecutionState(job.id, { officialReceipt: { ...job.parameters.officialReceipt as object, taskId: 999 } })],
    ["other event", job => service.recordJobExecutionState(job.id, { officialReceipt: { ...job.parameters.officialReceipt as object, eventId: 999 } })],
    ["unverified receipt", job => service.recordJobExecutionState(job.id, { officialReceipt: { ...job.parameters.officialReceipt as object, targetVerification: "unknown" } })],
    ["invalid actor", job => service.recordJobExecutionState(job.id, { officialAttempt: { ...job.parameters.officialAttempt as object, actor: "unknown" } })],
    ["invalid context ref", job => service.recordJobExecutionState(job.id, { officialAttempt: { ...job.parameters.officialAttempt as object, contextRef: "ref\ninjection" } })],
    ["rejected ID evidence", job => service.recordJobExecutionState(job.id, { officialAttempt: { ...job.parameters.officialAttempt as object, returnedIdEvidence: { taskId: 201, rejected: true } } })],
    ["conflicting ID evidence", job => service.recordJobExecutionState(job.id, { officialAttempt: { ...job.parameters.officialAttempt as object, returnedIdEvidence: { taskId: 999 } } })],
    ["other execution ID", job => service.updateJob(job.id, { platformExecutionId: "999" })],
    ["foreign pending marker", job => service.updateJob(job.id, { platformTaskId: "official-pending:other-job" })],
    ["legacy web marker", job => service.updateJob(job.id, { platformTaskId: "chat:original-project:original-context:0" })],
    ["pending upload", job => service.recordJobExecutionState(job.id, { officialUploadPending: { sha256: "0".repeat(64) } })],
  ];
  it.each(invalid)("preserves %s evidence without inventing acceptance or queuing a new submission", (_name, alter) => {
    const job = checkpoint(); alter(job); const before = service.getJob(job.id);
    restart(); const current = service.getJob(job.id);
    expect(current).toMatchObject({ status: "needs-human", errorCode: "APP_RESTART_DURING_SUBMIT" });
    expect(current.parameters).toEqual(before.parameters); expect(current.platformTaskId).toBe(before.platformTaskId);
    expect(service.nextQueuedJob()).toBeNull();
    expect(service.listJobEvents(job.id).some(event => event.code === "OFFICIAL_ACCEPTED_RECEIPT_RECOVERED")).toBe(false);
  });
  it("does not claim an official receipt already owned by a different local job", () => {
    const first = checkpoint(), second = service.submitGeneration(first.projectId!);
    service.updateJob(second.id, { status: "running", platformTaskId: "official:201", platformExecutionId: "201" });
    restart(); expect(service.getJob(first.id).status).toBe("needs-human"); expect(service.getJob(second.id).status).toBe("running");
    expect(service.listJobs()).toHaveLength(2); expect(service.nextQueuedJob()).toBeNull();
  });
});
