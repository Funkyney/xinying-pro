// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PortraitMediaCover } from "../src/renderer/components/PortraitMediaCover";
import { ResultCardTools } from "../src/renderer/components/ResultCardTools";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.documentElement.dataset.design = "floating";
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete document.documentElement.dataset.design; });
const render = (node: ReturnType<typeof h>) => act(() => root.render(node));

describe("portrait media errors are display-only", () => {
  it("does not guess that a shared video role's preview URL is a playable video", () => {
    render(h(PortraitMediaCover, { src: "https://example.invalid/opaque.mp4", name: "视频角色", mediaKind: "video" }));
    expect(host.querySelector("img")?.getAttribute("src")).toBe("https://example.invalid/opaque.mp4");
    expect(host.querySelector("video")).toBeNull();
    act(() => host.querySelector("img")!.dispatchEvent(new Event("error")));
    expect(host.querySelector("img")).toBeNull(); expect(host.querySelector("video")).toBeNull();
    expect(host.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("视频角色，视频封面暂不可用");
    expect(host.textContent).toContain("授权状态以卡片标记为准");
  });

  it("shows a stable fallback for failed and missing image previews and retries only when the source changes", () => {
    render(h(PortraitMediaCover, { src: "one", name: "图像角色", mediaKind: "image" }));
    act(() => host.querySelector("img")!.dispatchEvent(new Event("error")));
    expect(host.querySelector("img")).toBeNull(); expect(host.textContent).toContain("封面暂不可用");
    render(h(PortraitMediaCover, { src: "one", name: "角色重命名", mediaKind: "image" }));
    expect(host.querySelector("img")).toBeNull();
    render(h(PortraitMediaCover, { src: "two", name: "角色重命名", mediaKind: "image" }));
    expect(host.querySelector("img")?.getAttribute("src")).toBe("two");
    render(h(PortraitMediaCover, { src: "", name: "无预览", mediaKind: "unknown" }));
    expect(host.querySelector("img")).toBeNull(); expect(host.querySelector('[role="img"]')).not.toBeNull();
  });

  it("only renders video for an explicit known source type and handles its error too", () => {
    render(h(PortraitMediaCover, { src: "local-video", name: "本地视频", mediaKind: "video", sourceType: "video" }));
    const video = host.querySelector("video")!;
    expect(video).not.toBeNull(); expect(video.autoplay).toBe(false); expect(video.muted).toBe(true);
    act(() => video.dispatchEvent(new Event("error")));
    expect(host.querySelector("video")).toBeNull(); expect(host.textContent).toContain("视频封面暂不可用");
  });
});

describe("result preview native keyboard contract", () => {
  it("makes only the media area a named native button and keeps the existing article callback authoritative", () => {
    const text = fs.readFileSync(path.resolve("src/renderer/App.tsx"), "utf8");
    const source = ts.createSourceFile("App.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let preview: ts.JsxElement | undefined, card: ts.JsxElement | undefined;
    const visit = (node: ts.Node) => {
      if (ts.isJsxElement(node)) {
        const attrs = node.openingElement.attributes.getText(source);
        if (attrs.includes('className="result-preview"')) preview = node;
        if (node.openingElement.tagName.getText(source) === "article" && attrs.includes('className={`result-card ')) card = node;
      }
      ts.forEachChild(node, visit);
    };
    visit(source); expect(preview).toBeDefined(); expect(card).toBeDefined();
    expect(preview!.openingElement.tagName.getText(source)).toBe("button");
    const attrs = preview!.openingElement.attributes.getText(source);
    expect(attrs).toContain('type="button"'); expect(attrs).toContain('aria-label='); expect(attrs).toContain('data-drag-select-preview=""');
    expect(attrs).not.toContain("onClick="); // One original click handler, no double dispatch.
    expect(card!.openingElement.attributes.getText(source)).toContain('if (!resultDragSelection.consumeSuppressedClick()) setViewerId(result.id)');
    let nestedControls = 0;
    const inner = (node: ts.Node) => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && /^(?:button|ProductButton|input|select|textarea)$/.test(node.tagName.getText(source))) nestedControls++;
      ts.forEachChild(node, inner);
    };
    for (const child of preview!.children) inner(child);
    expect(nestedControls).toBe(0);
  });
});

describe("native result-menu horizontal collision correction", () => {
  it.each<[number, number, number]>([
    [20, 360, 112],
    [800, 1140, 552],
    [200, 540, 200],
  ])("clamps a panel at %i..%i into the real scrolling boundary", async (left, right, expectedLeft) => {
    const viewport = { width: Object.getOwnPropertyDescriptor(window, "innerWidth")!, height: Object.getOwnPropertyDescriptor(window, "innerHeight")! };
    const originalUi = document.documentElement.dataset.ui, originalShell = document.documentElement.dataset.shell;
    const sheet = document.createElement("style");
    sheet.textContent = fs.readFileSync(path.resolve("src/renderer/floating-results.css"), "utf8");
    const rect = (x: number, y: number, width: number, height: number) => ({ x, y, left: x, right: x + width, top: y, bottom: y + height, width, height, toJSON: () => ({}) });
    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
      Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite" }); document.head.append(sheet);
      const clicked = vi.fn();
      render(h("div", { className: "page-content" }, h(ResultCardTools, null, h("button", { onClick: clicked }, "保留原操作"))));
      const boundary = host.querySelector<HTMLElement>(".page-content")!, details = host.querySelector<HTMLDetailsElement>("details")!, panel = details.querySelector<HTMLDivElement>(":scope > div")!;
      vi.spyOn(boundary, "getBoundingClientRect").mockReturnValue(rect(104, 0, 796, 600));
      vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(rect(left, 0, right - left, 200));
      // Preserve each original uncorrected menu edge: new fixed placement is
      // anchored to summary.right + 36, rather than an inline CSS offset.
      vi.spyOn(details.querySelector("summary")!, "getBoundingClientRect").mockReturnValue(rect(right - 64, 100, 28, 28));
      await act(async () => { details.open = true; details.dispatchEvent(new Event("toggle")); });
      expect(panel.getAttribute("popover")).toBe("manual");
      expect(getComputedStyle(panel).position).toBe("fixed");
      expect(panel.style.left).toBe(`${expectedLeft}px`); expect(panel.style.top).toBe("136px");
      expect(panel.style.maxWidth).toBe("780px");
      expect(parseFloat(panel.style.left)).toBeGreaterThanOrEqual(112);
      expect(parseFloat(panel.style.left) + right - left).toBeLessThanOrEqual(892);
      expect(parseFloat(panel.style.top)).toBeGreaterThanOrEqual(8);
      expect(parseFloat(panel.style.top) + 200).toBeLessThanOrEqual(592);
      expect(details.hasAttribute("data-drag-select-ignore")).toBe(true);
      act(() => panel.querySelector<HTMLButtonElement>("button")!.click()); expect(clicked).toHaveBeenCalledOnce();
    } finally {
      sheet.remove(); Object.defineProperty(window, "innerWidth", viewport.width); Object.defineProperty(window, "innerHeight", viewport.height);
      if (originalUi === undefined) delete document.documentElement.dataset.ui; else document.documentElement.dataset.ui = originalUi;
      if (originalShell === undefined) delete document.documentElement.dataset.shell; else document.documentElement.dataset.shell = originalShell;
    }
  });
});
