import { afterEach, describe, expect, it } from "vitest";
import { defaultQuickOptions, quickModelSwitch, quickOptionsIssue, quickPlanInput, type AiQuickGenerationOptions } from "../src/shared/ai-quick-generation";
import { modelGenerationControlDefaults } from "../src/shared/generation-options";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { modelDurationValues, modelProfile, replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import type { AiAttachment } from "../src/shared/ai-contracts";
import type { JsonObject } from "../src/main/official-mcp/transport";
import full from "./fixtures/official-generation-models-20261218.json";
import create from "./fixtures/official-generation-create-20261218.json";

const models = Object.values(full.data.model_config_list).flat() as JsonObject[];
const image = { id: "image-fixture", name: "reference.png", path: "/synthetic-not-read/reference.png", kind: "image", size: 1024 } as AiAttachment;
const activate = (variant: string) => {
  const raw = models.find(model => model.model_variant === variant)!, entry = inspectGenerationModelCatalog([raw], create)[0];
  expect(entry, entry.reason).toHaveProperty("status", "compatible");
  replaceDynamicModelProfiles("a".repeat(64), [entry.profile!], { projectId: "fixture", sessionId: "session" });
  return entry.profile!;
};
afterEach(() => replaceDynamicModelProfiles(null, []));

describe("quick generation target model controls", () => {
  it.each(["MiniMax-H3:reference2video", "wan3.0-video:reference2video"])("uses %s's required default optimizer rather than an unexposed false", variant => {
    const profile = activate(variant), controls = modelGenerationControlDefaults(profile.name);
    expect(controls.promptOptimizer).toBe(true); expect(profile.controlSupport?.promptOptimizer).toBe(false);
    const options = { ...defaultQuickOptions("video"), mode: "video" as const, modelName: profile.name,
      aspectRatio: profile.aspectRatios[0], resolution: profile.resolutions[0], duration: modelDurationValues(profile)[0],
      audioEnabled: controls.audioEnabled, draftMode: false, networkEnabled: false, videoFormat: profile.videoFormats[0] };
    const before = structuredClone(options);
    expect(quickOptionsIssue(options, [image])).toBeNull();
    const plan = quickPlanInput("@图1 保持画面主体", options, [image]);
    expect(plan.settings).toMatchObject({ modelName: profile.name, promptOptimizer: true, smartBalance: controls.smartBalance,
      autoPortraitAudit: controls.autoPortraitAudit, audioEnabled: options.audioEnabled });
    expect(options).toEqual(before);
  });
  it("initializes new model audio/draft/format controls without changing same-model explicit options", () => {
    const profile = activate("MiniMax-H3:reference2video");
    const current = { ...defaultQuickOptions("video"), mode: "video" as const, audioEnabled: true, draftMode: true, videoFormat: "mov" as const };
    const changed = quickModelSwitch(current, profile.name, [image]);
    expect(changed).toMatchObject({ modelName: profile.name, audioEnabled: false, draftMode: false, videoFormat: "mp4" });
    expect(quickOptionsIssue(changed, [image])).toBeNull();
    const same = { ...changed, mode: "video" as const, audioEnabled: true, draftMode: true } as AiQuickGenerationOptions;
    expect(quickModelSwitch(same, profile.name, [image])).toBe(same);
    expect(same).toMatchObject({ audioEnabled: true, draftMode: true });
  });
  it("keeps legacy Seedance audio on while respecting a live explicit false declaration", () => {
    expect(defaultQuickOptions("video")).toMatchObject({ audioEnabled: true });
    const seedance = { ...modelProfile("Seedance 2.5 全能参考")!, outputKind: "video" as const,
      officialModelVariant: "doubao-seedance-2-5-260628:reference2video", controlDefaults: { audioEnabled: false } };
    replaceDynamicModelProfiles("a".repeat(64), [seedance], { projectId: "fixture", sessionId: "session" });
    expect(modelGenerationControlDefaults(seedance.name).audioEnabled).toBe(false);
    expect(defaultQuickOptions("video")).toMatchObject({ audioEnabled: false });
    replaceDynamicModelProfiles(null, []);
    expect(modelGenerationControlDefaults(seedance.name).audioEnabled).toBe(true);
  });
  it("does not require Seedance person routing or invent no-person for a native video reference", () => {
    const profile = activate("MiniMax-H3:reference2video");
    const video = { ...image, id: "video-fixture", path: "/not-read/reference.mp4", kind: "video", name: "reference.mp4" } as AiAttachment;
    const controls = modelGenerationControlDefaults(profile.name);
    const options = { ...defaultQuickOptions("video"), mode: "video" as const, modelName: profile.name, aspectRatio: profile.aspectRatios[0],
      resolution: profile.resolutions[0], duration: modelDurationValues(profile)[0], audioEnabled: controls.audioEnabled, videoFormat: profile.videoFormats[0] };
    expect(quickPlanInput("@视频1 参考动作", options, [video]).materials).toEqual([{ kind: "file", path: video.path }]);
    const explicit = [{ attachmentId: video.id, containsPerson: true }], before = structuredClone(explicit);
    expect(quickPlanInput("@视频1 保持人物", options, [video], explicit).materials).toEqual([{ kind: "file", path: video.path, containsPerson: true }]);
    expect(explicit).toEqual(before);
    expect(() => quickPlanInput("@视频1 参考动作", defaultQuickOptions("video"), [video])).toThrow("人物情况");
    const unknown = { ...profile, name: "Unknown Video", officialModelVariant: "unknown:reference2video" };
    replaceDynamicModelProfiles("a".repeat(64), [unknown], { projectId: "fixture", sessionId: "session" });
    expect(() => quickPlanInput("@视频1 参考动作", { ...options, modelName: unknown.name }, [video])).toThrow("人物情况");
  });
});
