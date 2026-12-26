import { afterEach, describe, expect, it } from "vitest";
import type { ProjectInput, ReferenceMediaKind } from "../src/shared/contracts";
import { adaptGenerationModelMaterialRoles, adaptGenerationModelSettings } from "../src/shared/generation-model-switch";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { mergeOfficialGenerationCatalog } from "../src/main/official-mcp/generation-catalog-source";
import { modelAspectRatios, modelDurationSupported, replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import official from "./fixtures/official-generation-model-update-20261223.json";

const target = { projectId: "switch-project", sessionId: "switch-session" };
const platformUrl = `https://blueaivideo.com/avpAgent?projectId=${target.projectId}&sessionId=${target.sessionId}`;
const merged = mergeOfficialGenerationCatalog(official.models, { code: 0, data: { total: official.catalog.length, items: official.catalog } });
const entries = inspectGenerationModelCatalog(merged, official.createDocument);
const base = (): Partial<ProjectInput> => ({ modelName: "previous-model", mode: "reference-to-video", duration: 0, aspectRatio: "9:16", resolution: "4k",
  videoFormat: "mov", audioEnabled: true, networkEnabled: true, draftMode: false, smartBalance: true, promptOptimizer: true,
  autoPortraitAudit: true, imageBackground: "transparent", imageOutputFormat: "gif", inspiration: { oldModelOnly: "keep out of next request" } });
const activate = () => replaceDynamicModelProfiles("b".repeat(64), entries.flatMap(entry => entry.profile ? [entry.profile] : []), target);
afterEach(() => replaceDynamicModelProfiles(null, []));

describe("one explicit model-switch adapter for all declared generation models", () => {
  it("covers every frozen official model rather than silently skipping an unadapted entry", () => {
    expect(entries).toHaveLength(official.catalog.length); expect(entries).toHaveLength(58);
    expect(entries.every(entry => entry.status === "compatible" && entry.profile && entry.modes.length > 0)).toBe(true);
  });
  it.each(entries.flatMap(entry => entry.modes.map(mode => ({ name: entry.name, mode, profile: entry.profile! }))))("adapts $name / $mode to valid declared scalar values without generating", ({ name, mode, profile }) => {
    expect(profile).toBeDefined(); activate();
    const materialKinds: ReferenceMediaKind[] = mode === "text-to-video" ? [] : mode === "first-last-frame" ? ["image", "image"]
      : mode === "image-to-video" ? ["image"] : mode === "image-generation" ? profile.materialLimits.image ? ["image"] : []
        : [profile.materialLimits.image ? "image" : profile.materialLimits.video ? "video" : "audio"];
    const previous = { ...base(), mode }, before = structuredClone(previous);
    const adapted = adaptGenerationModelSettings(previous, name, { materialKinds, platformUrl });
    expect(adapted.blockers).toEqual([]); expect(adapted.supported).toBe(true); expect(previous).toEqual(before);
    const settings = adapted.settings;
    expect(settings.modelName).toBe(name); expect(settings.mode).toBe(mode);
    const firstFrame = mode === "image-to-video" || mode === "first-last-frame";
    if (profile.parameterSupport?.aspect !== false) expect(modelAspectRatios(profile, mode, firstFrame)).toContain(settings.aspectRatio);
    if (profile.parameterSupport?.resolution !== false) expect(profile.resolutions).toContain(settings.resolution);
    if (profile.outputKind !== "image" && profile.parameterSupport?.duration !== false) expect(modelDurationSupported(profile, settings.duration!)).toBe(true);
    expect(profile.videoFormats).toContain(settings.videoFormat);
    if (!profile.audioSupported) expect(settings.audioEnabled).toBe(false);
    if (!profile.networkSearchSupported) expect(settings.networkEnabled).toBe(false);
    expect(settings.inspiration).toEqual({});
  });

  it("chooses single first frame or first/last from the actual image count, preserving compatible duration", () => {
    activate(); const kling = entries.find(entry => entry.profile?.officialModelVariant === "kling-v4-5-preview:img2video")!;
    const first = adaptGenerationModelSettings({ ...base(), duration: 12 }, kling.name, { materialKinds: ["image"], platformUrl });
    expect(first.settings).toMatchObject({ mode: "image-to-video", aspectRatio: "自适应", resolution: "1080p", duration: 12, videoFormat: "mp4" });
    expect(first.changes.map(change => change.field)).not.toContain("duration");
    expect(adaptGenerationModelSettings(base(), kling.name, { materialKinds: ["image", "image"], platformUrl }).settings.mode).toBe("first-last-frame");
  });
  it("keeps an existing sample a sample only when the destination declares executable sample support", () => {
    activate(); const kling = entries.find(entry => entry.profile?.officialModelVariant === "kling-v4-5-preview:img2video")!;
    expect(kling.profile?.draftModeSupported).toBe(true);
    expect(adaptGenerationModelSettings({ ...base(), draftMode: true }, kling.name, { materialKinds: ["image"], platformUrl }).settings)
      .toMatchObject({ draftMode: true, resolution: "480p", videoFormat: "mp4", smartBalance: false });
    const image = entries.find(entry => entry.outputKind === "image")!;
    expect(adaptGenerationModelSettings({ ...base(), draftMode: true }, image.name, { materialKinds: ["image"], platformUrl }).settings.draftMode).toBe(false);
  });
  it.each([["image", "image", "image"], ["video"], ["audio"], ["unknown"]] as const)("does not discard an incompatible material combination %j", (...materialKinds) => {
    activate(); const kling = entries.find(entry => entry.profile?.officialModelVariant === "kling-v4-5-preview:img2video")!;
    const adapted = adaptGenerationModelSettings(base(), kling.name, { materialKinds, platformUrl });
    expect(adapted.supported).toBe(false); expect(adapted.blockers.length).toBeGreaterThan(0); expect(adapted.settings.modelName).toBe(kling.name);
  });
  it("preserves same-model values while read-only rechecking current materials", () => {
    activate(); const kling = entries.find(entry => entry.profile?.officialModelVariant === "kling-v4-5-preview:img2video")!;
    const current = { ...base(), modelName: kling.name, duration: 99 };
    const adapted = adaptGenerationModelSettings(current, kling.name, { materialKinds: ["video"], platformUrl });
    expect(adapted.settings).toEqual(current); expect(adapted.changes).toEqual([]); expect(adapted.supported).toBe(false);
  });
  it("does not claim compatibility for a missing model or a directory from another target", () => {
    activate(); expect(adaptGenerationModelSettings(base(), "missing").supported).toBe(false);
    expect(adaptGenerationModelSettings(base(), entries[0].name, { platformUrl: platformUrl.replace("switch-project", "foreign") }).supported).toBe(false);
  });
  it("does not carry a video's search flag into a bundled image route without an executable search mapping", () => {
    const adapted = adaptGenerationModelSettings(base(), "Nanobanana 2.1 稳定版", { materialKinds: ["image"] });
    expect(adapted.supported).toBe(true); expect(adapted.settings.networkEnabled).toBe(false);
    expect(adapted.settings.smartBalance).toBe(false); expect(adapted.settings.draftMode).toBe(false);
  });
  it("does not retain a transparent/GIF conflict when the destination default itself is GIF and PNG is unavailable", () => {
    const original = entries.find(entry => entry.profile?.imageOutputFormats?.includes("gif"))!.profile!;
    const profile = { ...structuredClone(original), name: "Synthetic GIF-only model", imageOutputFormats: ["gif"], defaultImageOutputFormat: "gif",
      imageBackgrounds: ["opaque", "transparent"] as const };
    replaceDynamicModelProfiles("b".repeat(64), [{ ...profile, imageBackgrounds: [...profile.imageBackgrounds] }], target);
    const adapted = adaptGenerationModelSettings({ ...base(), imageOutputFormat: "default" }, profile.name, { materialKinds: ["image"], platformUrl });
    expect(adapted.supported).toBe(true); expect(adapted.settings).toMatchObject({ imageOutputFormat: "default", imageBackground: "opaque" });
    expect(adapted.changes.some(change => change.field === "imageBackground")).toBe(true);
  });
  it("assigns creative frame roles without rewriting identity, order or person evidence", () => {
    const materials = [{ kind: "file" as const, path: "a.png", containsPerson: true, authorizeAsPortrait: true, role: "character" as const },
      { kind: "file" as const, path: "b.png", containsPerson: false, role: "scene" as const }], before = structuredClone(materials);
    const adapted = adaptGenerationModelMaterialRoles(materials, "first-last-frame", ["image", "image"]);
    expect(adapted).toEqual([{ ...materials[0], role: "first-frame" }, { ...materials[1], role: "last-frame" }]); expect(materials).toEqual(before);
    expect(adaptGenerationModelMaterialRoles([{ kind: "platform-portrait", portraitId: "approved-original" }], "image-to-video", ["image"]))
      .toEqual([{ kind: "platform-portrait", portraitId: "approved-original" }]);
  });
});
