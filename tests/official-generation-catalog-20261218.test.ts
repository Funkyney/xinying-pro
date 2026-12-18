import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { officialCreatePlanningContract } from "../src/main/official-mcp/documented-history";
import { mapOfficialDuration, parseOfficialDurationOptions } from "../src/main/official-mcp/duration-options";
import { planOfficialJob, type OfficialContext } from "../src/main/official-mcp/plan";
import { preflightOfficialRequest } from "../src/main/official-mcp/request-contract";
import { parseOfficialTaskResult } from "../src/main/official-mcp/results";
import { officialDeclaredModes } from "../src/main/official-mcp/model-declaration";
import { aiQuickGenerationSchema } from "../src/main/ai/quick-generation";
import { modelDurationSupported, modelDurationValues, replaceDynamicModelProfiles, validDynamicModelProfile } from "../src/shared/model-profiles";
import { defaultQuickOptions, quickOptionsIssue } from "../src/shared/ai-quick-generation";
import type { Job, ProjectMode, ReferenceAsset } from "../src/shared/contracts";
import type { JsonObject } from "../src/main/official-mcp/transport";

// Current official declarations captured read-only. Compatibility projections
// use synthetic references only and are not evidence of a paid generation.
const fixture = (name: string): JsonObject => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const full = fixture("official-generation-models-20261218.json");
const models = Object.values(full.data.model_config_list).flat() as JsonObject[];
const catalog = fixture("official-generation-catalog-capabilities-v1-20261218.json").data.items as JsonObject[];
const create = fixture("official-generation-create-20261218.json");
const liveArtifacts = fixture("official-model-live-artifacts-20261218.json");
const properties = officialCreatePlanningContract(create)!.properties;
const context: OfficialContext = { context_ref: "offline-current-catalog", project_id: "catalog-project", avp_session_id: "catalog-session", mode: "capability" };
const target = "https://blueaivideo.com/avpAgent?projectId=catalog-project&sessionId=catalog-session";
const current = inspectGenerationModelCatalog(models, create);
const model = (variant: string) => models.find(item => item.model_variant === variant)!;
function reference(index: number, kind: "image" | "video" | "audio" = "image"): ReferenceAsset {
  const extension = kind === "image" ? "png" : kind === "video" ? "mp4" : "mp3";
  return { id: `reference-${index}`, projectId: "offline", sourceSharedMediaId: null, name: `reference-${index}.${extension}`,
    filePath: `/not-read/reference-${index}.${extension}`, mimeType: `${kind}/${extension}`, fileSize: 1024, position: index,
    role: "scene", sha256: `synthetic-hash-${index}`, createdAt: "" };
}
function projection(variant: string, mode: ProjectMode, duration: number, references: ReferenceAsset[] = [], patch: JsonObject = {}, prompt = "A static unoccupied landscape. Offline projection.") {
  const selected = model(variant);
  const job = { id: "offline-current-catalog", kind: "generation", promptSnapshot: prompt, references,
    parameters: { modelName: selected.model_name, mode, platformUrl: target, aspectRatio: mode === "image-to-video" ? "自适应" : "16:9",
      resolution: "720p", duration, audioEnabled: true, draftMode: false, networkEnabled: false, videoFormat: "mp4",
      autoPortraitAudit: false, promptOptimizer: false, smartBalance: false, inspiration: {}, materialOrder: references.map(ref => `reference:${ref.id}`), ...patch } } as unknown as Job;
  const before = structuredClone(job);
  const plan = planOfficialJob(job, context, [selected], properties, new Set(references.map(ref => ref.sha256)));
  expect(job).toEqual(before);
  return plan;
}

afterEach(() => { replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); });

describe("December 18 current model directory compatibility, not generated-output verification", () => {
  it("checks all current exact models without files, mutations or network", () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("Offline declaration compatibility test must not call the network"); }));
    const before = structuredClone({ models, create, catalog });
    expect(models).toHaveLength(49);
    expect(catalog).toHaveLength(49);
    expect(models.map(model => model.model_variant).sort()).toEqual(catalog.map(model => model.id).sort());
    const entries = inspectGenerationModelCatalog(models, create);
    expect(entries).toHaveLength(49);
    for (const entry of entries) {
      expect(entry.verifiedGeneration).toBe(false);
      if (entry.status === "compatible") expect(validDynamicModelProfile(entry.profile), entry.name).toBe(true);
      else expect(entry.reason, entry.name).toBeTruthy();
    }
    expect({ models, create, catalog }).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("checks all generation and dedicated processing mappings without treating compatibility as paid generation", () => {
    expect(current.filter(entry => entry.status === "compatible")).toHaveLength(49);
    expect(current.filter(entry => entry.status !== "compatible")).toEqual([]);
    const layer = current.find(entry => entry.name === "Seedream 5.5 图层拆分")!;
    expect(layer).toMatchObject({ status: "compatible", verifiedGeneration: false });
    expect(layer.reason).toContain("max_output_images=12");
    expect(layer.reason).toContain("layer_text_recognition=false");
    expect(layer.reason).toContain("未提供这两个专用控件");
    expect(current.find(entry => entry.name === "视频生音效 可灵")).toMatchObject({ outputKind: "video", modes: ["reference-to-video"], verifiedGeneration: false });
    for (const name of ["HappyWan 全能参考", "HappyWan 首尾帧"]) {
      const entry = current.find(entry => entry.name === name)!;
      expect(entry, entry.reason).toMatchObject({ status: "compatible", verifiedGeneration: false, profile: { autoPortraitAuditSupported: false } });
      expect(entry.reason).toContain("该型号的官方服务端审核");
      expect(entry.reason).not.toContain("尚未核实角色库人像编号的授权范围");
    }
  });

  it.each(["pixverseV7:reference2video", "pixverseV7:img2video"])("maps every exact %s duration through the planner and full CREATE preflight", variant => {
    const selected = model(variant), entry = current.find(entry => entry.name === selected.model_name)!;
    expect(entry, entry.reason).toMatchObject({ status: "compatible", profile: { minDuration: 3, maxDuration: 60 } });
    const durations = Array.from({ length: 58 }, (_, index) => index + 3);
    expect(modelDurationValues(entry.profile!)).toEqual(durations);
    expect(parseOfficialDurationOptions(selected.agent_schema.params.duration).unmapped).toEqual([]);
    const mode = variant.endsWith(":img2video") ? "image-to-video" : "reference-to-video";
    for (const duration of durations) {
      expect(mapOfficialDuration(selected.agent_schema.params.duration, duration)).toEqual({ supported: true, canonical: duration });
      const plan = projection(variant, mode, duration, [reference(0)]);
      expect(plan, plan.supported ? "" : plan.reason).toMatchObject({ supported: true, body: { model_variant: variant, duration } });
      if (!plan.supported) throw Error(plan.reason);
      expect(preflightOfficialRequest(create.request_schema, plan.body, plan.materials)).toBeNull();
      expect(plan.body).not.toHaveProperty("auto_portrait_audit");
    }
    for (const duration of [-1, 0, 1, 2, 61, 3.5]) {
      expect(modelDurationSupported(entry.profile!, duration)).toBe(false);
      expect(projection(variant, mode, duration, [reference(0)]).supported).toBe(false);
    }
    expect(validDynamicModelProfile({ ...entry.profile!, maxDuration: 61, durations: [3, 61] })).toBe(false);
  });

  it("preserves PixVerse V7's required visual reference alternative, not text/audio-only", () => {
    const variant = "pixverseV7:reference2video";
    for (const refs of [[], [reference(0, "audio")]]) expect(projection(variant, "reference-to-video", 5, refs).supported).toBe(false);
    for (const refs of [[reference(0)], [reference(0, "video")], [reference(0), reference(1, "audio")]]) {
      const plan = projection(variant, "reference-to-video", 5, refs);
      expect(plan, plan.supported ? "" : plan.reason).toMatchObject({ supported: true });
    }
    expect(projection("pixverseV7:img2video", "text-to-video", 60).supported).toBe(true);
  });

  it("accepts the 60-second IPC shape while preserving exact HappyWan and Seedance model menus", () => {
    replaceDynamicModelProfiles("a".repeat(64), current.filter(entry => entry.profile).map(entry => entry.profile!), { projectId: "catalog-project", sessionId: "catalog-session" });
    const options = { ...defaultQuickOptions("video"), mode: "video" as const, modelName: "PixVerse V7 全能参考", aspectRatio: "16:9", resolution: "720p",
      duration: 60, audioEnabled: true, videoFormat: "mp4" as const, draftMode: false };
    const request = (duration: unknown) => ({ conversationId: randomUUID(), requestId: randomUUID(), text: "Offline current model", attachmentIds: [], expectedRevision: 0, options: { ...options, duration } });
    expect(aiQuickGenerationSchema.safeParse(request(60)).success).toBe(true);
    expect(aiQuickGenerationSchema.safeParse(request(61)).success).toBe(false);
    expect(quickOptionsIssue(options)).toBeNull();
    expect(quickOptionsIssue({ ...options, modelName: "HappyWan 首尾帧", duration: 46 })).toContain("明确支持");
    expect(quickOptionsIssue({ ...options, modelName: "Seedance 2.5 全能参考", duration: 60 })).toContain("明确支持");
    expect(mapOfficialDuration({ options: [3, 60] }, 46).supported).toBe(false);
    expect(mapOfficialDuration(model("happywan-prime:img2video").agent_schema.params.duration, 46).supported).toBe(false);
  });

  it("fails closed on unknown controls, audits, missing upload contracts and ambiguous exact names", () => {
    for (const change of ["audit", "required", "input", "count", "duplicate"] as const) {
      const selected = structuredClone(model("happywan-prime:img2video"));
      if (change === "audit") selected.function_list[0].outputConfig.other_portrait_audit = { supported: true, default: true };
      if (change === "required") selected.agent_schema.params.new_required_control = { type: "bool", required: true, supported: true };
      if (change === "input") selected.function_list[0].inputConfig = undefined;
      if (change === "count") selected.function_list[0].inputConfig.firstFrameValidation.maxCount = 2;
      const input = change === "duplicate" ? [selected, { ...structuredClone(selected), model_variant: "unknown:img2video" }] : [selected];
      const entries = inspectGenerationModelCatalog(input, create);
      expect(entries[0], change).toMatchObject({ status: "needs-adaptation", verifiedGeneration: false });
      expect(entries[0].profile, change).toBeUndefined();
    }
  });

  it("maps the declared Seedream 5.5 layer defaults and explicit bounded options without unrelated video fields", () => {
    const variant = "doubao-seedream-5-5-261028:img2layer";
    const initial = projection(variant, "image-generation", 8, [reference(0)], { resolution: "auto" }, "");
    expect(initial, initial.supported ? "" : initial.reason).toMatchObject({ supported: true,
      body: { model_variant: variant, resolution: "auto", max_output_images: 12, layer_text_recognition: false } });
    if (!initial.supported) throw Error(initial.reason);
    expect(preflightOfficialRequest(create.request_schema, initial.body, initial.materials)).toBeNull();
    for (const key of ["aspect", "duration", "generateAudio", "is_draft", "image_generation_numbers", "auto_portrait_audit"]) expect(initial.body).not.toHaveProperty(key);
    for (const max_output_images of [2, 12, 30]) for (const layer_text_recognition of [false, true]) {
      const plan = projection(variant, "image-generation", 8, [reference(0)], { resolution: "2K", max_output_images, layer_text_recognition });
      expect(plan, plan.supported ? "" : plan.reason).toMatchObject({ supported: true, body: { max_output_images, layer_text_recognition } });
      if (!plan.supported) throw Error(plan.reason);
      expect(preflightOfficialRequest(create.request_schema, plan.body, plan.materials)).toBeNull();
    }
    for (const max_output_images of [1, 31, 2.5, "12", [2, 30], null]) expect(projection(variant, "image-generation", 8, [reference(0)], { resolution: "auto", max_output_images }).supported).toBe(false);
    for (const layer_text_recognition of [0, "false", null, {}]) expect(projection(variant, "image-generation", 8, [reference(0)], { resolution: "auto", layer_text_recognition }).supported).toBe(false);
    for (const refs of [[], [reference(0), reference(1)]]) expect(projection(variant, "image-generation", 8, refs, { resolution: "auto" }).supported).toBe(false);
    expect(projection("doubao-seedream-5-5-261028:txt2img", "image-generation", 8, [], { resolution: "2K", max_output_images: 12 }).supported).toBe(false);
  });

  it.each(["missing-range", "float-range", "reversed-range", "default-outside", "range-conflict", "default-conflict", "boolean-default", "missing-output", "unknown-range-rule", "wrong-flow", "missing-request"])("does not relax layer-processing contracts for %s", issue => {
    const selected = structuredClone(model("doubao-seedream-5-5-261028:img2layer")), document = structuredClone(create);
    const params = selected.agent_schema.params, output = selected.function_list[0].outputConfig;
    if (issue === "missing-range") delete params.max_output_images.range;
    if (issue === "float-range") params.max_output_images.range = [2.5, 30];
    if (issue === "reversed-range") params.max_output_images.range = [30, 2];
    if (issue === "default-outside") params.max_output_images.default = 31;
    if (issue === "range-conflict") output.max_output_images.range = [2, 29];
    if (issue === "default-conflict") output.layer_text_recognition.default = true;
    if (issue === "boolean-default") params.layer_text_recognition.default = "false";
    if (issue === "missing-output") delete output.layer_text_recognition;
    if (issue === "unknown-range-rule") params.max_output_images.per_layer_authorization = true;
    if (issue === "wrong-flow") { selected.model_variant = "other:txt2img"; selected.function_list[0].inner_task_type = "txt2img"; }
    if (issue === "missing-request") delete document.request_schema.properties.max_output_images;
    const result = inspectGenerationModelCatalog([selected], document)[0];
    expect(result, issue).toMatchObject({ status: "needs-adaptation", verifiedGeneration: false });
    expect(result.profile).toBeUndefined();
  });

  it("maps only the reviewed Kling video-sound variant and preserves its required source video and omitted controls", () => {
    const variant = "kling-v2-1:video-to-audio", selected = model(variant);
    expect(officialDeclaredModes(selected)).toEqual(["reference-to-video"]);
    const unreviewed = { ...structuredClone(selected), model_variant: "other-provider:video-to-audio" };
    expect(officialDeclaredModes(unreviewed)).toEqual([]);
    expect(inspectGenerationModelCatalog([unreviewed], create)[0]).toMatchObject({ status: "needs-adaptation", outputKind: "unknown", verifiedGeneration: false });
    const entry = current.find(entry => entry.name === selected.model_name)!;
    expect(entry.profile).toMatchObject({ officialModelVariant: variant, outputKind: "video", catalogCategory: "视频处理",
      audioSupported: false, parameterSupport: { aspect: false, resolution: false, duration: false }, materialLimits: { video: 1, image: 0, audio: 0, maxVideoDurationSeconds: 20 } });
    const plan = projection(variant, "reference-to-video", 999, [reference(0, "video")], { audioEnabled: false });
    expect(plan, plan.supported ? "" : plan.reason).toMatchObject({ supported: true, body: { model_variant: variant } });
    if (!plan.supported) throw Error(plan.reason);
    for (const key of ["aspect", "resolution", "duration", "generateAudio", "auto_portrait_audit", "image_generation_numbers"]) expect(plan.body).not.toHaveProperty(key);
    expect(preflightOfficialRequest(create.request_schema, plan.body, plan.materials)).toBeNull();
    for (const refs of [[], [reference(0)], [reference(0, "audio")], [reference(0, "video"), reference(1, "video")]]) {
      expect(projection(variant, "reference-to-video", 5, refs, { audioEnabled: false }).supported).toBe(false);
    }
    expect(projection(variant, "reference-to-video", 5, [reference(0, "video")], { audioEnabled: false }, "").supported).toBe(false);
    expect(projection(variant, "reference-to-video", 5, [reference(0, "video")], { audioEnabled: false }, "x".repeat(201)).supported).toBe(false);
  });

  it("uses Kling's observed normalized video artifact, not raw auxiliary audio or guessed media conversions", () => {
    const observed = structuredClone(liveArtifacts.data[0]);
    expect(observed).toMatchObject({ task_id: 1001, status: "SUCCESS", task_type: "TASK_IMG2VIDEO", artifacts: [{ state: "ready", media_type: "video" }] });
    const job = { kind: "generation", parameters: { mode: "reference-to-video", modelName: "视频生音效 可灵" } } as unknown as Job;
    const receipt = { taskId: observed.task_id, projectId: "catalog-project", sessionId: "catalog-session" };
    const running = { status: "running" as const, platformTaskId: "official:1001", message: "Accepted fixture task" };
    const result = { code: 0, status: "success", data: [observed] };
    observed.result = { audios: [{ url: "https://media.example.test/auxiliary.mp3" }], videos: [{ url: "https://media.example.test/not-the-normalized-original.mp4" }] };
    const parsed = parseOfficialTaskResult(job, receipt, result, running);
    expect(parsed).toMatchObject({ outcome: { status: "completed", outputUrl: observed.artifacts[0].url }, outputs: [{ mediaKind: "video", url: observed.artifacts[0].url }] });
    expect(parsed.outputs).toHaveLength(1);
    // No current normalized contract includes auxiliary audio. Keep the
    // original-only type gate strict even for this reviewed video processor.
    for (const media_type of ["audio", "image", "document"]) {
      const wrong = structuredClone(result); wrong.data[0].artifacts[0].media_type = media_type;
      expect(() => parseOfficialTaskResult(job, receipt, wrong, running)).toThrow();
    }
    const mixed = structuredClone(result); mixed.data[0].artifacts.push({ state: "ready", media_type: "audio", url: "https://media.example.test/auxiliary.mp3" });
    expect(() => parseOfficialTaskResult(job, receipt, mixed, running)).toThrow();
    const rawOnly = structuredClone(result); rawOnly.data[0].artifacts = [];
    expect(() => parseOfficialTaskResult(job, receipt, rawOnly, running)).toThrow();
  });
});
