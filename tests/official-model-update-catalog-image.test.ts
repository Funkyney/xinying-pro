import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { Job, ReferenceAsset } from "../src/shared/contracts";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { officialModelAdaptationFailure } from "../src/main/official-mcp/model-adaptation-contract";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { assertNativeImageConstraints, officialImageConstraints } from "../src/main/official-mcp/image-constraints";
import { imageUpscaleDimensionFailure, OFFICIAL_IMAGE_UPSCALE_VARIANT } from "../src/main/official-mcp/image-upscale";
import { DEFAULT_AI_GENERATION_MODELS } from "../src/shared/ai-generation-models";
import { validDynamicModelProfile } from "../src/shared/model-profiles";
import { IMAGE_BACKGROUNDS, imageBackgroundLabel } from "../src/shared/image-background";

const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/official-generation-model-update-20261223.json"), "utf8"));
const catalog = new Map<string, any>(fixture.catalog.map((item: any) => [item.id, item]));
const models: any[] = fixture.models.map((model: any) => {
  const item = catalog.get(model.model_variant);
  if (!item || JSON.stringify(item.params.agent_schema) !== JSON.stringify(model.agent_schema)) throw Error("Exact catalog/legacy schema fixture mismatch");
  return { ...model, __catalog: { id: item.id, use: item.use, access: item.access, category: item.category } };
});
const document = fixture.createDocument, properties = document.request_schema.properties;
const context = { context_ref: "offline-catalog", project_id: "catalog-project", avp_session_id: "catalog-session", mode: "capability" as const };
const upscale = models.find(model => model.model_variant === OFFICIAL_IMAGE_UPSCALE_VARIANT);
function imageJob(model: any, count: number, patch: Record<string, unknown> = {}): Job {
  const references = Array.from({ length: count }, (_, index) => ({ id: `image-${index}`, projectId: "local", sourceSharedMediaId: null,
    name: `image-${index}.png`, filePath: `/not-read/image-${index}.png`, mimeType: "image/png", fileSize: 1024,
    sha256: `offline-image-${index}`, position: index, role: "scene", createdAt: "" } as ReferenceAsset));
  return { id: "offline-image-plan", promptSnapshot: "", kind: "generation", references, parameters: {
    mode: "image-generation", modelName: model.model_name, aspectRatio: "16:9", resolution: "8K", imageBackground: "default", imageOutputFormat: "default",
    networkEnabled: false, draftMode: false, smartBalance: false, promptOptimizer: false, videoFormat: "mp4", inspiration: {},
    platformUrl: "https://blueaivideo.com/avpAgent?projectId=catalog-project&sessionId=catalog-session", materialOrder: references.map(item => `reference:${item.id}`), ...patch,
  } } as unknown as Job;
}

describe("actual current 58-model read-only declaration compatibility", () => {
  it("passes all exact 58 current declarations through actual planner/schema probes, not generation", () => {
    const entries = inspectGenerationModelCatalog(models, document);
    expect(entries).toHaveLength(58);
    expect(entries.filter(entry => entry.status !== "compatible").map(entry => ({ name: entry.name, status: entry.status, reason: entry.reason }))).toEqual([]);
    expect(entries.every(entry => entry.verifiedGeneration === false && entry.profile?.officialApiCode === "generation_submit")).toBe(true);
  }, 20_000);
  it.each(["Nanobanana 3 稳定版", "Nanobanana 3 实验版"])("projects all actual %s ratios, resolutions, references and auto background", name => {
    const entry = inspectGenerationModelCatalog(models.filter(model => model.model_name === name), document)[0];
    expect(entry.status).toBe("compatible");
    expect(entry.profile?.aspectRatios).toEqual(["1:1", "3:2", "2:3", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9", "1:4", "4:1", "1:8", "8:1"]);
    expect(entry.profile?.resolutions).toEqual(["1K", "2K", "4K", "8K"]);
    expect(entry.profile?.materialLimits.image).toBe(14); expect(entry.profile?.imageBackgrounds).toEqual(["auto", "transparent", "opaque"]);
    expect(validDynamicModelProfile(entry.profile)).toBe(true);
    const model = models.find(model => model.model_name === name);
    for (const background of ["auto", "opaque", "transparent"]) for (const ratio of ["8:1", "1:8"]) {
      const result = planOfficialJob(imageJob(model, 0, { imageBackground: background, aspectRatio: ratio, resolution: "8K" }), context, [model], properties);
      // Text generation still requires a prompt; processing is the only no-prompt path.
      expect(result.supported).toBe(false);
      const task = imageJob(model, 0, { imageBackground: background, aspectRatio: ratio, resolution: "8K" }); task.promptSnapshot = "Synthetic offline contract prompt";
      const valid = planOfficialJob(task, context, [model], properties);
      expect(valid.supported).toBe(true); if (valid.supported) expect(valid.body).toMatchObject({ background_color: background, aspect: ratio, resolution: "8K" });
    }
  });
  it("does not create new API hints for legacy fixtures or change the human's saved default model", () => {
    const seedream = fixture.models.find((model: any) => model.model_name === "Seedream 5.5");
    expect(inspectGenerationModelCatalog([seedream], document)[0].profile?.officialApiCode).toBeUndefined();
    expect(DEFAULT_AI_GENERATION_MODELS.imageModel).toBe("Nanobanana 2.1 稳定版");
    expect(IMAGE_BACKGROUNDS).toContain("auto"); expect(imageBackgroundLabel("auto")).toBe("自动背景");
  });
  it.each(["id", "route", "mode", "extra"])("rejects changed catalog routing metadata: %s", kind => {
    const model = structuredClone(models[0]);
    if (kind === "id") model.__catalog.id = "different:txt2img";
    if (kind === "route") model.__catalog.access[0].api_code = "unreviewed_create";
    if (kind === "mode") model.__catalog.access[0].mode = "sync";
    if (kind === "extra") model.__catalog.skipAudit = true;
    expect(officialModelAdaptationFailure(model, true)).not.toBeNull();
    expect(inspectGenerationModelCatalog([model], document)[0].status).toBe("needs-adaptation");
  });
  it("recognizes audio-only only as an explicit boolean on an audio slot", () => {
    const model = structuredClone(models.find(model => model.model_variant === "magi-2:reference2video"));
    expect(officialModelAdaptationFailure(model, true)).toBeNull();
    model.agent_schema.input_slots.find((slot: any) => slot.slot === "audio").allow_audio_only = "true";
    expect(officialModelAdaptationFailure(model, true)).toContain("音频");
    model.agent_schema.input_slots.find((slot: any) => slot.slot === "audio").allow_audio_only = true;
    model.agent_schema.input_slots[0].allow_audio_only = true;
    expect(officialModelAdaptationFailure(model, true)).toContain("音频");
  });
});

describe("catalog-confirmed no-prompt image upscale processing", () => {
  it.each([1, 14])("plans %s images without prompt/aspect/video fields and retains per-image ordering", count => {
    const result = planOfficialJob(imageJob(upscale, count), context, [upscale], properties);
    expect(result.supported).toBe(true);
    if (!result.supported) return;
    expect(result.materials).toHaveLength(count); expect(result.materials.map(item => item.sourceKey)).toEqual(Array.from({ length: count }, (_, index) => `reference:image-${index}`));
    expect(result.body).toMatchObject({ model_variant: OFFICIAL_IMAGE_UPSCALE_VARIANT, resolution: "8K" });
    for (const field of ["prompt", "aspect", "duration", "background_color", "generateAudio", "image_generation_numbers"]) expect(result.body).not.toHaveProperty(field);
    const entry = inspectGenerationModelCatalog([upscale], document)[0];
    expect(entry.status).toBe("compatible"); expect(entry.profile).toMatchObject({ promptRequired: false, parameterSupport: { aspect: false, resolution: true, duration: false } });
    expect(officialImageConstraints(upscale)?.aspectRatios).toEqual([]);
  });
  it.each([0, 15])("rejects %s images instead of inventing a text/image workflow", count => {
    expect(planOfficialJob(imageJob(upscale, count), context, [upscale], properties).supported).toBe(false);
  });
  it("rejects actual nonempty edit instructions or a changed prose-only 8K condition rather than silently omitting either", () => {
    const task = imageJob(upscale, 1); task.promptSnapshot = "把衣服改为西装";
    const edited = planOfficialJob(task, context, [upscale], properties);
    expect(edited.supported).toBe(false); if (!edited.supported) expect(edited.reason).toContain("不接受换衣");
    const changed = structuredClone(upscale); changed.agent_schema.params.resolution.tips = changed.agent_schema.params.resolution.tips.replace("210万", "300万");
    expect(officialModelAdaptationFailure(changed, true)).toContain("门限说明已变化");
    expect(planOfficialJob(imageJob(changed, 1), context, [changed], properties).supported).toBe(false);
  });
  it("requires the exact catalog use and access rather than trusting the :txt2img suffix", () => {
    for (const change of ["missing", "use", "id"]) {
      const model = structuredClone(upscale);
      if (change === "missing") delete model.__catalog;
      if (change === "use") model.__catalog.use = "txt2img";
      if (change === "id") model.__catalog.id = "unrelated:txt2img";
      expect(planOfficialJob(imageJob(model, 1), context, [model], properties).supported).toBe(false);
    }
  });
  it("enforces the exact 8K original-size OR condition without automatically creating an intermediate paid task", () => {
    expect(imageUpscaleDimensionFailure(upscale, "8K", 2100, 1000)).toBeUndefined();
    expect(imageUpscaleDimensionFailure(upscale, "8K", 4096, 16)).toBeUndefined();
    expect(imageUpscaleDimensionFailure(upscale, "8K", 2099, 1000)).toContain("210 万");
    expect(imageUpscaleDimensionFailure(upscale, "8K", 4095, 16)).toContain("未自动分两次收费");
    expect(imageUpscaleDimensionFailure(upscale, "8K", undefined, 4096)).toContain("真实宽高");
    expect(imageUpscaleDimensionFailure(upscale, undefined, 4096, 1000)).toContain("分辨率");
    expect(imageUpscaleDimensionFailure(upscale, "2K", 16, 16)).toBeUndefined();
    expect(imageUpscaleDimensionFailure(upscale, "4K", 16, 16)).toBeUndefined();
    expect(imageUpscaleDimensionFailure(models[0], "8K", 16, 16)).toBeUndefined();
  });
  it("checks actual local original pixels before any upload and never changes or upscales the input itself", async () => {
    const parent = fs.realpathSync(os.tmpdir()), prefix = "xinying-image-upscale-original-", folder = fs.mkdtempSync(path.join(parent, prefix));
    try {
      const reference = async (name: string, width: number, height: number): Promise<ReferenceAsset> => {
        const bytes = await sharp({ create: { width, height, channels: 3, background: "#507090" } }).png().toBuffer();
        const filePath = path.join(folder, name); fs.writeFileSync(filePath, bytes, { flag: "wx" });
        return { id: name, projectId: "offline", sourceSharedMediaId: null, name, filePath, mimeType: "image/png", fileSize: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"), position: 0, role: "scene", createdAt: "" };
      };
      const small = await reference("small.png", 16, 16), long = await reference("long.png", 4096, 512);
      await expect(assertNativeImageConstraints([small], upscale, () => {}, "8K")).rejects.toThrow("未自动分两次收费");
      await expect(assertNativeImageConstraints([small], upscale, () => {}, "2K")).resolves.toBeUndefined();
      await expect(assertNativeImageConstraints([long], upscale, () => {}, "8K")).resolves.toBeUndefined();
      await expect(assertNativeImageConstraints([long], upscale, () => {})).rejects.toThrow("目标分辨率");
      for (const item of [small, long]) expect(createHash("sha256").update(fs.readFileSync(item.filePath)).digest("hex")).toBe(item.sha256);
    } finally {
      expect(path.dirname(fs.realpathSync(folder))).toBe(parent); expect(path.basename(folder).startsWith(prefix)).toBe(true);
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
