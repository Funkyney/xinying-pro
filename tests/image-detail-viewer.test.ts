// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { defaultGlassTheme, LiquiThemeProvider } from "@liqui-design/glass";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageDetailPreview, ImageDetailViewer } from "../src/renderer/components/ImageDetailViewer";
import { AiChatGeneratedResult } from "../src/renderer/AiChatGeneration";
import { AiGenerationMaterialPreview } from "../src/renderer/AiGenerationMaterialPreview";
import { AiChatAttachmentPreview } from "../src/renderer/AiChatAttachments";

let host: HTMLDivElement, root: Root;
const source = "https://media.bluemediacdn.com/original.png";
const stage = () => document.querySelector<HTMLDivElement>(".image-detail-stage")!;
const button = (label: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
const image = () => document.querySelector<HTMLImageElement>(".image-detail-pixels")!;
const scale = () => document.querySelector("output")!.textContent;
const dialog = () => document.querySelector<HTMLDivElement>('.image-detail-viewer[role="dialog"]')!;
const backdrop = () => dialog().parentElement!.querySelector<HTMLElement>('[role="presentation"][data-open]')!;
const loaded = async () => { const node = image(); Object.defineProperties(node, { naturalWidth: { value: 4000 }, naturalHeight: { value: 2000 } }); await act(async () => node.dispatchEvent(new Event("load"))); };
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host);
  // Exercise the genuine Dialog/Glass package with its supported clear tier.
  // JSDOM has geometry fixtures here, but no Canvas/backdrop renderer; optical
  // quality and browser focus containment are separate native acceptance work.
  const renderedRoot = createRoot(host);
  root = {
    render: children => renderedRoot.render(createElement(LiquiThemeProvider, { injectTokens: false, theme: { glass: { ...defaultGlassTheme, material: "clear", specular: 0 } } }, children)),
    unmount: () => renderedRoot.unmount(),
  };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  // The real zoom library measures offset sizes. jsdom has no layout engine;
  // supply the explicit natural-pixel content size and viewport dimensions.
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) { return this.style.width.endsWith("px") ? Number.parseFloat(this.style.width) : 1000; });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return this.style.height.endsWith("px") ? Number.parseFloat(this.style.height) : 600; });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, top: 0, left: 0, right: 1000, bottom: 600, width: 1000, height: 600, toJSON() {} });
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network probe in viewer"); }));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("read-only image detail viewer", () => {
  it("uses the real Liqui Dialog/Title/Glass shell and focuses its unchanged close control", async () => {
    await act(async () => root.render(createElement(ImageDetailViewer, { src: source, name: "原图标题", onClose: vi.fn() })));
    expect(dialog()).not.toBeNull(); expect(dialog().classList.contains("liqui-glass")).toBe(true);
    expect(dialog().querySelector(":scope > .liqui-glass__content.image-detail-glass-content")).not.toBeNull();
    expect(dialog().querySelector("h2")!.id).toBe(dialog().getAttribute("aria-labelledby"));
    expect(dialog().querySelector("h2")!.textContent).toBe("原图标题");
    expect(dialog().closest("[data-base-ui-portal]")!.parentElement).toBe(document.body);
    expect(document.activeElement).toBe(button("关闭大图查看"));
    expect(document.querySelector("dialog.image-detail-viewer")).toBeNull();
  });

  it.each(["button", "escape", "outside"])("closes exactly once through the real %s dismissal path", async method => {
    const close = vi.fn();
    await act(async () => root.render(createElement(ImageDetailViewer, { src: source, name: "原图", onClose: close })));
    if (method === "button") await act(async () => button("关闭大图查看").click());
    else if (method === "escape") await act(async () => button("关闭大图查看").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    else {
      expect(backdrop()).not.toBeNull();
      await act(async () => backdrop().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
      expect(close).not.toHaveBeenCalled(); // Intentional click, never a press-only close.
      await act(async () => backdrop().click());
    }
    expect(close).toHaveBeenCalledOnce();
    // A parent may unmount on the next render; a second library notification
    // during that same close must not double-apply its original callback.
    await act(async () => button("关闭大图查看").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(close).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps content clicks open and returns focus after an outside dismissal", async () => {
    await act(async () => root.render(createElement(ImageDetailPreview, { src: source, name: "预览" })));
    const trigger = button("放大查看 预览"); trigger.focus(); await act(async () => trigger.click());
    await act(async () => stage().click()); expect(image()).not.toBeNull();
    await act(async () => backdrop().click()); expect(image()).toBeNull(); expect(document.activeElement).toBe(trigger);
  });

  it("keeps the original generated-image download callback and feedback inside the modal", async () => {
    const api = { chatGenerationResult: vi.fn(async () => ({ id: "result", name: "output.png", mediaKind: "image", previewUrl: source, originalImageUrl: source, canDownload: true })),
      downloadChatGenerationResult: vi.fn().mockResolvedValue("C:\\fixture\\output.png") };
    window.xinying = { ai: api } as any;
    await act(async () => root.render(createElement(AiChatGeneratedResult, { conversationId: "chat", selection: { submissionId: "submission", resultId: "result", name: "output.png" }, expanded: true })));
    await act(async () => button("放大查看 output.png").click());
    await act(async () => button("下载此图片原件").click());
    expect(api.downloadChatGenerationResult).toHaveBeenCalledExactlyOnceWith("chat", "submission", "result");
    expect(dialog().textContent).toContain("原件已保存"); expect(image().src).toBe(source);
    expect(api.chatGenerationResult).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  });

  it("does not create a detail image until the preview is explicitly clicked", async () => {
    await act(async () => root.render(createElement(ImageDetailPreview, { src: source, name: "原图" })));
    expect(image()).toBeNull(); await act(async () => button("放大查看 原图").click());
    expect(image().src).toBe(source); expect(dialog().hasAttribute("hidden")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("fits decoded pixels, supports 1:1 and wheel zoom without scrolling the chat", async () => {
    await act(async () => root.render(createElement(ImageDetailViewer, { src: source, name: "原图", onClose: vi.fn() })));
    expect(button("放大图片").disabled).toBe(true); await loaded(); expect(scale()).toBe("25%");
    await act(async () => button("按一比一像素查看").click()); expect(scale()).toBe("100%");
    const wheel = new WheelEvent("wheel", { deltaY: -80, clientX: 600, clientY: 300, bubbles: true, cancelable: true });
    await act(async () => document.querySelector(".image-zoom-viewport")!.dispatchEvent(wheel)); expect(wheel.defaultPrevented).toBe(true); expect(Number.parseInt(scale()!)).toBeGreaterThan(100);
    expect(document.querySelector<HTMLElement>(".image-zoom-content")!.style.transform).toContain("scale(");
    expect(image().style.transform).toBe(""); // Library owns the transform, not the old hand-written image matrix.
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
  it("delegates keyboard zoom/pan to the real engine, clamps zoom and immediately accepts a reverse action", async () => {
    await act(async () => root.render(createElement(ImageDetailViewer, { src: source, name: "原图", onClose: vi.fn() })));
    await loaded();
    const key = async (value: string) => {
      const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true });
      await act(async () => dialog().dispatchEvent(event));
      expect(event.defaultPrevented).toBe(true);
    };
    await key("1"); expect(scale()).toBe("100%");
    const content = document.querySelector<HTMLElement>(".image-zoom-content")!, before = content.style.transform;
    await key("ArrowLeft"); expect(content.style.transform).not.toBe(before);
    await key("+"); expect(scale()).toBe("125%"); await key("-"); expect(scale()).toBe("100%");
    for (let index = 0; index < 20; index++) await key("+");
    expect(scale()).toBe("800%"); expect(button("放大图片").disabled).toBe(true);
    await key("0"); expect(scale()).toBe("25%"); expect(button("放大图片").disabled).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uses the library's real mouse drag surface without a second image transform or gesture handler", async () => {
    await act(async () => root.render(createElement(ImageDetailViewer, { src: source, name: "原图", onClose: vi.fn() })));
    await loaded(); await act(async () => button("按一比一像素查看").click());
    const viewport = document.querySelector(".image-zoom-viewport")!, content = document.querySelector<HTMLElement>(".image-zoom-content")!;
    const before = content.style.transform;
    await act(async () => viewport.dispatchEvent(new MouseEvent("mousedown", { button: 0, clientX: 500, clientY: 300, bubbles: true, cancelable: true })));
    expect(stage().dataset.dragging).toBe("true");
    await act(async () => window.dispatchEvent(new MouseEvent("mousemove", { buttons: 1, clientX: 550, clientY: 340, bubbles: true, cancelable: true })));
    expect(content.style.transform).not.toBe(before); expect(image().style.transform).toBe("");
    await act(async () => window.dispatchEvent(new MouseEvent("mouseup", { button: 0, bubbles: true, cancelable: true })));
    expect(stage().dataset.dragging).toBe("false");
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
    await loaded(); expect(dialog().textContent).toContain("原图 · 4000 × 2000");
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
