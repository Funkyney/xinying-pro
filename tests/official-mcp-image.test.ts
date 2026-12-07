import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { parseDirectorManifest } from "../src/core/director-manifest";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { invalidOfficialTargets, validOfficialTargets, legacyOfficialTarget } from "./official-target-fixture";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { JobWorker } from "../src/main/job-worker";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";
import { context, job, reference } from "./official-mcp-fixture";
import { materialDetailDoc } from "./official-material-fixture";
import { officialImageModels20261207 } from "./official-image-models-20261207-fixture";
import { pngImageFixture } from "./fixtures/png-image";

// Projection of real read-only model_list and task_detail contracts, 2026-11-27.
const imageModel = {
  model_name: "GPT Image 2 稳定版", model_variant: "gpt-image-2:txt2img",
  agent_schema: { input_slots: [{ slot: "prompt", required: true, max_length: 32000 }, { slot: "image", required: false, max_count: 16 }],
    params: { aspect: { options: ["auto", "16:9", "9:16", "1:1"] }, resolution: { options: ["2K"] }, image_generation_numbers: { supported: true, options: [1, 2, 3, 4], default: 1 } } },
  function_list: [{ inner_task_type: "txt2img", inputConfig: { imageValidation: { maxSize: 15, formats: ["jpeg", "jpg", "png", "webp"] } }, outputConfig: {
    toolList: [{ type: "web_search", supported: false, default: false }], prompt_optimizer: { supported: false, default: null },
  } }],
};
// Synthetic success-path declaration, NOT a newly observed live text field.
const fields = Object.fromEntries(["model_variant", "prompt", "text", "aspect", "resolution", "image", "image_generation_numbers"].map(key => [key, {}]));
const imageJob = () => { const value = job(); return { ...value, parameters: { ...value.parameters, mode: "image-generation", modelName: imageModel.model_name, aspectRatio: "16:9", resolution: "2K", smartBalance: false, networkEnabled: false } }; };

describe("official image request equivalence", () => {
  it.each(officialImageModels20261207)("all image models use native image references: $model_name", model => {
    for (const autoPortraitAudit of [true, false]) {
      const task = imageJob(), params = model.agent_schema.params;
      Object.assign(task.parameters, { modelName: model.model_name, aspectRatio: params.aspect.default, resolution: params.resolution.default, autoPortraitAudit });
      task.references = [{ ...reference("person"), role: "character" }]; task.parameters.materialOrder = ["reference:person"];
      const before = structuredClone(task), plan = planOfficialJob(task, context, [model], { ...fields, auto_portrait_audit: false });
      // MidJourney currently declares maxSize:null. That independent upload
      // contract remains a refusal, never a video portrait-audit prerequisite.
      if (model.function_list[0].inputConfig.imageValidation.maxSize === null) {
        expect(plan, model.model_name).toMatchObject({ supported: false, reason: "官方模型未给出可验证的素材上传限制" });
      } else {
        expect(plan, model.model_name).toMatchObject({ supported: true, body: { model_variant: model.model_variant }, materials: [{ reference: { id: "person", role: "character" } }] });
        expect(plan.supported && plan.body).not.toHaveProperty("auto_portrait_audit");
      }
      expect(task).toEqual(before);
      task.references = [];
      task.parameters.conversationHistorySource = { remoteProjectId: context.project_id, sessionId: context.avp_session_id, eventId: "100", bindingId: "a".repeat(64),
        materials: [{ key: "image:0", kind: "image", name: "人物.png", label: "@图1", previewUrl: null, officialMaterialId: 501 }] };
      const cloudBefore = structuredClone(task), cloudPlan = planOfficialJob(task, context, [model], { ...fields, auto_portrait_audit: false });
      expect(cloudPlan, model.model_name).toMatchObject({ supported: true, body: { model_variant: model.model_variant }, materials: [{ kind: "image", value: { material_id: 501 } }] });
      expect(cloudPlan.supported && cloudPlan.body).not.toHaveProperty("auto_portrait_audit"); expect(task).toEqual(cloudBefore);
    }
  });
  it("includes the current declared project and session without introducing video controls", () => {
    const task = imageJob(), before = structuredClone(task);
    const result = planOfficialJob(task, context, [imageModel], { ...fields, project_id: { type: "string" }, avp_session_id: {} });
    expect(result).toMatchObject({ supported: true, body: { project_id: context.project_id, avp_session_id: context.avp_session_id,
      prompt: task.promptSnapshot } });
    if (result.supported) { expect(result.body).not.toHaveProperty("duration"); expect(result.body).not.toHaveProperty("generateAudio"); }
    expect(task).toEqual(before);
  });
  it.each(invalidOfficialTargets)("rejects an invalid image target: $name", ({ url }) => {
    const task = imageJob(); task.parameters.platformUrl = url;
    const before = structuredClone(task);
    expect(planOfficialJob(task, context, [imageModel], fields).supported).toBe(false);
    expect(task).toEqual(before);
  });
  it.each(validOfficialTargets)("preserves a valid image target %s", url => {
    const task = imageJob(); task.parameters.platformUrl = url;
    expect(planOfficialJob(task, context, [imageModel], fields).supported).toBe(true);
    expect(task.parameters.platformUrl).toBe(url);
  });
  it("rejects duplicate image function contracts rather than taking the first", () => {
    const model = structuredClone(imageModel); model.function_list.push(structuredClone(model.function_list[0]));
    expect(planOfficialJob(imageJob(), context, [model], fields).supported).toBe(false);
  });
  it("uses exact image model/prompt and one image per independently approved task, never video parameters", () => {
    const task = imageJob(); task.promptSnapshot = "  金属产品，保留原文。\n";
    const result = planOfficialJob(task, context, [imageModel], fields);
    expect(result).toEqual({ supported: true, materials: [], body: { model_variant: imageModel.model_variant, prompt: task.promptSnapshot, aspect: "16:9", resolution: "2K", image_generation_numbers: 1 } });
  });
  it.each(["720p", "auto"])("never replaces an unsupported %s resolution with an image default", resolution => {
    const task = imageJob(); task.parameters.resolution = resolution;
    expect(planOfficialJob(task, context, [imageModel], fields)).toMatchObject({ supported: false, reason: expect.stringContaining("resolution") });
  });
  it("declines ambiguous models and validates the prompt slot length", () => {
    expect(planOfficialJob(imageJob(), context, [imageModel, structuredClone(imageModel)], fields)).toMatchObject({ supported: false, reason: expect.stringContaining("唯一") });
    const task = imageJob(); task.promptSnapshot = "x".repeat(32001);
    expect(planOfficialJob(task, context, [imageModel], fields)).toMatchObject({ supported: false, reason: expect.stringContaining("长度") });
  });
  it.each([true, false])("uses native txt2img references without requiring Seedance video portrait audit (legacy flag=%s)", autoPortraitAudit => {
    const task = imageJob(); task.references = [reference("a"), reference("b")]; task.parameters.materialOrder = ["reference:b", "reference:a"];
    task.parameters.autoPortraitAudit = autoPortraitAudit;
    const before = structuredClone(task), result = planOfficialJob(task, context, [imageModel], fields);
    expect(result.supported && result.materials.map(item => item.reference?.id)).toEqual(["b", "a"]);
    expect(result.supported && result.body).not.toHaveProperty("auto_portrait_audit"); expect(task).toEqual(before);
    task.references[0] = reference("a", "video");
    expect(planOfficialJob(task, context, [imageModel], fields)).toMatchObject({ supported: false, reason: expect.stringContaining("图片") });
  });
  it("rejects unexpressible network, optimizer, video-only and portrait settings before upload", () => {
    for (const patch of [{ networkEnabled: true }, { promptOptimizer: true }, { draftMode: true }, { smartBalance: true }, { portraitIds: ["p"] }, { inspiration: { camera: "fixed" } }]) {
      const task = imageJob(); Object.assign(task.parameters, patch);
      expect(planOfficialJob(task, context, [imageModel], fields).supported).toBe(false);
    }
  });
  it("requires an image-specific network request contract, not a video tools mapping", () => {
    const model = structuredClone(officialImageModels20261207.find(item => item.model_name === "Nanobanana 2.1 稳定版")!);
    const task = imageJob(); Object.assign(task.parameters, { modelName: model.model_name, resolution: "2K" });
    const before = structuredClone(task);
    for (const enabled of [true, false]) {
      task.parameters.networkEnabled = enabled;
      const result = planOfficialJob(task, context, [model], { ...fields, web_search: { type: "boolean" } });
      expect(result).toMatchObject({ supported: true, body: { web_search: enabled } });
      expect(result.supported && result.body).not.toHaveProperty("tools");
    }
    task.parameters.networkEnabled = true;
    for (const properties of [fields, { ...fields, tools: { type: "array" } }, { ...fields, web_search: { const: false } }]) {
      expect(planOfficialJob(task, context, [model], properties)).toMatchObject({ supported: false, reason: expect.stringContaining("联网") });
    }
    task.parameters.networkEnabled = false;
    expect(planOfficialJob(task, context, [model], fields)).toMatchObject({ supported: true });
    expect(task).toEqual(before);
  });
  it("omits unsupported image count and refuses a model which cannot explicitly select one when n is supported", () => {
    const model = structuredClone(imageModel);
    model.agent_schema.params.image_generation_numbers.supported = false;
    const result = planOfficialJob(imageJob(), context, [model], fields);
    expect(result.supported && result.body).not.toHaveProperty("image_generation_numbers");
    model.agent_schema.params.image_generation_numbers.supported = true; model.agent_schema.params.image_generation_numbers.options = [2, 4];
    expect(planOfficialJob(imageJob(), context, [model], fields)).toMatchObject({ supported: false, reason: expect.stringContaining("费用") });
  });
  it.each(["transparent", "opaque"])("passes explicit %s only when both live model and request contracts support it", background => {
    const model = structuredClone(imageModel) as any, task = imageJob();
    model.model_name = "GPT Image 2.5 Sunburst"; model.model_variant = "gpt-image-2.5-sunburst:txt2img";
    model.agent_schema.params.background_color = { supported: true, options: ["transparent", "opaque"], default: "opaque" };
    Object.assign(task.parameters, { modelName: model.model_name, imageBackground: background });
    expect(planOfficialJob(task, context, [model], { ...fields, background_color: {} })).toMatchObject({ supported: true, body: { background_color: background } });
    expect(planOfficialJob(task, context, [model], fields)).toMatchObject({ supported: false, reason: expect.stringContaining("背景") });
    model.agent_schema.params.background_color.supported = false;
    expect(planOfficialJob(task, context, [model], { ...fields, background_color: {} })).toMatchObject({ supported: false });
  });
  it("preserves a model-default image request without inventing background, seed or trim parameters", () => {
    const task = imageJob(); task.parameters.imageBackground = "default";
    const planned = planOfficialJob(task, context, [imageModel], fields);
    expect(planned.supported && planned.body).toEqual({ model_variant: imageModel.model_variant, prompt: task.promptSnapshot, aspect: "16:9", resolution: "2K", image_generation_numbers: 1 });
  });
  it.each([null, false, 0, "white", "Transparent", [0, 0, 0, 0]])("rejects invalid or image-processing background values %#", imageBackground => {
    const task = imageJob(); task.parameters.imageBackground = imageBackground;
    expect(planOfficialJob(task, context, [imageModel], { ...fields, background_color: {} })).toMatchObject({ supported: false, reason: expect.stringContaining("背景") });
  });
  it("does not infer model background support from request fields or old UI presets", () => {
    const task = imageJob(); task.parameters.imageBackground = "transparent";
    expect(planOfficialJob(task, context, [imageModel], { ...fields, background_color: {} })).toMatchObject({ supported: false, reason: expect.stringContaining("未关闭透明背景") });
    const model = structuredClone(imageModel) as any;
    model.agent_schema.params.background_color = { supported: true, options: ["opaque"], default: "opaque" };
    expect(planOfficialJob(task, context, [model], { ...fields, background_color: {} })).toMatchObject({ supported: false });
  });
});

describe("image proposals → shared executor → receipt → original image results (fixtures only)", () => {
  let root: string, db: XinyingDatabase, core: XinyingService;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-image-test-")); const paths = createAppPaths(root); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); db.close(); if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-image-test-")) fs.rmSync(root, { recursive: true, force: true }); });
  const project = () => core.createProject({ name: "图片验收", prompt: "真实产品摄影", modelName: imageModel.model_name, mode: "image-generation", aspectRatio: "16:9", resolution: "2K", networkEnabled: false,
    platformWorkspaceId: "team", platformProjectId: "catalog-project", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" });
  function harness(error = false, guard?: (job: any) => void, auditSupported = false) {
    let creates = 0, queries = 0;
    const outputs = [{ state: "ready", media_type: "image", url: "https://media.example/original-one.png" }];
    let detail: Record<string, any> | null = null;
    const runtime = { available: vi.fn(async () => true), upload: vi.fn(async () => 501), install: vi.fn() };
    const oauth = { store: { available: () => true, read: () => ({ clientId: "fixture-client" }) }, connecting: false };
    const callTool = vi.fn(async (name: string, args: Record<string, any> = {}) => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs" && args.api_code === "material_detail") return { data: materialDetailDoc() };
      if (name === "blue_exec_api" && args.api_code === "material_detail") return { data: { material_id: args.body.material_id, material_type: "image", material_name: "synthetic image", cdn_url: `https://media.example/material-${args.body.material_id}.png` } };
      if (name === "create_runtime_lease") return { lease_id: "fixture-only" };
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { properties: args.api_code === "model_list" ? { select_tag_list: {} } : args.api_code === "task_detail" ? { task_ids: {}, project_id: {} } : { ...fields, ...(auditSupported ? { auto_portrait_audit: {} } : {}) } } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") { expect(args.body).toEqual({ select_tag_list: ["图像生成"] }); const model = structuredClone(imageModel); if (auditSupported) Object.assign(model.function_list[0].outputConfig, { auto_portrait_audit: { supported: true } }); return { data: { models: [model] } }; }
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") { creates++; if (error) throw Error("fixture lost reply"); return { data: { id: 100 + creates, data: { base_task_id: 200 + creates, project_id: context.project_id, avp_session_id: context.avp_session_id } } }; }
      if (name === "blue_exec_api" && args.api_code === "task_detail") { queries++; return { data: [detail ?? { task_id: args.body.task_ids[0], event_id: args.body.task_ids[0] - 100, status: "SUCCESS", artifacts: outputs }] }; }
      throw Error(`Unexpected fixture ${name}:${args.api_code}`);
    });
    const official = new OfficialMcpService(core, oauth as any, runtime as any, { callTool, reset: vi.fn() }, guard);
    const web = { submitGeneration: vi.fn(), inspectGenerationJobs: vi.fn() };
    const worker = new JobWorker(core, official, guard);
    return { official, web, worker, runtime, oauth, callTool, outputs, counts: () => ({ creates, queries }), detail: (value: Record<string, any>) => { detail = value; } };
  }
  function serveImageContract(h: ReturnType<typeof harness>, contract: () => Record<string, any>) {
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => name === "blue_query_api_docs" && args.api_code === "t2v_session_task_create"
      ? { data: { api_code: args.api_code, operation: "create", request_schema: structuredClone(contract()) } } as any : original(name, args));
  }
  const auditedImageSchema = () => ({ properties: { ...fields, auto_portrait_audit: { const: true }, image: { type: "array", minItems: 1, maxItems: 16,
    items: { type: "object", required: ["material_id"], properties: { material_id: { type: "integer", minimum: 1 }, cdn_url: { type: "string" } }, additionalProperties: false } } }, required: ["prompt", "image", "auto_portrait_audit"] });
  it.each([true, false])("quick image edit preflight uses the native image contract, never uploads or creates (audit option declared=%s)", async supported => {
    db.db.prepare("INSERT OR REPLACE INTO settings (key,value_json,updated_at) VALUES (?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), "fixture");
    const p = project(), file = path.join(root, "edit.png"); fs.writeFileSync(file, "synthetic image"); core.addReferences(p.id, [file]);
    const candidate = core.submitGeneration(p.id), h = harness(false, undefined, supported);
    candidate.parameters.autoPortraitAudit = true;
    candidate.parameters.reuseSourceOfficialActor = crypto.createHash("sha256").update("fixture-client").digest("hex");
    if (supported) serveImageContract(h, auditedImageSchema);
    const before = core.listJobs();
    await expect(h.official.inspectImageEdit(candidate)).resolves.toBeUndefined();
    expect(core.listJobs()).toEqual(before); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.counts()).toEqual({ creates: 0, queries: 0 });
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    expect(candidate.parameters.autoPortraitAudit).toBe(true); expect((await h.official.status()).busy).toBe(false);
  });
  it("submits exactly once with a live-style required project_id, without losing the selected session", async () => {
    const p = project(), task = core.submitGeneration(p.id), h = harness();
    serveImageContract(h, () => ({ type: "object", required: ["model_variant", "project_id"],
      properties: { ...fields, project_id: { type: "string" }, avp_session_id: { type: "string" } } }));
    await (h.worker as any).processQueue();
    expect(core.getJob(task.id)).toMatchObject({ status: "running", parameters: { executionEngine: "official-mcp" } });
    expect(h.counts().creates).toBe(1);
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent).toMatchObject({ project_id: context.project_id, avp_session_id: context.avp_session_id, prompt: task.promptSnapshot });
    expect(h.web.submitGeneration).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("checks every image's live pixel limits before obtaining a lease or uploading even the first valid image", async () => {
    const p = project();
    for (const [name, width] of [["valid.png", 320], ["too-wide.png", 3841]] as const) {
      const file = path.join(root, name); fs.writeFileSync(file, pngImageFixture(name, width, 320)); core.addReferences(p.id, [file]);
    }
    const task = core.submitGeneration(p.id), h = harness(), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      const result: any = await original(name, args);
      if (name === "blue_exec_api" && args.api_code === "model_list") Object.assign(result.data.models[0].function_list[0].inputConfig.imageValidation,
        { ShortSiderange: [-1, 3840], LongSiderange: [-1, 3840] });
      return result;
    });
    await (h.worker as any).processQueue(); await (h.worker as any).processQueue();
    const observed = core.getJob(task.id);
    expect(observed.errorMessage).toContain("3841"); expect(observed.parameters.officialAttempt).toBeUndefined();
    expect(observed).toMatchObject({ status: "needs-human", retryCount: 0, errorCode: "OFFICIAL_IMAGE_REFERENCE_INVALID", nextRetryAt: null });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.counts().creates).toBe(0);
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    expect(h.web.submitGeneration).not.toHaveBeenCalled();
  });
  it.each(["3136x1344", "1344x3136", null])("checks image CREATE aspect normalization %j through the real worker without an extra submission", async normalized => {
    const p = core.updateProject(project().id, { aspectRatio: "21:9" }), task = core.submitGeneration(p.id), h = harness();
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      const result: any = await original(name, args);
      if (name === "blue_exec_api" && args.api_code === "model_list") result.data.models[0].agent_schema.params.aspect.options.push("21:9");
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") result.data.data.task_data = { input_params: { ...args.body, aspect: normalized } };
      return result;
    });
    await (h.worker as any).processQueue(); await (h.worker as any).processQueue();
    const current = core.getJob(task.id);
    expect(current.parameters.officialAttempt.body.aspect).toBe("21:9");
    if (normalized === "3136x1344") {
      expect(current).toMatchObject({ status: "running", platformTaskId: "official:201", parameters: { officialAttempt: { state: "accepted" }, officialReceipt: { taskId: 201 } } });
      expect(current.parameters.officialAttempt.receiptRejected).not.toBe(true);
    } else {
      expect(current).toMatchObject({ status: "needs-human", parameters: { officialAttempt: { receiptRejected: true } } });
      expect(current.parameters.officialReceipt).toBeUndefined();
    }
    expect(h.counts()).toEqual({ creates: 1, queries: 0 }); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.web.submitGeneration).not.toHaveBeenCalled();
  });
  it("sends only verified image identity while preserving the explicit automatic audit and image model", async () => {
    const p = project(), file = path.join(root, "image.png"); fs.writeFileSync(file, "synthetic image");
    core.addReferences(p.id, [file]); core.updateProject(p.id, { autoPortraitAudit: true });
    const task = core.submitGeneration(p.id), h = harness(false, undefined, true); serveImageContract(h, auditedImageSchema);
    await (h.worker as any).processQueue();
    expect(core.getJob(task.id)).toMatchObject({ status: "running", parameters: { autoPortraitAudit: true, officialUploadPending: null } });
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent).toMatchObject({ model_variant: imageModel.model_variant, prompt: task.promptSnapshot, auto_portrait_audit: true,
      image: [{ material_id: 501 }] });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.web.submitGeneration).not.toHaveBeenCalled();
  });
  it.each([299, 6336])("does not apply video portrait-library sizing to a %s px native image reference", async width => {
    const p = project(), file = path.join(root, "native-reference.png"), bytes = pngImageFixture("native", width, 400);
    fs.writeFileSync(file, bytes); core.addReferences(p.id, [file]); core.updateProject(p.id, { autoPortraitAudit: true });
    const task = core.submitGeneration(p.id), h = harness(false, undefined, true); serveImageContract(h, auditedImageSchema);
    await (h.worker as any).processQueue();
    const saved = core.getJob(task.id);
    expect(saved.status).toBe("running"); expect(saved.parameters.officialImageUploadCopies).toBeUndefined();
    expect(h.runtime.upload.mock.calls[0][0]).toBe(task.references[0].filePath);
    expect(fs.readFileSync(task.references[0].filePath)).toEqual(bytes); expect(saved.references).toEqual(task.references);
    expect(core.listJobEvents(task.id).some(event => event.code === "OFFICIAL_IMAGE_UPLOAD_RESIZED")).toBe(false);
    expect(h.counts().creates).toBe(1); expect(h.web.submitGeneration).not.toHaveBeenCalled();
  });
  it.each(invalidOfficialTargets)("stops a legacy invalid image target before any official or browser operation: $name", async ({ url }) => {
    const p = project(), queued = core.submitGeneration(p.id), h = harness(), before = core.getProject(p.id);
    const task = legacyOfficialTarget(core, queued.id, url);
    await (h.worker as any).processQueue(); await (h.worker as any).processQueue();
    expect(core.getJob(task.id)).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_TARGET_INVALID", retryCount: 0, parameters: task.parameters });
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(h.web.submitGeneration).not.toHaveBeenCalled(); expect(core.getProject(p.id)).toEqual(before);
  });
  it.each(["required", "enum", "count"])("stops an image %s contract mismatch before upload, without silently disabling audit", async problem => {
    const p = project(); core.updateProject(p.id, { autoPortraitAudit: true });
    for (const name of ["first.png", "second.png"]) { const file = path.join(root, name); fs.writeFileSync(file, name); core.addReferences(p.id, [file]); }
    const before = core.getProject(p.id), task = core.submitGeneration(p.id), h = harness(false, undefined, true), contract: Record<string, any> = auditedImageSchema();
    if (problem === "required") contract.required.push("new_field");
    if (problem === "enum") contract.properties.resolution = { enum: ["4K"] };
    if (problem === "count") contract.properties.image.maxItems = 1;
    serveImageContract(h, () => contract); await (h.worker as any).processQueue();
    expect(core.getJob(task.id)).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE", parameters: { autoPortraitAudit: true } });
    expect(core.getJob(task.id).parameters.officialAttempt).toBeUndefined(); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    expect(h.counts().creates).toBe(0); expect(h.web.submitGeneration).not.toHaveBeenCalled(); expect(core.getProject(p.id)).toEqual(before);
  });
  it("revalidates an image audit contract changed during upload without a paid attempt or video-web fallback", async () => {
    const p = project(), file = path.join(root, "image.png"); fs.writeFileSync(file, "fixture image"); core.addReferences(p.id, [file]); core.updateProject(p.id, { autoPortraitAudit: true });
    const task = core.submitGeneration(p.id), h = harness(false, undefined, true); let changed = false;
    serveImageContract(h, () => { const contract: Record<string, any> = auditedImageSchema(); if (changed) contract.properties.auto_portrait_audit = { const: false }; return contract; });
    h.runtime.upload.mockImplementationOnce(async () => { changed = true; return 501; });
    await (h.worker as any).processQueue(); await (h.worker as any).processQueue();
    const stopped = core.getJob(task.id);
    expect(stopped).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_REQUEST_CONTRACT_CHANGED", parameters: { autoPortraitAudit: true, executionEngine: "official-mcp", officialUploadPending: null } });
    expect(stopped.parameters.officialAttempt).toBeUndefined(); expect(stopped.platformTaskId).toBeNull();
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.counts().creates).toBe(0); expect(h.web.submitGeneration).not.toHaveBeenCalled();
    expect(stopped.promptSnapshot).toBe(task.promptSnapshot); expect(stopped.references).toEqual(task.references);
  });
  it("validates an image manifest and completes a three-task AI batch without model calls or video web operations", async () => {
    const p = project(), store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x });
    const conversation = store.create(p.id).conversation.id, workspace = new AiWorkspaceService(store, db), plans = new AiGenerationPlanService(store, workspace, core);
    const plan = plans.save(conversation, { prompt: "  产品摄影，不改写。\n", count: 3, materials: [], settings: { mode: "image-generation" } }, 0);
    expect(parseDirectorManifest(plan.manifest).settings?.mode).toBe("image-generation");
    let submissions: AiGenerationSubmissionService;
    const h = harness(false, job => submissions.assertJobAllowed(job));
    submissions = new AiGenerationSubmissionService(store, workspace, plans, core, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 2000, sleep: async () => { await (h.worker as any).processQueue(); } });
    const started = submissions.start(conversation, plan.revision, true); await submissions.drain();
    expect(submissions.latest(conversation)).toMatchObject({ id: started.id, status: "submitted", successBoundary: "heart-generating", count: 3 });
    expect(submissions.start(conversation, plan.revision, true).id).toBe(started.id);
    expect(h.counts()).toEqual({ creates: 3, queries: 0 }); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.web.submitGeneration).not.toHaveBeenCalled();
    const bodies = h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create").map(([, args]) => args.body);
    expect(bodies.every(body => body.prompt === plan.manifest.prompt && body.image_generation_numbers === 1 && !("duration" in body) && !("generateAudio" in body) && !("output_format" in body))).toBe(true);
    await submissions.shutdown();
  });
  it("keeps unknown image submissions un-replayed and never changes to the video browser", async () => {
    const task = core.submitGeneration(project().id), h = harness(true);
    await (h.worker as any).processQueue(); await (h.worker as any).processQueue();
    expect(core.getJob(task.id)).toMatchObject({ status: "needs-human", parameters: { executionEngine: "official-mcp", officialAttempt: { body: { model_variant: imageModel.model_variant } } } });
    await expect(h.official.submitIfSupported(core.getJob(task.id))).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    expect(h.counts()).toEqual({ creates: 1, queries: 0 }); expect(h.web.submitGeneration).not.toHaveBeenCalled();
  });
  it("submits native image references without video audit, but still stops when the official channel is absent", async () => {
    const p = project(), image = path.join(root, "ref.png"); fs.writeFileSync(image, "fixture"); core.addReferences(p.id, [image]); core.updateProject(p.id, { autoPortraitAudit: true });
    const task = core.submitGeneration(p.id), h = harness(); await (h.worker as any).processQueue();
    expect(core.getJob(task.id)).toMatchObject({ status: "running", parameters: { officialAttempt: { state: "accepted" }, autoPortraitAudit: true } });
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create")![1].body;
    expect(sent).toMatchObject({ model_variant: imageModel.model_variant, image: [{ material_id: 501 }] }); expect(sent).not.toHaveProperty("auto_portrait_audit");
    expect(h.counts().creates).toBe(1); expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.web.submitGeneration).not.toHaveBeenCalled();
    core.updateProject(p.id, { portraitIds: [] }); core.removeReference(core.listReferences(p.id)[0].id);
    const next = core.submitGeneration(p.id), worker = new JobWorker(core);
    await (worker as any).processQueue(); expect(core.getJob(next.id).status).toBe("needs-human"); expect(h.web.submitGeneration).not.toHaveBeenCalled();
  });
  it("preserves every original, image media type and independent export for a multi-image result", async () => {
    const task = core.submitGeneration(project().id), h = harness();
    h.outputs[0].url = "https://test.bluemediacdn.com/original-one.png";
    h.outputs.push({ state: "ready", media_type: "image", url: "https://test.bluemediacdn.com/original-two.webp" });
    await (h.worker as any).processQueue(); expect(h.counts().queries).toBe(0);
    await h.worker.refreshGenerationJobs([task.id]);
    expect(core.getJob(task.id).status).toBe("completed");
    const results = core.listResults(task.projectId!); expect(results).toHaveLength(2); expect(results.every(result => result.mediaKind === "image")).toBe(true);
    const second = results.find(result => result.outputUrl?.endsWith("two.webp"))!;
    const first = results.find(result => result.outputUrl?.endsWith("one.png"))!;
    expect(second.name.endsWith(".webp")).toBe(true); core.markResults([second.id], true); expect(core.getResult(first.id).marked).toBe(false);
    const firstBytes = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from("FIRST ORIGINAL")]);
    const secondBytes = Buffer.from("RIFF....WEBPSECOND ORIGINAL");
    const fetch = vi.fn(async (url: unknown) => new Response(String(url).includes("two.webp") ? secondBytes : firstBytes)); vi.stubGlobal("fetch", fetch);
    const destination = path.join(root, "export-two.webp"); await core.exportResult(second.id, destination);
    expect(fs.readFileSync(destination)).toEqual(secondBytes); expect(fetch.mock.calls[0][0].toString()).toBe(second.outputUrl);
    expect(core.getJob(task.id).outputPath).toBeNull(); expect(core.listResults(task.projectId!)).toHaveLength(2);
    await core.exportResult(first.id, path.join(root, "export-one.png")); expect(fs.readFileSync(path.join(root, "export-one.png"))).toEqual(firstBytes);
  });
  const reuseInput = (prompt: string) => ({ requestId: crypto.randomUUID(), prompt, modelName: imageModel.model_name, mode: "image-generation" as const, aspectRatio: "9:16", resolution: "2K", count: 2, duration: 5, audioEnabled: true, videoFormat: "mp4" as const, networkEnabled: false });
  it("re-edits an original image through the shared worker with new receipts, not old paid-request state", async () => {
    const p = project(), original = core.submitGeneration(p.id), h = harness();
    await (h.worker as any).processQueue(); await h.worker.refreshGenerationJobs([original.id]);
    const result = core.listResults(p.id)[0], input = reuseInput("  新图片提示词。\n"), batch = core.submitResultReuse(result.id, input);
    expect(batch.jobs.every(job => !job.parameters.officialReceipt && !job.parameters.officialAttempt)).toBe(true);
    await (h.worker as any).processQueue(); await (h.worker as any).processQueue();
    expect(h.counts()).toEqual({ creates: 3, queries: 1 });
    const jobs = batch.jobs.map(job => core.getJob(job.id));
    expect(jobs.map(job => job.platformTaskId)).toEqual(["official:202", "official:203"]); expect(jobs.every(job => job.status === "running")).toBe(true);
    const bodies = h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_create").slice(1).map(([, args]) => args.body);
    expect(bodies).toEqual([1, 2].map(() => ({ model_variant: imageModel.model_variant, prompt: input.prompt, aspect: "9:16", resolution: "2K", image_generation_numbers: 1 })));
    expect(core.submitResultReuse(result.id, input).deduplicated).toBe(true); await (h.worker as any).processQueue(); expect(h.counts().creates).toBe(3);
    expect(h.web.submitGeneration).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("does not turn off a reused image's audit when the later official contract cannot express it", async () => {
    // The first transport models a supported future contract. Reconnecting to
    // today's unsupported one must fail before any new upload/create.
    const p = project(), ref = path.join(root, "reference.png"); fs.writeFileSync(ref, "fixture image"); core.addReferences(p.id, [ref]); core.updateProject(p.id, { autoPortraitAudit: true });
    const original = core.submitGeneration(p.id), before = harness(false, undefined, true);
    await (before.worker as any).processQueue(); await before.worker.refreshGenerationJobs([original.id]); expect(core.getJob(original.id).status).toBe("completed");
    const result = core.listResults(p.id)[0], input = { ...reuseInput("新提示词 @图1"), count: 1 }, batch = core.submitResultReuse(result.id, input), later = harness(false, undefined, true);
    serveImageContract(later, () => ({ properties: fields }));
    await (later.worker as any).processQueue();
    expect(core.getJob(batch.jobs[0].id)).toMatchObject({ status: "needs-human", parameters: { autoPortraitAudit: true }, errorCode: "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE" });
    expect(later.counts().creates).toBe(0); expect(later.runtime.upload).not.toHaveBeenCalled(); expect(later.web.submitGeneration).not.toHaveBeenCalled();
  });
  it("never submits image reuse from a different official connection identity", async () => {
    const p = project(), original = core.submitGeneration(p.id), h = harness(); await (h.worker as any).processQueue(); await h.worker.refreshGenerationJobs([original.id]);
    const batch = core.submitResultReuse(core.listResults(p.id)[0].id, { ...reuseInput("新图片"), count: 1 });
    vi.spyOn(h.oauth.store, "read").mockReturnValue({ clientId: "different-client" }); await (h.worker as any).processQueue();
    expect(core.getJob(batch.jobs[0].id)).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_IMAGE_ROUTE_UNAVAILABLE" }); expect(h.counts().creates).toBe(1);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.web.submitGeneration).not.toHaveBeenCalled();
  });
  it("keeps a lost image re-edit receipt on the same unresolved task without another paid request", async () => {
    const p = project(), original = core.submitGeneration(p.id), h = harness(); await (h.worker as any).processQueue(); await h.worker.refreshGenerationJobs([original.id]);
    const result = core.listResults(p.id)[0], input = { ...reuseInput("图片复用回执丢失"), count: 1 }, batch = core.submitResultReuse(result.id, input), lost = harness(true);
    await (lost.worker as any).processQueue(); expect(core.getJob(batch.jobs[0].id)).toMatchObject({ status: "needs-human", parameters: { officialAttempt: { state: "sending" } } });
    expect(core.submitResultReuse(result.id, input)).toMatchObject({ deduplicated: true, jobs: [{ id: batch.jobs[0].id }] });
    await (lost.worker as any).processQueue(); await expect(lost.official.submitIfSupported(core.getJob(batch.jobs[0].id))).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
    expect(lost.counts().creates).toBe(1); expect(lost.web.submitGeneration).not.toHaveBeenCalled();
  });
  const age = (id: string) => core.updateJob(id, { lastCheckedAt: new Date(Date.now() - 20_000).toISOString() });
  it("returns at receipts first, then synchronizes one owned official result per low-priority tick without downloads", async () => {
    const p = project(), first = core.submitGeneration(p.id), h = harness(); await (h.worker as any).processQueue();
    const second = core.submitGeneration(p.id); await (h.worker as any).processQueue();
    expect(h.counts()).toEqual({ creates: 2, queries: 0 });
    await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(0);
    age(first.id); age(second.id);
    const fetch = vi.fn(() => { throw Error("No automatic download"); }); vi.stubGlobal("fetch", fetch);
    await (h.worker as any).monitorRunning();
    expect(h.counts()).toEqual({ creates: 2, queries: 1 }); expect(core.listResults(p.id)).toHaveLength(1);
    await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(2); expect(core.listResults(p.id)).toHaveLength(2);
    await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(2);
    expect(fetch).not.toHaveBeenCalled(); expect(h.web.inspectGenerationJobs).not.toHaveBeenCalled();
  });
  it("prioritizes queued submissions, requires the original actor, and keeps reads pinned when another context is selected", async () => {
    const p = project(), first = core.submitGeneration(p.id), h = harness(); await (h.worker as any).processQueue(); age(first.id);
    const second = core.submitGeneration(p.id);
    await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(0);
    await (h.worker as any).processQueue(); expect(core.getJob(second.id).status).toBe("running");
    expect(h.official.canInspectInBackground(core.getJob(first.id))).toBe(true);
    await h.official.configure(false); await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(0);
    await h.official.configure(true);
    const account = vi.spyOn(h.oauth.store, "read").mockReturnValue({ clientId: "different-account" });
    await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(0); account.mockRestore();
    const stored = db.db.prepare("SELECT value_json FROM settings WHERE key = 'official_mcp_context_v1'").get() as { value_json: string };
    const other = { ...JSON.parse(stored.value_json), context_ref: "different-context", avp_session_id: "different-session" };
    db.db.prepare("UPDATE settings SET value_json = ? WHERE key = 'official_mcp_context_v1'").run(JSON.stringify(other));
    await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(1);
    expect(core.getJob(first.id).status).toBe("completed");
    expect(JSON.parse((db.db.prepare("SELECT value_json FROM settings WHERE key = 'official_mcp_context_v1'").get() as any).value_json)).toEqual(other);
    expect(h.callTool).toHaveBeenCalledWith("get_current_context", { context_ref: context.context_ref });
    expect(h.callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
  });
  it("backs off failed read-only status checks without changing the accepted job into a retryable paid request", async () => {
    const first = core.submitGeneration(project().id), h = harness(); await (h.worker as any).processQueue(); age(first.id);
    h.detail({ task_id: 999, status: "SUCCESS", artifacts: [] });
    const timestamp = Date.now(), clock = vi.spyOn(Date, "now").mockReturnValue(timestamp);
    await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(1);
    clock.mockReturnValue(timestamp + 20_000); await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(1);
    clock.mockReturnValue(timestamp + 31_000); await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(2);
    expect(core.getJob(first.id)).toMatchObject({ status: "running", parameters: { officialAttempt: { state: "accepted" } } });
    expect(h.counts().creates).toBe(1); expect(h.web.submitGeneration).not.toHaveBeenCalled();
  });
  it("never rebinds a later workbench session when an old official result is still processing", async () => {
    const p = project(), first = core.submitGeneration(p.id), h = harness(); await (h.worker as any).processQueue(); age(first.id);
    const updated = core.updateProject(p.id, { platformUrl: p.platformUrl.replace("remote-session", "later-session"), prompt: "后来输入的新提示词" });
    h.detail({ task_id: 201, event_id: 101, status: "PROCESSING", artifacts: [] });
    await (h.worker as any).monitorRunning();
    expect(h.counts().queries).toBe(1); expect(core.getJob(first.id).status).toBe("running");
    expect(core.getProject(p.id)).toEqual(updated);
  });
  it("stops new monitor work and drains the actual pending query before data can be closed", async () => {
    const first = core.submitGeneration(project().id), h = harness(); await (h.worker as any).processQueue(); age(first.id);
    let release!: () => void, entered!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => { if (name === "blue_exec_api" && args.api_code === "task_detail") { entered(); await pending; } return original(name, args); });
    const monitor = (h.worker as any).monitorRunning(); await started; h.worker.stop();
    let drained = false; const drain = h.worker.drain().then(() => { drained = true; });
    try {
      await Promise.resolve(); expect(drained).toBe(false);
      await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(0);
    } finally { release(); await monitor; await drain; }
    expect(drained).toBe(true); expect(core.getJob(first.id).status).toBe("completed");
    await (h.worker as any).monitorRunning(); expect(h.counts().queries).toBe(1);
  });
  it.each([
    { task_id: 999, status: "SUCCESS", artifacts: [] },
    { task_id: 201, event_id: 999, status: "SUCCESS", artifacts: [] },
    { task_id: 201, event_id: 101, status: "SUCCESS", artifacts: [{ state: "ready", media_type: "video", url: "https://media.example/preview.mp4" }] },
    { task_id: 201, event_id: 101, status: "SUCCESS", artifacts: [{ state: "ready", media_type: "image", url: "" }] },
    { task_id: 201, event_id: 101, status: "SUCCESS", artifacts: [{ state: "pending", media_type: "image", url: "" }] },
  ])("does not mark mismatched/incomplete or pending originals as a completed image library result", async detail => {
    const task = core.submitGeneration(project().id), h = harness(); await (h.worker as any).processQueue(); h.detail(detail);
    await h.worker.refreshGenerationJobs([task.id]); expect(core.getJob(task.id).status).toBe("running"); expect(core.listResults(task.projectId!)).toHaveLength(0); expect(h.counts().creates).toBe(1);
  });
});
