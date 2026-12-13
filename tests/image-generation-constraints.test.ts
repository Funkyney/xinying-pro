import { describe, expect, it } from "vitest";
import { imageConstraints, imageFileIssue, imageGenerationIssues, imageNetworkAvailable } from "../src/shared/image-generation-constraints";
import { officialImageConstraints, imageDimensionFailure } from "../src/main/official-mcp/image-constraints";
import { officialImageModels20261207 } from "./official-image-models-20261207-fixture";
import type { GenerationCapabilities } from "../src/shared/contracts";

const settings = { modelName: "GPT Image 2 稳定版", aspectRatio: "16:9", resolution: "2K", networkEnabled: false };
describe("image generation rules shared across editors", () => {
  it.each(officialImageModels20261207)("matches official reference, file, geometry and output limits: $model_name", model => {
    const live = officialImageConstraints(model)!, preset = imageConstraints(model.model_name)!;
    expect({ ...preset, backgrounds: [...preset.backgrounds].sort() }).toEqual({ ...live, backgrounds: [...live.backgrounds].sort() });
    const params = model.agent_schema.params;
    const value = { ...settings, modelName: model.model_name, aspectRatio: params.aspect.default, resolution: params.resolution.default };
    expect(imageGenerationIssues(value, 0)).toEqual([]);
    expect(imageGenerationIssues(value, live.maxReferences + 1).join()).toContain(`最多 ${live.maxReferences}`);
    // Explicit maxSize:null uses the official proxy's verified 500 MB ceiling;
    // it is not an absent upload declaration or a blanket local-upload ban.
    expect(imageGenerationIssues(value, live.maxReferences)).toHaveLength(0);
    expect(imageGenerationIssues(value, live.maxReferences, undefined, 0)).toEqual([]); // verified cloud references are not local uploads
    if (live.maxFileSizeMB !== null) {
      expect(imageFileIssue({ name: "a.png", fileSize: live.maxFileSizeMB * 1024 * 1024 }, live)).toBeUndefined();
      expect(imageFileIssue({ name: "a.png", fileSize: live.maxFileSizeMB * 1024 * 1024 + 1 }, live)).toContain("单张不能超过");
    }
  });
  it("preserves incompatible settings and describes all corrections before enqueue", () => {
    const value = { ...settings, resolution: "4K", imageBackground: "transparent" as const, networkEnabled: true, promptOptimizer: true };
    const before = structuredClone(value), issues = imageGenerationIssues(value, 17);
    expect(issues.join()).toContain("4K"); expect(issues.join()).toContain("背景"); expect(issues.join()).toContain("16");
    expect(issues.join()).toContain("联网"); expect(issues.join()).toContain("提示词优化"); expect(value).toEqual(before);
  });
  it("uses live limits instead of stale presets without silently changing values", () => {
    const capabilities = { models: [{ name: settings.modelName, imageConstraints: { ...imageConstraints(settings.modelName)!, maxReferences: 2, resolutions: ["1K"] } }], inspirations: {} } as GenerationCapabilities;
    expect(imageGenerationIssues(settings, 3, capabilities).join()).toContain("最多 2");
    expect(imageGenerationIssues(settings, 0, capabilities).join()).toContain("2K");
  });
  it("distinguishes an explicit null model upload maximum from a missing upload declaration", () => {
    const model = structuredClone(officialImageModels20261207.find(item => item.model_name === "MidJourney V7")!);
    expect(officialImageConstraints(model)?.maxFileSizeMB).toBe(500);
    delete model.function_list[0].inputConfig.imageValidation.maxSize;
    const unknown = officialImageConstraints(model)!;
    expect(unknown.maxFileSizeMB).toBeNull();
    const capabilities = { models: [{ name: model.model_name, imageConstraints: unknown, localReferenceIssue: "官方未声明本地上传上限" }], inspirations: {} } as GenerationCapabilities;
    expect(imageGenerationIssues({ ...settings, modelName: model.model_name, aspectRatio: "1:1", resolution: "1K" }, 1, capabilities).join()).toContain("未声明");
    expect(imageGenerationIssues({ ...settings, modelName: model.model_name, aspectRatio: "1:1", resolution: "1K" }, 0, capabilities)).toEqual([]);
  });
  it("does not confuse catalog network support, a fixed default and a usable switch", () => {
    const base = { name: "Nanobanana 2.1 稳定版", autoPortraitAudit: false, promptOptimizer: false, draftMode: false, smartBalance: false, inspiration: false };
    const caps = (on: "request-field" | "unconfirmed" | "declared-default", off: "request-field" | "unconfirmed") => ({ models: [{ ...base,
      optionTransmission: { networkEnabled: { on, off }, smartBalance: { on: "unconfirmed", off: "fixed-off" } } }], inspirations: {} } as GenerationCapabilities);
    expect(imageNetworkAvailable(base.name)).toBe(false);
    expect(imageNetworkAvailable(base.name, caps("unconfirmed", "request-field"))).toBe(false);
    expect(imageNetworkAvailable(base.name, caps("declared-default", "unconfirmed"))).toBe(false);
    expect(imageNetworkAvailable(base.name, caps("request-field", "request-field"))).toBe(true);
    expect(imageGenerationIssues({ ...settings, modelName: base.name, networkEnabled: true }, 0, caps("request-field", "request-field"))).toEqual([]);
  });
  it("checks actual dimension boundaries and aspect ratios, not video portrait minimums", () => {
    const gpt = imageConstraints(settings.modelName)!, seedream = imageConstraints("Seedream 5.5")!, mini = imageConstraints("MiniMax H3 Image")!;
    expect(imageDimensionFailure(3840, 3840, gpt)).toBeUndefined(); expect(imageDimensionFailure(3841, 320, gpt)).toContain("3841");
    expect(imageDimensionFailure(100, 100, gpt)).toBeUndefined();
    expect(imageDimensionFailure(14, 224, seedream)).toBeUndefined(); expect(imageDimensionFailure(13, 224, seedream)).toContain("短边");
    expect(imageDimensionFailure(128, 512, mini)).toBeUndefined(); expect(imageDimensionFailure(128, 513, mini)).toContain("宽高比");
    expect(imageFileIssue({ name: "preview.webp", fileSize: 20 }, seedream)).toContain("仅支持");
  });
});
