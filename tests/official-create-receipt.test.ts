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
  function setup() {
    const project = core.createProject({ name: "合成回执核对", prompt: "不改动的原始提示词。", modelName: model.model_name, mode: "text-to-video",
      smartBalance: true, networkEnabled: false, duration: 5, resolution: "720p", videoFormat: "mp4",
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
});
