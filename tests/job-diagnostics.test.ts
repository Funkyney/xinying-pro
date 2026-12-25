import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildJobDiagnosticReport } from "../src/core/job-diagnostics";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import type { Job, JobEvent } from "../src/shared/contracts";
import { inspectOfficialCreateResponse } from "../src/shared/official-create-response-inspection";

const id = "11111111-1111-4111-8111-111111111111", at = "2026-12-02T07:00:00.000Z";
const job = (parameters: Record<string, unknown> = {}, patch: Partial<Job> = {}) => ({ id, kind: "generation", status: "queued", automationStage: "queued",
  parameters, references: [], promptSnapshot: "private prompt", platformTaskId: null, createdAt: at, updatedAt: at, ...patch } as Job);
const event = (metadata: Record<string, unknown>, patch: Partial<JobEvent> = {}): JobEvent => ({ id: 1, jobId: id, code: "OFFICIAL_PHASE_TIMING", level: "info", createdAt: at, message: "private error", metadata, ...patch });
const acceptedParameters = () => ({ officialAttempt: { state: "accepted", projectId: "project", sessionId: "session", body: { prompt: "private prompt", image: [{ material_id: 501 }, { material_id: 502 }] },
  historyMaterials: [{ slot: "image", kind: "image", materialId: 501 }, { slot: "image", kind: "image", materialId: 502 }], requestDigest: "a".repeat(64) },
  officialReceipt: { taskId: 71, projectId: "project", contextSessionId: "session", conversationScope: "pro-local" } });

describe("portable job diagnostic projection", () => {
  it("distinguishes a local draft/preflight from an actual sent intent", () => {
    expect(buildJobDiagnosticReport(job(), []).submission).toMatchObject({ state: "not-submitted", mayHaveSubmitted: false, automaticResubmitAllowed: false });
    expect(buildJobDiagnosticReport(job({}, { status: "submitting" }), []).submission.state).toBe("preparing");
    expect(buildJobDiagnosticReport(job({ executionEngine: "web" }), []).submission.mayHaveSubmitted).toBe(false);
  });
  it("reports a pristine same-batch pause as not submitted, not changed permission or a failed upload", () => {
    const report = buildJobDiagnosticReport(job({}, { status: "needs-human", automationStage: "attention", errorCode: "REUSE_SOURCE_UNAVAILABLE" }),
      [event({}, { code: "REUSE_SOURCE_UNAVAILABLE", level: "warning" })]);
    expect(report.task).toMatchObject({ errorCode: "REUSE_SOURCE_UNAVAILABLE", unrecognizedErrorCode: false });
    expect(report.submission).toMatchObject({ state: "not-submitted", mayHaveSubmitted: false, receiptConfirmed: false,
      officialTaskIds: [], automaticResubmitAllowed: false, nextAction: "review-preflight" });
    expect(report.events[0]).toMatchObject({ code: "REUSE_SOURCE_UNAVAILABLE", level: "warning" });
  });
  it("exports bounded CREATE diagnostics without promoting a candidate number into a receipt or recovery identity", () => {
    const responseInspection = inspectOfficialCreateResponse({ code: 0, data: { task_id: 82, token: "PRIVATE_TOKEN" }, message: "PRIVATE_ERROR" });
    const report = buildJobDiagnosticReport(job({ officialAttempt: { state: "sending", responseInspection } }, { status: "needs-human" }), []);
    expect(report.responseInspection).toEqual(responseInspection);
    expect(report.submission).toMatchObject({ state: "submission-unconfirmed", mayHaveSubmitted: true, receiptConfirmed: false,
      officialTaskIds: [], automaticResubmitAllowed: false, nextAction: "verify-original-receipt" });
    expect(JSON.stringify(report)).not.toMatch(/PRIVATE_TOKEN|PRIVATE_ERROR/);
  });
  it("does not export arbitrary stored response fields or change old reports without an inspection", () => {
    const responseInspection = { ...inspectOfficialCreateResponse({ data: { task_id: 82 } }), raw: { token: "PRIVATE_TOKEN" } };
    const report = buildJobDiagnosticReport(job({ officialAttempt: { state: "sending", responseInspection } }), []);
    expect(report).not.toHaveProperty("responseInspection"); expect(JSON.stringify(report)).not.toContain("PRIVATE_TOKEN");
    expect(buildJobDiagnosticReport(job(), [])).not.toHaveProperty("responseInspection");
  });
  it.each(["submitting", "needs-human"] as const)("distinguishes upload in-flight from unknown receipt: %s", status => {
    const report = buildJobDiagnosticReport(job({ officialUploadPending: { sha256: "private", returnedMaterialId: 555 } }, { status }), []);
    expect(report.submission).toMatchObject({ state: status === "submitting" ? "uploading" : "upload-unconfirmed", mayHaveSubmitted: false,
      nextAction: "verify-upload", automaticResubmitAllowed: false });
  });
  it("retains a possibly paid submission with no receipt or only returned ID evidence", () => {
    for (const evidence of [undefined, { taskId: 71 }]) {
      const report = buildJobDiagnosticReport(job({ officialAttempt: { state: "sending", returnedIdEvidence: evidence } }, { status: "needs-human" }), []);
      expect(report.submission).toMatchObject({ state: "submission-unconfirmed", mayHaveSubmitted: true, receiptConfirmed: false, nextAction: "verify-original-receipt" });
      expect(report.submission.officialTaskIds).toEqual(evidence ? [71] : []);
    }
  });
  it("requires an accepted same-target receipt and preserves ordered numeric material bindings", () => {
    const original = job(acceptedParameters(), { status: "running", platformTaskId: "official:71" }), before = structuredClone(original);
    const report = buildJobDiagnosticReport(original, [], at);
    expect(report.submission).toMatchObject({ state: "accepted", receiptConfirmed: true, officialTaskIds: [71], requestDigest: "a".repeat(64) });
    expect(report.snapshot.snapshotRequestMatch).toBe(true);
    expect(report.snapshot.inputs.map(item => item.materialId)).toEqual([501, 502]); expect(original).toEqual(before);
  });
  it.each(["project", "session", "rejected", "second-task", "order"])("does not present a contradictory %s as a clean accepted request", failure => {
    const p = acceptedParameters() as any;
    if (failure === "project") p.officialReceipt.projectId = "other";
    if (failure === "session") p.officialReceipt.contextSessionId = "other";
    if (failure === "rejected") p.officialAttempt.receiptRejected = true;
    if (failure === "second-task") p.officialAttempt.returnedIdEvidence = { taskId: 72 };
    if (failure === "order") p.officialAttempt.body.image.reverse();
    const report = buildJobDiagnosticReport(job(p), []);
    expect(report.submission.state).toBe("inconsistent"); expect(report.submission.mayHaveSubmitted).toBe(true);
    expect(report.submission.automaticResubmitAllowed).toBe(false); expect(report.submission.nextAction).toBe("verify-original-receipt");
  });
  it("never loses original paid evidence on cancellation or restore-login states", () => {
    const report = buildJobDiagnosticReport(job(acceptedParameters(), { status: "cancelled" }), []);
    expect(report.submission).toMatchObject({ state: "accepted", mayHaveSubmitted: true, automaticResubmitAllowed: false });
    expect(buildJobDiagnosticReport(job(acceptedParameters(), { status: "needs-login" }), []).submission.nextAction).toBe("restore-official-connection");
  });
  it("projects authorized asset inputs without exporting portrait or asset strings", () => {
    const p = acceptedParameters() as any;
    p.officialAttempt.body = { video: [{ source_asset_id: "private-asset", cdn_url: "https://media.example/private.mp4" }] };
    p.officialAttempt.historyMaterials = [{ slot: "video", kind: "video", portraitId: "portrait-private", sourceAssetId: "private-asset" }];
    const report = buildJobDiagnosticReport(job(p), []);
    expect(report.snapshot).toMatchObject({ snapshotRequestMatch: true, inputs: [{ slot: "video", position: 0, source: "asset", materialId: null }] });
    expect(JSON.stringify(report)).not.toMatch(/private-asset|portrait-private|https:/);
  });
  it("supports documented integer audio identities without inventing a snapshot conflict", () => {
    const p = acceptedParameters() as any; p.officialAttempt.body = { audio: [301] };
    p.officialAttempt.historyMaterials = [{ slot: "audio", kind: "audio", materialId: 301 }];
    expect(buildJobDiagnosticReport(job(p), []).snapshot.snapshotRequestMatch).toBe(true);
  });
  it("projects only literal known event codes, typed timing values and booleans, never raw data", () => {
    const secrets = ["PRIVATE_PROMPT", "PRIVATE_FILENAME.png", "C:/PRIVATE_FOLDER", "https://secret.example/api?token=SECRET", "PRIVATE_ERROR", "PRIVATE_TOKEN", "PRIVATE_CUSTOM_CODE"];
    const p = { ...acceptedParameters(), token: secrets[5], extra: { key: secrets[5] }, networkEnabled: false, autoPortraitAudit: true, smartBalance: "false" };
    const report = buildJobDiagnosticReport(job(p, { promptSnapshot: secrets[0], outputPath: secrets[2], outputUrl: secrets[3], errorCode: secrets[6], errorMessage: secrets[4],
      references: [{ name: secrets[1], filePath: secrets[2] } as any] }), [event({ phase: "generation-submit", elapsedMs: 1234, outcome: "completed", url: secrets[3], cookie: secrets[5] }),
      event({}, { code: secrets[6], message: secrets[4] })], at);
    const serialized = JSON.stringify(report); for (const secret of secrets) expect(serialized).not.toContain(secret);
    expect(report.events[1].code).toBe("OTHER"); expect(report.task.unrecognizedErrorCode).toBe(true);
    expect(report.snapshot.requestedFlags).toEqual({ networkEnabled: false, autoPortraitAudit: true });
    expect(report.clientTimings).toEqual([{ phase: "generation-submit", elapsedMs: 1234, outcome: "completed", at }]);
  });
  it("discards malformed times and spoofed phase names rather than coercing or throwing", () => {
    const invalid = [{ phase: { toString: "not callable" }, elapsedMs: 1, outcome: "completed" },
      { phase: "generation-submit", elapsedMs: "23", outcome: "completed" }, { phase: "generation-submit", elapsedMs: -1, outcome: "completed" },
      { phase: "generation-submit", elapsedMs: Infinity, outcome: "completed" }, { phase: "generation-submit", elapsedMs: 999999999999, outcome: "completed" },
      { phase: "generation-submit", elapsedMs: 1, outcome: "secret" }, { phase: "toString", elapsedMs: 1, outcome: "completed" }];
    expect(buildJobDiagnosticReport(job(), invalid.map(item => event(item))).clientTimings).toEqual([]);
  });
  it("bounds exported lists and never treats missing typed switches as disabled", () => {
    const p = { officialAttempt: { state: "sending", body: { image: Array.from({ length: 250 }, (_, index) => ({ material_id: index + 1 })) } } };
    const report = buildJobDiagnosticReport(job(p), Array.from({ length: 250 }, () => event({})));
    expect(report.snapshot.inputs).toHaveLength(200); expect(report.snapshot.inputListTruncated).toBe(true);
    expect(report.events).toHaveLength(200); expect(report.omittedEventCount).toBe(50); expect(report.snapshot.requestedFlags).toEqual({});
  });
  it("keeps incomplete authorization receipts unconfirmed and exports no identity scope", () => {
    const context = { context_ref: "private-context", project_id: "private-project", avp_session_id: "private-session" }, actor = "a".repeat(64), sha256 = "b".repeat(64);
    const p = { officialPortraitAttempt: { state: "accepted", context, actor, sha256, kind: "video", materialId: 501 },
      officialPortraitReceipt: { context, actor, sha256, kind: "video", materialId: 501, items: [{ taskId: 73, portraitId: "portrait-private", scope: "seedance" }] } };
    const report = buildJobDiagnosticReport(job(p, { kind: "portrait-review" }), []);
    expect(report.submission).toMatchObject({ state: "authorization-accepted", officialTaskIds: [73], mayHaveSubmitted: true });
    expect(JSON.stringify(report)).not.toMatch(/private-context|private-project|private-session|portrait-private/);
    p.officialPortraitReceipt.actor = "changed";
    expect(buildJobDiagnosticReport(job(p, { kind: "portrait-review" }), []).submission.state).toBe("authorization-unconfirmed");
  });
  it("retains the exact already-uploaded portrait material number and recognized rejection code, not its name or request", () => {
    const report = buildJobDiagnosticReport(job({ officialPortraitAttempt: { state: "sending", materialId: 2161900, kind: "video",
      body: { items: [{ display_name: "PRIVATE_NAME" }] } } }, { kind: "portrait-review", status: "needs-human", errorCode: "OFFICIAL_MCP_REJECTED" }), []);
    expect(report.task).toMatchObject({ errorCode: "OFFICIAL_MCP_REJECTED", unrecognizedErrorCode: false });
    expect(report.snapshot.inputs).toEqual([{ slot: "video", position: 0, source: "material", materialId: 2161900 }]);
    expect(report.submission).toMatchObject({ state: "authorization-unconfirmed", mayHaveSubmitted: true, automaticResubmitAllowed: false });
    expect(JSON.stringify(report)).not.toContain("PRIVATE_NAME");
    const corrupt = buildJobDiagnosticReport(job({ officialAttempt: { body: { image: Array.from({ length: 200 }, () => ({ material_id: 1 })) } },
      officialPortraitAttempt: { materialId: 2161900, kind: "video" } }, { kind: "portrait-review" }), []);
    expect(corrupt.snapshot.inputs).toHaveLength(200); expect(corrupt.snapshot.inputListTruncated).toBe(true);
  });
});

describe("diagnostics core service is read-only", () => {
  let temporary: string | undefined, db: XinyingDatabase | undefined;
  afterEach(() => { db?.close(); if (temporary) { expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(temporary)).toMatch(/^xinying-job-diagnostics-/); fs.rmSync(temporary, { recursive: true, force: true }); } });
  it("uses persisted job/events without queue mutation or submission", () => {
    temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-job-diagnostics-"));
    const paths = createAppPaths(temporary); db = new XinyingDatabase(paths.databasePath); const core = new XinyingService(db, paths);
    const project = core.createProject({ name: "private project", prompt: "private prompt", mode: "text-to-video", modelName: "Seedance 2.5 全能参考", duration: 5,
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=fixture-session" });
    const queued = core.submitGeneration(project.id), before = core.getJob(queued.id), changes = db.db.prepare("SELECT total_changes() AS n").get();
    expect(core.jobDiagnostics(queued.id).submission.state).toBe("not-submitted");
    expect(core.getJob(queued.id)).toEqual(before); expect(db.db.prepare("SELECT total_changes() AS n").get()).toEqual(changes);
    expect(core.listJobs()).toHaveLength(1); expect(() => core.jobDiagnostics("private-invalid-id")).toThrow("本地任务编号无效");
  });
});
