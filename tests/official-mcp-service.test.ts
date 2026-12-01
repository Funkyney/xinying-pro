import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AppError } from "../src/core/errors";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { toolData } from "../src/main/official-mcp/transport";
import { AiStore } from "../src/main/ai/store";
import { AiGenerationTargetService } from "../src/main/ai/generation-target";
import { JobWorker } from "../src/main/job-worker";
import type { PlaywrightXinyingAdapter } from "../src/main/playwright-adapter";
import { context, model, portrait, properties } from "./official-mcp-fixture";
import { invalidOfficialTargets, legacyOfficialTarget } from "./official-target-fixture";
import { materialAudioInfo, materialDetailDoc, materialDetailResult, mappedAudioMaterial } from "./official-material-fixture";

describe("official execution service and queue", () => {
  let temp: string, db: XinyingDatabase, service: XinyingService;
  beforeEach(() => { temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-official-test-")); const paths = createAppPaths(temp); db = new XinyingDatabase(paths.databasePath); service = new XinyingService(db, paths); });
  afterEach(() => { vi.restoreAllMocks(); db.close(); const target = path.resolve(temp); if (path.dirname(target) !== os.tmpdir() || !path.basename(target).startsWith("xinying-official-test-")) throw Error("Unexpected fixture cleanup target"); fs.rmSync(target, { recursive: true, force: true }); });
  const project = () => service.createProject({ name: "官方连接验收", prompt: "静止镜头。", modelName: model.model_name, mode: "text-to-video", smartBalance: true, networkEnabled: false, platformWorkspaceId: "team", platformProjectId: "catalog-project", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session", duration: 5, resolution: "720p", videoFormat: "mp4" });
  function harness(options: { createError?: boolean; uploadError?: boolean; missingAudit?: boolean; guard?: () => void } = {}) {
    let creates = 0;
    const runtime = { available: vi.fn(async () => true), install: vi.fn(async () => undefined), upload: vi.fn(async (_filePath: string, _lease: Record<string, any>) => { if (options.uploadError) throw new AppError("OFFICIAL_UPLOAD_UNKNOWN", "上传回执丢失"); return 42; }) };
    const oauth = { store: { available: () => true, read: () => ({ clientId: "fixture-client" }) }, connecting: false, connect: vi.fn(async () => undefined), disconnect: vi.fn(), accessToken: vi.fn(async () => "fixture") };
    const callTool = vi.fn(async (name: string, args: Record<string, any> = {}) => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs" && args.api_code === "material_detail") return { data: materialDetailDoc() };
      if (name === "blue_exec_api" && args.api_code === "material_detail") return materialDetailResult(args.body.material_id);
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { properties: args.api_code === "model_list" ? { select_tag_list: {} } : args.api_code === "t2v_session_task_create" ? properties : args.api_code === "task_detail" ? { task_ids: {}, project_id: {} } : {} } } };
      if (name === "create_runtime_lease") return { runtime_endpoint: "https://www.blueaivideo.com/runtime", runtime_lease: "fixture-lease-not-real" };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
      if (name === "blue_exec_api" && args.api_code === "task_detail") return { data: [{ task_id: args.body.task_ids[0], event_id: args.body.task_ids[0] - 100, status: "SUCCESS", artifacts: [{ state: "ready", media_type: "video", url: "https://media.example/original.mp4" }] }] };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        creates++; if (options.createError) throw new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "响应中断");
        return { data: { id: 100 + creates, data: { base_task_id: 200 + creates, project_id: context.project_id, avp_session_id: context.avp_session_id } } };
      }
      throw new Error(`Unexpected tool ${name}`);
    });
    const official = new OfficialMcpService(service, oauth as any, runtime, { callTool, reset: vi.fn() }, options.guard);
    return { official, runtime, callTool, oauth, creates: () => creates };
  }
  const submitting = (id: string) => service.updateJob(id, { status: "submitting" });
  it.each(["cancelled", "network-failure"])("retains the previous binding when OAuth is %s before replacing credentials", async reason => {
    const p = project(), h = harness(), beforeProject = service.getProject(p.id);
    const key = "official_mcp_context_v1";
    service.database.db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)").run(key, JSON.stringify(context), "before-reconnect");
    const before = service.database.db.prepare("SELECT * FROM settings WHERE key = ?").get(key);
    h.oauth.connect.mockRejectedValue(new AppError(reason === "cancelled" ? "OFFICIAL_OAUTH_CANCELLED" : "OFFICIAL_OAUTH_NETWORK_ERROR", reason));
    await expect(h.official.connect()).rejects.toMatchObject({ code: reason === "cancelled" ? "OFFICIAL_OAUTH_CANCELLED" : "OFFICIAL_OAUTH_NETWORK_ERROR" });
    expect(service.database.db.prepare("SELECT * FROM settings WHERE key = ?").get(key)).toEqual(before);
    expect(await h.official.status()).toMatchObject({ busy: false, remoteProjectId: context.project_id, sessionId: context.avp_session_id });
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(service.getProject(p.id)).toEqual(beforeProject); expect(service.listJobs()).toHaveLength(0);
  });
  it("does not discard the old binding while OAuth is pending, but never sends it with newly saved credentials", async () => {
    const h = harness(), key = "official_mcp_context_v1";
    service.database.db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)").run(key, JSON.stringify(context), "before-reconnect");
    let finish!: () => void;
    h.oauth.connect.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    h.callTool.mockResolvedValue({ active_context: null } as any);
    const reconnect = h.official.connect();
    expect(JSON.parse((service.database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(key) as any).value_json)).toEqual(context);
    expect((await h.official.status()).busy).toBe(true); expect(h.callTool).not.toHaveBeenCalled();
    finish();
    expect(await reconnect).toMatchObject({ connected: true, busy: false, remoteProjectId: "", sessionId: "" });
    expect(h.callTool.mock.calls).toEqual([["get_current_context", {}]]);
    expect(JSON.parse((service.database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(key) as any).value_json)).toBeNull();
    await expect(h.official.test()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_LOST", message: expect.stringContaining("无需重复授权") });
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context", "get_current_context"]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(service.listJobs()).toHaveLength(0);
  });
  it("does not reactivate a previous identity's context when the fresh post-OAuth read fails", async () => {
    const h = harness(), key = "official_mcp_context_v1";
    service.database.db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)").run(key, JSON.stringify(context), "before-reconnect");
    h.callTool.mockRejectedValue(new AppError("OFFICIAL_MCP_NETWORK_ERROR", "fixture read failed"));
    await expect(h.official.connect()).rejects.toMatchObject({ code: "OFFICIAL_MCP_NETWORK_ERROR" });
    expect(await h.official.status()).toMatchObject({ connected: true, busy: false, remoteProjectId: "", sessionId: "" });
    expect(h.callTool.mock.calls).toEqual([["get_current_context", {}]]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(service.listJobs()).toHaveLength(0);
  });
  it("does not resurrect a binding after an explicit disconnect cancels the pending reconnect", async () => {
    const h = harness(), key = "official_mcp_context_v1";
    service.database.db.prepare("INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)").run(key, JSON.stringify(context), "before-reconnect");
    let fail!: (cause: Error) => void;
    h.oauth.connect.mockReturnValue(new Promise<void>((_resolve, reject) => { fail = reject; }));
    const reconnect = h.official.connect().then(() => null, error => error);
    h.oauth.connecting = true;
    h.oauth.disconnect.mockImplementation(() => { h.oauth.connecting = false; });
    await h.official.disconnect(); fail(new AppError("OFFICIAL_OAUTH_CANCELLED", "fixture cancellation"));
    expect(await reconnect).toMatchObject({ code: "OFFICIAL_OAUTH_CANCELLED" });
    expect(JSON.parse((service.database.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(key) as any).value_json)).toBeNull();
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("explicitly refreshes only context and generation docs, without upload, model query or submission", async () => {
    const p = project(), h = harness();
    const before = service.getProject(p.id);
    const first = await h.official.test();
    expect(first.contractInspection).toMatchObject({ projectId: context.project_id, sessionId: context.avp_session_id, declaredFields: ["is_draft"] });
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context", "blue_query_api_docs"]);
    expect(h.callTool.mock.calls[1][1]).toEqual({ api_code: "t2v_session_task_create", context_ref: context.context_ref });
    // Public status is local, and returned arrays do not mutate the saved observation.
    first.contractInspection!.declaredFields.push("web_search");
    expect((await h.official.status()).contractInspection!.declaredFields).toEqual(["is_draft"]);
    expect(first.contractInspection?.requestProjection).toMatchObject({ status: "resolved", declaredFields: ["is_draft"] });
    if (first.contractInspection?.requestProjection?.status === "resolved") first.contractInspection.requestProjection.declaredFields.push("web_search");
    expect((await h.official.status()).contractInspection!.requestProjection).toEqual({ status: "resolved", declaredFields: ["is_draft"] });
    expect(first.contractInspection?.declarationSurvey).toEqual({ status: "inspected", fields: [{ field: "is_draft", locations: ["root"] }] });
    if (first.contractInspection?.declarationSurvey?.status === "inspected") first.contractInspection.declarationSurvey.fields[0].locations.push("nested");
    expect((await h.official.status()).contractInspection!.declarationSurvey).toEqual({ status: "inspected", fields: [{ field: "is_draft", locations: ["root"] }] });
    h.callTool.mockClear(); await h.official.test();
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context", "blue_query_api_docs"]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.runtime.install).not.toHaveBeenCalled();
    expect(h.creates()).toBe(0); expect(service.listJobs()).toHaveLength(0); expect(service.getProject(p.id)).toEqual(before);
  });
  it("clears a previously successful observation when the next explicit inspection fails", async () => {
    const h = harness(); await h.official.test();
    h.callTool.mockImplementationOnce(async () => { throw new AppError("OFFICIAL_MCP_AUTH", "fixture authorization expired"); });
    await expect(h.official.test()).rejects.toMatchObject({ code: "OFFICIAL_MCP_AUTH" });
    expect((await h.official.status()).contractInspection).toBeUndefined();
    expect((await h.official.status()).busy).toBe(false); expect(h.creates()).toBe(0);
  });
  it("optionally refreshes the same-target saved model catalog, without creating a job, upload or lease", async () => {
    const p = project(), h = harness(), before = service.getProject(p.id);
    const first = await h.official.test(p.id);
    expect(first.contractInspection?.model).toMatchObject({ localProjectId: p.id, modelName: p.modelName, modelVariant: model.model_variant,
      features: expect.arrayContaining([{ field: "web_search", supported: true, defaultValue: false }]) });
    expect(h.callTool.mock.calls).toEqual([
      ["get_current_context", {}],
      ["blue_query_api_docs", { api_code: "t2v_session_task_create", context_ref: context.context_ref }],
      ["blue_query_api_docs", { api_code: "model_list", context_ref: context.context_ref }],
      ["blue_exec_api", { api_code: "model_list", body: { select_tag_list: ["文生视频"] }, context_ref: context.context_ref }],
    ]);
    first.contractInspection!.model!.features[0].supported = false;
    expect((await h.official.status()).contractInspection!.model!.features[0].supported).toBe(true);
    h.callTool.mockClear(); await h.official.test(p.id);
    expect(h.callTool.mock.calls).toHaveLength(4); // Explicit refresh, not the submit cache.
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.runtime.install).not.toHaveBeenCalled();
    expect(h.creates()).toBe(0); expect(service.listJobs()).toHaveLength(0); expect(service.getProject(p.id)).toEqual(before);
  });
  it.each([
    "https://blueaivideo.com/avpAgent?projectId=other&sessionId=remote-session",
    "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=other",
    "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session&sessionId=remote-session",
    "https://blueaivideo.com:1234/avpAgent?projectId=remote-project&sessionId=remote-session",
    "https://not-official.example/?projectId=remote-project&sessionId=remote-session",
    ...invalidOfficialTargets.map(item => item.url),
  ])("does not query or switch a model workspace for a different/ambiguous target %s", async platformUrl => {
    const p = project(), h = harness();
    // Isolated legacy/corrupt row fixture. The public setter correctly rejects
    // non-official URLs; diagnostic defense must still handle old DB values.
    service.database.db.prepare("UPDATE projects SET platform_url = ? WHERE id = ?").run(platformUrl, p.id);
    const before = service.getProject(p.id), result = await h.official.test(p.id);
    expect(result.contractInspection?.model).toMatchObject({ features: [], modelVariant: null, unavailableReason: expect.stringContaining("不一致") });
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context", "blue_query_api_docs"]);
    expect(service.getProject(p.id)).toEqual(before); expect(service.listJobs()).toHaveLength(0);
  });
  it("clears the report on a model-catalog permission failure without switching or falling back identities", async () => {
    const p = project(), h = harness(); await h.official.test(p.id);
    const call = h.callTool.getMockImplementation()!; h.callTool.mockClear();
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "blue_exec_api") throw new AppError("OFFICIAL_MCP_AUTH", "fixture denied model catalog");
      return call(name, args);
    });
    await expect(h.official.test(p.id)).rejects.toMatchObject({ code: "OFFICIAL_MCP_AUTH" });
    expect((await h.official.status()).contractInspection).toBeUndefined();
    expect(h.callTool.mock.calls).toHaveLength(4); expect(h.creates()).toBe(0);
  });
  it("refuses a delayed model observation when the selected model changed during the request", async () => {
    const p = project(), h = harness(), call = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "blue_exec_api" && args?.api_code === "model_list") service.updateProject(p.id, { mode: "reference-to-video" });
      return call(name, args);
    });
    await expect(h.official.test(p.id)).rejects.toMatchObject({ code: "OFFICIAL_INSPECTION_CHANGED" });
    expect((await h.official.status()).contractInspection).toBeUndefined();
    expect(service.getProject(p.id).mode).toBe("reference-to-video"); expect(h.creates()).toBe(0);
  });
  it("invalidates only the model portion when saved controls change after inspection, without remote status requests", async () => {
    const p = project(), h = harness(); await h.official.test(p.id); h.callTool.mockClear();
    service.updateProject(p.id, { mode: "reference-to-video" });
    const status = await h.official.status();
    expect(status.contractInspection?.declaredFields).toEqual(["is_draft"]);
    expect(status.contractInspection?.model).toBeUndefined(); expect(h.callTool).not.toHaveBeenCalled();
  });
  it.each(["", " ", 42, {}, "x".repeat(129)])("rejects invalid optional local project id before a remote call %s", async value => {
    const h = harness(); await expect(h.official.test(value as any)).rejects.toMatchObject({ code: "OFFICIAL_PROJECT_REQUIRED" });
    expect(h.callTool).not.toHaveBeenCalled();
  });
  it("does not change mode or create a context when there is no applicable bound capability session", async () => {
    const h = harness(), call = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => name === "get_current_context" ? { active_context: { ...context, mode: "skill" } } as any : call(name, args));
    await expect(h.official.test()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MODE" });
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
    expect((await h.official.status()).contractInspection).toBeUndefined();
    expect((await h.official.status()).busy).toBe(false);
  });
  it("expires contract observations without turning a status read into another remote request", async () => {
    const h = harness(); await h.official.test(); h.callTool.mockClear();
    const now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + 10 * 60_000 + 1);
    expect((await h.official.status()).contractInspection).toBeUndefined();
    expect(h.callTool).not.toHaveBeenCalled();
  });
  it("does not expose a previous observation after saved authorization is removed", async () => {
    const h = harness(); await h.official.test(); h.callTool.mockClear();
    const read = vi.spyOn(h.oauth.store, "read").mockReturnValue(undefined as any);
    expect(await h.official.status()).toMatchObject({ connected: false });
    expect((await h.official.status()).contractInspection).toBeUndefined();
    await expect(h.official.test()).rejects.toMatchObject({ code: "OFFICIAL_AUTH_REQUIRED" });
    read.mockRestore();
    expect((await h.official.status()).contractInspection).toBeUndefined();
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
  });
  it("does not retain a declaration when the refreshed context fails the original session check", async () => {
    const h = harness(); await h.official.test(); h.callTool.mockClear();
    h.callTool.mockImplementationOnce(async () => ({ active_context: { ...context, avp_session_id: "other-session" } }));
    await expect(h.official.test()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect((await h.official.status()).contractInspection).toBeUndefined();
    expect((await h.official.status()).busy).toBe(false);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
    expect(h.creates()).toBe(0);
  });
  const audioSchema = () => ({ type: "object", required: ["model_variant", "prompt", "audio"], additionalProperties: false,
    properties: { ...properties, audio: { type: "array", minItems: 1, maxItems: 10, items: { type: "object", required: ["material_id", "cdn_url", "source_info"], properties: {
      material_id: { type: "integer", minimum: 1 }, cdn_url: { type: "string" }, source_info: { type: "object" },
    }, additionalProperties: false } } } });
  function audioTask(names = ["fixture.wav"], settings: { smartBalance?: boolean; networkEnabled?: boolean } = {}) {
    const p = project(); service.updateProject(p.id, { mode: "reference-to-video", ...settings });
    for (const name of names) { const file = path.join(temp, name); fs.writeFileSync(file, `fixture ${name}`); service.addReferences(p.id, [file]); }
    return submitting(service.submitGeneration(p.id).id);
  }
  function serveCreateContract(h: ReturnType<typeof harness>, schema: () => Record<string, any>) {
    const original = h.callTool.getMockImplementation()!, reads = { count: 0 };
    h.callTool.mockImplementation(async (name, args = {}) => {
      if (name === "blue_query_api_docs" && args.api_code === "t2v_session_task_create") {
        reads.count++; return { data: { api_code: args.api_code, operation: "create", request_schema: structuredClone(schema()) } } as any;
      }
      return original(name, args);
    });
    return reads;
  }
  function serveModelContract(h: ReturnType<typeof harness>, value: Record<string, any>) {
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => name === "blue_exec_api" && args.api_code === "model_list"
      ? { data: { models: [structuredClone(value)] } } as any : original(name, args));
  }
  it("uses the explicit text-to-video variant from a mixed official catalog without upload, model rewrite or webpage fallback", async () => {
    const p = project(), task = submitting(service.submitGeneration(p.id).id), h = harness(), original = h.callTool.getMockImplementation()!, before = service.getProject(p.id);
    const textModel = structuredClone(model);
    textModel.model_variant = "doubao-seedance-2-5-260628:text2video";
    textModel.function_list[0].inner_task_type = "text2video";
    const foreign = { ...structuredClone(textModel), model_name: `${model.model_name}(海外版)`, model_variant: "overseas-seedance:text2video" };
    h.callTool.mockImplementation(async (name, args = {}) => name === "blue_exec_api" && args.api_code === "model_list"
      ? { data: { models: [foreign, structuredClone(model), textModel] } } as any : original(name, args));
    expect(await h.official.submitIfSupported(task)).toMatchObject({ status: "running" });
    const creates = h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create");
    expect(creates).toHaveLength(1); expect(creates[0][1].body).toMatchObject({ model_variant: textModel.model_variant, prompt: task.promptSnapshot, text: task.promptSnapshot });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    expect(service.getProject(p.id)).toEqual(before); expect(service.getJob(task.id).parameters.executionEngine).toBe("official-mcp");
  });
  it("uses the documented history text field when omitted by an open official schema, without a model rewrite", async () => {
    const p = project(), task = submitting(service.submitGeneration(p.id).id), h = harness(), before = service.getProject(p.id);
    const fields = { ...properties }; delete fields.text;
    serveCreateContract(h, () => ({ type: "object", properties: fields }));
    expect(await h.official.submitIfSupported(task)).toMatchObject({ status: "running" });
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent.prompt).toBe(task.promptSnapshot); expect(sent.text).toBe(task.promptSnapshot);
    expect(service.getProject(p.id)).toEqual(before);
    expect(service.listJobEvents(task.id).filter(event => event.code === "OFFICIAL_DOCUMENTED_HISTORY_FIELD")).toHaveLength(1);
    expect(service.getJob(task.id).parameters).not.toHaveProperty("officialSupplementalFields");
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(1);
  });
  it("does not let the history supplement override a closed schema before upload or paid intent", async () => {
    const task = audioTask(), h = harness(), contract = audioSchema(); delete contract.properties.text;
    serveCreateContract(h, () => contract);
    expect(await h.official.submitIfSupported(task)).toBeNull();
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
  });
  it("preserves the confirmed upload when refreshed schema rejects documented text, then resumes without reupload", async () => {
    const task = audioTask(), h = harness(), before = service.getProject(task.projectId!);
    let closed = false;
    const contract = audioSchema(); delete contract.properties.text; delete contract.additionalProperties;
    const reads = serveCreateContract(h, () => ({ ...contract, ...(closed ? { additionalProperties: false } : {}) }));
    h.runtime.upload.mockImplementation(async () => { closed = true; return 42; });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_REQUEST_CONTRACT_CHANGED" });
    expect(reads.count).toBe(2); expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
    expect(service.getJob(task.id).parameters).toMatchObject({ executionEngine: "official-mcp", officialUploadPending: null });
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
    expect(service.getJob(task.id).platformTaskId).toBeNull();
    expect(db.db.prepare("SELECT value_json FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual([{ value_json: "42" }]);
    expect(service.getProject(task.projectId!)).toEqual(before);
    const paths = createAppPaths(temp); db.close(); db = new XinyingDatabase(paths.databasePath); service = new XinyingService(db, paths);
    const resumed = harness(); serveCreateContract(resumed, () => contract);
    expect(await resumed.official.submitIfSupported(service.getJob(task.id))).toMatchObject({ status: "running" });
    expect(resumed.runtime.upload).not.toHaveBeenCalled(); expect(resumed.creates()).toBe(1);
    expect(resumed.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    const sent = resumed.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent.prompt).toBe(task.promptSnapshot); expect(sent.text).toBe(task.promptSnapshot);
    expect(sent.audio).toEqual([mappedAudioMaterial(42)]);
    expect(service.getProject(task.projectId!)).toEqual(before);
  });
  it.each([false, { const: "not the approved prompt" }])("preserves explicit text restrictions before upload or paid intent %j", async text => {
    const task = audioTask(), h = harness(), contract = audioSchema(); contract.properties.text = text;
    serveCreateContract(h, () => contract);
    expect(await h.official.submitIfSupported(task)).toBeNull();
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
  });
  it.each(["autoPortraitAudit", "networkEnabled"])("never uses documented text to bypass enabled %s", async setting => {
    const task = setting === "autoPortraitAudit" ? pictureTask() : audioTask(["network.wav"], { networkEnabled: true });
    const h = harness(), fields = { ...properties }; delete fields.text;
    const before = service.getProject(task.projectId!);
    serveCreateContract(h, () => ({ type: "object", properties: fields }));
    expect(await h.official.submitIfSupported(task)).toBeNull();
    expect(service.getJob(task.id).parameters[setting]).toBe(true);
    expect(service.getProject(task.projectId!)).toEqual(before);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
    expect(service.listJobEvents(task.id).some(event => event.code === "OFFICIAL_DOCUMENTED_HISTORY_FIELD")).toBe(false);
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
  });
  function pictureTask(settings: Record<string, any> = {}) {
    const p = project(); service.updateProject(p.id, { mode: "reference-to-video", autoPortraitAudit: true, ...settings });
    const file = path.join(temp, "review-fixture.png"); fs.writeFileSync(file, "synthetic image bytes, never uploaded");
    service.addReferences(p.id, [file]);
    return submitting(service.submitGeneration(p.id).id);
  }
  it("resolves complete audio metadata using the confirmed upload ID before paid intent", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    expect(await h.official.submitIfSupported(task)).toMatchObject({ status: "running" });
    const queries = h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "material_detail");
    expect(queries).toEqual([["blue_exec_api", { api_code: "material_detail", body: { material_id: 42 }, context_ref: context.context_ref }]]);
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent.audio).toEqual([mappedAudioMaterial(42)]);
    expect(sent.audio[0].source_info).toEqual(materialAudioInfo());
    expect(service.getJob(task.id).parameters.officialAttempt).toMatchObject({ body: sent, state: "accepted" });
  });
  it("reuses confirmed uploads after SQLite reopen without requiring an installed upload runtime", async () => {
    const first = audioTask(), initial = harness(); serveCreateContract(initial, audioSchema);
    expect(await initial.official.submitIfSupported(first)).toMatchObject({ status: "running" });
    service.updateJob(first.id, { status: "running" });
    const paths = createAppPaths(temp); db.close(); db = new XinyingDatabase(paths.databasePath); service = new XinyingService(db, paths);
    const next = submitting(service.submitGeneration(first.projectId!).id), h = harness(), before = service.getProject(first.projectId!);
    h.runtime.available.mockResolvedValue(false); serveCreateContract(h, audioSchema);
    expect(await h.official.submitIfSupported(next)).toMatchObject({ status: "running" });
    expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent.audio).toEqual([mappedAudioMaterial(42)]); expect(sent.prompt).toBe(next.promptSnapshot); expect(sent.text).toBe(next.promptSnapshot);
    expect(h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "material_detail")).toHaveLength(1);
    expect(service.getProject(first.projectId!)).toEqual(before); expect(h.creates()).toBe(1);
  });
  it("requires the runtime before touching a mixed cached/new batch, preserving the confirmed cache", async () => {
    const first = audioTask(), initial = harness(); serveCreateContract(initial, audioSchema);
    await initial.official.submitIfSupported(first); service.updateJob(first.id, { status: "running" });
    const cache = db.db.prepare("SELECT * FROM settings WHERE key LIKE 'official_upload:%'").all();
    const second = path.join(temp, "not-yet-uploaded.wav"); fs.writeFileSync(second, "new synthetic audio"); service.addReferences(first.projectId!, [second]);
    const next = submitting(service.submitGeneration(first.projectId!).id), h = harness(); serveCreateContract(h, audioSchema);
    h.runtime.available.mockResolvedValue(false);
    expect(await h.official.submitIfSupported(next)).toBeNull();
    expect(h.runtime.available).toHaveBeenCalledOnce(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(h.callTool.mock.calls.some(([name, args]) => name === "create_runtime_lease" || name === "blue_exec_api" && args.api_code === "material_detail")).toBe(false);
    expect(db.db.prepare("SELECT * FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual(cache);
    expect(service.getJob(next.id).parameters.officialAttempt).toBeUndefined();
  });
  it.each(["actor", "project"])("does not treat another %s's upload cache as a runtime-free hit", async scope => {
    const first = audioTask(), initial = harness(); serveCreateContract(initial, audioSchema);
    await initial.official.submitIfSupported(first); service.updateJob(first.id, { status: "running" });
    const h = harness(); serveCreateContract(h, audioSchema);
    if (scope === "actor") h.oauth.store.read = () => ({ clientId: "other-fixture-client" });
    else db.db.prepare("UPDATE settings SET key = replace(key, ':remote-project:', ':other-fixture-project:') WHERE key LIKE 'official_upload:%'").run();
    const cache = db.db.prepare("SELECT * FROM settings WHERE key LIKE 'official_upload:%'").all();
    const next = submitting(service.submitGeneration(first.projectId!).id); h.runtime.available.mockResolvedValue(false);
    expect(await h.official.submitIfSupported(next)).toBeNull();
    expect(h.runtime.available).toHaveBeenCalledOnce(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(h.callTool.mock.calls.some(([name, args]) => name === "create_runtime_lease" || name === "blue_exec_api" && args.api_code === "material_detail")).toBe(false);
    expect(db.db.prepare("SELECT * FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual(cache);
  });
  it.each(['"42"', 'null', '{', '0', '1.5', 'true', '{}'])("never ignores a corrupt cached upload %s just because the runtime is unavailable", async stored => {
    const first = audioTask(), initial = harness(); serveCreateContract(initial, audioSchema);
    await initial.official.submitIfSupported(first); service.updateJob(first.id, { status: "running" });
    db.db.prepare("UPDATE settings SET value_json = ? WHERE key LIKE 'official_upload:%'").run(stored);
    const next = submitting(service.submitGeneration(first.projectId!).id), h = harness(); serveCreateContract(h, audioSchema);
    h.runtime.available.mockResolvedValue(false);
    await expect(h.official.submitIfSupported(next)).rejects.toMatchObject({ code: "OFFICIAL_UPLOAD_CACHE_INVALID" });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(service.getJob(next.id).parameters.executionEngine).not.toBe("web");
    expect(service.getJob(next.id).parameters.officialAttempt).toBeUndefined();
  });
  it("stops the shared worker on corrupt cache without upload, webpage fallback, AI advice or paid replay", async () => {
    const first = audioTask(), initial = harness(); serveCreateContract(initial, audioSchema);
    await initial.official.submitIfSupported(first); service.updateJob(first.id, { status: "running" });
    db.db.prepare("UPDATE settings SET value_json = 'null' WHERE key LIKE 'official_upload:%'").run();
    const next = service.submitGeneration(first.projectId!), h = harness(); serveCreateContract(h, audioSchema);
    h.runtime.available.mockResolvedValue(false);
    const web = { submitGeneration: vi.fn() }, advisor = { advise: vi.fn() };
    const worker = new JobWorker(service, web as any, undefined, undefined, advisor, h.official);
    await (worker as any).processQueue(); await (worker as any).processQueue();
    expect(service.getJob(next.id)).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_UPLOAD_CACHE_INVALID", retryCount: 0, recoveryState: "manual" });
    expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(web.submitGeneration).not.toHaveBeenCalled(); expect(advisor.advise).not.toHaveBeenCalled();
    expect(service.getJob(next.id).parameters.officialAttempt).toBeUndefined();
    expect(db.db.prepare("SELECT value_json FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual([{ value_json: "null" }]);
  });
  it("retains a verified upload across a detail-query failure and SQLite reopen, without reupload or lease", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      if (name === "blue_exec_api" && args.api_code === "material_detail") throw new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "private upstream value");
      return original(name, args);
    });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_MATERIAL_DETAIL_UNAVAILABLE", message: expect.not.stringContaining("private upstream") });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
    expect(db.db.prepare("SELECT value_json FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual([{ value_json: "42" }]);
    expect(service.getJob(task.id).parameters.officialUploadPending).toBeNull();
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
    const paths = createAppPaths(temp); db.close(); db = new XinyingDatabase(paths.databasePath); service = new XinyingService(db, paths);
    const resumed = harness(); serveCreateContract(resumed, audioSchema);
    expect(await resumed.official.submitIfSupported(service.getJob(task.id))).toMatchObject({ status: "running" });
    expect(resumed.runtime.upload).not.toHaveBeenCalled();
    expect(resumed.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    expect(resumed.creates()).toBe(1);
  });
  it("does not use a detail response for another material or record a paid attempt", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => name === "blue_exec_api" && args.api_code === "material_detail"
      ? materialDetailResult(99) : original(name, args));
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_MATERIAL_DETAIL_INVALID" });
    expect(h.creates()).toBe(0); expect(h.runtime.upload).toHaveBeenCalledOnce();
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
    expect(db.db.prepare("SELECT value_json FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual([{ value_json: "42" }]);
  });
  it("checks the detail contract before any lease or upload instead of building history with only an ID", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      if (name === "blue_query_api_docs" && args.api_code === "material_detail") {
        const doc: any = materialDetailDoc(); delete doc.response_schema.properties.data.properties.cdn_url;
        return { data: doc };
      }
      return original(name, args);
    });
    expect(await h.official.submitIfSupported(task)).toBeNull();
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
  });
  it("rechecks snapshot integrity after the metadata read, before another upload or generation", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      if (name === "blue_exec_api" && args.api_code === "material_detail") fs.writeFileSync(task.references[0].filePath, Buffer.alloc(task.references[0].fileSize, 120));
      return original(name, args);
    });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
    expect(h.creates()).toBe(0); expect(h.runtime.upload).toHaveBeenCalledOnce();
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
  });
  it("refreshes playback URLs for a new take while reusing the original upload ID", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    await h.official.submitIfSupported(task); service.updateJob(task.id, { status: "running" });
    const next = submitting(service.submitGeneration(task.projectId!).id), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      if (name === "blue_exec_api" && args.api_code === "material_detail") {
        const result = materialDetailResult(args.body.material_id); result.data.cdn_url = "https://media.example/renewed.wav?expires=later";
        return result;
      }
      return original(name, args);
    });
    await h.official.submitIfSupported(next);
    const sent = h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create").map(([, args]) => args.body);
    expect(sent[0].audio).toEqual([mappedAudioMaterial(42)]);
    expect(sent[1].audio).toEqual([{ ...mappedAudioMaterial(42), cdn_url: "https://media.example/renewed.wav?expires=later" }]);
    expect(h.runtime.upload).toHaveBeenCalledOnce();
    expect(h.callTool.mock.calls.filter(([name]) => name === "create_runtime_lease")).toHaveLength(1);
    expect(h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "material_detail")).toHaveLength(2);
  });
  it("reads metadata only once per identical uploaded material, preserving both ordered slots", async () => {
    const task = audioTask(["one.wav", "two.wav"]), h = harness(); serveCreateContract(h, audioSchema);
    // Isolated duplicate-content fixture: real file bytes and frozen SHA match.
    const first = task.references[0], second = task.references[1];
    fs.copyFileSync(first.filePath, second.filePath);
    db.db.prepare("UPDATE jobs SET references_json = ? WHERE id = ?").run(JSON.stringify([first, { ...second, sha256: first.sha256, fileSize: first.fileSize }]), task.id);
    const duplicate = service.getJob(task.id);
    await h.official.submitIfSupported(duplicate);
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent.audio).toEqual([mappedAudioMaterial(42), mappedAudioMaterial(42)]);
    expect(h.runtime.upload).toHaveBeenCalledOnce();
    expect(h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "material_detail")).toHaveLength(1);
  });
  it("stops a cancellation during metadata resolution before another upload or paid dispatch", async () => {
    const task = audioTask(["one.wav", "two.wav"]), h = harness(); serveCreateContract(h, audioSchema);
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      if (name === "blue_exec_api" && args.api_code === "material_detail") service.updateJob(task.id, { status: "cancelled" });
      return original(name, args);
    });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_JOB_CANCELLED" });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
  });
  it("does not let the worker retry a failed detail lookup through an AI advisor or webpage", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      if (name === "blue_exec_api" && args.api_code === "material_detail") throw Error("fixture metadata offline");
      return original(name, args);
    });
    const web = { submitGeneration: vi.fn() }, advisor = { advise: vi.fn() };
    const worker = new JobWorker(service, web as any, undefined, undefined, advisor, h.official);
    service.updateJob(task.id, { status: "queued" }); await (worker as any).processQueue(); await (worker as any).processQueue();
    expect(service.getJob(task.id)).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_MATERIAL_DETAIL_UNAVAILABLE", retryCount: 0, recoveryState: "manual" });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
    expect(advisor.advise).not.toHaveBeenCalled(); expect(web.submitGeneration).not.toHaveBeenCalled();
  });
  it("does not turn a portrait ID or thumbnail filename into a full official source asset", async () => {
    const initial = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    const selected = portrait("selected");
    db.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?").run(JSON.stringify({ ...initial.parameters, platformPortraits: [selected], portraitIds: [selected.id],
      materialOrder: [`portrait:${selected.id}`, `reference:${initial.references[0].id}`] }), initial.id);
    const task = service.getJob(initial.id);
    expect(await h.official.submitIfSupported(task)).toBeNull();
    expect(service.getJob(task.id).parameters.executionRouteReason).toContain("角色素材");
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
  });
  function failModelMetadata(h: ReturnType<typeof harness>) {
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      if (args.api_code === "model_list") throw new AppError("OFFICIAL_MCP_NETWORK_ERROR", "unrelated model metadata unavailable");
      return original(name, args);
    });
  }
  it.each([false, true])("declines an unexpressible enabled image audit before model metadata (model offline: %s)", async offline => {
    const task = pictureTask(), beforeProject = service.getProject(task.projectId!), h = harness();
    if (offline) failModelMetadata(h);
    expect(await h.official.submitIfSupported(task)).toBeNull();
    const saved = service.getJob(task.id);
    expect(saved.parameters).toEqual({ ...task.parameters, executionEngine: "web", executionRouteReason: expect.stringContaining("图片自动审核") });
    expect(saved.promptSnapshot).toBe(task.promptSnapshot); expect(saved.references).toEqual(task.references);
    expect(saved.platformTaskId).toBeNull(); expect(service.getProject(task.projectId!)).toEqual(beforeProject);
    expect(h.callTool.mock.calls).toEqual([["get_current_context", {}], ["blue_query_api_docs", { api_code: "t2v_session_task_create", context_ref: context.context_ref }]]);
    expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(await h.official.status()).toMatchObject({ busy: false, remoteProjectId: context.project_id, sessionId: context.avp_session_id });
  });
  it.each(["locked-video", "image"])("preserves the %s no-fallback rule on early audit rejection", async route => {
    const initial = pictureTask(route === "image" ? { mode: "image-generation", modelName: "GPT Image 2 稳定版", resolution: "2K", smartBalance: false } : {});
    const task = route === "locked-video" ? service.recordJobExecutionState(initial.id, { executionEngine: "official-mcp" }) : initial;
    const beforeProject = service.getProject(task.projectId!), h = harness(); failModelMetadata(h);
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: route === "image" ? "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE" : "OFFICIAL_ROUTE_UNAVAILABLE", message: expect.stringContaining("审核") });
    expect(service.getJob(task.id)).toEqual(task); expect(service.getProject(task.projectId!)).toEqual(beforeProject);
    expect(h.callTool.mock.calls.map(([name, args]) => [name, args.api_code])).toEqual([["get_current_context", undefined], ["blue_query_api_docs", "t2v_session_task_create"]]);
    expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
  });
  it("rejects an unparseable create contract before unrelated model metadata", async () => {
    const task = audioTask(), beforeProject = service.getProject(task.projectId!), h = harness();
    serveCreateContract(h, () => ({ properties: { ...properties, aspect: { $ref: "https://invalid.example/schema.json" } } }));
    failModelMetadata(h);
    expect(await h.official.submitIfSupported(task)).toBeNull();
    expect(service.getJob(task.id).parameters.executionRouteReason).toContain("无法安全解析");
    expect(h.callTool.mock.calls.map(([name, args]) => [name, args.api_code])).toEqual([["get_current_context", undefined], ["blue_query_api_docs", "t2v_session_task_create"]]);
    expect(service.getProject(task.projectId!)).toEqual(beforeProject); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
  });
  it.each(["audit field exists", "audit off", "no reference images"])("still checks the model contract when %s", async scenario => {
    const task = scenario === "no reference images" ? audioTask() : pictureTask({ autoPortraitAudit: scenario !== "audit off" });
    const h = harness();
    if (scenario === "audit field exists") serveCreateContract(h, () => ({ properties: { ...properties, auto_portrait_audit: { type: "boolean" } } }));
    failModelMetadata(h);
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_MCP_NETWORK_ERROR" });
    expect(h.callTool.mock.calls.map(([name, args]) => [name, args.api_code])).toEqual([["get_current_context", undefined], ["blue_query_api_docs", "t2v_session_task_create"], ["blue_query_api_docs", "model_list"]]);
    expect(service.getJob(task.id)).toEqual(task); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
  });
  it.each(invalidOfficialTargets)("stops a legacy $name before reads, lease, upload, fallback or paid intent", async ({ url }) => {
    const original = audioTask(), beforeProject = service.getProject(original.projectId!), h = harness();
    legacyOfficialTarget(service, original.id, url);
    const task = service.updateJob(original.id, { status: "queued" });
    serveCreateContract(h, audioSchema);
    const web = { submitGeneration: vi.fn() }, advisor = { advise: vi.fn() };
    const worker = new JobWorker(service, web as any, undefined, undefined, advisor, h.official);
    await (worker as any).processQueue(); await (worker as any).processQueue();
    const stopped = service.getJob(task.id);
    expect(stopped).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_TARGET_INVALID", retryCount: 0, nextRetryAt: null });
    expect(stopped.parameters).toEqual(task.parameters); expect(stopped.references).toEqual(task.references);
    expect(stopped.promptSnapshot).toBe(task.promptSnapshot); expect(stopped.platformTaskId).toBeNull();
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(web.submitGeneration).not.toHaveBeenCalled(); expect(advisor.advise).not.toHaveBeenCalled();
    expect(service.getProject(original.projectId!)).toEqual(beforeProject);
  });
  it.each(["web", "disabled", "disconnected"])("does not let the %s route bypass invalid-target rejection", async route => {
    const task = submitting(service.submitGeneration(project().id).id), h = harness();
    if (route === "web") service.recordJobExecutionState(task.id, { executionEngine: "web" });
    const changed = legacyOfficialTarget(service, task.id, `${task.parameters.platformUrl}&sessionId=other`);
    if (route === "disabled") await h.official.configure(false);
    if (route === "disconnected") h.oauth.store.read = () => null as any;
    await expect(h.official.submitIfSupported(changed)).rejects.toMatchObject({ code: "OFFICIAL_TARGET_INVALID" });
    expect(h.callTool).not.toHaveBeenCalled(); expect(service.getJob(task.id)).toEqual(changed);
  });
  it("preserves an explicit project-only new-conversation request as web compatibility, without adopting the MCP session", async () => {
    const p = project(), url = new URL(p.platformUrl); url.searchParams.delete("sessionId");
    const before = service.updateProject(p.id, { platformUrl: url.toString() });
    const task = submitting(service.submitGeneration(p.id).id), h = harness();
    expect(await h.official.submitIfSupported(task)).toBeNull();
    expect(service.getProject(p.id)).toEqual(before); expect(service.getJob(task.id).parameters.platformUrl).toBe(before.platformUrl);
    expect(service.getJob(task.id).parameters.executionEngine).toBe("web");
    expect(h.creates()).toBe(0); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(h.callTool.mock.calls.some(([name]) => name === "switch_context" || name === "create_runtime_lease")).toBe(false);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
  });
  it.each([
    { name: "other project", url: "https://blueaivideo.com/avpAgent?projectId=other-project&sessionId=remote-session" },
    { name: "other conversation", url: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=old-session" },
    { name: "new conversation", url: "https://blueaivideo.com/avpAgent?projectId=remote-project" },
  ])("routes $name before unrelated model/docs requests, even when those services would fail", async ({ url }) => {
    const p = project(), before = service.updateProject(p.id, { platformUrl: url });
    const task = submitting(service.submitGeneration(p.id).id), h = harness();
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      if (name !== "get_current_context") throw new AppError("OFFICIAL_MCP_NETWORK_ERROR", "unrelated metadata unavailable");
      return original(name, args);
    });
    expect(await h.official.submitIfSupported(task)).toBeNull();
    const saved = service.getJob(task.id);
    expect(saved.parameters).toEqual({ ...task.parameters, executionEngine: "web", executionRouteReason: expect.any(String) });
    expect(saved.promptSnapshot).toBe(task.promptSnapshot); expect(saved.references).toEqual(task.references);
    expect(saved.platformTaskId).toBeNull(); expect(service.getProject(p.id)).toEqual(before);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
    expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(await h.official.status()).toMatchObject({ busy: false, remoteProjectId: context.project_id, sessionId: context.avp_session_id });
  });
  it.each([
    { name: "history materials", parameters: { conversationHistorySource: { eventId: "fixture-history" } }, reason: "历史重新编辑" },
    { name: "unknown materials", parameters: { reuseUnknownMaterials: true }, reason: "历史重新编辑" },
    { name: "explicit web re-edit", parameters: { reuseFromPlatformTaskId: "chat:remote-project:remote-session:12" }, reason: "显式重新编辑" },
  ])("routes $name without querying unrelated model/docs services", async ({ parameters, reason }) => {
    const p = project(), before = service.getProject(p.id), initial = submitting(service.submitGeneration(p.id).id);
    // Isolated legacy job snapshot: the public API must continue protecting
    // frozen inputs. No production history, material or target is changed.
    db.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?").run(JSON.stringify({ ...initial.parameters, ...parameters }), initial.id);
    const task = service.getJob(initial.id), h = harness();
    expect(await h.official.submitIfSupported(task)).toBeNull();
    const saved = service.getJob(task.id);
    expect(saved.parameters).toEqual({ ...task.parameters, executionEngine: "web", executionRouteReason: expect.stringContaining(reason) });
    expect(saved.promptSnapshot).toBe(task.promptSnapshot); expect(saved.references).toEqual(task.references);
    expect(saved.platformTaskId).toBeNull(); expect(service.getProject(p.id)).toEqual(before);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
    expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
  });
  it("keeps a locked official route locked when the selected conversation differs, before metadata reads", async () => {
    const p = project(), before = service.updateProject(p.id, { platformUrl: p.platformUrl.replace("remote-session", "old-session") });
    const initial = submitting(service.submitGeneration(p.id).id);
    const task = service.recordJobExecutionState(initial.id, { executionEngine: "official-mcp" }), h = harness();
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_ROUTE_UNAVAILABLE", message: expect.stringContaining("不一致") });
    expect(service.getJob(task.id)).toEqual(task); expect(service.getProject(p.id)).toEqual(before);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect((await h.official.status()).busy).toBe(false);
  });
  it.each([
    { name: "paid attempt", parameters: { officialAttempt: { state: "sending" } }, code: "OFFICIAL_SUBMISSION_UNKNOWN" },
    { name: "pending upload", parameters: { officialUploadPending: { sha256: "fixture-unconfirmed" } }, code: "OFFICIAL_UPLOAD_UNKNOWN" },
  ])("does not let faster routing bypass the $name checkpoint", async ({ parameters, code }) => {
    const p = project(); service.updateProject(p.id, { platformUrl: p.platformUrl.replace("remote-session", "old-session") });
    const initial = submitting(service.submitGeneration(p.id).id), task = service.recordJobExecutionState(initial.id, parameters), h = harness();
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code });
    expect(service.getJob(task.id)).toEqual(task); expect(h.callTool).not.toHaveBeenCalled();
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
  });
  it("rechecks the job snapshot after lease preparation before passing bytes to the uploader", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "create_runtime_lease") fs.writeFileSync(task.references[0].filePath, Buffer.alloc(task.references[0].fileSize, 120));
      return original(name, args);
    });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(db.db.prepare("SELECT key FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual([]);
    const saved = service.getJob(task.id);
    expect(saved.parameters.executionEngine).toBe("official-mcp");
    expect(saved.parameters.officialUploadPending).toBeUndefined(); expect(saved.parameters.officialAttempt).toBeUndefined();
    expect(saved.references).toEqual(task.references); expect(saved.platformTaskId).toBeNull();
  });
  it("does not cache or generate with an upload whose local bytes changed while the runtime read them", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    h.runtime.upload.mockImplementationOnce(async filePath => { fs.writeFileSync(filePath, Buffer.alloc(task.references[0].fileSize, 120)); return 42; });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
    expect(db.db.prepare("SELECT key FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual([]);
    const saved = service.getJob(task.id);
    expect(saved.parameters.officialUploadPending).toMatchObject({ sha256: task.references[0].sha256, projectId: context.project_id, returnedMaterialId: 42 });
    expect(saved.parameters.officialAttempt).toBeUndefined(); expect(saved.platformTaskId).toBeNull();
    const resumed = harness(); serveCreateContract(resumed, audioSchema);
    await expect(resumed.official.submitIfSupported(saved)).rejects.toMatchObject({ code: "OFFICIAL_UPLOAD_UNKNOWN" });
    expect(resumed.runtime.upload).not.toHaveBeenCalled(); expect(resumed.callTool).not.toHaveBeenCalled();
  });
  it("keeps a returned upload ID durable when its snapshot disappears, including after SQLite reopen", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    h.runtime.upload.mockImplementationOnce(async filePath => { fs.renameSync(filePath, `${filePath}.retained`); return 73; });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
    expect(h.creates()).toBe(0); expect(h.runtime.upload).toHaveBeenCalledOnce();
    const paths = createAppPaths(temp); db.close(); db = new XinyingDatabase(paths.databasePath); service = new XinyingService(db, paths);
    const saved = service.getJob(task.id), resumed = harness();
    expect(saved.parameters.officialUploadPending).toEqual({ sha256: task.references[0].sha256, projectId: context.project_id, returnedMaterialId: 73 });
    expect(db.db.prepare("SELECT key FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual([]);
    expect(saved.parameters.officialAttempt).toBeUndefined(); expect(saved.platformTaskId).toBeNull();
    await expect(resumed.official.submitIfSupported(saved)).rejects.toMatchObject({ code: "OFFICIAL_UPLOAD_UNKNOWN" });
    expect(resumed.runtime.upload).not.toHaveBeenCalled(); expect(resumed.callTool).not.toHaveBeenCalled();
  });
  it("uses the approved job snapshot even if the original source changes during lease preparation", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    const original = h.callTool.getMockImplementation()!, source = path.join(temp, "fixture.wav");
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "create_runtime_lease") fs.writeFileSync(source, "changed original, not the approved snapshot");
      return original(name, args);
    });
    h.runtime.upload.mockImplementationOnce(async filePath => {
      expect(filePath).toBe(task.references[0].filePath); expect(filePath).not.toBe(source);
      expect(fs.readFileSync(filePath, "utf8")).toBe("fixture fixture.wav"); return 57;
    });
    expect(await h.official.submitIfSupported(task)).toMatchObject({ status: "running" });
    expect(h.creates()).toBe(1); expect(service.getJob(task.id).parameters.officialUploadPending).toBeNull();
    expect(db.db.prepare("SELECT value_json FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual([{ value_json: "57" }]);
  });
  it("refuses a changed snapshot on a cache hit without invalidating a previously verified material", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    await h.official.submitIfSupported(task); service.updateJob(task.id, { status: "running" });
    const cache = db.db.prepare("SELECT * FROM settings WHERE key LIKE 'official_upload:%'").all();
    const next = submitting(service.submitGeneration(task.projectId).id);
    fs.writeFileSync(next.references[0].filePath, Buffer.alloc(next.references[0].fileSize, 120));
    await expect(h.official.submitIfSupported(next)).rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
    expect(h.creates()).toBe(1); expect(h.runtime.upload).toHaveBeenCalledOnce();
    expect(db.db.prepare("SELECT * FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual(cache);
    expect(service.getJob(next.id).parameters.officialAttempt).toBeUndefined();
  });
  it("stops the shared worker after an upload-integrity failure without web fallback, AI recovery or replay", async () => {
    const task = audioTask(), h = harness(); serveCreateContract(h, audioSchema);
    h.runtime.upload.mockImplementationOnce(async filePath => { fs.writeFileSync(filePath, Buffer.alloc(task.references[0].fileSize, 120)); return 42; });
    const web = { submitGeneration: vi.fn() }, advisor = { advise: vi.fn() };
    const worker = new JobWorker(service, web as any, undefined, undefined, advisor, h.official);
    service.updateJob(task.id, { status: "queued" }); await (worker as any).processQueue(); await (worker as any).processQueue();
    const stopped = service.getJob(task.id);
    expect(stopped).toMatchObject({ status: "needs-human", errorCode: "REFERENCE_CHANGED", retryCount: 0, recoveryState: "manual" });
    expect(stopped.parameters.officialUploadPending).toMatchObject({ returnedMaterialId: 42 });
    expect(stopped.parameters.officialAttempt).toBeUndefined(); expect(stopped.platformTaskId).toBeNull();
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
    expect(web.submitGeneration).not.toHaveBeenCalled(); expect(advisor.advise).not.toHaveBeenCalled();
  });
  it("uses unconditional allOf declarations without changing ordered materials, settings or paid checkpoints", async () => {
    const task = audioTask(["one.wav", "two.wav"]), h = harness();
    const original = audioSchema(), { audio, ...scalars } = original.properties;
    const contract = { allOf: [{ properties: scalars, required: ["model_variant", "prompt"] },
      { properties: { audio }, required: ["audio"] }] };
    const before = JSON.stringify(contract);
    serveCreateContract(h, () => contract);
    h.runtime.upload.mockResolvedValueOnce(9).mockResolvedValueOnce(2);
    expect(await h.official.submitIfSupported(task)).toMatchObject({ status: "running", platformTaskId: "official:201" });
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent).toEqual({ model_variant: model.model_variant, prompt: task.promptSnapshot, text: task.promptSnapshot, aspect: "16:9", duration: 5,
      resolution: "720p", generateAudio: true, is_draft: false, audio: [mappedAudioMaterial(9), mappedAudioMaterial(2)] });
    expect(h.creates()).toBe(1);
    expect(service.getJob(task.id).parameters.officialAttempt).toMatchObject({ state: "accepted", body: sent });
    expect(JSON.stringify(contract)).toBe(before);
  });
  it("recognizes a local root reference for a no-upload request without guessing nested parameter paths", async () => {
    const task = submitting(service.submitGeneration(project().id).id), h = harness();
    serveCreateContract(h, () => ({ definitions: { request: { properties } }, $ref: "#/definitions/request" }));
    expect(await h.official.submitIfSupported(task)).toMatchObject({ status: "running", platformTaskId: "official:201" });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(1);
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent.prompt).toBe(task.promptSnapshot); expect(sent.is_draft).toBe(false);
  });
  it("sends an enabled network flag declared only in root allOf rather than disabling it to use direct generation", async () => {
    const task = audioTask(["fixture.wav"], { networkEnabled: true }), h = harness();
    serveCreateContract(h, () => {
      const contract: Record<string, any> = audioSchema(); delete contract.additionalProperties;
      return { allOf: [contract, { properties: { web_search: { type: "boolean", default: false } } }] };
    });
    expect(await h.official.submitIfSupported(task)).toMatchObject({ status: "running" });
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent.web_search).toBe(true); expect(sent.prompt).toBe(task.promptSnapshot);
    expect(service.getJob(task.id).parameters.networkEnabled).toBe(true); expect(h.creates()).toBe(1);
  });
  it("rejects conflicting allOf defaults before uploading or recording a paid attempt", async () => {
    const task = audioTask(), h = harness();
    serveCreateContract(h, () => ({ allOf: [audioSchema(), { properties: { web_search: { default: false } } },
      { properties: { web_search: { default: true } } }] }));
    expect(await h.official.submitIfSupported(task)).toBeNull();
    expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(h.creates()).toBe(0); expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
    expect(service.getJob(task.id).parameters.networkEnabled).toBe(false);
  });
  it("stops before paid intent when the refreshed composed declarations become ambiguous after upload", async () => {
    const task = audioTask(), h = harness(); let uploaded = false;
    serveCreateContract(h, () => {
      const base: Record<string, any> = audioSchema(); delete base.additionalProperties;
      return { allOf: [base, { properties: { web_search: { default: false } } },
        ...(uploaded ? [{ properties: { web_search: { default: true } } }] : [])] };
    });
    h.runtime.upload.mockImplementationOnce(async () => { uploaded = true; return 42; });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_REQUEST_CONTRACT_CHANGED" });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
    expect(service.getJob(task.id).parameters).toMatchObject({ executionEngine: "official-mcp", officialUploadPending: null, networkEnabled: false });
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
    expect(service.getJob(task.id).platformTaskId).toBeNull();
  });
  it.each(["web_search", "prompt_optimizer", "enhance_video_hd"])("rejects a conflicting disabled %s setting before upload or paid intent", async name => {
    const initial = audioTask(["fixture.wav"], { smartBalance: false }), h = harness(), directory = structuredClone(model) as Record<string, any>;
    const output = directory.function_list[0].outputConfig;
    if (name === "web_search") output.toolList = [{ type: name, supported: false, default: true }];
    else output[name] = { supported: false, default: true };
    service.recordJobExecutionState(initial.id, { executionEngine: "official-mcp" });
    serveModelContract(h, directory); const task = service.getJob(initial.id), before = service.getProject(task.projectId);
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_ROUTE_UNAVAILABLE" });
    expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined(); expect(service.getJob(task.id).platformTaskId).toBeNull();
    expect(service.getProject(task.projectId)).toEqual(before); expect(service.getJob(task.id).promptSnapshot).toBe(task.promptSnapshot);
    expect(service.getJob(task.id).references).toEqual(task.references);
  });
  it("rechecks an omitted toggle when its request default changes during upload", async () => {
    const task = audioTask(), h = harness(), directory = structuredClone(model) as Record<string, any>; let uploaded = false;
    directory.function_list[0].outputConfig.toolList = [{ type: "web_search", supported: false, default: false }];
    serveModelContract(h, directory);
    serveCreateContract(h, () => { const contract: Record<string, any> = audioSchema(); if (uploaded) contract.properties.web_search = { type: "boolean", default: true }; return contract; });
    h.runtime.upload.mockImplementationOnce(async () => { uploaded = true; return 42; });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_REQUEST_CONTRACT_CHANGED" });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
    const stopped = service.getJob(task.id);
    expect(stopped.parameters).toMatchObject({ executionEngine: "official-mcp", officialUploadPending: null, networkEnabled: false });
    expect(stopped.parameters.officialAttempt).toBeUndefined(); expect(stopped.platformTaskId).toBeNull();
    expect(stopped.promptSnapshot).toBe(task.promptSnapshot); expect(stopped.references).toEqual(task.references);
  });
  it("persists explicit false draft mode rather than inheriting a newly-on request default", async () => {
    const task = audioTask(), h = harness(); let uploaded = false;
    serveCreateContract(h, () => { const contract = audioSchema(); contract.properties.is_draft = { type: "boolean", default: uploaded }; return contract; });
    h.runtime.upload.mockImplementationOnce(async () => { uploaded = true; return 42; });
    await h.official.submitIfSupported(task);
    const accepted = service.getJob(task.id);
    expect(accepted.parameters.officialAttempt).toMatchObject({ state: "accepted", body: { is_draft: false } });
    expect(h.creates()).toBe(1); expect(accepted.parameters.draftMode).toBe(false);
  });
  it("does not silently rebuild the frozen body when a toggle becomes expressible during upload", async () => {
    const task = audioTask(), h = harness(); let uploaded = false;
    serveCreateContract(h, () => { const contract: Record<string, any> = audioSchema(); if (uploaded) contract.properties.web_search = { type: "boolean", default: true }; return contract; });
    h.runtime.upload.mockImplementationOnce(async () => { uploaded = true; return 42; });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_REQUEST_CONTRACT_CHANGED" });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
    expect(service.getJob(task.id).parameters.networkEnabled).toBe(false);
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
  });
  it.each(["enum", "required", "count"])("rejects an invalid %s contract before runtime checks, lease, upload or paid dispatch", async problem => {
    const task = audioTask(), h = harness(), contract: Record<string, any> = audioSchema();
    if (problem === "enum") contract.properties.duration = { enum: [10] };
    if (problem === "required") contract.required.push("new_required_field");
    if (problem === "count") contract.properties.audio.maxItems = 0;
    serveCreateContract(h, () => contract);
    service.recordJobExecutionState(task.id, { executionEngine: "official-mcp" });
    await expect(h.official.submitIfSupported(service.getJob(task.id))).rejects.toMatchObject({ code: "OFFICIAL_ROUTE_UNAVAILABLE" });
    expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
    expect(service.getJob(task.id).promptSnapshot).toBe(task.promptSnapshot);
  });
  it("refreshes the contract after new uploads and safely reuses confirmed materials after a known local rejection", async () => {
    const task = audioTask(), h = harness(); let contract: Record<string, any> = audioSchema();
    const reads = serveCreateContract(h, () => contract);
    h.runtime.upload.mockImplementationOnce(async () => { contract = { ...audioSchema(), properties: { ...audioSchema().properties, duration: { enum: [10] } } }; return 42; });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_REQUEST_CONTRACT_CHANGED" });
    expect(reads.count).toBe(2); expect(h.creates()).toBe(0);
    const stopped = service.getJob(task.id);
    expect(stopped.parameters).toMatchObject({ executionEngine: "official-mcp", officialUploadPending: null });
    expect(stopped.parameters.officialAttempt).toBeUndefined(); expect(stopped.platformTaskId).toBeNull();
    expect(stopped.promptSnapshot).toBe(task.promptSnapshot); expect(stopped.references).toEqual(task.references);
    const retry = harness(); serveCreateContract(retry, audioSchema);
    expect(await retry.official.submitIfSupported(stopped)).toMatchObject({ status: "running" });
    expect(retry.runtime.upload).not.toHaveBeenCalled(); expect(retry.creates()).toBe(1);
    expect(retry.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")?.[1].body.audio).toEqual([mappedAudioMaterial(42)]);
  });
  it("validates actual upload IDs against the original item schema before persisting an attempt", async () => {
    const task = audioTask(), h = harness(), contract: Record<string, any> = audioSchema();
    contract.properties.audio.items.properties.material_id.enum = [7]; serveCreateContract(h, () => contract);
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_REQUEST_CONTRACT_CHANGED" });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
  });
  it("keeps a final document-fetch failure distinct from a sent request and never falls through to web", async () => {
    const task = audioTask(), h = harness(); let documents = 0;
    serveCreateContract(h, () => { if (++documents > 1) throw new AppError("OFFICIAL_DOCS_UNAVAILABLE", "fixture document offline"); return audioSchema(); });
    const web = { submitGeneration: vi.fn() }, advisor = { advise: vi.fn() };
    const worker = new JobWorker(service, web as any, undefined, undefined, advisor, h.official);
    service.updateJob(task.id, { status: "queued" }); await (worker as any).processQueue(); await (worker as any).processQueue();
    const stopped = service.getJob(task.id);
    expect(stopped).toMatchObject({ status: "needs-human", parameters: { executionEngine: "official-mcp", officialUploadPending: null } });
    expect(stopped.parameters.officialAttempt).toBeUndefined(); expect(stopped.platformTaskId).toBeNull();
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0); expect(web.submitGeneration).not.toHaveBeenCalled(); expect(advisor.advise).not.toHaveBeenCalled();
  });
  it("expires document caches after ten minutes without adding requests to every prompt-only take", async () => {
    let clock = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => clock);
    const p = project(), h = harness(); let changed = false;
    const reads = serveCreateContract(h, () => ({ properties: { ...properties, ...(changed ? { duration: { enum: [10] } } : {}) } }));
    const first = submitting(service.submitGeneration(p.id).id); await h.official.submitIfSupported(first); service.updateJob(first.id, { status: "running" });
    clock += 600_001; changed = true;
    const next = submitting(service.submitGeneration(p.id).id);
    expect(await h.official.submitIfSupported(next)).toBeNull(); expect(reads.count).toBe(2); expect(h.creates()).toBe(1);
    expect(service.getJob(next.id).parameters.officialAttempt).toBeUndefined();
  });
  it("rechecks an expired contract even when all material uploads are reused", async () => {
    let clock = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => clock);
    const task = audioTask(), h = harness(); let changed = false;
    const reads = serveCreateContract(h, () => ({ ...audioSchema(), properties: { ...audioSchema().properties, ...(changed ? { duration: { enum: [10] } } : {}) } }));
    await h.official.submitIfSupported(task); service.updateJob(task.id, { status: "running" });
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      // The uploader is intentionally absent on a full cache hit. Advance at
      // the real asynchronous metadata read instead, retaining the same TTL.
      if (name === "blue_exec_api" && args.api_code === "material_detail") { clock += 600_001; changed = true; }
      return original(name, args);
    });
    const next = submitting(service.submitGeneration(task.projectId).id);
    await expect(h.official.submitIfSupported(next)).rejects.toMatchObject({ code: "OFFICIAL_REQUEST_CONTRACT_CHANGED" });
    expect(reads.count).toBe(3); expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(1);
    expect(service.getJob(next.id).parameters.officialAttempt).toBeUndefined();
  });
  it("honors grant revocation after an upload without writing a false paid checkpoint", async () => {
    const task = audioTask(); let revoked = false;
    const h = harness({ guard: () => { if (revoked) throw new AppError("AI_SUBMISSION_PERMISSION_CHANGED", "fixture grant revoked"); } });
    serveCreateContract(h, audioSchema); h.runtime.upload.mockImplementationOnce(async () => { revoked = true; return 42; });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "AI_SUBMISSION_PERMISSION_CHANGED" });
    expect(h.creates()).toBe(0); expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
  });
  it("dispatches the exact ordered request, with no sentinels or defaults, after final validation", async () => {
    const task = audioTask(["one.wav", "two.wav"]), h = harness(); serveCreateContract(h, audioSchema);
    h.runtime.upload.mockResolvedValueOnce(9).mockResolvedValueOnce(2);
    const before = service.getProject(task.projectId); await h.official.submitIfSupported(task);
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent).toEqual({ model_variant: model.model_variant, prompt: task.promptSnapshot, text: task.promptSnapshot, aspect: "16:9", duration: 5, resolution: "720p", generateAudio: true, is_draft: false, audio: [mappedAudioMaterial(9), mappedAudioMaterial(2)] });
    expect(service.getJob(task.id).parameters.officialAttempt).toMatchObject({ state: "accepted", body: sent });
    expect(service.getProject(task.projectId)).toEqual(before); expect(h.creates()).toBe(1);
  });
  it("returns at acceptance, stores receipts and does not poll or resubmit", async () => {
    const task = submitting(service.submitGeneration(project().id).id), h = harness();
    const outcome = await h.official.submitIfSupported(task);
    expect(outcome, (await h.official.status()).lastRoute + JSON.stringify(task.parameters)).toMatchObject({ status: "running", platformTaskId: "official:201" });
    expect(await h.official.submitIfSupported(service.getJob(task.id))).toMatchObject({ status: "running" });
    expect(h.creates()).toBe(1); expect(h.callTool.mock.calls.some(([, args]) => ["task_status", "task_detail"].includes(args?.api_code))).toBe(false);
    expect(await h.official.status()).toMatchObject({ busy: false, connected: true });
  });
  it("collects an owned video result in the low-priority background without a model, webpage or second create", async () => {
    const p = project(), task = service.submitGeneration(p.id), h = harness();
    const web = { submitGeneration: vi.fn(), inspectGenerationJobs: vi.fn() };
    const worker = new JobWorker(service, web as unknown as PlaywrightXinyingAdapter, undefined, undefined, null, h.official);
    await (worker as any).processQueue();
    expect(service.getJob(task.id).status).toBe("running");
    expect(h.callTool.mock.calls.some(([, args]) => ["task_status", "task_detail"].includes(args?.api_code))).toBe(false);
    service.updateJob(task.id, { lastCheckedAt: new Date(Date.now() - 20_000).toISOString() });
    await (worker as any).monitorRunning();
    expect(service.getJob(task.id)).toMatchObject({ status: "completed", outputUrl: "https://media.example/original.mp4", outputPath: null });
    expect(service.listResults(p.id)).toMatchObject([{ mediaKind: "video", outputUrl: "https://media.example/original.mp4" }]);
    expect(h.creates()).toBe(1); expect(web.submitGeneration).not.toHaveBeenCalled(); expect(web.inspectGenerationJobs).not.toHaveBeenCalled();
  });
  it("uses the webpage before side effects for unsupported automatic image audit", async () => {
    const p = project(); service.updateProject(p.id, { mode: "reference-to-video" });
    const file = path.join(temp, "ref.png"); fs.writeFileSync(file, Buffer.from("fixture")); service.addReferences(p.id, [file]);
    const task = submitting(service.submitGeneration(p.id).id), h = harness();
    expect(await h.official.submitIfSupported(task)).toBeNull();
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0); expect(service.getJob(task.id).parameters.executionEngine).toBe("web");
  });
  it("never replays an ambiguous submission, including after restart/resume", async () => {
    const task = submitting(service.submitGeneration(project().id).id), h = harness({ createError: true });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_MCP_TRANSPORT_INTERRUPTED" });
    expect(service.getJob(task.id).parameters.officialAttempt).toMatchObject({ contextRef: context.context_ref, state: "sending" });
    service.recoverInterruptedJobs(); expect(service.getJob(task.id).status).toBe("needs-human");
    service.resumeJob(task.id);
    await expect(harness().official.submitIfSupported(submitting(task.id))).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    expect(h.creates()).toBe(1);
  });
  it("does not upload again when the upload receipt is unknown", async () => {
    const p = project(); service.updateProject(p.id, { mode: "reference-to-video" });
    const file = path.join(temp, "audio.wav"); fs.writeFileSync(file, Buffer.from("fixture")); service.addReferences(p.id, [file]);
    const task = submitting(service.submitGeneration(p.id).id), h = harness({ uploadError: true });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_UPLOAD_UNKNOWN" });
    await expect(h.official.submitIfSupported(service.getJob(task.id))).rejects.toMatchObject({ code: "OFFICIAL_UPLOAD_UNKNOWN" });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
  });
  it("checks an app-owned grant again after async preflight, before any upload or paid dispatch", async () => {
    const p = project(); service.updateProject(p.id, { mode: "reference-to-video" });
    const file = path.join(temp, "audio.wav"); fs.writeFileSync(file, "fixture"); service.addReferences(p.id, [file]);
    const task = submitting(service.submitGeneration(p.id).id);
    const guard = vi.fn(() => { throw new AppError("AI_SUBMISSION_PERMISSION_CHANGED", "fixture grant revoked"); });
    const h = harness({ guard });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "AI_SUBMISSION_PERMISSION_CHANGED" });
    expect(guard).toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    expect(service.getJob(task.id).parameters.officialAttempt).toBeUndefined();
  });
  it("reuses confirmed uploads within the same authorized account/project", async () => {
    const p = project(); service.updateProject(p.id, { mode: "reference-to-video" });
    const file = path.join(temp, "audio.wav"); fs.writeFileSync(file, Buffer.from("fixture")); service.addReferences(p.id, [file]); const h = harness();
    const first = submitting(service.submitGeneration(p.id).id); await h.official.submitIfSupported(first);
    service.updateJob(first.id, { status: "running" });
    const second = submitting(service.submitGeneration(p.id).id); await h.official.submitIfSupported(second);
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(2);
  });
  it("does not route official batch takes through webpage reuse", async () => {
    const batch = service.submitGenerationBatch(project().id, 2), h = harness();
    const web = { submitGeneration: vi.fn(), inspectGenerationJobs: vi.fn(), inspectRunningJob: vi.fn() } as unknown as PlaywrightXinyingAdapter;
    const viewport = vi.fn(async operation => operation()), advisor = { advise: vi.fn() };
    const worker = new JobWorker(service, web, viewport, undefined, advisor, h.official);
    await (worker as any).processQueue(); await (worker as any).processQueue();
    expect(batch.jobs.map(job => service.getJob(job.id).status)).toEqual(["running", "running"]);
    expect(h.creates()).toBe(2); expect(web.submitGeneration).not.toHaveBeenCalled(); expect(viewport).not.toHaveBeenCalled();
    await worker.refreshGenerationJobs(batch.jobs.map(job => job.id));
    expect(batch.jobs.map(job => service.getJob(job.id).status)).toEqual(["completed", "completed"]);
    expect(web.inspectGenerationJobs).not.toHaveBeenCalled(); expect(web.inspectRunningJob).not.toHaveBeenCalled(); expect(h.creates()).toBe(2);
  });
  it("does not ask the recovery AI or change channel after official dispatch failure", async () => {
    const task = service.submitGeneration(project().id), h = harness({ createError: true });
    const web = { submitGeneration: vi.fn() } as unknown as PlaywrightXinyingAdapter, advisor = { advise: vi.fn() };
    const worker = new JobWorker(service, web, undefined, undefined, advisor, h.official);
    await (worker as any).processQueue(); await (worker as any).processQueue();
    expect(service.getJob(task.id)).toMatchObject({ status: "needs-human", recoveryState: "manual", retryCount: 0 });
    expect(advisor.advise).not.toHaveBeenCalled(); expect(web.submitGeneration).not.toHaveBeenCalled(); expect(h.creates()).toBe(1);
  });
  it("keeps an unmatched old conversation and falls back before creation", async () => {
    const p = project(); service.updateProject(p.id, { platformUrl: p.platformUrl.replace("remote-session", "old-session") });
    const task = submitting(service.submitGeneration(p.id).id), h = harness();
    expect(await h.official.submitIfSupported(task)).toBeNull(); expect(h.creates()).toBe(0);
    expect(service.getProject(p.id).platformUrl).toContain("old-session"); expect(h.callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
  });
  it("caches documentation and the model catalog across accepted takes", async () => {
    const p = project(), h = harness();
    const first = submitting(service.submitGeneration(p.id).id); await h.official.submitIfSupported(first);
    service.updateJob(first.id, { status: "running" });
    await h.official.submitIfSupported(submitting(service.submitGeneration(p.id).id));
    const calls = h.callTool.mock.calls;
    expect(calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "model_list")).toHaveLength(1);
    expect(calls.filter(([name, args]) => name === "blue_query_api_docs" && args.api_code === "t2v_session_task_create")).toHaveLength(1);
    expect(h.creates()).toBe(2);
  });
  it("stops before the next upload if the local task has been stopped", async () => {
    const p = project(); service.updateProject(p.id, { mode: "reference-to-video" });
    for (const name of ["one.wav", "two.wav"]) { const file = path.join(temp, name); fs.writeFileSync(file, name); service.addReferences(p.id, [file]); }
    const task = submitting(service.submitGeneration(p.id).id), h = harness();
    h.runtime.upload.mockImplementationOnce(async () => { service.updateJob(task.id, { status: "needs-human" }); return 42; });
    await expect(h.official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_JOB_CANCELLED" });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.creates()).toBe(0);
  });
  it("does not use the OAuth default project when a remembered context is lost", async () => {
    const p = project(), h = harness();
    await h.official.test();
    const call = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => name === "get_current_context" ? { active_context: null } as any : call(name, args));
    await expect(h.official.submitIfSupported(submitting(service.submitGeneration(p.id).id))).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_LOST" });
    expect(h.creates()).toBe(0); expect(h.callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
  });
  const savedContext = () => db.db.prepare("SELECT value_json, updated_at FROM settings WHERE key = ?").get("official_mcp_context_v1");
  it.each([
    [{ active_context: null }, "OFFICIAL_CONTEXT_LOST"],
    [{}, "OFFICIAL_CONTEXT_INVALID_RESPONSE"],
    [{ data: { active_context: context } }, "OFFICIAL_CONTEXT_INVALID_RESPONSE"],
    [{ active_context: { ...context, project_id: 123 } }, "OFFICIAL_CONTEXT_INVALID_RESPONSE"],
  ])("keeps the saved binding when an ordinary check cannot verify it: %#", async (response, code) => {
    const p = project(), h = harness(); await h.official.test();
    const saved = savedContext(), before = service.getProject(p.id);
    h.callTool.mockClear(); h.callTool.mockResolvedValueOnce(response as any);
    await expect(h.official.test()).rejects.toMatchObject({ code });
    expect(savedContext()).toEqual(saved); expect(service.getProject(p.id)).toEqual(before);
    expect((await h.official.status()).busy).toBe(false);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
  });
  it("persists only the verified context projection, not unrelated upstream fields", async () => {
    const h = harness(); h.callTool.mockResolvedValueOnce({ active_context: { ...context, token: "fixture-private-value", debug: { secret: true } } } as any);
    await h.official.test();
    expect(JSON.parse((savedContext() as any).value_json)).toEqual(context);
  });
  it("does not overwrite generation snapshots when persisting execution checkpoints", () => {
    const task = service.submitGeneration(project().id);
    service.recordJobExecutionState(task.id, { executionEngine: "official-mcp", officialReceipt: { taskId: 1 } });
    expect(service.getJob(task.id).promptSnapshot).toBe(task.promptSnapshot);
    expect(service.getJob(task.id).parameters.modelName).toBe(task.parameters.modelName);
    expect(() => service.recordJobExecutionState(task.id, { modelName: "changed" })).toThrow();
    expect(() => service.recordJobExecutionState(task.id, {}, { parameters: {} })).toThrow();
  });
  it("rejects a malformed saved receipt without making any remote calls", async () => {
    const task = service.submitGeneration(project().id), h = harness();
    const invalid = service.recordJobExecutionState(task.id, { officialReceipt: { taskId: "201", eventId: 101 } });
    await expect(h.official.submitIfSupported(invalid)).rejects.toMatchObject({ code: "OFFICIAL_RECEIPT_INVALID" });
    expect(h.callTool).not.toHaveBeenCalled();
  });
  const directoryItem = { context_ref: "directory-context", project_id: "directory-project", project_name: "尚未添加到本地的项目", group_id: "group", group_name: "验收组织", team_id: "team", team_name: "验收团队", space_type: "TEAM" };
  function withDirectory(h: ReturnType<typeof harness>, items = [directoryItem]) {
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => name === "browse_contexts"
      ? { items, total: 122, page: args.page, page_size: 25, has_more: args.page < 5 } as any
      : original(name, args));
    return h;
  }
  it.each(["rejected", "interrupted"])("preserves local data and an unconfirmed creation warning after switch_context is %s", async outcome => {
    const p = project(), h = withDirectory(harness());
    await h.official.test(); await h.official.projects();
    const saved = savedContext(), before = service.getProject(p.id), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "switch_context") {
        if (outcome === "interrupted") throw new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "连接中断");
        return toolData({ isError: true, structuredContent: { code: 10004, message: "private fixture payload" } }, name);
      }
      return original(name, args);
    });
    h.callTool.mockClear();
    await expect(h.official.createDirectoryConversation(directoryItem.context_ref)).rejects.toMatchObject({
      code: outcome === "rejected" ? "OFFICIAL_MCP_REJECTED" : "OFFICIAL_MCP_TRANSPORT_INTERRUPTED",
      message: expect.stringContaining("新会话创建和绑定尚未确认"),
    });
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["switch_context"]);
    expect(savedContext()).toEqual(saved); expect(service.getProject(p.id)).toEqual(before);
    expect(await h.official.status()).toMatchObject({ busy: false, remoteProjectId: context.project_id, sessionId: context.avp_session_id });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0); expect(service.listJobs()).toHaveLength(0);
  });
  it("allows an explicitly confirmed directory target without requiring the old conversation to be active", async () => {
    const p = project(), h = withDirectory(harness(), [{ ...directoryItem, project_id: context.project_id }]);
    await h.official.test(); await h.official.projects();
    const original = h.callTool.getMockImplementation()!;
    const next = { ...context, context_ref: "new-confirmed-context", avp_session_id: "new-confirmed-session" };
    let switched = false;
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "switch_context") { switched = true; return { active_context: next } as any; }
      if (name === "get_current_context") return { active_context: switched ? next : null } as any;
      return original(name, args);
    });
    h.callTool.mockClear();
    await h.official.createDirectoryConversation(directoryItem.context_ref);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["switch_context", "get_current_context"]);
    expect(h.callTool).toHaveBeenCalledWith("get_current_context", { context_ref: next.context_ref });
    expect(service.getProject(p.id)).toMatchObject({ prompt: p.prompt, modelName: p.modelName });
    expect(new URL(service.getProject(p.id).platformUrl).searchParams.get("sessionId")).toBe(next.avp_session_id);
    expect(JSON.parse((savedContext() as any).value_json)).toEqual(next);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
  });
  it("recovers an explicit new local-project conversation from null via only that project's directory entry", async () => {
    const p = project(), h = withDirectory(harness(), [{ ...directoryItem, project_id: context.project_id }]);
    await h.official.test();
    const original = h.callTool.getMockImplementation()!, next = { ...context, context_ref: "recovered-context", avp_session_id: "recovered-session" };
    let switched = false;
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "get_current_context") return { active_context: switched ? next : null } as any;
      if (name === "switch_context") { switched = true; return { active_context: next } as any; }
      return original(name, args);
    });
    h.callTool.mockClear(); await h.official.createConversation(p.id);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context", "browse_contexts", "switch_context", "get_current_context"]);
    expect(h.callTool).toHaveBeenCalledWith("browse_contexts", { query: context.project_id, page: 1, page_size: 200 });
    expect(h.callTool).toHaveBeenCalledWith("switch_context", { context_ref: directoryItem.context_ref, mode: "capability", new_session: true });
    expect((await h.official.status()).sessionId).toBe(next.avp_session_id);
    expect(service.listJobs()).toHaveLength(0); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
  });
  it.each(["protocol", "permission", "transport"])("does not use the new-conversation recovery branch to bypass a %s failure", async kind => {
    const p = project(), h = harness(); await h.official.test();
    const saved = savedContext(), before = service.getProject(p.id);
    const code = kind === "protocol" ? "OFFICIAL_CONTEXT_INVALID_RESPONSE" : kind === "permission" ? "OFFICIAL_MCP_REJECTED" : "OFFICIAL_MCP_TRANSPORT_INTERRUPTED";
    h.callTool.mockClear(); h.callTool.mockImplementationOnce(async () => {
      if (kind === "protocol") return {} as any;
      throw new AppError(code, "fixture-only failure");
    });
    await expect(h.official.createConversation(p.id)).rejects.toMatchObject({ code });
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
    expect(savedContext()).toEqual(saved); expect(service.getProject(p.id)).toEqual(before); expect(h.creates()).toBe(0);
  });
  it.each(["missing-envelope", "null", "wrong-project", "wrong-session", "wrong-mode", "transport"])("retains the old binding when a new conversation's readback fails: %s", async failure => {
    const p = project(), h = withDirectory(harness(), [{ ...directoryItem, project_id: context.project_id }]);
    await h.official.test(); await h.official.projects();
    const saved = savedContext(), before = service.getProject(p.id), original = h.callTool.getMockImplementation()!;
    const next = { ...context, context_ref: "new-unconfirmed-context", avp_session_id: "new-unconfirmed-session" };
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "switch_context") return { active_context: next } as any;
      if (name === "get_current_context") {
        if (failure === "transport") throw new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "fixture-only interruption");
        if (failure === "missing-envelope") return {} as any;
        return { active_context: failure === "null" ? null : { ...next, ...(failure === "wrong-project" ? { project_id: "other" } : failure === "wrong-session" ? { avp_session_id: "other" } : { mode: "skill" }) } } as any;
      }
      return original(name, args);
    });
    h.callTool.mockClear();
    await expect(h.official.createDirectoryConversation(directoryItem.context_ref)).rejects.toBeInstanceOf(AppError);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["switch_context", "get_current_context"]);
    expect(savedContext()).toEqual(saved); expect(service.getProject(p.id)).toEqual(before);
    expect((await h.official.status()).busy).toBe(false); expect(h.creates()).toBe(0);
  });
  it("searches the official directory with pagination, without switching or creating local projects", async () => {
    const p = project(), h = withDirectory(harness());
    const result = await h.official.projects("  验收  ", 2);
    expect(result).toMatchObject({ total: 122, page: 2, pageSize: 25, hasMore: true, items: [{ contextRef: directoryItem.context_ref, projectName: directoryItem.project_name, teamName: "验收团队" }] });
    expect(h.callTool).toHaveBeenCalledExactlyOnceWith("browse_contexts", { query: "验收", page: 2, page_size: 25 });
    expect(service.listProjects()).toHaveLength(1); expect(service.getProject(p.id).platformUrl).toContain("remote-session");
    expect(h.official.directorySelection(directoryItem.context_ref).projectId).toBe("directory-project");
  });
  it("binds an AI target through real official directory observation and repairs an existing official-created draft without a remote action", async () => {
    const original = service.createProject({ name: directoryItem.project_name, prompt: "逐字保留的旧草稿", platformWorkspaceId: "team", platformProjectId: directoryItem.project_id,
      platformUrl: `https://blueaivideo.com/avpAgent?projectId=${directoryItem.project_id}&sessionId=existing-session` });
    const before = service.getProject(original.id), catalog = service.getPlatformCatalog(), h = withDirectory(harness());
    const store = new AiStore(db, { available: () => false, encrypt: value => value, decrypt: value => value });
    const id = store.create(original.id).conversation.id, targets = new AiGenerationTargetService(store, service);
    const open = vi.fn(async () => { throw Error("No remote selection is permitted"); });
    targets.configure({ directory: { projects: (query, page) => h.official.projects(query, page), selection: ref => h.official.directorySelection(ref) }, conversations: async () => [], open });
    try {
      await targets.projects(id, "验收", 2);
      expect(targets.selectOfficialProject(id, directoryItem.context_ref, 0).target).toMatchObject({ localProjectId: original.id, remoteProjectId: directoryItem.project_id, sessionId: "existing-session" });
      expect(service.getProject(original.id)).toEqual(before); expect(service.listProjects()).toHaveLength(1);
      expect(service.getPlatformCatalog()).toMatchObject({ currentProjectId: catalog.currentProjectId, currentWorkspaceId: catalog.currentWorkspaceId,
        workspaces: [{ id: "team", available: true }], projects: [{ id: directoryItem.project_id, remoteId: directoryItem.project_id, workspaceId: "team", available: true }] });
      expect(h.callTool).toHaveBeenCalledExactlyOnceWith("browse_contexts", { query: "验收", page: 2, page_size: 25 });
      expect(open).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0); expect(service.listJobs()).toHaveLength(0);
    } finally { await targets.shutdown(); }
  });
  it("rejects an expired real official observation at the AI binding boundary without changing its target or catalog", async () => {
    const h = withDirectory(harness()), store = new AiStore(db, { available: () => false, encrypt: value => value, decrypt: value => value });
    const id = store.create(null).conversation.id, targets = new AiGenerationTargetService(store, service);
    targets.configure({ directory: { projects: (query, page) => h.official.projects(query, page), selection: ref => h.official.directorySelection(ref) }, conversations: async () => [], open: async () => { throw Error("Unexpected remote open"); } });
    await targets.projects(id); const catalog = service.getPlatformCatalog();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * 60_000 + 1);
    try {
      expect(() => targets.selectOfficialProject(id, directoryItem.context_ref, 0)).toThrow(expect.objectContaining({ code: "OFFICIAL_DIRECTORY_EXPIRED" }));
      expect(service.getPlatformCatalog()).toEqual(catalog); expect(service.listProjects()).toHaveLength(0); expect(targets.state(id).target).toBeNull();
      expect(h.callTool).toHaveBeenCalledOnce(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.creates()).toBe(0);
    } finally { clock.mockRestore(); await targets.shutdown(); }
  });
  it("validates searches before sending requests", async () => {
    const h = harness();
    for (const [query, page] of [["x".repeat(201), 1], ["", 0], ["", 1.5], ["", NaN]] as Array<[string, number]>) {
      await expect(h.official.projects(query, page)).rejects.toMatchObject({ code: "OFFICIAL_DIRECTORY_INPUT" });
    }
    expect(h.callTool).not.toHaveBeenCalled();
  });
  it("rejects malformed official pages and arbitrary unlisted contexts", async () => {
    const h = harness(); h.callTool.mockResolvedValue({ items: [{ context_ref: "bad" }], total: 1, page: 1, has_more: false } as any);
    await expect(h.official.projects()).rejects.toMatchObject({ code: "OFFICIAL_DIRECTORY_INVALID" });
    await expect(h.official.createDirectoryConversation("guessed-context")).rejects.toMatchObject({ code: "OFFICIAL_DIRECTORY_EXPIRED" });
    expect(service.listProjects()).toHaveLength(0);
  });
  it("does not expose extra fields returned by the official directory", async () => {
    const h = withDirectory(harness(), [{ ...directoryItem, token: "not-a-real-token", metadata: { secret: "fixture-only" } } as any]);
    expect(JSON.stringify(await h.official.projects())).not.toMatch(/token|secret|metadata/);
  });
  it("discards a directory response arriving after disconnect", async () => {
    const h = harness();
    let finish!: (value: any) => void;
    h.callTool.mockImplementation(async () => new Promise(resolve => { finish = resolve; }));
    const pending = h.official.projects();
    await h.official.disconnect();
    finish({ items: [directoryItem], total: 1, page: 1, page_size: 25, has_more: false });
    await expect(pending).rejects.toMatchObject({ code: "OFFICIAL_AUTH_REQUIRED" });
    expect(() => h.official.directorySelection(directoryItem.context_ref)).toThrow();
  });
  it("adds an official-only project locally only after explicit creation and confirmed context readback", async () => {
    const h = withDirectory(harness()); await h.official.projects();
    expect(service.listProjects()).toHaveLength(0);
    const original = h.callTool.getMockImplementation()!;
    let switched = false;
    const selectedContext = { ...context, context_ref: "new-session-context", project_id: directoryItem.project_id, project_name: directoryItem.project_name };
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "switch_context") { switched = true; return { active_context: selectedContext } as any; }
      if (name === "get_current_context" && switched) return { active_context: selectedContext } as any;
      return original(name, args);
    });
    await h.official.createDirectoryConversation(directoryItem.context_ref);
    expect(h.callTool).toHaveBeenCalledWith("switch_context", { context_ref: directoryItem.context_ref, mode: "capability", new_session: true });
    expect(service.listProjects()).toHaveLength(1);
    expect(service.listProjects()[0]).toMatchObject({ name: directoryItem.project_name, platformWorkspaceId: "team", platformProjectId: directoryItem.project_id });
    expect(service.listProjects()[0].platformUrl).toContain("sessionId=remote-session");
  });
  it("preserves the existing local draft when binding a directory project", async () => {
    const p = project(), h = withDirectory(harness(), [{ ...directoryItem, project_id: "remote-project" }]);
    await h.official.projects();
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => name === "switch_context" ? { active_context: context } as any : original(name, args));
    await h.official.createDirectoryConversation(directoryItem.context_ref);
    expect(service.listProjects()).toHaveLength(1);
    expect(service.getProject(p.id)).toMatchObject({ prompt: p.prompt, modelName: p.modelName, name: p.name });
    expect(h.creates()).toBe(0);
  });
  it("resolves a confirmed official new session without mutating the shared local workbench", async () => {
    const p = project(), before = service.getProject(p.id), h = harness(); const original = h.callTool.getMockImplementation()!;
    let switched = false; const selected = { ...context, context_ref: "isolated-new-context", avp_session_id: "isolated-new-session" };
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "switch_context") { switched = true; return { active_context: selected } as any; }
      if (name === "get_current_context" && switched) return { active_context: selected } as any;
      return original(name, args);
    });
    const url = await h.official.resolveNewConversation(p.id);
    expect(new URL(url).searchParams.get("sessionId")).toBe("isolated-new-session"); expect(service.getProject(p.id)).toEqual(before);
    expect(h.callTool).toHaveBeenCalledWith("switch_context", { context_ref: context.context_ref, mode: "capability", new_session: true });
    expect(h.creates()).toBe(0); expect(service.listJobs()).toHaveLength(0);
  });
  it("does not silently pick one of multiple local drafts for the same remote project", async () => {
    project(); project();
    const h = withDirectory(harness(), [{ ...directoryItem, project_id: "remote-project" }]);
    await h.official.projects();
    await expect(h.official.createDirectoryConversation(directoryItem.context_ref)).rejects.toMatchObject({ code: "OFFICIAL_LOCAL_PROJECT_AMBIGUOUS" });
    expect(h.callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
  });
  it("exposes the already confirmed MCP session locally without any remote request", async () => {
    const p = project(), h = harness();
    expect(h.official.boundConversation(p.platformProjectId, p.id)).toBeNull();
    await h.official.test(); h.callTool.mockClear();
    expect(h.official.boundConversation(p.platformProjectId, p.id)).toMatchObject({ id: context.avp_session_id, projectId: p.platformProjectId, source: "official-mcp" });
    expect(h.official.boundConversation("wrong-project", p.id)).toBeNull();
    expect(h.callTool).not.toHaveBeenCalled();
  });
  it("reselects the confirmed MCP session without webpage operations or a new remote context", async () => {
    const p = project(), h = harness(); await h.official.test();
    service.updateProject(p.id, { platformUrl: p.platformUrl.replace("remote-session", "web-old-session") });
    h.callTool.mockClear();
    expect(h.official.useBoundConversation(p.platformProjectId, "other-session", p.id)).toBeNull();
    const rebound = h.official.useBoundConversation(p.platformProjectId, context.avp_session_id, p.id);
    expect(rebound?.platformUrl).toBe(p.platformUrl); expect(rebound?.prompt).toBe(p.prompt);
    expect(h.callTool).not.toHaveBeenCalled(); expect(service.listJobs()).toHaveLength(0);
  });
  it("never relabels or binds an unrelated project's session as official MCP", async () => {
    const p = project(), h = harness(); await h.official.test();
    const other = service.createProject({ name: "另一项目", platformProjectId: "other", platformUrl: "https://blueaivideo.com/avpAgent?projectId=other-remote&sessionId=other-session" });
    expect(h.official.boundConversation(other.platformProjectId, other.id)).toBeNull();
    expect(h.official.useBoundConversation(p.platformProjectId, context.avp_session_id, other.id)).toBeNull();
    expect(service.getProject(other.id).platformUrl).toBe(other.platformUrl);
  });
  it("uses an explicit draft rather than overwriting another draft of the same remote project", async () => {
    const first = project(), second = project(), h = harness(); await h.official.test();
    service.updateProject(first.id, { platformUrl: first.platformUrl.replace("remote-session", "first-old") });
    service.updateProject(second.id, { platformUrl: second.platformUrl.replace("remote-session", "second-old") });
    expect(() => h.official.useBoundConversation(first.platformProjectId, context.avp_session_id)).toThrow();
    h.official.useBoundConversation(second.platformProjectId, context.avp_session_id, second.id);
    expect(service.getProject(first.id).platformUrl).toContain("first-old");
    expect(service.getProject(second.id).platformUrl).toBe(second.platformUrl);
  });
});
