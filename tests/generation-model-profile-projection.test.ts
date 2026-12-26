import { afterEach, describe, expect, it } from "vitest";
import { generationModelProfiles, modelAspectRatios, modelDurationLabel, modelDurationSupported, modelDurationValues, modelProfile, replaceDynamicModelProfiles, validDynamicModelProfile, XINYING_IMAGE_PROFILES, XINYING_MODEL_PROFILES, type XinyingModelProfile } from "../src/shared/model-profiles";
import { defaultQuickOptions, quickOptionsIssue, quickPlanInput } from "../src/shared/ai-quick-generation";
import { generationContextForModel } from "../src/main/ai/generation-plan";
import { generationOptions, nativeImageAuditEnabled } from "../src/shared/generation-options";
import { imageConstraints } from "../src/shared/image-generation-constraints";
import { projectModelSwitch } from "../src/shared/project-draft";
import type { AiAttachment, AiGenerationContext } from "../src/shared/ai-contracts";
import type { Project } from "../src/shared/contracts";

const scope = "c".repeat(64), target = { projectId: "projection-project", sessionId: "projection-session" };
const video = (patch: Partial<XinyingModelProfile> = {}): XinyingModelProfile => ({
  ...structuredClone(XINYING_MODEL_PROFILES[0]), name: "Official sparse video", shortName: "Sparse", outputKind: "video", modes: ["text-to-video", "image-to-video", "first-last-frame"],
  aspectRatios: ["16:9"], imageAspectRatios: ["自适应"], resolutions: ["720p"], durations: [2, 4, 8], specialDurations: [-1], adaptiveDuration: false, minDuration: 2, maxDuration: 8,
  officialModelVariant: "official:model:img2video", officialTaskType: "img2video", catalogCategory: "img2video_config_list", promptRequired: true,
  parameterSupport: { aspect: true, resolution: true, duration: true, videoFormat: false }, autoPortraitAuditSupported: false, ...patch,
});
const activate = (...profiles: XinyingModelProfile[]) => replaceDynamicModelProfiles(scope, profiles, target);
const imageAttachment = (index: number) => ({ id: `image-${index}`, kind: "image", path: `/not-read/image-${index}.png` }) as AiAttachment;
const options = (modelName: string, duration = 4) => ({ ...defaultQuickOptions("video"), mode: "video" as const, modelName, aspectRatio: "16:9", resolution: "720p", duration, audioEnabled: false, draftMode: false, videoFormat: "mp4" as const });
afterEach(() => replaceDynamicModelProfiles(null, []));

describe("scoped exact official profile projections", () => {
  it("shadows the same-name preset without mutating the original constants/defaults, then restores the preset outside scope", () => {
    const original = structuredClone(XINYING_MODEL_PROFILES[0]);
    const live = video({ name: original.name, modes: ["text-to-video"], imageAspectRatios: undefined });
    activate(live); live.durations!.push(7);
    expect(modelProfile(original.name)?.durations).toEqual([2, 4, 8]);
    expect(generationModelProfiles().filter(profile => profile.name === original.name)).toHaveLength(1);
    expect(XINYING_MODEL_PROFILES[0]).toEqual(original);
    replaceDynamicModelProfiles(null, []); expect(modelProfile(original.name)).toEqual(original);
  });

  it("validates exact signed values, parameter-support flags and fractional material duration independently from counts", () => {
    const profile = video(); profile.materialLimits.maxVideoDurationSeconds = 15.2;
    expect(validDynamicModelProfile(profile)).toBe(true);
    expect(validDynamicModelProfile(video({ durations: [], specialDurations: [-1] }))).toBe(true);
    expect(validDynamicModelProfile(video({ durations: [], specialDurations: undefined }))).toBe(false);
    expect(validDynamicModelProfile(video({ specialDurations: [0] }))).toBe(false);
    expect(validDynamicModelProfile(video({ specialDurations: [-2] }))).toBe(false);
    expect(validDynamicModelProfile(video({ parameterSupport: { aspect: false, resolution: false, duration: false }, aspectRatios: [], resolutions: [], durations: [] }))).toBe(true);
    expect(validDynamicModelProfile(video({ aspectRatios: [] }))).toBe(false);
    profile.materialLimits.image = 1.2; expect(validDynamicModelProfile(profile)).toBe(false);
  });

  it("keeps -1 separate from legacy adaptive 0 and exposes sparse choices without filling gaps", () => {
    const profile = video();
    expect(modelDurationValues(profile)).toEqual([-1, 2, 4, 8]);
    expect(modelDurationSupported(profile, -1)).toBe(true); expect(modelDurationSupported(profile, 0)).toBe(false);
    expect(modelDurationSupported(profile, 3)).toBe(false); expect(modelDurationLabel(-1)).toBe("官方时长值 -1");
    expect(modelAspectRatios(profile, "text-to-video")).toEqual(["16:9"]);
    expect(modelAspectRatios(profile, "image-to-video")).toEqual(["自适应"]);
    expect(modelAspectRatios(profile, "first-last-frame")).toEqual(["自适应"]);
    expect(modelAspectRatios(profile, "image-to-video", false)).toEqual(["16:9"]);
    expect(modelAspectRatios(profile, "text-to-video", true)).toEqual(["自适应"]);
  });

  it("does not assume every dynamic video model supports Seedance native portrait audit", () => {
    const profile = video(); activate(profile);
    expect(nativeImageAuditEnabled({ modelName: profile.name })).toBe(false);
    expect(generationOptions({ modelName: profile.name, autoPortraitAudit: true }).autoPortraitAudit).toBe(true);
    activate({ ...profile, autoPortraitAuditSupported: true }); expect(nativeImageAuditEnabled({ modelName: profile.name })).toBe(true);
    expect(nativeImageAuditEnabled({ modelName: "Seedance 2.5 全能参考" })).toBe(true);
    activate({ ...profile, name: "Seedance 2.5 全能参考", autoPortraitAuditSupported: false });
    expect(nativeImageAuditEnabled({ modelName: "Seedance 2.5 全能参考" })).toBe(false);
    expect(nativeImageAuditEnabled({ modelName: "Seedance 2.5 全能参考", autoPortraitAudit: true })).toBe(true);
  });

  it("retains complete image upload declarations including null file size instead of inventing a fallback", () => {
    const profile: XinyingModelProfile = { ...structuredClone(XINYING_IMAGE_PROFILES[0]), name: "Official exact image", outputKind: "image",
      imageConstraints: { maxReferences: 3, maxFileSizeMB: null, formats: ["png"], aspectRatios: ["1:1"], resolutions: ["2K"], backgrounds: [], shortSide: [128, 6000] },
      localReferenceIssue: "本地上传大小未声明" };
    expect(validDynamicModelProfile(profile)).toBe(true); activate(profile);
    expect(imageConstraints(profile.name)).toEqual(profile.imageConstraints);
    activate({ ...profile, imageConstraints: undefined });
    expect(imageConstraints(profile.name)).toMatchObject({ maxFileSizeMB: null, formats: [] });
    expect(validDynamicModelProfile({ ...profile, imageConstraints: { ...profile.imageConstraints, shortSide: [6000, 128] } })).toBe(false);
  });

  it("keeps an explicitly supported -1 duration and adapts an unsupported duration to the exact sparse menu on model switch", () => {
    const profile = video(); activate(profile);
    const project = { modelName: "Seedance 2.5 全能参考", mode: "text-to-video", aspectRatio: "16:9", resolution: "720p", duration: -1, audioEnabled: false, networkEnabled: false, videoFormat: "mp4" } as Project;
    expect(projectModelSwitch(project, profile.name).duration).toBe(-1);
    expect(projectModelSwitch({ ...project, duration: 7 }, profile.name).duration).toBe(8);
  });
});

describe("Agent and quick requests use the same explicit declaration", () => {
  it("selects only a mode supported by the chosen model and references, never another model", () => {
    const profile = video(); activate(profile);
    expect(quickPlanInput("Exact prompt", options(profile.name), []).settings).toMatchObject({ modelName: profile.name, mode: "text-to-video", autoPortraitAudit: false });
    expect(quickPlanInput("Exact prompt", { ...options(profile.name), aspectRatio: "自适应" }, [imageAttachment(1)]).settings?.mode).toBe("image-to-video");
    expect(quickPlanInput("Exact prompt", { ...options(profile.name), aspectRatio: "自适应" }, [imageAttachment(1), imageAttachment(2)]).settings?.mode).toBe("first-last-frame");
    activate(video({ modes: ["image-to-video"] }));
    expect(quickPlanInput("Exact prompt", { ...options(profile.name), aspectRatio: "自适应" }, [imageAttachment(1)]).settings?.mode).toBe("image-to-video");
    expect(() => quickPlanInput("Exact prompt", options(profile.name), [])).toThrow("所选模型不支持当前参考素材组合");
    expect(() => quickPlanInput("Exact prompt", { ...options(profile.name), aspectRatio: "自适应" }, [imageAttachment(1), imageAttachment(2)])).toThrow("所选模型不支持当前参考素材组合");
  });

  it("accepts official -1 only when explicitly selected and rejects absent sparse values", () => {
    const profile = video(); activate(profile);
    expect(quickOptionsIssue(options(profile.name, -1))).toBeNull();
    expect(quickOptionsIssue(options(profile.name, 0))).toContain("明确支持");
    expect(quickOptionsIssue(options(profile.name, 3))).toContain("明确支持");
    expect(quickPlanInput("Original", options(profile.name, -1), []).settings?.duration).toBe(-1);
  });

  it("uses target defaults for unexposed quick controls without changing an explicit displayed audio choice", () => {
    const profile = video({ controlDefaults: { smartBalance: true, promptOptimizer: true, audioEnabled: true }, controlSupport: { smartBalance: false, promptOptimizer: false, audioEnabled: false } });
    expect(validDynamicModelProfile(profile)).toBe(true); activate(profile);
    const current = options(profile.name), before = structuredClone(current);
    expect(quickOptionsIssue(current)).toContain("生成方案点击“采用模型默认”");
    expect(() => quickPlanInput("Do not change flags", current, [])).toThrow("生成声音");
    expect(current).toEqual(before);
    expect(quickPlanInput("Use displayed compatible audio", { ...current, audioEnabled: true }, []).settings)
      .toMatchObject({ smartBalance: true, promptOptimizer: true, audioEnabled: true });
    expect(validDynamicModelProfile(video({ controlDefaults: { hiddenFlag: true } as any }))).toBe(false);
    expect(validDynamicModelProfile(video({ controlSupport: { smartBalance: "false" } as any }))).toBe(false);
  });

  it("retains unsupported parameter values but does not let promptRequired:false open an unrelated empty-prompt video route", () => {
    const profile = video({ promptRequired: false, parameterSupport: { aspect: false, resolution: false, duration: false, videoFormat: false }, aspectRatios: [], resolutions: [], durations: [] }); activate(profile);
    const retained = { ...options(profile.name, -1), aspectRatio: "retained", resolution: "old-draft" };
    expect(quickOptionsIssue(retained)).toBeNull();
    expect(() => quickPlanInput("", retained, [])).toThrow("提示词");
    expect(quickPlanInput("Explicit unchanged request", retained, []).settings).toMatchObject({ aspectRatio: "retained", resolution: "old-draft", duration: -1 });
  });

  it("gives the director sparse/special values and model-default container semantics, not a fabricated range", () => {
    const profile = video(); activate(profile);
    const context = { project: { modelName: profile.name, mode: "text-to-video" }, plan: null } as AiGenerationContext;
    const settings = generationContextForModel(context, profile.name).choices.settings!;
    expect(settings).toMatchObject({ officialModelVariant: profile.officialModelVariant, parameterSupport: profile.parameterSupport,
      duration: { options: [2, 4, 8], specialValues: [-1], adaptiveSupported: false }, videoFormats: [], outputFormat: "model-default" });
    expect(settings.duration).not.toHaveProperty("step"); expect(settings.duration).not.toHaveProperty("min");
  });
});
