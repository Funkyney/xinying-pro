import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "./fixtures/official-generation-protocol-20261223.json";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import { context } from "./official-mcp-fixture";

describe("active generation service follows a frozen exact-model protocol (all responses synthetic)", () => {
  let temporary: string, database: XinyingDatabase, core: XinyingService, official: OfficialMcpService;
  let callTool: ReturnType<typeof vi.fn>, runtime: any, createMode: string, taskState: string, createBody: any;
  let activeResponseProject: string, failActiveDoc: boolean;
  const creates = () => callTool.mock.calls.filter(([tool, args]) => tool === "blue_exec_api" && ["generation_submit", "t2v_session_task_create"].includes(args.api_code));
  beforeEach(() => {
    replaceDynamicModelProfiles(null, []);
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-active-generation-service-"));
    const paths = createAppPaths(temporary); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    database.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), "synthetic");
    createMode = "success"; taskState = "SUCCESS"; createBody = undefined; activeResponseProject = context.project_id; failActiveDoc = false;
    runtime = { available: vi.fn(async () => true), upload: vi.fn(), install: vi.fn() };
    callTool = vi.fn(async (tool: string, args: any = {}) => {
      if (tool === "get_current_context") return { active_context: context };
      if (tool === "blue_query_api_docs") {
        if (args.api_code === "t2v_session_task_create") return { data: fixture.legacySubmit };
        if (args.api_code === "generation_submit") {
          if (failActiveDoc) throw Error("Synthetic offline active document");
          return { data: fixture.generationSubmit };
        }
        if (args.api_code === "task_status_query") return { data: fixture.taskStatusQuery };
        if (args.api_code === "model_list") return { data: { api_code: "model_list", operation: "query", request_schema: { type: "object", properties: { select_tag_list: { type: "array" } } } } };
        if (args.api_code === "model_catalog_list") return { data: { api_code: "model_catalog_list", operation: "query", request_schema: { type: "object", properties: { category: {}, detail: {}, id: {}, project_id: {} }, additionalProperties: false } } };
      }
      if (tool === "blue_exec_api" && args.api_code === "model_list") return { data: { models: structuredClone(fixture.legacyModels) } };
      if (tool === "blue_exec_api" && args.api_code === "model_catalog_list") {
        const items = fixture.catalogItems.filter(item => !args.body.id || args.body.id === item.id);
        return { code: 0, data: { total: items.length, items: structuredClone(items) } };
      }
      if (tool === "blue_exec_api" && args.api_code === "generation_submit") {
        createBody = structuredClone(args.body);
        if (createMode === "unknown") return { code: 0, data: { unexpected: true } };
        return { code: 0, status: "success", data: { task_id: 9001, event_id: 42, project_id: activeResponseProject, model: args.body.model,
          ...(createMode === "unit-case" ? { input_params: { resolution: args.body.resolution.toLowerCase() } } : {}) } };
      }
      if (tool === "blue_exec_api" && args.api_code === "task_status_query") return { code: 0, data: [{ task_id: 9001, event_id: 42,
        project_id: activeResponseProject, status: taskState, input_params: { ...structuredClone(createBody),
          ...(createMode === "unit-case" ? { resolution: createBody.resolution.toLowerCase() } : {}) }, artifacts: [
          { state: "ready", media_type: "image", url: "https://cdn.example/synthetic-original-a.png", width: 8192, height: 1024 },
          { state: "ready", media_type: "image", url: "https://cdn.example/synthetic-original-b.png", width: 8192, height: 1024 },
        ] }] };
      throw Error(`Unexpected synthetic operation: ${tool}/${args.api_code}`);
    });
    official = new OfficialMcpService(core, { store: { available: () => true, read: () => ({ clientId: "synthetic-active-account" }) }, connecting: false } as any,
      runtime, { callTool, reset: vi.fn() });
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No actual network or paid generation"); }));
  });
  afterEach(() => {
    replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); vi.restoreAllMocks(); database.close();
    const target = path.resolve(temporary);
    if (path.dirname(target) !== os.tmpdir() || !path.basename(target).startsWith("xinying-active-generation-service-")) throw Error("Unsafe synthetic cleanup target");
    fs.rmSync(target, { recursive: true, force: true });
  });
  async function task(name = "Seedream 5.5", aspect = "16:9", resolution = "2K") {
    const catalog = await official.refreshGenerationModels();
    expect(catalog.items.every(item => item.status === "compatible")).toBe(true);
    const project = core.createProject({ name: "Synthetic active API", mode: "image-generation", modelName: name,
      prompt: "Synthetic geometric blue circle", resolution, aspectRatio: aspect, imageBackground: "default", networkEnabled: false,
      platformUrl: `https://blueaivideo.com/avpAgent?projectId=${context.project_id}&sessionId=${context.avp_session_id}` });
    return core.updateJob(core.submitGeneration(project.id).id, { status: "submitting" });
  }
  it("discovers exact active access, submits once and queries only the accepted new task, preserving every original image", async () => {
    const job = await task("Nanobanana 3 稳定版", "8:1", "8K");
    expect(await official.submitIfSupported(job)).toMatchObject({ status: "running", platformTaskId: "official:9001" });
    const accepted = core.getJob(job.id);
    expect(accepted.parameters.officialAttempt).toMatchObject({ apiCode: "generation_submit", body: { model: "gemini-nano-banana-3:txt2img", aspect: "8:1", resolution: "8K" } });
    expect(accepted.parameters.officialAttempt.body).not.toHaveProperty("model_variant");
    expect(accepted.parameters.officialReceipt).toMatchObject({ apiCode: "generation_submit", taskId: 9001, eventId: 42, projectId: context.project_id });
    expect(core.jobDiagnostics(job.id).activeResponseInspection).toMatchObject({ confirmed: false, apiCode: "generation_submit", target: { project: "match", model: "match" } });
    const result = await official.inspect(accepted);
    expect(result).toMatchObject({ status: "completed", outputUrl: "https://cdn.example/synthetic-original-a.png" });
    expect(core.getJob(job.id).parameters.officialOutputs).toHaveLength(2);
    expect(creates()).toHaveLength(1); expect(creates()[0][1].api_code).toBe("generation_submit");
    expect(callTool.mock.calls.some(([tool, args]) => tool === "blue_exec_api" && args.api_code === "task_detail")).toBe(false);
    expect(runtime.upload).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it("tracks a case-normalized active receipt through result inspection with one synthetic dispatch", async () => {
    createMode = "unit-case";
    const job = await task("Nanobanana 3 稳定版", "8:1", "8K");
    expect(await official.submitIfSupported(job)).toMatchObject({ status: "running", platformTaskId: "official:9001" });
    const accepted = core.getJob(job.id), frozen = structuredClone(accepted.parameters.officialAttempt.body);
    expect(frozen.resolution).toBe("8K");
    expect(await official.inspect(accepted)).toMatchObject({ status: "completed" });
    expect(core.getJob(job.id).parameters.officialAttempt.body).toEqual(frozen);
    expect(creates()).toHaveLength(1); expect(runtime.upload).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["unknown", "foreign-project"])("keeps %s active acceptance unconfirmed and never retries through legacy", async mode => {
    const job = await task();
    if (mode === "unknown") createMode = "unknown"; else activeResponseProject = "other-project";
    await expect(official.submitIfSupported(job)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    const stored = core.getJob(job.id); expect(stored.parameters.officialAttempt.apiCode).toBe("generation_submit");
    expect(stored.parameters.officialReceipt).toBeUndefined(); expect(stored.parameters.officialAttempt.responseInspection).toBeUndefined();
    expect(core.jobDiagnostics(job.id).activeResponseInspection?.confirmed).toBe(false);
    await expect(official.submitIfSupported(stored)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    expect(creates()).toHaveLength(1); expect(runtime.upload).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
  it("does not treat a legacy COMPLETED alias as active completion even when artifacts are present", async () => {
    const job = await task(); await official.submitIfSupported(job); taskState = "COMPLETED";
    expect(await official.inspect(core.getJob(job.id))).toMatchObject({ status: "running" });
    expect(core.getJob(job.id).parameters.officialOutputs).toBeUndefined(); expect(creates()).toHaveLength(1);
  });
  it("rejects mutated frozen protocol before a result query or another paid dispatch", async () => {
    const job = await task(); await official.submitIfSupported(job);
    const accepted = core.getJob(job.id), count = callTool.mock.calls.length;
    database.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify({ ...accepted.parameters,
      officialAttempt: { ...accepted.parameters.officialAttempt, modelVariant: "foreign:txt2img" } }), job.id);
    await expect(official.inspect(core.getJob(job.id))).rejects.toMatchObject({ code: "OFFICIAL_TASK_MISMATCH" });
    expect(callTool.mock.calls).toHaveLength(count); expect(creates()).toHaveLength(1);
  });
  it("retains the exact unknown legacy request instead of recognizing a later active-shaped task id", async () => {
    const job = await task();
    core.recordJobExecutionState(job.id, { officialAttempt: { state: "sending", body: { model_variant: "old:txt2img" },
      responseInspection: { task_id: 9001 } } }, { status: "needs-human", platformTaskId: `official-pending:${job.id}` });
    const before = core.getJob(job.id); expect(await official.recoverKnownReceipt(job.id)).toBeNull();
    await expect(official.submitIfSupported(before)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    expect(core.getJob(job.id)).toEqual(before); expect(creates()).toHaveLength(0);
  });
});
