import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { JobWorker } from "../src/main/job-worker";
import { context, model, properties, normalizedOfficialGenerationInput } from "./official-mcp-fixture";
import { hasConfirmedGenerationReceipt } from "../src/cli/director-run";
import { verifiedOfficialResolutionReverification } from "../src/shared/official-resolution-reverification";
import { resolutionReverificationHash } from "./helpers/official-resolution-reverification";

describe("durable official task receipts and no-replay recovery", () => {
  let root: string, db: XinyingDatabase, core: XinyingService;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-create-receipt-"));
    const paths = createAppPaths(root); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
  });
  afterEach(() => {
    db.close(); expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-create-receipt-[a-z0-9]+$/i);
    fs.rmSync(root, { recursive: true, force: true });
  });
  function setup(resolution = "720p") {
    const project = core.createProject({ name: "合成回执核对", prompt: "不改动的原始提示词。", modelName: model.model_name, mode: "text-to-video",
      smartBalance: true, networkEnabled: false, duration: 5, resolution, videoFormat: "mp4",
      platformUrl: `https://blueaivideo.com/avpAgent?projectId=${context.project_id}&sessionId=${context.avp_session_id}` });
    const task = core.updateJob(core.submitGeneration(project.id).id, { status: "submitting" });
    let creates = 0, queries = 0, hook: (() => void) | undefined;
    const create: any = { code: 0, data: { id: null, data: { base_task_id: 81, project_id: context.project_id } } };
    const response: any = { code: 0, data: [{ task_id: 81, event_id: null, status: "SUCCESS", input_params: { aspect: "16:9" },
      artifacts: [{ media_type: "video", state: "ready", url: "https://media.example/original.mp4" }] }] };
    const doc: any = { api_code: "task_detail", operation: "query", request_schema: { type: "object", required: ["project_id", "task_ids"],
      properties: { project_id: { type: "string" }, task_ids: { type: "array", items: { type: "integer" } } } } };
    const callTool = vi.fn(async (name: string, args: any = {}): Promise<any> => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs") return { data: args.api_code === "task_detail" ? doc : { api_code: args.api_code,
        operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { type: "object",
          properties: args.api_code === "model_list" ? { select_tag_list: {} } : properties } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        create.data.data.task_data ??= { input_params: normalizedOfficialGenerationInput(args.body) };
        creates++; expect(core.getJob(task.id).parameters.officialAttempt.state).toBe("sending"); return create;
      }
      if (name === "blue_exec_api" && args.api_code === "task_detail") {
        queries++; expect(args.context_ref).toBe(context.context_ref); expect(args.body).toEqual({ project_id: context.project_id, task_ids: [81] });
        hook?.(); return response;
      }
      throw Error(`Unexpected synthetic call: ${name}/${args.api_code}`);
    });
    let clientId = "synthetic-client";
    const runtime = { available: vi.fn(async () => true), install: vi.fn(), upload: vi.fn() };
    const oauth = { store: { available: () => true, read: () => ({ clientId }) }, connecting: false };
    const make = () => new OfficialMcpService(core, oauth as any, runtime as any, { callTool, reset: vi.fn() });
    const unknown = (edit: (attempt: any) => void = () => undefined) => {
      const body = { prompt: task.promptSnapshot, aspect: "16:9" }, attempt: any = { state: "sending", projectId: context.project_id, sessionId: context.avp_session_id,
        contextRef: context.context_ref, body, actor: crypto.createHash("sha256").update(clientId).digest("hex"), sentAt: new Date().toISOString(),
        requestDigest: crypto.createHash("sha256").update(JSON.stringify({ project: context.project_id, session: context.avp_session_id, body })).digest("hex"),
        returnedIdEvidence: { taskId: 81 } };
      edit(attempt);
      return core.recordJobExecutionState(task.id, { executionEngine: "official-mcp", officialAttempt: attempt }, {
        status: "needs-human", platformTaskId: `official-pending:${task.id}`, errorCode: "OFFICIAL_SUBMISSION_UNKNOWN", errorMessage: "old parser", requiresHumanReason: "old parser" });
    };
    return { task, project, runtime, oauth, callTool, create, response, doc, make, unknown,
      counts: () => ({ creates, queries }), client: (value: string) => { clientId = value; }, hook: (value: () => void) => { hook = value; } };
  }
  function resolutionRejected(h: ReturnType<typeof setup>, edit: (attempt: any) => void = () => undefined) {
    const job = h.unknown(attempt => {
      Object.assign(attempt, { apiCode: "t2v_session_task_create", modelVariant: model.model_variant, receiptRejected: true,
        inputMismatches: [{ field: "resolution", label: "分辨率", expected: "4K", returned: "4k" }], returnedIds: { taskId: 81 },
        requiredReadback: { auto_portrait_audit: true, output_format: "mp4", tools: [] } });
      Object.assign(attempt.body, { project_id: context.project_id, avp_session_id: context.avp_session_id,
        model_variant: model.model_variant, resolution: "4K", duration: 5, generateAudio: true, is_draft: false,
        image: [{ material_id: 501 }, { material_id: 502 }], video: [], audio: [301], auto_portrait_audit: true, output_format: "mp4", tools: [] });
      attempt.requestDigest = resolutionReverificationHash(JSON.stringify({ project: context.project_id, session: context.avp_session_id, body: attempt.body }));
      edit(attempt);
    });
    const body = job.parameters.officialAttempt.body;
    Object.assign(h.response.data[0], { project_id: context.project_id,
      input_params: { ...structuredClone(body), ...normalizedOfficialGenerationInput(body), resolution: "4k" } });
    return job;
  }
  it("accepts a null-event live-shape response with no history/detail calls, and survives SQLite reopen", async () => {
    const h = setup(), before = core.getProject(h.project.id);
    const result = await h.make().submitIfSupported(h.task); expect(result?.status).toBe("running");
    expect(result).not.toHaveProperty("generationUrl"); expect(h.counts()).toEqual({ creates: 1, queries: 0 });
    core.updateJob(h.task.id, { status: "running", platformTaskId: "official:81", platformExecutionId: "81" });
    const saved = core.getJob(h.task.id);
    expect(saved.parameters.officialReceipt).toEqual({ taskId: 81, projectId: context.project_id, contextSessionId: context.avp_session_id,
      conversationScope: "pro-local", targetVerification: "create-response" });
    expect(hasConfirmedGenerationReceipt(saved)).toBe(true);
    const paths = core.paths, calls = h.callTool.mock.calls.length; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    expect((await h.make().submitIfSupported(core.getJob(h.task.id)))?.status).toBe("running");
    expect(h.callTool).toHaveBeenCalledTimes(calls); expect(core.getJob(h.task.id)).toEqual(saved); expect(core.getProject(h.project.id)).toEqual(before);
  });
  it("keeps returned website location optional and distinct from the execution context", async () => {
    const h = setup(); h.create.data.data.avp_session_id = "server-session";
    expect((await h.make().submitIfSupported(h.task))?.status).toBe("running");
    expect(core.getJob(h.task.id).parameters.officialReceipt).toMatchObject({ contextSessionId: context.avp_session_id, sessionId: "server-session" });
  });
  it("accepts a legacy 4k request echoed as 4K once, preserves its frozen body and tracks its result", async () => {
    const h = setup("4k"), original = h.callTool.getMockImplementation()!;
    let sent: any;
    h.callTool.mockImplementation(async (name: string, args: any = {}) => {
      const result = await original(name, args);
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        sent = structuredClone(args.body); result.data.data.task_data.input_params.resolution = "4K";
      }
      return result;
    });
    const official = h.make();
    expect((await official.submitIfSupported(h.task))?.status).toBe("running");
    const saved = core.getJob(h.task.id);
    expect(sent.resolution).toBe("4k"); expect(saved.parameters.officialAttempt.body).toEqual(sent);
    expect(saved.parameters.officialAttempt.receiptRejected).toBeUndefined();
    h.response.data[0].input_params = { ...normalizedOfficialGenerationInput(sent), resolution: "4K" };
    expect((await official.inspect(saved)).status).toBe("completed");
    expect(core.getJob(saved.id).parameters.officialAttempt.body).toEqual(sent);
    expect(h.counts()).toEqual({ creates: 1, queries: 1 }); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("persists a new-position response only as unconfirmed diagnostics, never as an accepted or recoverable receipt", async () => {
    const h = setup(), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name: string, args: any = {}) => {
      const response = await original(name, args);
      return name === "blue_exec_api" && args.api_code === "t2v_session_task_create"
        ? { code: 0, data: { task_id: 81, private_token: "PRIVATE_TOKEN", prompt: "PRIVATE_PROMPT" }, message: "PRIVATE_MESSAGE" } : response;
    });
    await expect(h.make().submitIfSupported(h.task)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN", message: expect.stringContaining("data.task_id") });
    const saved = core.updateJob(h.task.id, { status: "needs-human" }), attempt = saved.parameters.officialAttempt;
    expect(attempt.responseInspection).toMatchObject({ confirmed: false, category: "alternate-task-number" });
    expect(attempt.responseInspection.identifierObservations[1]).toEqual({ path: "data.task_id", valueType: "number", positiveInteger: 81 });
    expect(attempt.returnedIdEvidence).toBeUndefined(); expect(attempt.returnedIds).toBeUndefined();
    expect(saved.parameters.officialReceipt).toBeUndefined(); expect(hasConfirmedGenerationReceipt(saved)).toBe(false);
    expect(JSON.stringify(attempt.responseInspection)).not.toMatch(/PRIVATE_TOKEN|PRIVATE_PROMPT|PRIVATE_MESSAGE/);
    const calls = h.callTool.mock.calls.length;
    await expect(h.make().recoverKnownReceipt(saved.id)).resolves.toBeNull();
    await expect(h.make().submitIfSupported(saved)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    expect(h.callTool).toHaveBeenCalledTimes(calls); expect(h.counts()).toEqual({ creates: 1, queries: 0 }); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("rejects explicit project contradiction durably and cannot recover it as success", async () => {
    const h = setup(); h.create.data.data.project_id = "different";
    await expect(h.make().submitIfSupported(h.task)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    const saved = core.updateJob(h.task.id, { status: "needs-human" }); expect(saved.parameters.officialAttempt.receiptRejected).toBe(true);
    const calls = h.callTool.mock.calls.length;
    await expect(h.make().recoverKnownReceipt(saved.id)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    expect(h.callTool).toHaveBeenCalledTimes(calls); expect(h.counts().creates).toBe(1);
  });
  it("recovers an old null-event receipt by exact task read and immediately syncs its original via the shared worker", async () => {
    const h = setup(), original = h.unknown(), before = core.getProject(h.project.id);
    const web = { inspectGenerationReceipts: vi.fn(), submitGeneration: vi.fn() };
    const worker = new JobWorker(core, h.make());
    await worker.refreshGenerationReceipts([original.id]); worker.stop();
    const recovered = core.getJob(original.id);
    expect(recovered).toMatchObject({ status: "completed", platformTaskId: "official:81", platformExecutionId: "81", errorCode: null, requiresHumanReason: null });
    expect(recovered.parameters.officialReceipt).toMatchObject({ taskId: 81, conversationScope: "pro-local", targetVerification: "task-detail" });
    expect(recovered.promptSnapshot).toBe(original.promptSnapshot); expect(recovered.references).toEqual(original.references);
    expect(core.getProject(h.project.id)).toEqual(before); expect(h.counts()).toEqual({ creates: 0, queries: 2 });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(web.inspectGenerationReceipts).not.toHaveBeenCalled(); expect(web.submitGeneration).not.toHaveBeenCalled();
    expect(hasConfirmedGenerationReceipt(recovered)).toBe(true);
  });
  it.each([
    { name: "missing task ID", edit: (a: any) => { delete a.returnedIdEvidence; }, calls: false },
    { name: "conflicting IDs", edit: (a: any) => { a.returnedIdEvidence.eventId = 1; a.returnedIdEvidence.legacyAvpEventId = 2; }, calls: false },
    { name: "invalid event", edit: (a: any) => { a.returnedIdEvidence.invalidEventIds = true; }, calls: false },
    { name: "rejected create", edit: (a: any) => { a.returnedIdEvidence.rejected = true; }, calls: false },
    { name: "changed request", edit: (a: any) => { a.body.prompt = "changed"; }, calls: false },
    { name: "missing context", edit: (a: any) => { delete a.contextRef; }, calls: false },
    { name: "other project", edit: (a: any) => { a.projectId = "other"; }, calls: false },
  ])("never searches or generates to resolve $name", async ({ edit }) => {
    const h = setup(); h.unknown(edit);
    await h.make().recoverKnownReceipt(h.task.id).catch(error => expect(error.code).toBe("OFFICIAL_SUBMISSION_UNKNOWN"));
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.counts()).toEqual({ creates: 0, queries: 0 });
  });
  it.each(["wrong-task", "wrong-project", "wrong-aspect", "duplicate", "docs", "identity", "late-change"])("leaves %s unresolved without paid replay", async change => {
    const h = setup(); h.unknown();
    if (change === "wrong-task") h.response.data[0].task_id = 82;
    if (change === "wrong-project") h.response.data[0].project_id = "different";
    if (change === "wrong-aspect") h.response.data[0].input_params.aspect = "9:16";
    if (change === "duplicate") h.response.data.push(structuredClone(h.response.data[0]));
    if (change === "docs") h.doc.operation = "create";
    if (change === "identity") h.client("different");
    if (change === "late-change") h.hook(() => core.updateJob(h.task.id, { status: "cancelled" }));
    await expect(h.make().recoverKnownReceipt(h.task.id)).rejects.toBeDefined();
    expect(core.getJob(h.task.id).parameters.officialReceipt).toBeUndefined(); expect(h.counts().creates).toBe(0);
  });
  it("does not count a returned official task twice in separate local entries", async () => {
    const h = setup(); h.unknown();
    core.updateJob(core.submitGeneration(h.project.id).id, { platformTaskId: "official:81", status: "running" });
    await expect(h.make().recoverKnownReceipt(h.task.id)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    expect(h.callTool).not.toHaveBeenCalled();
  });
  it("diagnoses a rejected original task by exact ID, without accepting, erasing evidence or repeating generation", async () => {
    const h = setup(), original = h.unknown(a => { a.receiptRejected = true; });
    h.response.data[0].input_params = { aspect: null };
    const project = core.getProject(h.project.id), before = JSON.stringify(original.parameters.officialAttempt);
    const worker = new JobWorker(core, h.make());
    await worker.refreshGenerationReceipts([original.id]); worker.stop();
    const inspected = core.getJob(original.id);
    expect(inspected.parameters.officialReceiptInspection).toMatchObject({ taskId: 81, status: "SUCCESS", receiptStillRejected: true,
      mismatches: [{ field: "aspect", label: "画面比例", expected: "16:9", returned: "null（未提供值）" }] });
    expect(inspected.status).toBe(original.status); expect(inspected.platformTaskId).toBe(original.platformTaskId);
    expect(inspected.errorMessage).toBe(original.errorMessage); expect(inspected.parameters.officialReceipt).toBeUndefined();
    expect(JSON.stringify(inspected.parameters.officialAttempt)).toBe(before);
    expect(inspected.outputUrl).toBeNull(); expect(core.listResults(h.project.id)).toEqual([]);
    expect(h.counts()).toEqual({ creates: 0, queries: 1 }); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(core.getProject(h.project.id)).toEqual(project);
    await expect(h.make().recoverKnownReceipt(original.id)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    expect(h.counts().queries).toBe(1);
  });
  it("a later matching query remains diagnostic and cannot undo the rejected CREATE", async () => {
    const h = setup(); const job = h.unknown(a => { a.receiptRejected = true; });
    await h.make().inspectRejectedReceipt(job.id);
    expect(core.getJob(job.id).parameters.officialReceiptInspection.mismatches).toEqual([]);
    expect(hasConfirmedGenerationReceipt(core.getJob(job.id))).toBe(false);
    expect(core.getJob(job.id).parameters.officialAttempt.receiptRejected).toBe(true);
    expect(h.counts()).toEqual({ creates: 0, queries: 1 });
  });
  it.each(["wrong-task", "wrong-project", "identity", "changed-request", "late-change", "invalid-doc"])("does not use %s in rejected-task diagnostics", async change => {
    const h = setup(); h.unknown(a => { a.receiptRejected = true; if (change === "changed-request") a.body.prompt = "changed"; });
    if (change === "wrong-task") h.response.data[0].task_id = 82;
    if (change === "wrong-project") h.response.data[0].project_id = "different";
    if (change === "identity") h.client("different");
    if (change === "late-change") h.hook(() => core.updateJob(h.task.id, { status: "cancelled" }));
    if (change === "invalid-doc") h.doc.operation = "create";
    await expect(h.make().inspectRejectedReceipt(h.task.id)).rejects.toBeDefined();
    expect(core.getJob(h.task.id).parameters.officialReceiptInspection).toBeUndefined();
    expect(core.getJob(h.task.id).parameters.officialReceipt).toBeUndefined(); expect(h.counts().creates).toBe(0);
    expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("independently re-verifies complete original task detail while retaining every historical rejection checkpoint", async () => {
    const h = setup(), original = resolutionRejected(h), official = h.make();
    const oldInspection = { taskId: 81, status: "SUCCESS", checkedAt: "2026-12-25T00:00:00.000Z", receiptStillRejected: true,
      mismatches: original.parameters.officialAttempt.inputMismatches, optionMismatch: false, materialMismatch: false };
    core.recordJobExecutionState(original.id, { officialReceiptInspection: oldInspection });
    const before = core.getJob(original.id), project = core.getProject(h.project.id);
    const restored = (await official.inspectRejectedReceipt(original.id))!;
    expect(restored).toMatchObject({ status: "running", platformTaskId: "official:81", platformExecutionId: "81", errorCode: null });
    expect(verifiedOfficialResolutionReverification(restored, resolutionReverificationHash)).not.toBeNull();
    expect(restored.parameters.officialAttempt).toMatchObject({ ...before.parameters.officialAttempt, state: "accepted" });
    expect(restored.parameters.officialAttempt.receiptRejected).toBe(true);
    expect(restored.parameters.officialAttempt.inputMismatches).toEqual(before.parameters.officialAttempt.inputMismatches);
    expect(restored.parameters.officialReceiptInspection).toEqual(oldInspection);
    expect(restored.promptSnapshot).toBe(before.promptSnapshot); expect(restored.references).toEqual(before.references);
    expect(restored.parameters.officialReceipt).toMatchObject({ taskId: 81, targetVerification: "task-detail",
      resolutionReverification: { version: 1, sentResolution: "4K", returnedResolution: "4k" } });
    expect(hasConfirmedGenerationReceipt(restored)).toBe(true); expect(core.getProject(h.project.id)).toEqual(project);
    const calls = h.callTool.mock.calls.length;
    expect((await official.submitIfSupported(restored)).status).toBe("running"); expect(h.callTool).toHaveBeenCalledTimes(calls);
    expect((await official.inspect(restored)).status).toBe("completed");
    expect(h.counts()).toEqual({ creates: 0, queries: 2 }); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.runtime.install).not.toHaveBeenCalled();
    expect(core.listJobEvents(original.id).filter(event => event.code === "OFFICIAL_RESOLUTION_RECEIPT_REVERIFIED")).toHaveLength(1);
  });
  it("the explicit shared-worker refresh can independently verify and synchronize without replay", async () => {
    const h = setup(), original = resolutionRejected(h), worker = new JobWorker(core, h.make());
    await worker.refreshGenerationReceipts([original.id]); worker.stop();
    const restored = core.getJob(original.id);
    expect(restored.status).toBe("completed"); expect(restored.parameters.officialAttempt.receiptRejected).toBe(true);
    expect(restored.parameters.officialAttempt.body).toEqual(original.parameters.officialAttempt.body);
    expect(h.counts()).toEqual({ creates: 0, queries: 2 }); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["missing-project", "missing-model", "missing-resolution", "missing-prompt", "missing-image", "missing-audio", "missing-duration",
    "real-resolution", "wrong-prompt", "wrong-image", "wrong-ordered", "missing-option", "wrong-option-summary", "root-project", "row-project", "input-project",
    "root-model", "row-model", "input-model", "root-variant", "row-variant", "input-variant", "root-session", "row-session", "input-session",
    "wrong-task", "duplicate-detail", "bad-state"])("keeps %s fresh evidence diagnostic instead of independently accepting it", async change => {
    const h = setup(), original = resolutionRejected(h), row = h.response.data[0], input = row.input_params;
    if (change === "missing-project") delete row.project_id;
    if (change.startsWith("missing-") && change !== "missing-project" && change !== "missing-option") delete input[change.slice("missing-".length) === "model" ? "model_variant" : change.slice("missing-".length)];
    if (change === "real-resolution") input.resolution = "1080p";
    if (change === "wrong-prompt") input.prompt = "different";
    if (change === "wrong-image") input.image.reverse();
    if (change === "wrong-ordered") input.image_items_ordered.reverse();
    if (change === "missing-option") delete input.auto_portrait_audit;
    if (change === "wrong-option-summary") row.auto_portrait_audit = { enabled: false };
    const layer = change.startsWith("root-") ? h.response : change.startsWith("row-") ? row : change.startsWith("input-") ? input : null;
    if (layer) layer[change.endsWith("project") ? "project_id" : change.endsWith("session") ? "avp_session_id" : change.endsWith("variant") ? "model_variant" : "model"] = "different";
    if (change === "wrong-task") row.task_id = 82;
    if (change === "duplicate-detail") h.response.data.push(structuredClone(row));
    if (change === "bad-state") row.status = "unknown-state";
    await h.make().inspectRejectedReceipt(original.id).catch(error => expect(error.code).toBe("OFFICIAL_SUBMISSION_UNKNOWN"));
    const saved = core.getJob(original.id);
    expect(saved.parameters.officialReceipt).toBeUndefined(); expect(saved.parameters.officialAttempt).toEqual(original.parameters.officialAttempt);
    expect(saved.status).toBe(original.status); expect(saved.platformTaskId).toBe(original.platformTaskId);
    expect(hasConfirmedGenerationReceipt(saved)).toBe(false); expect(h.counts()).toEqual({ creates: 0, queries: 1 });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.runtime.install).not.toHaveBeenCalled();
  });
  it.each(["missing-mismatch", "multiple-mismatches", "summary-body-disagreement", "true-resolution-change", "wrong-protocol", "wrong-error", "rejected-envelope",
    "identity", "changed-body", "changed-digest", "missing-returned-ids", "conflicting-ids", "pending-upload", "duplicate-owner"])("does not promote ineligible %s history", async change => {
    const h = setup();
    const original = resolutionRejected(h, a => {
      if (change === "missing-mismatch") delete a.inputMismatches;
      if (change === "multiple-mismatches") a.inputMismatches.push({ field: "prompt", label: "提示词", expected: "文本（1 字符）", returned: "文本（2 字符）" });
      if (change === "summary-body-disagreement") a.inputMismatches[0].expected = "4k";
      if (change === "true-resolution-change") a.inputMismatches[0].returned = "1080p";
      if (change === "wrong-protocol") { a.apiCode = "generation_submit"; a.returnedIdEvidence.apiCode = "generation_submit"; }
      if (change === "rejected-envelope") a.returnedIdEvidence.rejected = true;
      if (change === "changed-body") a.body.prompt = "modified after dispatch";
      if (change === "changed-digest") a.requestDigest = "0".repeat(64);
      if (change === "missing-returned-ids") delete a.returnedIds;
      if (change === "conflicting-ids") a.returnedIds.taskId = 82;
    });
    if (change === "wrong-error") core.updateJob(original.id, { errorCode: "OFFICIAL_OPTION_READBACK_MISMATCH" });
    if (change === "identity") h.client("different");
    if (change === "pending-upload") core.recordJobExecutionState(original.id, { officialUploadPending: { sha256: "a".repeat(64) } });
    if (change === "duplicate-owner") core.updateJob(core.submitGeneration(h.project.id).id, { platformTaskId: "official:81", status: "running" });
    const before = core.getJob(original.id);
    await h.make().inspectRejectedReceipt(original.id).catch(() => undefined);
    const saved = core.getJob(original.id);
    expect(saved.parameters.officialReceipt).toBeUndefined(); expect(saved.parameters.officialAttempt).toEqual(before.parameters.officialAttempt);
    expect(saved.status).toBe(before.status); expect(saved.errorCode).toBe(before.errorCode); expect(saved.platformTaskId).toBe(before.platformTaskId);
    expect(h.counts().creates).toBe(0); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["cancel", "connection", "body", "target", "prompt", "references", "pending-upload", "engine", "error"])("rejects a late %s change before committing an independent proof", async change => {
    const h = setup(), original = resolutionRejected(h);
    h.hook(() => {
      if (change === "cancel") core.updateJob(original.id, { status: "cancelled" });
      if (change === "connection") h.client("different");
      if (change === "body") {
        const a = structuredClone(core.getJob(original.id).parameters.officialAttempt); a.body.prompt = "late mutation";
        core.recordJobExecutionState(original.id, { officialAttempt: a });
      }
      if (change === "target") db.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify({ ...core.getJob(original.id).parameters,
        platformUrl: "https://blueaivideo.com/avpAgent?projectId=other&sessionId=remote-session" }), original.id);
      if (change === "prompt") db.db.prepare("UPDATE jobs SET prompt_snapshot=? WHERE id=?").run("late prompt", original.id);
      if (change === "references") db.db.prepare("UPDATE jobs SET references_json=? WHERE id=?").run(JSON.stringify([{ id: "late-reference" }]), original.id);
      if (change === "pending-upload") core.recordJobExecutionState(original.id, { officialUploadPending: { sha256: "a".repeat(64) } });
      if (change === "engine") core.recordJobExecutionState(original.id, { executionEngine: "web" });
      if (change === "error") core.updateJob(original.id, { errorCode: "OFFICIAL_OPTION_READBACK_MISMATCH" });
    });
    await expect(h.make().inspectRejectedReceipt(original.id)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    expect(core.getJob(original.id).parameters.officialReceipt).toBeUndefined();
    expect(core.getJob(original.id).parameters.officialAttempt.receiptRejected).toBe(true);
    expect(h.counts()).toEqual({ creates: 0, queries: 1 }); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["body", "proof", "actor", "ids", "options", "pending-upload", "references"])("blocks both result reads and submit reuse after accepted proof %s tampering", async change => {
    const h = setup(), original = resolutionRejected(h), official = h.make();
    await official.inspectRejectedReceipt(original.id);
    const accepted = core.getJob(original.id), attempt = structuredClone(accepted.parameters.officialAttempt), receipt = structuredClone(accepted.parameters.officialReceipt);
    if (change === "body") attempt.body.prompt = "different";
    if (change === "proof") receipt.resolutionReverification.bindingDigest = "0".repeat(64);
    if (change === "actor") attempt.actor = "0".repeat(64);
    if (change === "ids") attempt.returnedIds.taskId = 82;
    if (change === "options") attempt.requiredReadback.tools = [{ type: "web_search" }];
    core.recordJobExecutionState(accepted.id, { officialAttempt: attempt, officialReceipt: receipt,
      ...(change === "pending-upload" ? { officialUploadPending: { sha256: "a".repeat(64) } } : {}) });
    if (change === "references") db.db.prepare("UPDATE jobs SET references_json=? WHERE id=?").run(JSON.stringify([{ id: "late-reference" }]), original.id);
    const calls = h.callTool.mock.calls.length, changed = core.getJob(accepted.id);
    expect(hasConfirmedGenerationReceipt(changed)).toBe(false);
    await expect(official.inspect(changed)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    await expect(official.submitIfSupported(changed)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    expect(h.callTool).toHaveBeenCalledTimes(calls); expect(h.counts()).toEqual({ creates: 0, queries: 1 }); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
});
