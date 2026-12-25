import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { catalogCreateDocument, catalogImageModel, catalogVideoModel, catalogListDocument, catalogActiveResponse, catalogActiveSubmitDocument } from "./generation-model-catalog-fixture";
import { context } from "./official-mcp-fixture";
import { modelProfile, replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import { materialDetailDoc } from "./official-material-fixture";
import { pngImageFixture } from "./fixtures/png-image";
import { AiMediaProcessor } from "../src/main/ai/media";

describe("official catalog adapter boundary uses only current-scope read APIs", () => {
  let temporary: string, database: XinyingDatabase, core: XinyingService, official: OfficialMcpService;
  let currentContext: typeof context, actor: string, models: any[], failCategory: string | null;
  let callTool: ReturnType<typeof vi.fn>, runtime: any, oauth: any;
  const saveContext = () => database.db.prepare("INSERT OR REPLACE INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(currentContext), "fixture");
  const modelCalls = () => callTool.mock.calls.filter(([tool, args]) => tool === "blue_exec_api" && args.api_code === "model_list");
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-model-catalog-test-")); const paths = createAppPaths(temporary);
    database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    currentContext = structuredClone(context); actor = "synthetic-account-a"; models = [catalogImageModel(), catalogVideoModel()]; failCategory = null; saveContext();
    oauth = { store: { available: () => true, read: () => ({ clientId: actor }) }, connecting: false, connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() };
    runtime = { available: vi.fn(async () => true), install: vi.fn(), upload: vi.fn() };
    callTool = vi.fn(async (tool: string, args: any) => {
      if (tool === "get_current_context") return { active_context: currentContext };
      if (tool === "blue_query_api_docs" && args.api_code === "t2v_session_task_create") return { data: catalogCreateDocument() };
      if (tool === "blue_query_api_docs" && args.api_code === "model_list") return { data: { api_code: "model_list", operation: "query", request_schema: { type: "object", properties: { select_tag_list: { type: "array", items: { type: "string" } } } } } };
      if (tool === "blue_query_api_docs" && args.api_code === "model_catalog_list") return { data: catalogListDocument() };
      if (tool === "blue_query_api_docs" && args.api_code === "generation_submit") return { data: catalogActiveSubmitDocument() };
      if (tool === "blue_exec_api" && args.api_code === "model_catalog_list") return catalogActiveResponse(models, args.body.id);
      if (tool === "blue_exec_api" && args.api_code === "model_list") {
        if (args.body.select_tag_list[0] === failCategory) throw Error("Synthetic offline read");
        return { data: { models: structuredClone(models) } };
      }
      throw Error("Only model/doc/current-context reads are allowed; no generation/upload/runtime lease");
    });
    official = new OfficialMcpService(core, oauth, runtime, { callTool, reset: vi.fn() });
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No actual network"); }));
  });
  afterEach(() => {
    replaceDynamicModelProfiles(null, []); vi.restoreAllMocks(); vi.unstubAllGlobals(); database.close();
    const target = path.resolve(temporary); if (path.dirname(target) !== os.tmpdir() || !path.basename(target).startsWith("xinying-model-catalog-test-")) throw Error("Unexpected cleanup target");
    fs.rmSync(target, { recursive: true, force: true });
  });
  it("keeps status local, discovers the complete official directory read-only and forces an explicit refresh past memory TTL", async () => {
    expect(official.generationModelStatus().items).toEqual([]); expect(callTool).not.toHaveBeenCalled();
    const result = await official.refreshGenerationModels();
    expect(result.items).toHaveLength(2); expect(result.items.every(item => item.status === "compatible" && !item.verifiedGeneration)).toBe(true);
    expect(modelCalls().map(([, args]) => args.body.select_tag_list)).toEqual([["全部"]]);
    await official.refreshGenerationModels(); expect(modelCalls()).toHaveLength(2);
    expect(callTool.mock.calls.every(([tool, args]) => tool === "get_current_context" || tool === "blue_query_api_docs" || tool === "blue_exec_api" && ["model_list", "model_catalog_list"].includes(args.api_code))).toBe(true);
    expect(runtime.available).not.toHaveBeenCalled(); expect(runtime.upload).not.toHaveBeenCalled(); expect(runtime.install).not.toHaveBeenCalled(); expect(oauth.connect).not.toHaveBeenCalled();
    expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
  });
  it("keeps the previous complete persistent list when the complete directory read fails", async () => {
    const previous = await official.refreshGenerationModels(); failCategory = "全部";
    const result = await official.refreshGenerationModels(); expect(result).toMatchObject({ items: previous.items, checkedAt: previous.checkedAt, stale: true, error: expect.stringContaining("保留") });
    const restarted = new OfficialMcpService(core, oauth, runtime, { callTool, reset: vi.fn() });
    expect(restarted.generationModelStatus().items).toEqual(previous.items);
  });
  it.each(["create", "unknown-required-query-field"])("does not dispatch model_list when its declared read contract changes to %s", async failure => {
    const dispatch = callTool.getMockImplementation()!;
    callTool.mockImplementation(async (tool, args) => {
      if (tool === "blue_query_api_docs" && args.api_code === "model_list") {
        const result = await dispatch(tool, args);
        if (failure === "create") result.data.operation = "create";
        else { result.data.request_schema.properties.unmapped = { type: "string" }; result.data.request_schema.required = ["unmapped"]; }
        return result;
      }
      return dispatch(tool, args);
    });
    expect(await official.refreshGenerationModels()).toMatchObject({ items: [], stale: true, error: expect.stringContaining("未完成") });
    expect(modelCalls()).toHaveLength(0); expect(runtime.upload).not.toHaveBeenCalled(); expect(runtime.available).not.toHaveBeenCalled();
  });
  it("skips disabled automatic checks and yields to a queued generation without even reading docs", async () => {
    official.configureGenerationModels({ autoCheck: false }); await official.refreshGenerationModels({ automatic: true }); expect(callTool).not.toHaveBeenCalled();
    official.configureGenerationModels({ autoCheck: true }); vi.spyOn(core, "nextQueuedJob").mockReturnValue({ id: "synthetic-queued" } as any);
    await official.refreshGenerationModels({ automatic: true }); await official.refreshGenerationModels(); expect(callTool).not.toHaveBeenCalled();
  });
  it("separates account/project/session scopes, clears active dynamic names and restores only the original cache", async () => {
    const previous = await official.refreshGenerationModels(); expect(modelProfile(models[0].model_name)).toBeDefined();
    actor = "synthetic-account-b"; expect(official.generationModelStatus().items).toEqual([]); expect(modelProfile(models[0].model_name)).toBeUndefined();
    actor = "synthetic-account-a"; currentContext = { ...context, avp_session_id: "other" }; saveContext(); expect(official.generationModelStatus().items).toEqual([]);
    currentContext = structuredClone(context); saveContext(); expect(official.generationModelStatus().items).toEqual(previous.items); expect(modelProfile(models[0].model_name)).toBeDefined();
  });
  it("never executes from a compatible global profile when the actual job's current official schema now needs adaptation", async () => {
    await official.refreshGenerationModels();
    const p = core.createProject({ name: "Synthetic dynamic video", modelName: models[1].model_name, mode: "text-to-video", prompt: "Preserve prompt", duration: 4, resolution: "720p", aspectRatio: "16:9", audioEnabled: false, networkEnabled: false,
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" });
    const task = core.submitGeneration(p.id); models[1].agent_schema.params.new_paid_control = { required: true, default: "never-apply" };
    await expect(official.submitIfSupported(core.updateJob(task.id, { status: "submitting" }))).rejects.toMatchObject({ code: "OFFICIAL_ROUTE_UNAVAILABLE", message: expect.stringContaining("适配") });
    expect(modelCalls()).toHaveLength(2); expect(runtime.upload).not.toHaveBeenCalled();
    expect(callTool.mock.calls.some(([tool, args]) => tool === "blue_exec_api" && args.api_code === "t2v_session_task_create" || tool === "create_runtime_lease")).toBe(false);
  });
  function referenceModel(kind: "image" | "video") {
    const m = catalogVideoModel();
    m.model_variant = "fixture-reference:reference2video";
    m.function_list[0].inner_task_type = "reference2video";
    m.agent_schema.input_slots.push({ slot: kind, required: false, max_count: 2 });
    m.function_list[0].inputConfig[`${kind}Validation`] = kind === "image"
      ? { formats: ["png"], maxSize: 8, minAspectRatio: 1, maxAspectRatio: 1 }
      : { formats: ["mp4"], maxSize: 8, minDuration: 1, maxDuration: 8, limitTotalDuration: 10, minFrame: 24, maxFrame: 60 };
    models = [m];
    const dispatch = callTool.getMockImplementation()!;
    callTool.mockImplementation(async (tool, args) => {
      if (tool === "blue_query_api_docs" && args.api_code === "material_detail") return { data: materialDetailDoc() };
      if (tool === "blue_query_api_docs" && args.api_code === "t2v_session_task_create") {
        const document = catalogCreateDocument(); document.request_schema.properties.video = { type: "array", items: { type: "object" } };
        return { data: document };
      }
      return dispatch(tool, args);
    });
    return m;
  }
  function referenceTask(m: any, bytes: Buffer[]) {
    const p = core.createProject({ name: "Synthetic new model references", modelName: m.model_name, mode: "reference-to-video", prompt: "Keep prompt and exact references", duration: 4, resolution: "720p", aspectRatio: "16:9", audioEnabled: false, networkEnabled: false, autoPortraitAudit: false,
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" });
    const kind = m.agent_schema.input_slots[1].slot;
    for (const [i, value] of bytes.entries()) {
      const file = path.join(temporary, `reference-${i}.${kind === "image" ? "png" : "mp4"}`);
      fs.writeFileSync(file, value); core.addReferences(p.id, [file]);
    }
    const task = core.submitGeneration(p.id);
    for (const ref of task.references) database.db.prepare("INSERT OR REPLACE INTO media_analysis_cache(sha256,mime_type,contains_person,checked_at) VALUES(?,?,?,?)")
      .run(ref.sha256, ref.mimeType, 0, "synthetic-person-free-check");
    return core.updateJob(task.id, { status: "submitting" });
  }
  function expectNoMutationBoundary() {
    expect(runtime.available).not.toHaveBeenCalled(); expect(runtime.upload).not.toHaveBeenCalled(); expect(runtime.install).not.toHaveBeenCalled();
    expect(callTool.mock.calls.some(([tool, args]) => tool === "create_runtime_lease" || tool === "blue_exec_api" && !["model_list", "model_catalog_list"].includes(args.api_code))).toBe(false);
  }
  it("checks a new video model's decoded image geometry before preparing Runtime, uploading or creating", async () => {
    const m = referenceModel("image"); await official.refreshGenerationModels();
    const task = referenceTask(m, [pngImageFixture("valid", 320, 320), pngImageFixture("bad-ratio", 640, 320)]), before = core.getProject(task.projectId!);
    await expect(official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_MATERIAL_CONSTRAINT", message: expect.stringContaining("宽高比") });
    expectNoMutationBoundary(); expect(core.getProject(task.projectId!)).toEqual(before); expect(core.getJob(task.id).references).toEqual(task.references);
    expect(core.getJob(task.id).parameters.officialAttempt).toBeUndefined(); expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    { label: "individual duration", seconds: 9, fps: 30, count: 1, message: "实际时长" },
    { label: "frame rate", seconds: 4, fps: 12, count: 1, message: "帧率" },
    { label: "combined duration", seconds: 6, fps: 30, count: 2, message: "总时长" },
  ])("checks new-model video $label across the full batch before any upload", async ({ seconds, fps, count, message }) => {
    const m = referenceModel("video"); await official.refreshGenerationModels();
    const probe = vi.spyOn(AiMediaProcessor.prototype, "probe").mockResolvedValue({ kind: "video", format: "mp4", durationSeconds: seconds, frameRate: fps, width: 1280, height: 720 } as any);
    const task = referenceTask(m, Array.from({ length: count }, (_, i) => Buffer.from(`synthetic media ${i}; decoder mocked, not a real video`)));
    await expect(official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_MATERIAL_CONSTRAINT", message: expect.stringContaining(message) });
    expect(probe).toHaveBeenCalledTimes(count); expectNoMutationBoundary(); expect(core.getJob(task.id).parameters.officialAttempt).toBeUndefined();
  });
  it("allows a new-model locally verified batch through metadata checks without claiming a generation test", async () => {
    const m = referenceModel("image"); await official.refreshGenerationModels();
    const task = referenceTask(m, [pngImageFixture("valid", 320, 320)]);
    runtime.available.mockResolvedValue(false);
    await expect(official.submitIfSupported(task)).rejects.toMatchObject({ code: "OFFICIAL_ROUTE_UNAVAILABLE", message: expect.stringContaining("上传组件") });
    expect(runtime.available).toHaveBeenCalledOnce(); expect(runtime.upload).not.toHaveBeenCalled();
    expect(callTool.mock.calls.some(([tool, args]) => tool === "create_runtime_lease" || tool === "blue_exec_api" && !["model_list", "model_catalog_list"].includes(args.api_code))).toBe(false);
    expect(core.getJob(task.id).parameters.officialAttempt).toBeUndefined(); expect(fetch).not.toHaveBeenCalled();
  });
});
