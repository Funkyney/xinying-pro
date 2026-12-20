// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiGenerationModelPicker } from "../src/renderer/AiGenerationModelPicker";
import { GenerationModelSettings } from "../src/renderer/GenerationModelSettings";
import { StudioParameters } from "../src/renderer/components/StudioParameters";
import { checkGenerationModels, configureGenerationModels, generationModelSnapshot, publishGenerationModels, readGenerationModels } from "../src/renderer/generation-model-store";
import { modelProfile, XINYING_IMAGE_PROFILES, XINYING_MODEL_PROFILES } from "../src/shared/model-profiles";
import type { GenerationModelCatalogSnapshot } from "../src/shared/generation-model-catalog";
import type { Project, XinyingApi } from "../src/shared/contracts";
import { GenerationDurationControl } from "../src/renderer/components/GenerationDurationControl";
import { readComposerMode, saveComposerMode } from "../src/renderer/AiComposerModes";

const scope = "a".repeat(64), target = { projectId: "fixture-project", sessionId: "fixture-session" };
const image = { ...XINYING_IMAGE_PROFILES[0], name: "[合成声明] 新图片模型", shortName: "新图片模型" };
const video = { ...XINYING_MODEL_PROFILES[0], outputKind: "video" as const, modes: ["text-to-video" as const], name: "[合成声明] 新视频模型", shortName: "新视频模型", durations: [5, 10, 20] };
const catalog = (): GenerationModelCatalogSnapshot => ({ source: "official-mcp", scopeKey: scope, target, checkedAt: "2026-12-14T00:00:00Z", autoCheck: true, checking: false, stale: false,
  items: [{ name: image.name, outputKind: "image", modes: ["image-generation"], status: "compatible", profile: structuredClone(image), verifiedGeneration: false },
    { name: video.name, outputKind: "video", modes: ["text-to-video"], status: "compatible", profile: structuredClone(video), verifiedGeneration: false },
    { name: "[合成声明] 特殊模型", outputKind: "unknown", modes: [], status: "needs-adaptation", reason: "新增必填参数尚不能表达", verifiedGeneration: false }] });
let host: HTMLDivElement, root: Root;
const status = vi.fn(), refresh = vi.fn(), configure = vi.fn(), change = vi.fn(), capabilities = vi.fn();
const render = async (element: ReturnType<typeof h>) => act(async () => root.render(element));
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("UI synthetic model tests may not call any real service"); }));
  for (const mock of [status, refresh, configure, change, capabilities]) mock.mockReset();
  status.mockResolvedValue(catalog()); refresh.mockResolvedValue(catalog()); configure.mockImplementation(async ({ autoCheck }) => ({ ...catalog(), autoCheck }));
  capabilities.mockResolvedValue({ source: "official-mcp", models: [{ name: image.name, imageConstraints: { maxReferences: 10, maxFileSizeMB: 25, formats: ["png"], aspectRatios: image.aspectRatios, resolutions: image.resolutions, backgrounds: [] } }] });
  window.xinying = { generationModels: { status, refresh, configure }, generationCapabilities: capabilities } as unknown as XinyingApi;
  await readGenerationModels();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  publishGenerationModels({ source: "official-mcp", scopeKey: null, target: null, autoCheck: true, checkedAt: null, checking: false, stale: true, items: [] });
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("one declaration-driven renderer model directory", () => {
  it("adds compatible image/video models to Agent while retaining the selected names and never chooses one on refresh", async () => {
    const selected = { imageModel: "原选择待恢复", videoModel: "原视频选择待恢复" };
    await render(h(AiGenerationModelPicker, { value: selected, disabled: false, onChange: change }));
    const imageSelect = host.querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!, videoSelect = host.querySelector<HTMLSelectElement>('[aria-label="视频模型"]')!;
    expect([...imageSelect.options].some(item => item.value === image.name)).toBe(true);
    expect([...videoSelect.options].some(item => item.value === video.name)).toBe(true);
    expect(imageSelect.value).toBe(selected.imageModel); expect(videoSelect.value).toBe(selected.videoModel);
    expect(host.textContent).not.toContain("特殊模型");
    await act(async () => publishGenerationModels({ ...catalog(), stale: true, error: "离线" }));
    expect(imageSelect.value).toBe(selected.imageModel); expect(change).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("renders sparse official video durations exactly and does not offer the in-between range", async () => {
    const project = { id: "local", name: "UI合成", modelName: video.name, mode: "text-to-video", duration: 10, aspectRatio: "16:9", resolution: "1080p", videoFormat: "mp4", audioEnabled: true, networkEnabled: false } as Project;
    await render(h(StudioParameters, { value: project, project, onChange: change, onModelChange: change, presentation: "manual" }));
    const duration = host.querySelector<HTMLSelectElement>('select:not([aria-label])')!;
    const all = [...host.querySelectorAll<HTMLSelectElement>("select")];
    const time = all.find(select => select.closest("label")?.textContent?.startsWith("时长"))!;
    expect(time).toBeTruthy();
    expect([...time.options].filter(item => item.value !== "0").map(item => Number(item.value))).toEqual([5, 10, 20]);
    expect(host.querySelector('[aria-label="手动生成模型"]')?.textContent).toContain(video.name);
    expect(duration).toBeTruthy(); expect(change).not.toHaveBeenCalled();
  });

  it("shows explicit compatibility status and a reason, and a failed refresh retains the previous valid list", async () => {
    await render(h(GenerationModelSettings));
    expect(host.textContent).toContain("通过兼容检查"); expect(host.textContent).toContain("待适配"); expect(host.textContent).toContain("新增必填参数尚不能表达");
    refresh.mockRejectedValueOnce(Error("模拟网络失败"));
    await act(async () => { await checkGenerationModels(); });
    expect(generationModelSnapshot().items).toHaveLength(3); expect(modelProfile(image.name)?.name).toBe(image.name);
    expect(host.textContent).toContain("模拟网络失败"); expect(host.textContent).toContain("重试"); expect(fetch).not.toHaveBeenCalled();
  });

  it("turns automatic checking off without altering selections, then never issues an automatic refresh", async () => {
    await configureGenerationModels(false); refresh.mockClear();
    await checkGenerationModels(true);
    expect(refresh).not.toHaveBeenCalled(); expect(generationModelSnapshot().autoCheck).toBe(false);
    expect(modelProfile(image.name)?.name).toBe(image.name);
  });

  it("retains a pending dynamic profile for the existing draft without advertising it as selectable or compatible", async () => {
    const next = catalog();
    next.items[1] = { ...next.items[1], status: "needs-adaptation", reason: "新增声明待适配；原参数保留" };
    next.error = "本次模型声明未全部通过检查";
    next.stale = true;
    publishGenerationModels(next);
    await render(h(AiGenerationModelPicker, { value: { imageModel: image.name, videoModel: video.name }, disabled: false, onChange: change }));
    const select = host.querySelector<HTMLSelectElement>('[aria-label="视频模型"]')!;
    const option = [...select.options].find(item => item.value === video.name)!;
    expect(select.value).toBe(video.name);
    expect(option.disabled).toBe(true);
    expect(option.textContent).toContain("待适配");
    expect(modelProfile(video.name)?.durations).toEqual([5, 10, 20]);
    expect(generationModelSnapshot().items[1].status).toBe("needs-adaptation");
    expect(change).not.toHaveBeenCalled();
    await act(async () => publishGenerationModels({ ...next, items: [{ ...next.items[1], status: "unavailable" }] }));
    expect(modelProfile(video.name)).toBeUndefined();
    expect(change).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("discards an older refresh after a configuration change and clears dynamic profiles at a different scope", async () => {
    let resolve!: (value: GenerationModelCatalogSnapshot) => void;
    refresh.mockReturnValueOnce(new Promise<GenerationModelCatalogSnapshot>(done => { resolve = done; }));
    const pending = checkGenerationModels(); await configureGenerationModels(false);
    status.mockResolvedValueOnce({ ...catalog(), autoCheck: false });
    resolve(catalog()); await pending;
    expect(generationModelSnapshot().autoCheck).toBe(false);
    publishGenerationModels({ ...catalog(), scopeKey: "b".repeat(64), target: { projectId: "different", sessionId: "other" }, items: [] });
    expect(modelProfile(image.name)).toBeUndefined(); expect(modelProfile("Seedance 2.5 全能参考")).toBeTruthy();
  });

  it("does not cancel a pending refresh or leave checking stuck when a focus/status read races with it", async () => {
    let resolve!: (value: GenerationModelCatalogSnapshot) => void;
    refresh.mockReturnValueOnce(new Promise<GenerationModelCatalogSnapshot>(done => { resolve = done; }));
    const pending = checkGenerationModels();
    status.mockResolvedValueOnce({ ...catalog(), checking: true });
    await readGenerationModels();
    resolve({ ...catalog(), checkedAt: "2026-12-14T01:00:00Z" }); await pending;
    expect(generationModelSnapshot().checking).toBe(false);
    expect(generationModelSnapshot().checkedAt).toBe("2026-12-14T01:00:00Z");
  });

  it("keeps built-in presets selectable when discovery needs adaptation, without enabling unknown or explicitly unavailable models", async () => {
    const builtin = XINYING_IMAGE_PROFILES[0];
    const pending = { name: builtin.name, outputKind: "image" as const, modes: ["image-generation" as const], status: "needs-adaptation" as const, reason: "声明待核对", verifiedGeneration: false as const };
    publishGenerationModels({ ...catalog(), items: [...catalog().items, pending] });
    await render(h(AiGenerationModelPicker, { value: { imageModel: builtin.name, videoModel: video.name }, disabled: false, onChange: change }));
    const option = [...host.querySelectorAll<HTMLOptionElement>('[aria-label="生图模型"] option')].find(item => item.value === builtin.name)!;
    expect(option.disabled).toBe(false); expect(option.textContent).toContain("待核对");
    await act(async () => publishGenerationModels({ ...catalog(), items: [...catalog().items, { ...pending, status: "unavailable" }] }));
    expect(option.disabled).toBe(true); expect(change).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("特殊模型");
  });

  it("shows exact -1/sparse durations and model-default format without claiming an MP4 output guarantee", async () => {
    const exact = { ...video, durations: [2, 8], minDuration: 2, maxDuration: 8, specialDurations: [-1], adaptiveDuration: false,
      parameterSupport: { aspect: false, resolution: false, duration: true, videoFormat: false }, aspectRatios: [], resolutions: [] };
    publishGenerationModels({ ...catalog(), items: [{ ...catalog().items[1], profile: exact }] });
    const project = { id: "local", name: "原草稿", modelName: video.name, mode: "text-to-video", duration: -1, aspectRatio: "21:9", resolution: "old-resolution", videoFormat: "mp4", audioEnabled: false, networkEnabled: false } as Project;
    await render(h(StudioParameters, { value: project, project, onChange: change, onModelChange: change, presentation: "manual" }));
    const controls = [...host.querySelectorAll<HTMLSelectElement>("select")];
    const duration = controls.find(select => select.closest("label")?.textContent?.startsWith("时长"))!;
    expect([...duration.options].map(item => item.value)).toEqual(["-1", "2", "8"]); expect(duration.value).toBe("-1");
    expect(duration.options[0].textContent).toBe("官方时长值 -1");
    expect(controls.find(select => select.closest("label")?.textContent?.startsWith("画面比例"))?.disabled).toBe(true);
    expect(controls.find(select => select.closest("label")?.textContent?.startsWith("分辨率"))?.disabled).toBe(true);
    expect(host.textContent).toContain("原参数保留"); expect(change).not.toHaveBeenCalled();
    await render(h(StudioParameters, { value: project, project, onChange: change, onModelChange: change, presentation: "inspector" }));
    expect(host.textContent).toContain("模型默认输出");
    await render(h(GenerationDurationControl, { profile: exact, value: -1, onChange: change }));
    expect(host.querySelector('option[value="-1"]')?.textContent).toBe("官方时长值 -1"); expect(host.querySelector('option[value="0"]')).toBeNull();
  });

  it("does not silently reset a saved quick model or signed duration while its directory is unavailable", () => {
    const original = { mode: "video" as const, image: { mode: "text-image" as const, modelName: "未加载原图片模型", aspectRatio: "1:1", resolution: "2K", count: 1, networkEnabled: false, imageBackground: "default" as const },
      video: { mode: "video" as const, modelName: "未加载原视频模型", aspectRatio: "16:9", resolution: "720p", count: 1, duration: -1, audioEnabled: false, draftMode: false, networkEnabled: false, videoFormat: "mp4" as const }, personChecks: {} };
    saveComposerMode("exact-preserved-model", original);
    expect(readComposerMode("exact-preserved-model")).toEqual(original);
    localStorage.removeItem("xinying:ai-composer-mode:exact-preserved-model");
  });
});
