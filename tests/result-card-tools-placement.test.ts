// @vitest-environment jsdom
import { act, createElement as h, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { placeResultCardMenu, ResultCardTools } from "../src/renderer/components/ResultCardTools";

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
describe("result card menu fits the actual visible boundary on both axes", () => {
  it("flips a bottom-row menu above its trigger instead of losing its lower actions below the scroller", () => {
    const placement = placeResultCardMenu(rect(1030, 640, 28, 28), { width: 340, height: 220 }, { width: 1120, height: 720 }, rect(90, 70, 1020, 630));
    expect(placement.side).toBe("top"); expect(placement.top).toBe(412);
    expect(placement.left).toBeGreaterThanOrEqual(98); expect(placement.left + 340).toBeLessThanOrEqual(1102);
    expect(placement.top + 220).toBeLessThanOrEqual(632);
  });

  it("keeps a top-row menu below the trigger and shrinks excessive content to the more spacious side", () => {
    const below = placeResultCardMenu(rect(200, 20, 28, 28), { width: 340, height: 220 }, { width: 800, height: 600 });
    expect(below.side).toBe("bottom"); expect(below.top).toBe(56);
    const narrow = placeResultCardMenu(rect(200, 175, 28, 28), { width: 340, height: 900 }, { width: 430, height: 260 });
    expect(narrow.side).toBe("top"); expect(narrow.maxHeight).toBe(159); expect(narrow.top).toBe(8);
  });

  it.each([[375, 300], [800, 600], [1600, 900]])("never lets rendered width/height escape an %i × %i viewport", (width, height) => {
    for (const x of [0, width / 2, width - 28]) for (const y of [0, height / 2, height - 28]) {
      const placement = placeResultCardMenu(rect(x, y, 28, 28), { width: 340, height: 900 }, { width, height });
      expect(placement.left).toBeGreaterThanOrEqual(8); expect(placement.top).toBeGreaterThanOrEqual(8);
      expect(placement.left + Math.min(340, placement.maxWidth)).toBeLessThanOrEqual(width - 8);
      expect(placement.top + Math.min(320, placement.maxHeight)).toBeLessThanOrEqual(height - 8);
      expect(placement.maxHeight).toBeGreaterThan(0);
    }
  });
});

let host: HTMLDivElement, root: Root, sheet: HTMLStyleElement;
let anchor: ReturnType<typeof rect>, naturalHeight: number;
const showPopover = vi.fn(), hidePopover = vi.fn(), download = vi.fn(), parentClick = vi.fn();
const frames = new Map<number, FrameRequestCallback>(); let nextFrame = 0;
const savedShow = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "showPopover");
const savedHide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "hidePopover");
const disclosure = () => host.querySelector<HTMLDetailsElement>(".floating-result-card-tools")!;
const menu = () => host.querySelector<HTMLDivElement>(".floating-result-card-menu")!;
const toggle = async (open: boolean) => act(async () => { disclosure().open = open; disclosure().dispatchEvent(new Event("toggle")); });
const flushFrames = async () => act(async () => { const callbacks = [...frames.values()]; frames.clear(); for (const callback of callbacks) callback(0); });
function OriginalActions() {
  const [count, setCount] = useState(0);
  return h("div", null, h("p", null, "完整提示词"), h("button", { type: "button", onClick: () => { setCount(value => value + 1); download("result-a"); } }, `下载原片 ${count}`));
}
const render = () => act(() => root.render(h("div", { className: "page-content" }, h("article", { className: "result-card", onClick: parentClick }, h(ResultCardTools, null, h(OriginalActions))))));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Only display positioning may run in this synthetic menu fixture"); }));
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", design: "floating", theme: "light" });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1120 }); Object.defineProperty(window, "innerHeight", { configurable: true, value: 720 });
  anchor = rect(1030, 640, 28, 28); naturalHeight = 220;
  for (const mock of [showPopover, hidePopover, download, parentClick]) mock.mockClear(); frames.clear(); nextFrame = 0;
  Object.defineProperty(HTMLElement.prototype, "showPopover", { configurable: true, value: showPopover });
  Object.defineProperty(HTMLElement.prototype, "hidePopover", { configurable: true, value: hidePopover });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
    if (this.classList.contains("page-content")) return rect(90, 70, 1020, 630);
    if (this.tagName === "SUMMARY") return anchor;
    if (this.classList.contains("floating-result-card-menu")) return rect(0, 0, Math.min(340, parseFloat(this.style.maxWidth) || 340), Math.min(naturalHeight, parseFloat(this.style.maxHeight) || 320));
    return rect(0, 0, 0, 0);
  });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  sheet = document.createElement("style"); sheet.textContent = fs.readFileSync(path.resolve("src/renderer/floating-results.css"), "utf8"); document.head.append(sheet);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); sheet.remove();
  for (const [name, descriptor] of [["showPopover", savedShow], ["hidePopover", savedHide]] as const) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor); else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
  }
  for (const name of ["ui", "shell", "design", "theme"]) delete document.documentElement.dataset[name];
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("real ResultCardTools uses the top layer without remounting its original actions", () => {
  it("opens a native manual popover, positions upward and preserves the original DOM, callback and child state", async () => {
    render(); const button = menu().querySelector<HTMLButtonElement>("button")!;
    expect(menu().getAttribute("popover")).toBe("manual"); expect(window.getComputedStyle(menu()).display).toBe("none");
    await toggle(true); expect(showPopover).toHaveBeenCalledOnce(); expect(showPopover.mock.instances[0]).toBe(menu());
    expect(menu().dataset.side).toBe("top"); expect(menu().style.top).toBe("412px");
    expect(window.getComputedStyle(menu()).position).toBe("fixed"); expect(disclosure().contains(menu())).toBe(true);
    await act(async () => button.click()); expect(download).toHaveBeenCalledExactlyOnceWith("result-a"); expect(parentClick).not.toHaveBeenCalled();
    await toggle(false); expect(hidePopover).toHaveBeenCalledOnce(); expect(menu().querySelector("button")).toBe(button);
    await toggle(true); expect(button.textContent).toBe("下载原片 1"); expect(menu().querySelector("button")).toBe(button); expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps inside clicks open, supports Escape/focus restoration and dismisses an outside pointer", async () => {
    render(); await toggle(true); const button = menu().querySelector<HTMLButtonElement>("button")!, summary = disclosure().querySelector("summary")!;
    await act(async () => { button.focus(); button.dispatchEvent(new Event("pointerdown", { bubbles: true })); }); expect(disclosure().open).toBe(true);
    await act(async () => button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(disclosure().open).toBe(false); expect(document.activeElement).toBe(summary); await toggle(false);
    await toggle(true); await act(async () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(disclosure().open).toBe(false); await toggle(false); expect(download).not.toHaveBeenCalled();
  });

  it("recomputes both axes after scrolling or resizing and bounds expanded menu content with its own scrollbar", async () => {
    render(); await toggle(true);
    anchor = rect(400, 90, 28, 28); naturalHeight = 800;
    await act(async () => window.dispatchEvent(new Event("resize"))); await flushFrames();
    expect(menu().dataset.side).toBe("bottom"); expect(menu().style.top).toBe("126px"); expect(menu().style.maxHeight).toBe("320px");
    anchor = rect(100, 580, 28, 28);
    await act(async () => document.dispatchEvent(new Event("scroll", { bubbles: true }))); await flushFrames();
    expect(menu().dataset.side).toBe("top"); expect(parseFloat(menu().style.top)).toBeGreaterThanOrEqual(78);
    expect(parseFloat(menu().style.left)).toBeGreaterThanOrEqual(98);
    expect(window.getComputedStyle(menu()).overflow).toBe("auto");
  });

  it("retains the legacy always-open inline disclosure when Floating is not active", () => {
    delete document.documentElement.dataset.design; render();
    expect(disclosure().open).toBe(true); expect(menu().hasAttribute("popover")).toBe(false);
    expect(disclosure().querySelector("summary")!.hidden).toBe(true); expect(showPopover).not.toHaveBeenCalled();
  });
});

it("keeps the top-layer backdrop transparent and non-blocking rather than covering other page actions", () => {
  const tree = postcss.parse(fs.readFileSync(path.resolve("src/renderer/floating-results.css"), "utf8"));
  const declarations: Record<string, string> = {};
  tree.walkRules(rule => { if (rule.selector.endsWith(" .floating-result-card-menu::backdrop")) rule.walkDecls(decl => { declarations[decl.prop] = decl.value; }); });
  expect(declarations.background).toBe("transparent"); expect(declarations["pointer-events"]).toBe("none");
});
