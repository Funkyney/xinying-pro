// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Full-preview contracts are independent of the lazy thumbnail reader.
vi.mock("../src/renderer/AiPlanMaterialThumbnail", () => ({ AiPlanMaterialThumbnail: () => null }));
import { AiGenerationPlanPanel } from "../src/renderer/AiGenerationPlanPanel";
import { AiGenerationMaterialPreview } from "../src/renderer/AiGenerationMaterialPreview";
import type { AiApi, AiGenerationMaterialPreview as Preview } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import { planFixture } from "./ai-generation-plan-fixture";

let root: Root, host: HTMLDivElement, api: Partial<AiApi>;
const image = { path: "C:\\fixture\\second.png", mimeType: "image/jpeg" as const, data: "cHJldmlldy1vbmx5", width: 90, height: 160, originalWidth: 720, originalHeight: 1280, warnings: [] };
const result = (): Preview => ({ planId: "plan", revision: 1, materialIndex: 0, label: "@图1", path: image.path, kind: "image", image });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const click = async (label: string) => { await act(async () => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click()); };
const panel = async (plan = planFixture()) => { await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged: vi.fn() }))); };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { previewGenerationMaterial: vi.fn().mockResolvedValue(result()), cancelGenerationMaterialPreview: vi.fn().mockResolvedValue(undefined), saveGenerationPlan: vi.fn(), submitGenerationPlan: vi.fn() };
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("AI plan material preview", () => {
  it("does not automatically read any material, then previews one exact saved index on explicit click", async () => {
    await panel(); expect(api.previewGenerationMaterial).not.toHaveBeenCalled(); expect(dialog()).toBeNull();
    await click("预览素材1");
    expect(api.previewGenerationMaterial).toHaveBeenCalledExactlyOnceWith("conversation", { requestId: expect.any(String), revision: 1, materialIndex: 0 });
    expect(dialog().textContent).toContain("不发送模型、不上传、不审核、不生成");
    expect(dialog().querySelector("img")!.src).toBe(`data:image/jpeg;base64,${image.data}`); expect(dialog().querySelector("img")!.alt).toContain("@图1");
    expect(api.saveGenerationPlan).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
  it("focuses a viewport modal, traps Tab, closes on Escape, cancels the read and restores focus", async () => {
    await panel(); const opener = document.querySelector<HTMLButtonElement>('[aria-label="预览素材1"]')!; opener.focus(); await click("预览素材1");
    expect(document.activeElement).toBe(dialog()); expect(dialog().getAttribute("aria-modal")).toBe("true");
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("关闭素材预览");
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(dialog()).toBeNull(); expect(document.activeElement).toBe(opener);
    expect(api.cancelGenerationMaterialPreview).toHaveBeenCalledWith("conversation", vi.mocked(api.previewGenerationMaterial!).mock.calls[0][1].requestId);
  });
  it("does not close from content clicks but closes on the backdrop", async () => {
    await panel(); await click("预览素材1"); act(() => dialog().click()); expect(dialog()).not.toBeNull();
    act(() => document.querySelector<HTMLDivElement>(".ai-plan-preview-backdrop")!.click()); expect(dialog()).toBeNull();
  });
  it("previews an unsaved reorder through an explicit local draft path, never through the old saved index", async () => {
    await panel(); await click("下移素材1");
    api.previewGenerationMaterial = vi.fn().mockResolvedValue({ ...result(), path: "C:\\fixture\\first.png", draft: true });
    await click("预览素材1");
    expect(api.previewGenerationMaterial).toHaveBeenCalledExactlyOnceWith("conversation", { requestId: expect.any(String), revision: 1, materialIndex: 0, draft: { path: "C:\\fixture\\first.png", label: "@图1" } });
    expect(dialog().textContent).toContain("未保存的本地草稿"); expect(api.saveGenerationPlan).not.toHaveBeenCalled();
  });
  it.each(["revision", "target"])("closes and cancels when a newer %s arrives", async changed => {
    await panel(); await click("预览素材1");
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(changed === "revision" ? 2 : 1), busy: false, onChanged: vi.fn(), targetRevision: changed === "target" ? 1 : 0 })));
    expect(dialog()).toBeNull(); expect(api.cancelGenerationMaterialPreview).toHaveBeenCalledOnce();
  });
  it("does not preview a platform portrait reference", async () => {
    const plan = planFixture(); plan.manifest.materials = [{ kind: "platform-portrait", portraitId: "remote" }]; plan.materialLabels = ["@图1"];
    await panel(plan); await click("预览素材1"); expect(dialog()).toBeNull(); expect(api.previewGenerationMaterial).not.toHaveBeenCalled();
  });
  it.each(["planId", "revision", "materialIndex", "path", "label"] as const)("rejects a mismatched %s receipt without showing its pixels", async field => {
    api.previewGenerationMaterial = vi.fn().mockResolvedValue({ ...result(), [field]: field === "revision" || field === "materialIndex" ? 99 : "wrong" });
    await panel(); await click("预览素材1"); expect(dialog().querySelector("img")).toBeNull(); expect(dialog().textContent).toContain("与当前方案不一致");
  });
  it("ignores a late receipt after close without reopening or starting generation", async () => {
    let finish!: (value: Preview) => void; api.previewGenerationMaterial = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    await panel(); await click("预览素材1"); expect(dialog().textContent).toContain("正在读取"); await click("关闭素材预览");
    await act(async () => finish(result())); expect(dialog()).toBeNull(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
  it("shows video first-frame and audio-spec limitations, without creating a media player or remote URL", async () => {
    const props = { conversationId: "conversation", planId: "plan", revision: 1, materialIndex: 0, label: "@图1", path: image.path, onClose: vi.fn() };
    api.previewGenerationMaterial = vi.fn().mockResolvedValue({ ...result(), kind: "video" });
    await act(async () => root.render(createElement(AiGenerationMaterialPreview, props))); expect(dialog().textContent).toContain("不是完整播放");
    expect(dialog().querySelector("video")).toBeNull(); await act(async () => root.unmount()); root = createRoot(host);
    api.previewGenerationMaterial = vi.fn().mockResolvedValue({ ...result(), kind: "audio", image: undefined, media: { path: image.path, kind: "audio", format: "wav", size: 1048576, durationSeconds: 2, warnings: [] } });
    await act(async () => root.render(createElement(AiGenerationMaterialPreview, props))); expect(dialog().textContent).toContain("未播放、转写或分析声音"); expect(dialog().querySelector("audio, img")).toBeNull();
  });
  it("shows permission/read errors locally and keeps the plan untouched", async () => {
    api.previewGenerationMaterial = vi.fn().mockRejectedValue(Error("源素材已变化")); await panel(); await click("预览素材1");
    expect(dialog().querySelector('[role="alert"]')!.textContent).toContain("源素材已变化"); expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe(planFixture().manifest.prompt);
    expect(api.saveGenerationPlan).not.toHaveBeenCalled();
  });
});
