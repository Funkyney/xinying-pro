// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiPlanMaterialThumbnail } from "../src/renderer/AiPlanMaterialThumbnail";
import type { XinyingApi } from "../src/shared/contracts";
import type { AiGenerationMaterialPreview, AiGenerationMaterialPreviewInput } from "../src/shared/ai-contracts";

let host: HTMLDivElement, root: Root;
const read = vi.fn(), cancel = vi.fn();
const props = { conversationId: "chat", planId: "plan", revision: 1, index: 0, label: "@图1", path: "C:\\media\\one.png", kind: "image", enabled: true };
const receipt = (input: AiGenerationMaterialPreviewInput): AiGenerationMaterialPreview => ({ planId: "plan", revision: input.revision, materialIndex: input.materialIndex, path: input.draft!.path, label: input.draft!.label, draft: true, kind: "image",
  image: { path: input.draft!.path, data: "cGl4ZWxz", mimeType: "image/jpeg", width: 100, height: 100, originalWidth: 400, originalHeight: 400, warnings: [] } });
const render = async (patch: Partial<typeof props> = {}) => { await act(async () => root.render(createElement(AiPlanMaterialThumbnail, { ...props, ...patch }))); };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  read.mockReset().mockImplementation(async (_id, input) => receipt(input)); cancel.mockReset().mockResolvedValue(undefined);
  window.xinying = { ai: { previewGenerationMaterial: read, cancelGenerationMaterialPreview: cancel } } as unknown as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("local plan thumbnails", () => {
  it("requests only a bounded local thumbnail and uses inert pixels, not a remote/file URL or media player", async () => {
    await render(); expect(read).toHaveBeenCalledExactlyOnceWith("chat", { requestId: expect.any(String), revision: 1, materialIndex: 0, draft: { path: props.path, label: "@图1" }, thumbnail: true });
    expect(host.querySelector("img")?.getAttribute("src")).toBe("data:image/jpeg;base64,cGl4ZWxz"); expect(host.querySelector("video,audio")).toBeNull();
    expect(host.querySelector("img")?.draggable).toBe(false);
  });
  it("keeps pixels with their stable material when reordering, but never flashes them for a replacement", async () => {
    await render(); const image = host.querySelector("img"); await render({ index: 1, label: "@图2" });
    expect(read).toHaveBeenCalledOnce(); expect(host.querySelector("img")).toBe(image);
    let finish!: (value: AiGenerationMaterialPreview) => void;
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render({ path: "C:\\media\\new.png" }); expect(host.querySelector("img")).toBeNull();
    await act(async () => finish(receipt(read.mock.calls.at(-1)![1]))); expect(host.querySelector("img")).not.toBeNull();
  });
  it.each(["path", "revision", "label", "planId"])("does not display pixels from a mismatched %s receipt", async field => {
    read.mockImplementationOnce(async (_id, input) => ({ ...receipt(input), [field]: field === "revision" ? 99 : "wrong" }));
    await render(); expect(host.querySelector("img")).toBeNull(); expect(host.textContent).toContain("预览不可用");
  });
  it("uses static audio/portrait fallbacks without downloading or decoding anything", async () => {
    await render({ kind: "audio", path: "C:\\media\\song.wav" }); expect(read).not.toHaveBeenCalled(); expect(host.textContent).toContain("音频");
    await act(async () => root.render(createElement(AiPlanMaterialThumbnail, { ...props, path: undefined })));
    expect(read).not.toHaveBeenCalled(); expect(host.textContent).toContain("已授权人像");
  });
  it("defers offscreen reads until intersection", async () => {
    let intersect!: (entries: Array<{ isIntersecting: boolean }>) => void; const disconnect = vi.fn();
    vi.stubGlobal("IntersectionObserver", class { constructor(callback: typeof intersect) { intersect = callback; } observe() {} disconnect = disconnect; });
    await render(); expect(read).not.toHaveBeenCalled(); await act(async () => intersect([{ isIntersecting: true }])); expect(read).toHaveBeenCalledOnce(); expect(disconnect).toHaveBeenCalled();
  });
  it("cancels an exact outstanding read, keeps the serial slot until settlement and ignores late pixels", async () => {
    let finish!: (value: AiGenerationMaterialPreview) => void;
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render(); const first = read.mock.calls[0][1];
    await render({ path: "C:\\media\\replacement.png" }); expect(cancel).toHaveBeenCalledExactlyOnceWith("chat", first.requestId); expect(read).toHaveBeenCalledOnce();
    await act(async () => finish(receipt(first))); expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1][1].draft.path).toBe("C:\\media\\replacement.png"); expect(host.querySelector("img")).not.toBeNull();
  });
});
