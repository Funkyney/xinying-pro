import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Job, ProjectMode, ReferenceAsset } from "../src/shared/contracts";
import type { JsonObject } from "../src/main/official-mcp/transport";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { officialCreatePlanningContract } from "../src/main/official-mcp/documented-history";
import { officialDeclaredFunction, officialDeclaredModes, officialEffectiveParameters } from "../src/main/official-mcp/model-declaration";
import { mapOfficialDuration, parseOfficialDurationOptions } from "../src/main/official-mcp/duration-options";
import { planOfficialJob, type OfficialContext } from "../src/main/official-mcp/plan";
import { preflightOfficialRequest } from "../src/main/official-mcp/request-contract";
import { replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import { OFFICIAL_UPLOAD_MAX_SIZE_MB } from "../src/main/official-mcp/material-contract";

// Pinned read-only official responses only. No app data, runtime uploader,
// browser, credentials, model generation or remote service is used here.
const fixture = (name: string): JsonObject => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const observed = fixture("official-generation-models-20261214.json");
const create = fixture("official-generation-create-20261214.json");
const upload = fixture("official-generation-upload-20261214.json");
const models = Object.values(observed.model_config_list).flat() as JsonObject[];
const generation = [...observed.model_config_list.txt2img_config_list, ...observed.model_config_list.img2video_config_list] as JsonObject[];
const processing = observed.model_config_list.image_video_process_config_list as JsonObject[];
const document = officialCreatePlanningContract(create)!;
const context: OfficialContext = { context_ref: "offline-matrix", project_id: "catalog-project", avp_session_id: "catalog-session", mode: "capability" };
const targetUrl = "https://blueaivideo.com/avpAgent?projectId=catalog-project&sessionId=catalog-session";
const catalog = () => inspectGenerationModelCatalog(models, create);

/** Only required/mode-required synthetic identities are projected into a
 * request schema. Optional slot permutations are a separate slot audit; these
 * are not real files and never prove decoding or a successful generation. */
function projection(model: JsonObject, mode: ProjectMode, patch: JsonObject = {}) {
  const fn = officialDeclaredFunction(model)!;
  const params = officialEffectiveParameters(model, mode === "image-to-video" || mode === "first-last-frame");
  const references: ReferenceAsset[] = [];
  for (const slot of model.agent_schema.input_slots) {
    if (slot.slot === "prompt" || slot.slot === "document") continue;
    let count = slot.required ? Math.max(1, slot.min_count ?? 0) : slot.min_count ?? 0;
    if (mode === "image-to-video" && slot.slot === "firstFrame" || mode === "first-last-frame" && ["firstFrame", "tailFrame"].includes(slot.slot)) count = Math.max(1, count);
    for (let i = 0; i < count; i++) {
      const kind = ["firstFrame", "tailFrame"].includes(slot.slot) ? "image" : slot.slot;
      const extension = fn.inputConfig[`${slot.slot}Validation`]?.formats?.[0] ?? (kind === "image" ? "png" : kind === "audio" ? "mp3" : "mp4");
      const id = `${slot.slot}-${i}`;
      references.push({ id, projectId: "offline", sourceSharedMediaId: null, name: `${id}.${extension}`, filePath: `/never-read/${id}.${extension}`,
        mimeType: `${kind}/${extension}`, fileSize: 1024, sha256: id, position: references.length,
        role: slot.slot === "firstFrame" ? "first-frame" : slot.slot === "tailFrame" ? "last-frame" : "scene", createdAt: "" });
    }
  }
  const duration = params.duration ? parseOfficialDurationOptions(params.duration) : null;
  const task = { id: "offline-model-matrix", kind: "generation", promptSnapshot: "Offline schema projection only", references,
    parameters: { modelName: model.model_name, mode, platformUrl: targetUrl,
      aspectRatio: params.aspect?.options?.[0] ?? "retained-irrelevant-aspect", resolution: params.resolution?.options?.[0] ?? "retained-irrelevant-resolution",
      duration: duration?.fixed[0]?.seconds ?? duration?.special[0]?.value ?? (duration?.adaptive ? 0 : 5),
      videoFormat: params.output_format?.default === "mov" ? "mov" : "mp4", audioEnabled: params.generateAudio?.default === true,
      smartBalance: fn.outputConfig.enhance_video_hd?.default === true, promptOptimizer: fn.outputConfig.prompt_optimizer?.default === true,
      autoPortraitAudit: fn.outputConfig.auto_portrait_audit?.default === true, networkEnabled: false, draftMode: false, inspiration: {},
      materialOrder: references.map(reference => `reference:${reference.id}`), ...patch } } as unknown as Job;
  const before = structuredClone(task), plan = planOfficialJob(task, context, [model], document.properties, new Set(references.map(reference => reference.sha256)));
  return { task, before, plan, issue: plan.supported ? preflightOfficialRequest(create.request_schema, plan.body, plan.materials) : plan.reason };
}

afterEach(() => { replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); });

describe("complete December 14 official catalog regression: read-only compatibility is not verified generation", () => {
  it("discovers all 48 exact names and separates 41 generation / six processing mappings from the audio-only pending task", () => {
    const before = structuredClone({ observed, create, upload });
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("Offline fixture regression must never make a real request"); }));
    const result = catalog();
    expect(models).toHaveLength(48); expect(generation).toHaveLength(41); expect(processing).toHaveLength(7);
    expect(result).toHaveLength(48); expect(new Set(result.map(entry => entry.name)).size).toBe(48);
    expect(new Set(result.map(entry => entry.name))).toEqual(new Set(models.map(model => model.model_name)));
    expect(result.every(entry => entry.verifiedGeneration === false)).toBe(true);
    for (const model of generation) expect(result.find(entry => entry.name === model.model_name), model.model_name).toMatchObject({ status: "compatible", verifiedGeneration: false });
    for (const model of processing.filter(model => officialDeclaredFunction(model)?.inner_task_type !== "video-to-audio")) {
      expect(result.find(entry => entry.name === model.model_name), model.model_name).toMatchObject({ status: "compatible", verifiedGeneration: false });
    }
    const pending = result.filter(entry => entry.status !== "compatible");
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ name: "视频生音效 可灵", status: "needs-adaptation", outputKind: "unknown", verifiedGeneration: false });
    expect(pending[0].reason).toContain("输出类型"); expect(pending[0].profile).toBeUndefined();
    expect(result.filter(entry => entry.status === "compatible")).toHaveLength(47);
    expect(upload.api_code).toBe("material_upload_proxy");
    expect(upload.request_schema.properties.file.description).toContain(`≤${OFFICIAL_UPLOAD_MAX_SIZE_MB}MB`);
    expect({ observed, create, upload }).toEqual(before); expect(fetch).not.toHaveBeenCalled();
  });

  it.each(models.filter(model => officialDeclaredModes(model).length).map(model => [model.model_name, model]))("projects every exposed mode of %s through the complete CREATE schema without reading a file", (_name, model) => {
    const entry = inspectGenerationModelCatalog([model], create)[0];
    expect(entry.status, entry.reason).toBe("compatible");
    expect(entry.modes).toEqual(officialDeclaredModes(model));
    expect(entry.profile?.officialModelVariant).toBe(model.model_variant);
    expect(entry.profile?.officialTaskType).toBe(officialDeclaredFunction(model)?.inner_task_type);
    for (const mode of entry.modes) {
      const { task, before, plan, issue } = projection(model, mode);
      expect(plan, `${model.model_name}/${mode}: ${issue}`).toMatchObject({ supported: true, body: { model_variant: model.model_variant } });
      expect(issue, `${model.model_name}/${mode}`).toBeNull(); expect(task).toEqual(before);
      if (!plan.supported) throw Error(plan.reason);
      for (const key of ["aspect", "resolution", "duration"]) if (!model.agent_schema.params[key]) expect(plan.body).not.toHaveProperty(key);
      if (mode === "image-generation") for (const key of ["duration", "generateAudio", "output_format"]) expect(plan.body).not.toHaveProperty(key);
    }
  });

  it("retains Seedance 2.5's -1 verbatim, rejects implicit adaptive zero and preserves numeric-string / sparse wire durations", () => {
    const model = structuredClone(generation.find(model => model.model_name === "Seedance 2.5 全能参考")!);
    const actual = inspectGenerationModelCatalog([model], create)[0];
    expect(actual.profile).toMatchObject({ specialDurations: [-1], adaptiveDuration: false });
    expect(projection(model, "reference-to-video", { duration: -1 }).plan).toMatchObject({ supported: true, body: { duration: -1 } });
    expect(projection(model, "reference-to-video", { duration: 0 }).plan.supported).toBe(false);
    model.agent_schema.params.duration = { type: "enum", options: ["4", "8", "10"], default: "8" };
    model.function_list[0].outputConfig.durationList = { default: "8", list: ["4", "8", "10"] };
    const strings = inspectGenerationModelCatalog([model], create)[0];
    // The current pinned CREATE accepts number/null, not strings. A planner
    // preserving the model's wire type must therefore remain pending against
    // that complete schema, rather than coercing it to claim compatibility.
    expect(strings).toMatchObject({ status: "needs-adaptation", verifiedGeneration: false });
    const mapped = projection(model, "reference-to-video", { duration: 8 });
    expect(mapped.plan).toMatchObject({ supported: true, body: { duration: "8" } });
    expect(mapped.issue).not.toBeNull();
    // Explicit synthetic request-contract evolution, not newly observed API
    // evidence: strings become compatible only when CREATE also permits them.
    const acceptingStrings = structuredClone(create);
    acceptingStrings.request_schema.properties.duration = { anyOf: [{ type: "number" }, { type: "string" }, { type: "null" }] };
    const projected = inspectGenerationModelCatalog([model], acceptingStrings)[0];
    expect(projected).toMatchObject({ status: "compatible", verifiedGeneration: false, profile: { durations: [4, 8, 10] } });
    if (!mapped.plan.supported) throw Error(mapped.plan.reason);
    expect(preflightOfficialRequest(acceptingStrings.request_schema, mapped.plan.body, mapped.plan.materials)).toBeNull();
    expect(projection(model, "reference-to-video", { duration: 6 }).plan.supported).toBe(false);
    expect(mapOfficialDuration(model.agent_schema.params.duration, 6).supported).toBe(false);
    expect(projected.profile?.durations).not.toContain(6);
  });

  it("does not advertise base durations as universally available when a future first-frame rule replaces the duration list", () => {
    const model = structuredClone(generation.find(model => model.model_name === "MiniMax H3 首尾帧")!);
    expect(inspectGenerationModelCatalog([model], create)[0].status).toBe("compatible");
    model.agent_schema.params.duration.image_options = [4, 6, 8];
    model.function_list[0].outputConfig.durationList.image_options = [4, 6, 8];
    expect(officialEffectiveParameters(model, true).duration.options).toEqual([4, 6, 8]);
    expect(officialEffectiveParameters(model, false).duration.options).toContain(15);
    const result = inspectGenerationModelCatalog([model], create)[0];
    expect(result).toMatchObject({ status: "needs-adaptation", verifiedGeneration: false, reason: expect.stringContaining("时长选项不同") });
    expect(result.profile).toBeUndefined();
  });

  it.each(["unknown-required-model", "unknown-audit", "unknown-required-create"])("fails closed for %s instead of blessing a partially mapped contract", change => {
    const model = structuredClone(generation[0]), changed = structuredClone(create);
    if (change === "unknown-required-model") model.agent_schema.params.fixture_required_control = { type: "bool", supported: true, required: true };
    if (change === "unknown-audit") model.function_list[0].outputConfig.fixture_portrait_audit = { type: "bool", supported: true, default: true };
    if (change === "unknown-required-create") {
      changed.request_schema.properties.fixture_required_control = { type: "string" };
      changed.request_schema.required = [...(changed.request_schema.required ?? []), "fixture_required_control"];
    }
    const result = inspectGenerationModelCatalog([model], changed)[0];
    expect(result).toMatchObject({ status: "needs-adaptation", verifiedGeneration: false });
    expect(result.profile).toBeUndefined(); expect(result.reason).toBeTruthy();
  });

  it("keeps a model compatible at confirmed defaults without advertising unverified toggles or alternate output containers", () => {
    const model = generation.find(model => model.model_name === "Seedance 2.0 全能参考")!;
    const entry = inspectGenerationModelCatalog([model], create)[0];
    expect(entry).toMatchObject({ status: "compatible", verifiedGeneration: false });
    expect(entry.profile?.controlDefaults?.smartBalance).toBe(true);
    expect(entry.profile?.controlSupport?.smartBalance).toBe(false);
    expect(entry.reason).toContain("官方默认值");
    expect(projection(model, "reference-to-video", { smartBalance: true }).plan.supported).toBe(true);
    expect(projection(model, "reference-to-video", { smartBalance: false }).plan.supported).toBe(false);
    expect(entry.profile?.videoFormats).toEqual(["mp4"]);
    expect(entry.profile?.parameterSupport?.videoFormat).toBe(false);
    expect(projection(model, "reference-to-video", { videoFormat: "mov" }).plan.supported).toBe(false);
  });

  it("discloses Wan's optional document limitation and refuses a document-required or document-disguised-as-image task", () => {
    const model = structuredClone(generation.find(model => model.model_name === "Wan 3.0 全能参考")!);
    const entry = inspectGenerationModelCatalog([model], create)[0];
    expect(entry).toMatchObject({ status: "compatible", verifiedGeneration: false });
    expect(entry.reason).toContain("文档参考尚未接入");
    expect(entry.profile?.materialLimits).toMatchObject({ maxTotal: 20, image: 10, video: 5, audio: 5 });
    expect(projection(model, "reference-to-video").plan.supported).toBe(true);
    const documentSlot = model.agent_schema.input_slots.find((slot: JsonObject) => slot.slot === "document");
    documentSlot.required = true;
    expect(inspectGenerationModelCatalog([model], create)[0]).toMatchObject({ status: "needs-adaptation", reason: expect.stringMatching(/文档|必填素材槽位/) });
    const task = projection(generation.find(model => model.model_name === "Wan 3.0 全能参考")!, "reference-to-video").task;
    task.references.push({ id: "not-an-image", projectId: "offline", sourceSharedMediaId: null, name: "fixture.pdf", filePath: "/never-read/fixture.pdf", mimeType: "application/pdf",
      fileSize: 1024, sha256: "synthetic-pdf", position: 0, role: "scene", createdAt: "" });
    task.parameters.materialOrder = ["reference:not-an-image"];
    expect(planOfficialJob(task, context, [generation.find(model => model.model_name === "Wan 3.0 全能参考")!], document.properties).supported).toBe(false);
  });
});
