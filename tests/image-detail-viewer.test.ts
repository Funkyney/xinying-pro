// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageDetailPreview, ImageDetailViewer } from "../src/renderer/components/ImageDetailViewer";
import { AiChatGeneratedResult } from "../src/renderer/AiChatGeneration";
import { AiGenerationMaterialPreview } from "../src/renderer/AiGenerationMaterialPreview";
import { AiChatAttachmentPreview } from "../src/renderer/AiChatAttachments";

// jsdom has no native top layer. Real showModal/focus containment is checked
// separately in the compiled Electron verifier, not simulated as acceptance.
Object.defineProperties(HTMLDialogElement.prototype, {
  showModal: { configurable: true, writable: true, value() { this.open = true; } },
  close: { configurable: true, writable: true, value() { this.open = false; } },
});

let host: HTMLDivElement, root: Root;
const source = "https://media.bluemediacdn.com/original.png";
const stage = () => document.querySelector<HTMLDivElement>(".image-detail-stage")!;
const button = (label: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
const image = () => document.querySelector<HTMLImageElement>(".image-detail-pixels")!;
const scale = () => document.querySelector("output")!.textContent;
const loaded = async () => { const node = image(); Object.defineProperties(node, { naturalWidth: { value: 4000 }, naturalHeight: { value: 2000 } }); await act(async () => node.dispatchEvent(new Event("load"))); };
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
  vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function (this: HTMLDialogElement) { this.open = false; });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, top: 0, left: 0, right: 1000, bottom: 600, width: 1000, height: 600, toJSON() {} });
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network probe in viewer"); }));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("read-only image detail viewer", () => {
  it("does not create a detail image until the preview is explicitly clicked", async () => {
    await act(async () => root.render(createElement(ImageDetailPreview, { src: source, name: "原图" })));
    expect(image()).toBeNull(); await act(async () => button("放大查看 原图").click());
    expect(image().src).toBe(source); expect(document.querySelector("dialog")!.open).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("fits decoded pixels, supports 1:1 and wheel zoom without scrolling the chat", async () => {
    await act(async () => root.render(createElement(ImageDetailViewer, { src: source, name: "原图", onClose: vi.fn() })));
    expect(button("放大图片").disabled).toBe(true); await loaded(); expect(scale()).toBe("25%");
    await act(async () => button("按一比一像素查看").click()); expect(scale()).toBe("100%");
    const wheel = new WheelEvent("wheel", { deltaY: -80, clientX: 600, clientY: 300, bubbles: true, cancelable: true });
    await act(async () => stage().dispatchEvent(wheel)); expect(wheel.defaultPrevented).toBe(true); expect(scale()).toBe("127%");
    expect(image().style.transform).not.toContain("translate(0px, 0px)");
    await act(async () => document.querySelector<HTMLButtonElement>('[title="适应窗口（0）"]')!.click()); expect(scale()).toBe("25%");
    await act(async () => stage().dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }))); expect(scale()).toBe("100%");
    await act(async () => stage().dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }))); expect(scale()).toBe("25%");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("closes only the top image on Escape and returns focus without discarding the preview", async () => {
    await act(async () => root.render(createElement(ImageDetailPreview, { src: source, name: "预览" })));
    const trigger = button("放大查看 预览"); trigger.focus(); await act(async () => trigger.click());
    await act(async () => button("关闭大图查看").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(image()).toBeNull(); expect(document.activeElement).toBe(trigger); expect(trigger.isConnected).toBe(true);
  });
  it("shows read failure without loading a lower-resolution substitute", async () => {
    await act(async () => root.render(createElement(ImageDetailViewer, { src: source, name: "原图", onClose: vi.fn() })));
    await act(async () => image().dispatchEvent(new Event("error")));
    expect(document.body.textContent).toContain("未改用缩略图冒充原图"); expect(image()).toBeNull(); expect(button("放大图片").disabled).toBe(true);
  });
  it("closes rather than auto-opening another image when preview identity changes", async () => {
    await act(async () => root.render(createElement(ImageDetailPreview, { src: source, name: "旧图" })));
    await act(async () => button("放大查看 旧图").click());
    await act(async () => root.render(createElement(ImageDetailPreview, { src: `${source}?changed`, name: "新图" })));
    expect(image()).toBeNull(); expect(button("放大查看 新图")).not.toBeNull();
    await act(async () => root.render(createElement(ImageDetailPreview, { src: source, name: "旧图" })));
    expect(image()).toBeNull();
  });
  it("opens the exact generated original, not the thumbnail, without download or another IPC read", async () => {
    const api = { chatGenerationResult: vi.fn(async () => ({ id: "result", name: "output.png", mediaKind: "image", previewUrl: source.replace("original", "thumbnail"), originalImageUrl: source, canDownload: true })), downloadChatGenerationResult: vi.fn() };
    window.xinying = { ai: api } as any;
    const props = { conversationId: "chat", selection: { submissionId: "submission", resultId: "result", name: "output.png" }, expanded: true };
    await act(async () => root.render(createElement(AiChatGeneratedResult, props)));
    expect(image()).toBeNull(); expect(host.querySelector("img")!.src).toContain("thumbnail");
    await act(async () => button("放大查看 output.png").click()); expect(image().src).toBe(source);
    await loaded(); expect(document.querySelector("dialog")!.textContent).toContain("原图 · 4000 × 2000");
    expect(api.chatGenerationResult).toHaveBeenCalledExactlyOnceWith("chat", "submission", "result"); expect(api.downloadChatGenerationResult).not.toHaveBeenCalled();
    await act(async () => root.render(createElement(AiChatGeneratedResult, { ...props, conversationId: "new-chat" })));
    expect(image()).toBeNull();
  });
  it.each(["plan", "attachment"])("keeps the underlying %s open when Escape closes its enlarged image", async kind => {
    const close = vi.fn(), preview = { path: "C:\\fixture\\ref.png", mimeType: "image/jpeg", data: "cGl4ZWxz", originalWidth: 8000, originalHeight: 4000, width: 1536, height: 768, warnings: [] };
    const api = { previewGenerationMaterial: vi.fn(async () => ({ planId: "plan", revision: 1, materialIndex: 0, label: "@图1", path: preview.path, kind: "image", image: preview })), cancelGenerationMaterialPreview: vi.fn(async () => undefined),
      fileInfo: vi.fn(async () => ({ path: preview.path, version: "same" })), viewImage: vi.fn(async () => preview) };
    window.xinying = { ai: api } as any;
    if (kind === "plan") await act(async () => root.render(createElement(AiGenerationMaterialPreview, { conversationId: "chat", planId: "plan", revision: 1, materialIndex: 0, label: "@图1", path: preview.path, onClose: close })));
    else await act(async () => root.render(createElement(AiChatAttachmentPreview, { conversationId: "chat", attachment: { id: "attachment", name: "ref.png", kind: "image", path: preview.path, sourceVersion: "same", size: 123 }, onClose: close })));
    const trigger = document.querySelector<HTMLButtonElement>(".image-detail-trigger")!; trigger.focus(); await act(async () => trigger.click());
    expect(image()).not.toBeNull(); expect(document.body.textContent).toContain("分析预览");
    await act(async () => button("关闭大图查看").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(image()).toBeNull(); expect(close).not.toHaveBeenCalled(); expect(document.activeElement).toBe(trigger);
    expect(kind === "plan" ? api.previewGenerationMaterial : api.viewImage).toHaveBeenCalledTimes(1);
  });
});
