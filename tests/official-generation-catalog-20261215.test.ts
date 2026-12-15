import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Job, ProjectMode, ReferenceAsset } from "../src/shared/contracts";
import type { JsonObject } from "../src/main/official-mcp/transport";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { officialCreatePlanningContract } from "../src/main/official-mcp/documented-history";
import { planOfficialJob, type OfficialContext } from "../src/main/official-mcp/plan";
import { preflightOfficialRequest } from "../src/main/official-mcp/request-contract";
import { imageDimensionFailure, officialImageConstraints } from "../src/main/official-mcp/image-constraints";
import { modelDurationValues, replaceDynamicModelProfiles, validDynamicModelProfile } from "../src/shared/model-profiles";

// Unmodified, read-only official declarations. Identities and files below are
// synthetic. A compatible projection is NOT evidence of a paid generation.
const fixture = (name: string): JsonObject => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const models = fixture("official-generation-models-20261215.json").models as JsonObject[];
const create = fixture("official-generation-create-20261215.json");
const properties = officialCreatePlanningContract(create)!.properties;
const context: OfficialContext = { context_ref: "offline-contract", project_id: "catalog-project", avp_session_id: "catalog-session", mode: "capability" };
const target = "https://blueaivideo.com/avpAgent?projectId=catalog-project&sessionId=catalog-session";
const catalog = () => inspectGenerationModelCatalog(models, create);
const model = (name: string) => models.find(item => item.model_name === name)!;
function reference(index: number, kind = "image"): ReferenceAsset {
  const ext = kind === "image" ? "png" : kind === "video" ? "mp4" : "mp3";
  return { id: `ref-${index}`, projectId: "offline", sourceSharedMediaId: null, name: `ref-${index}.${ext}`, filePath: `/never-read/ref-${index}.${ext}`,
    mimeType: `${kind}/${ext}`, fileSize: 1024, position: index, role: "scene", sha256: `hash-${index}`, createdAt: "" };
}
function projection(selected: JsonObject, mode: ProjectMode, patch: JsonObject = {}, refs: ReferenceAsset[] = []) {
  const p = selected.agent_schema.params;
  const references = refs.length ? refs : mode === "first-last-frame" ? [reference(0), reference(1)] : mode === "image-to-video" ? [reference(0)] : [];
  const job = { id: "offline-new-model", kind: "generation", promptSnapshot: "Read-only fixture projection", references,
    parameters: { mode, modelName: selected.model_name, platformUrl: target, aspectRatio: p.aspect.options[0], resolution: p.resolution.options[0],
      duration: p.duration?.default ?? 8, videoFormat: "mp4", imageBackground: "default", imageOutputFormat: "default", audioEnabled: p.generateAudio?.default === true,
      networkEnabled: false, autoPortraitAudit: false, draftMode: false, smartBalance: false, promptOptimizer: false, inspiration: {},
      materialOrder: references.map(ref => `reference:${ref.id}`), ...patch } } as unknown as Job;
  const before = structuredClone(job);
  const plan = planOfficialJob(job, context, [selected], properties, new Set(references.map(ref => ref.sha256)));
  expect(job).toEqual(before);
  return { plan, job, issue: plan.supported ? preflightOfficialRequest(create.request_schema, plan.body, plan.materials) : plan.reason };
}
afterEach(() => { replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); });

describe("December 15 target-model compatibility, not generated-output verification", () => {
  it("maps all four exact models with the complete current CREATE schema, without files or network", () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("This is an offline compatibility test"); }));
    const before = structuredClone({ models, create });
    const entries = catalog();
    expect(entries).toHaveLength(4);
    for (const entry of entries) {
      expect(entry, entry.reason).toMatchObject({ status: "compatible", verifiedGeneration: false });
      expect(validDynamicModelProfile(entry.profile)).toBe(true);
      expect(entry.profile?.officialModelVariant).toBe(model(entry.name).model_variant);
      for (const mode of entry.modes) {
        const result = projection(model(entry.name), mode);
        expect(result.plan, `${entry.name}/${mode}: ${result.issue}`).toMatchObject({ supported: true });
        expect(result.issue).toBeNull();
      }
    }
    expect({ models, create }).toEqual(before); expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["GPT Image 2.6 Flare", "GPT Image 2.6 Sunburst"])("preserves %s's exact image formats, size and reference rules", name => {
    const selected = model(name), entry = catalog().find(item => item.name === name)!;
    expect(entry.profile).toMatchObject({ outputKind: "image", imageOutputFormats: ["png", "gif"], defaultImageOutputFormat: "png", resolutions: ["2K", "4K"],
      materialLimits: { maxTotal: 16, image: 16, video: 0, audio: 0 } });
    for (const resolution of ["2K", "4K"]) for (const format of ["default", "png", "gif"]) {
      const { plan, issue } = projection(selected, "image-generation", { resolution, imageOutputFormat: format });
      expect(plan).toMatchObject({ supported: true, body: { model_variant: selected.model_variant, resolution, image_generation_numbers: 1 } });
      expect(issue).toBeNull();
      if (!plan.supported) throw Error(plan.reason);
      if (format !== "default") expect(plan.body.output_format).toBe(format);
      for (const key of ["duration", "generateAudio", "is_draft", "negative_prompt"]) expect(plan.body).not.toHaveProperty(key);
    }
    for (const imageOutputFormat of ["default", "png"]) expect(projection(selected, "image-generation", { imageBackground: "transparent", imageOutputFormat }).plan)
      .toMatchObject({ supported: true, body: { background_color: "transparent" } });
    expect(projection(selected, "image-generation", { imageBackground: "transparent", imageOutputFormat: "gif" }).plan.supported).toBe(false);
    expect(projection(selected, "image-generation", { imageOutputFormat: "jpeg" }).plan.supported).toBe(false);
    expect(projection(selected, "image-generation", {}, Array.from({ length: 16 }, (_, i) => reference(i))).plan.supported).toBe(true);
    expect(projection(selected, "image-generation", {}, Array.from({ length: 17 }, (_, i) => reference(i))).plan.supported).toBe(false);
    const gif = { ...reference(0), name: "ref.gif", mimeType: "image/gif" };
    expect(projection(selected, "image-generation", {}, [gif]).plan.supported).toBe(false);
    const limits = officialImageConstraints(selected)!;
    expect(limits).toMatchObject({ shortSide: [null, 3840], longSide: [null, 3840], maxFileSizeMB: 15 });
    expect(imageDimensionFailure(3840, 2160, limits)).toBeUndefined();
    expect(imageDimensionFailure(3841, 2160, limits)).toContain("长边");
  });

  it.each(["HappyWan 全能参考", "HappyWan 首尾帧"])("keeps %s's exact -1 and 2–45 menus, not an inferred 0–45 range", name => {
    const entry = catalog().find(item => item.name === name)!;
    expect(entry.profile).toMatchObject({ minDuration: 2, maxDuration: 45, durations: Array.from({ length: 44 }, (_, i) => i + 2), specialDurations: [-1], adaptiveDuration: false,
      resolutions: ["480p", "720p", "1080p"], audioSupported: true });
    expect(modelDurationValues(entry.profile!)).toEqual([-1, ...Array.from({ length: 44 }, (_, i) => i + 2)]);
    for (const duration of [-2, 0, 1, 46, 2.5]) expect(projection(model(name), entry.modes[0], { duration }).plan.supported).toBe(false);
    expect(entry.reason).toContain("人像");
    expect(entry.reason).toContain("GIF 参考尚未开放");
  });

  it("discloses PRO's total-reference and tail-only editor limits instead of claiming unsupported local workflows", () => {
    const entries = catalog();
    const reference = entries.find(entry => entry.name === "HappyWan 全能参考")!;
    expect(reference.profile?.materialLimits).toMatchObject({ maxTotal: 50, image: 50, video: 10, audio: 10, maxVideoDurationSeconds: 45, maxAudioDurationSeconds: 45 });
    expect(reference.reason).toContain("合计最多 50");
    expect(entries.find(entry => entry.name === "HappyWan 首尾帧")?.reason).toContain("仅尾帧入口");
  });

  it("keeps unknown formats, unknown audits, unsupported required fields and changed CREATE restrictions pending", () => {
    for (const change of ["format", "audit", "required", "create"] as const) {
      const changedModel = structuredClone(models[0]), changedCreate = structuredClone(create);
      if (change === "format") changedModel.agent_schema.params.output_format.options.push("unknown-format");
      if (change === "audit") changedModel.function_list[0].outputConfig.unknown_portrait_audit = { supported: true, default: true };
      if (change === "required") changedModel.agent_schema.params.required_control = { type: "bool", supported: true, required: true };
      if (change === "create") changedCreate.request_schema.properties.output_format = { type: "string", enum: ["png"] };
      const result = inspectGenerationModelCatalog([changedModel], changedCreate)[0];
      expect(result).toMatchObject({ status: "needs-adaptation", verifiedGeneration: false }); expect(result.profile).toBeUndefined();
    }
  });
});
