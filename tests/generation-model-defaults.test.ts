import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { GenerationModelCatalog } from "../src/main/official-mcp/generation-model-catalog";
import { modelProfile, replaceDynamicModelProfiles, validDynamicModelProfile, XINYING_MODEL_PROFILES, type XinyingModelProfile } from "../src/shared/model-profiles";
import { catalogCreateDocument, catalogImageModel, catalogVideoModel } from "./generation-model-catalog-fixture";

const videoModel = () => {
  const model = catalogVideoModel();
  model.agent_schema.params.aspect.default = "16:9";
  model.agent_schema.params.resolution.default = "720p";
  model.agent_schema.params.duration.default = 8;
  return model;
};
const inspect = (model = videoModel(), document = catalogCreateDocument()) => inspectGenerationModelCatalog([model], document)[0];
const profile = (): XinyingModelProfile => {
  const entry = inspect(); expect(entry.status).toBe("compatible"); return entry.profile!;
};
afterEach(() => { replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); });

describe("explicit official scalar defaults (read-only projection)", () => {
  it("projects exact declared defaults without changing enums, input declarations or saved values", () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network"); }));
    const model = videoModel(), before = structuredClone(model), entry = inspect(model);
    expect(entry).toMatchObject({ status: "compatible", verifiedGeneration: false,
      profile: { generationDefaults: { aspectRatio: "16:9", resolution: "720p", duration: 8, videoFormat: "mp4", draftMode: false }, durations: [4, 8] } });
    expect(model).toEqual(before); expect(fetch).not.toHaveBeenCalled();
  });

  it("does not invent defaults from the first menu option or from unsupported fields", () => {
    const model = catalogImageModel();
    expect(inspect(model).profile?.generationDefaults).toBeUndefined();
    model.agent_schema.params.aspect.default = "16:9";
    model.agent_schema.params.resolution.default = "2K";
    expect(inspect(model).profile?.generationDefaults).toEqual({ aspectRatio: "16:9", resolution: "2K" });
  });

  it("omits malformed or out-of-menu defaults rather than guessing a replacement", () => {
    const model = videoModel();
    model.agent_schema.params.aspect.default = "4:3";
    model.agent_schema.params.resolution.default = "4K";
    model.agent_schema.params.duration.default = 6;
    delete model.agent_schema.params.output_format.default;
    const entry = inspect(model);
    expect(entry.status).toBe("compatible"); expect(entry.profile?.generationDefaults).toEqual({ draftMode: false });
    expect(entry.profile?.durations).toEqual([4, 8]);
  });

  it.each([
    { options: [4, 8], declared: 8, expected: 8 },
    { options: ["4", "8"], declared: "8", expected: 8 },
    { options: [4, 8, "adaptive"], declared: "adaptive", expected: 0 },
    { options: [-1, 4, 8], declared: -1, expected: -1 },
    { options: ["-1", "4", "8"], declared: "-1", expected: -1 },
    { options: ["4", "8"], declared: 8, expected: undefined },
    { options: [4, 8], declared: "8", expected: undefined },
  ])("maps only the exact official duration default $declared in $options", ({ options, declared, expected }) => {
    const model = videoModel(); model.agent_schema.params.duration = { options, default: declared };
    const document = catalogCreateDocument(); document.request_schema.properties.duration = { type: ["integer", "string"] };
    const entry = inspect(model, document); expect(entry.status, entry.reason).toBe("compatible");
    expect(entry.profile?.generationDefaults?.duration).toBe(expected);
  });

  it("does not pretend Kling's text default is valid in its adaptive-only first-frame menu", () => {
    const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/official-generation-model-update-20261223.json"), "utf8"));
    const model = fixture.models.find((item: { model_variant: string }) => item.model_variant === "kling-v4-5-preview:img2video");
    const before = structuredClone(model);
    const entry = inspectGenerationModelCatalog([model], fixture.createDocument)[0];
    expect(entry.status, entry.reason).toBe("compatible");
    expect(entry.profile?.generationDefaults).toEqual({ aspectRatio: "16:9", resolution: "1080p", duration: 30, draftMode: false });
    expect(entry.profile?.draftModeSupported).toBe(true);
    expect(entry.profile?.imageAspectRatios).toEqual(["自适应"]); expect(model).toEqual(before);
    model.agent_schema.params.aspect.default = "adaptive";
    const linked = inspectGenerationModelCatalog([model], fixture.createDocument)[0];
    expect(linked.status, linked.reason).toBe("compatible");
    expect(linked.profile?.generationDefaults).toMatchObject({ aspectRatio: "自适应", imageAspectRatio: "自适应" });
  });

  it("retains an explicit fixed video format default without claiming it is independently selectable", () => {
    const model = videoModel(); model.agent_schema.params.output_format = { supported: false, default: "mov" };
    const entry = inspect(model); expect(entry.status).toBe("compatible");
    expect(entry.profile?.generationDefaults?.videoFormat).toBe("mov");
    expect(entry.profile?.parameterSupport?.videoFormat).toBe(false); expect(entry.profile?.videoFormats).toEqual(["mov"]);
    model.agent_schema.params.output_format.options = ["mp4"];
    expect(inspect(model).profile?.generationDefaults?.videoFormat).toBeUndefined();
  });

  it("omits unsupported processing scalars even when they carry an apparent default", () => {
    const model = catalogImageModel(), document = catalogCreateDocument();
    model.agent_schema.params.aspect = { supported: false, default: "16:9" };
    model.agent_schema.params.duration = { supported: false, default: 5 };
    model.agent_schema.params.resolution.default = "2K";
    document.request_schema.required = document.request_schema.required.filter((field: string) => field !== "aspect");
    const entry = inspect(model, document);
    expect(entry.status, entry.reason).toBe("compatible"); expect(entry.profile?.generationDefaults).toEqual({ resolution: "2K" });
  });

  it("retains verified bundled Seedance sample support without adding fabricated defaults", () => {
    for (const name of ["Seedance 2.5 全能参考", "Seedance 2.5 全能参考(海外版)", "Seedance 2.0 全能参考"]) {
      const preset = XINYING_MODEL_PROFILES.find(item => item.name === name)!;
      expect(preset.draftModeSupported).toBe(true); expect(preset.generationDefaults).toBeUndefined();
    }
  });

  it("projects explicit image non-support and leaves an undeclared sample capability absent", () => {
    const model = catalogImageModel();
    expect(inspect(model).profile?.draftModeSupported).toBeUndefined();
    model.agent_schema.params.is_draft = { supported: false, default: false };
    const entry = inspect(model); expect(entry.status, entry.reason).toBe("compatible");
    expect(entry.profile?.draftModeSupported).toBe(false); expect(entry.profile?.generationDefaults).toEqual({ draftMode: false });
  });

  it.each(["parameter-only", "output-only", "output-conflict", "no-default", "default-conflict"])("does not invent executable sample support or defaults for %s declarations", change => {
    const model = videoModel();
    if (change === "parameter-only") model.agent_schema.params.is_draft = { supported: true, default: false };
    else if (change === "output-only") { delete model.agent_schema.params.is_draft; model.function_list[0].outputConfig.is_draft = { supported: true, default: true }; }
    else if (change === "output-conflict") { model.agent_schema.params.is_draft = { supported: true, default: false }; model.function_list[0].outputConfig.is_draft = { supported: false, default: false }; }
    else if (change === "no-default") model.agent_schema.params.is_draft = { supported: true };
    else { model.agent_schema.params.is_draft = { supported: true, default: false }; model.function_list[0].outputConfig.is_draft = { supported: true, default: true }; }
    const entry = inspect(model); expect(entry.status, entry.reason).toBe("compatible");
    expect(entry.profile?.draftModeSupported).toBe(change === "parameter-only" || change === "no-default" || change === "default-conflict");
    expect(entry.profile?.generationDefaults?.draftMode).toBe(change === "parameter-only" || change === "output-conflict" ? false : undefined);
  });
});

describe("persisted/IPC scalar default validation", () => {
  it("accepts optional old profiles and exact scalar defaults, with independently scoped first-frame values", () => {
    const value = profile(); expect(validDynamicModelProfile(value)).toBe(true);
    delete value.generationDefaults; expect(validDynamicModelProfile(value)).toBe(true);
    value.modes = ["text-to-video", "image-to-video"]; value.imageAspectRatios = ["自适应"];
    value.generationDefaults = { aspectRatio: "16:9", imageAspectRatio: "自适应", duration: 4, resolution: "720p", videoFormat: "mp4" };
    expect(validDynamicModelProfile(value)).toBe(true);
    value.generationDefaults.imageAspectRatio = "16:9"; expect(validDynamicModelProfile(value)).toBe(false);
  });

  it.each([
    null, [], "default", { unknown: "private" }, { aspectRatio: "4:3" }, { aspectRatio: undefined },
    { resolution: "720P" }, { resolution: "4K" }, { duration: 6 }, { duration: "8" }, { duration: 0 },
    { duration: -1 }, { duration: Number.NaN }, { duration: Number.POSITIVE_INFINITY }, { videoFormat: "avi" }, { imageAspectRatio: "16:9" },
  ])("rejects invalid or unsupported cached scalar defaults %j", defaults => {
    const value = profile(); (value as any).generationDefaults = defaults;
    expect(validDynamicModelProfile(value)).toBe(false);
  });

  it("requires explicit adaptive/special duration support and rejects video-only defaults on image profiles", () => {
    const value = profile(); value.adaptiveDuration = true; value.generationDefaults = { duration: 0 }; expect(validDynamicModelProfile(value)).toBe(true);
    value.specialDurations = [-1]; value.generationDefaults = { duration: -1 }; expect(validDynamicModelProfile(value)).toBe(true);
    value.parameterSupport!.duration = false; expect(validDynamicModelProfile(value)).toBe(false);
    const image = inspect(catalogImageModel()).profile!;
    image.generationDefaults = { duration: 4 }; expect(validDynamicModelProfile(image)).toBe(false);
    image.generationDefaults = { videoFormat: "mp4" }; expect(validDynamicModelProfile(image)).toBe(false);
  });

  it("rejects class instances or inherited values rather than treating them as empty default objects", () => {
    const value = profile();
    (value as any).generationDefaults = new Date("2026-12-25T00:00:00Z"); expect(validDynamicModelProfile(value)).toBe(false);
    (value as any).generationDefaults = Object.create({ duration: 6 }); expect(validDynamicModelProfile(value)).toBe(false);
  });

  it("validates executable sample support and real boolean defaults without allowing image sample mode", () => {
    const value = profile(); value.draftModeSupported = true; value.generationDefaults = { draftMode: true }; expect(validDynamicModelProfile(value)).toBe(true);
    value.draftModeSupported = false; expect(validDynamicModelProfile(value)).toBe(false);
    value.generationDefaults = { draftMode: false }; expect(validDynamicModelProfile(value)).toBe(true);
    delete value.draftModeSupported; expect(validDynamicModelProfile(value)).toBe(false);
    (value as any).draftModeSupported = "true"; expect(validDynamicModelProfile(value)).toBe(false);
    const image = inspect(catalogImageModel()).profile!; image.draftModeSupported = true; expect(validDynamicModelProfile(image)).toBe(false);
    image.draftModeSupported = false; image.generationDefaults = { draftMode: false }; expect(validDynamicModelProfile(image)).toBe(true);
    image.generationDefaults = { draftMode: true }; expect(validDynamicModelProfile(image)).toBe(false);
  });

  it("round-trips official defaults through the catalog cache without scanning or changing drafts on reload", async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network"); }));
    const database = new Map<string, unknown>(), entry = inspect(), scope = { key: "c".repeat(64), target: { projectId: "project", sessionId: "session" } };
    const draft = Object.freeze({ modelName: "Seedance 2.5 全能参考", duration: 28, resolution: "4k", aspectRatio: "1:1" });
    const before = structuredClone(draft), scan = vi.fn(async () => [entry]);
    const construct = () => new GenerationModelCatalog({ scope: () => scope, busy: () => false, read: key => structuredClone(database.get(key)),
      write: (key, value) => database.set(key, structuredClone(value)), scan, now: () => Date.parse("2026-12-25T00:00:00Z") });
    const first = await construct().refresh();
    expect(construct().status()).toEqual(first); expect(scan).toHaveBeenCalledOnce();
    expect(modelProfile(entry.name)?.generationDefaults).toEqual(entry.profile!.generationDefaults);
    expect(draft).toEqual(before); expect(fetch).not.toHaveBeenCalled();
    const cacheKey = `official_generation_models_cache_v1:${scope.key}`;
    const cached = structuredClone(database.get(cacheKey)) as any;
    cached.items[0].profile.generationDefaults.duration = 6; database.set(cacheKey, cached);
    expect(construct().status().items).toEqual([]); expect(modelProfile(entry.name)).toBeUndefined();
  });
});
