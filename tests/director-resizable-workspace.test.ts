// @vitest-environment jsdom

import fs from "node:fs";
import path from "node:path";
import { act, createElement, createRef, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultGlassTheme, LiquiThemeProvider } from "@liqui-design/glass";
import { AiDirectorDock } from "../src/renderer/AiDirectorDock";
import { DirectorResizableWorkspace, directorDockPreference, saveDirectorDockPreference } from "../src/renderer/DirectorResizableWorkspace";
import { savedDirectorWidths } from "../src/renderer/DirectorResizeHandle";

const preference = "xinying:director-column-widths:v1";
let root: Root, host: HTMLDivElement, viewport = 1440, groupWidth = 1000, workspaceWidth = 1000, paneMounts = 0;
let oldShell: string | undefined, oldDesign: string | undefined;
const container = createRef<HTMLDivElement>();
const observers = new Set<TestResizeObserver>();
class TestResizeObserver {
  targets = new Set<Element>();
  constructor(private callback: ResizeObserverCallback) { observers.add(this); }
  observe(target: Element) { this.targets.add(target); }
  unobserve(target: Element) { this.targets.delete(target); }
  disconnect() { observers.delete(this); this.targets.clear(); }
  fire() {
    this.callback([...this.targets].map(target => ({ target, contentRect: { width: (target as HTMLElement).offsetWidth, height: 700 }, borderBoxSize: [{ inlineSize: (target as HTMLElement).offsetWidth, blockSize: 700 }] })) as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver);
  }
}
function width(element: HTMLElement): number {
  if (element.classList.contains("fixture-director-workspace")) return workspaceWidth;
  if (element.hasAttribute("data-group")) return groupWidth;
  if (element.hasAttribute("data-separator")) return Number.parseFloat(element.style.width) || 0;
  if (element.hasAttribute("data-panel")) {
    const siblings = [...element.parentElement!.children] as HTMLElement[];
    const panels = siblings.filter(item => item.hasAttribute("data-panel"));
    const available = groupWidth - siblings.filter(item => item.hasAttribute("data-separator")).reduce((sum, item) => sum + width(item), 0);
    const grow = Number.parseFloat(element.style.flexGrow);
    const total = panels.reduce((sum, item) => sum + (Number.parseFloat(item.style.flexGrow) || 0), 0);
    return total > 0 ? available * (grow || 0) / total : available / panels.length;
  }
  return element.parentElement ? width(element.parentElement) : groupWidth;
}
function left(element: HTMLElement): number {
  if (element.hasAttribute("data-panel") || element.hasAttribute("data-separator")) {
    const siblings = [...element.parentElement!.children] as HTMLElement[];
    return siblings.slice(0, siblings.indexOf(element)).reduce((sum, item) => sum + width(item), 0);
  }
  return element.parentElement ? left(element.parentElement) : 0;
}
const flush = async () => { await act(async () => { [...observers].forEach(observer => observer.fire()); await new Promise(resolve => setTimeout(resolve, 25)); }); };
const press = async (key: string) => {
  await act(async () => { host.querySelector<HTMLElement>('[role="separator"]')!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); await new Promise(resolve => setTimeout(resolve, 25)); });
};
function EditingPane() {
  const [value, setValue] = useState("原方案草稿");
  useEffect(() => { paneMounts++; }, []);
  return createElement("div", null, createElement("input", { "aria-label": "方案草稿", value, onChange: event => setValue(event.currentTarget.value) }), createElement("button", { onClick: () => setValue("未保存的方案修改") }, "修改草稿"));
}
function render(open = true) {
  act(() => root.render(createElement(LiquiThemeProvider, { injectTokens: false, theme: { glass: { ...defaultGlassTheme, material: "clear", specular: 0 } } }, createElement("div", { className: "ai-director-page" },
    createElement("div", { ref: container, className: "ai-workspace ai-workspace-docked fixture-director-workspace", style: savedDirectorWidths(), "data-history-collapsed": "true", "data-history-portaled": "true", "data-dock-open": String(open) },
      createElement(DirectorResizableWorkspace, { container, dockOpen: open },
        createElement("section", { className: "ai-chat", "aria-label": "导演对话" }, createElement("input", { "aria-label": "聊天草稿", defaultValue: "未发送的提示词" })),
        createElement(AiDirectorDock, { active: open ? "plan" : null, onSelect: vi.fn(), onCollapse: vi.fn(), tabs: [{ id: "plan", label: "生成方案", content: createElement(EditingPane) }] }),
      ),
    ),
  ))));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  oldShell = document.documentElement.dataset.shell; document.documentElement.dataset.shell = "suite";
  oldDesign = document.documentElement.dataset.design; delete document.documentElement.dataset.design;
  viewport = 1440; groupWidth = 1000; workspaceWidth = 1000; paneMounts = 0;
  vi.spyOn(window, "innerWidth", "get").mockImplementation(() => viewport);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function () { return width(this); });
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function () { return left(this); });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(700);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
    const measured = width(this), x = left(this);
    return { x, y: 0, left: x, right: x + measured, top: 0, bottom: 700, width: measured, height: 700, toJSON() {} } as DOMRect;
  });
  localStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount()); host.remove(); observers.clear();
  if (oldShell === undefined) delete document.documentElement.dataset.shell; else document.documentElement.dataset.shell = oldShell;
  if (oldDesign === undefined) delete document.documentElement.dataset.design; else document.documentElement.dataset.design = oldDesign;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("existing director column preference compatibility", () => {
  it("prioritizes a saved user width and preserves the history preference when saving the dock", () => {
    localStorage.setItem(preference, '{"history":224,"dock":47}');
    const workspace = document.createElement("div");
    expect(directorDockPreference(workspace)).toBe(47);
    saveDirectorDockPreference(workspace, 42);
    expect(workspace.style.getPropertyValue("--director-dock-width")).toBe("42%");
    expect(JSON.parse(localStorage.getItem(preference)!)).toEqual({ history: 224, dock: 42 });
    workspace.style.setProperty("--director-dock-width", "36%"); expect(directorDockPreference(workspace)).toBe(36);
  });

  it("keeps suite CSS 30/34% defaults rather than replacing them with legacy 38%", () => {
    const workspace = document.createElement("div"); document.body.append(workspace);
    expect(directorDockPreference(workspace)).toBe(30);
    viewport = 1200; expect(directorDockPreference(workspace)).toBe(34);
    workspace.style.setProperty("--director-dock-track", "clamp(280px, 32%, calc(100% - 332px))"); expect(directorDockPreference(workspace)).toBe(32);
    workspace.remove(); delete document.documentElement.dataset.shell; expect(directorDockPreference(null)).toBe(38);
  });

  it("ignores corrupt preferences and still resizes if storage writes are unavailable", () => {
    localStorage.setItem(preference, "not-json"); expect(directorDockPreference(null)).toBe(30);
    const workspace = document.createElement("div");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("storage full"); });
    expect(saveDirectorDockPreference(workspace, 100)).toBe(60);
    expect(workspace.style.getPropertyValue("--director-dock-width")).toBe("60%");
  });
});

describe("real root react-resizable-panels integration", () => {
  it("mounts the real Group / two Panels / Separator without duplicating chat or dock", async () => {
    render(); await flush();
    expect(host.querySelectorAll("[data-group]")).toHaveLength(1);
    expect(host.querySelectorAll("[data-panel]")).toHaveLength(2);
    expect(host.querySelectorAll('[data-separator][role="separator"]')).toHaveLength(1);
    expect(host.querySelectorAll(".ai-chat")).toHaveLength(1); expect(host.querySelectorAll(".ai-director-dock")).toHaveLength(1);
    expect(host.querySelector(".director-resize-dock")).toBeNull();
    expect(host.querySelector('[role="separator"]')?.getAttribute("aria-label")).toBe("调整右侧窗口宽度");
    expect(localStorage.getItem(preference)).toBeNull();
  });

  it("uses the library's real keyboard resize, persists only user changes and retains Home reset", async () => {
    localStorage.setItem(preference, '{"history":224,"dock":47}');
    render(); await flush();
    expect(JSON.parse(localStorage.getItem(preference)!)).toEqual({ history: 224, dock: 47 });
    await press("ArrowRight");
    const saved = JSON.parse(localStorage.getItem(preference)!);
    expect(saved.history).toBe(224); expect(saved.dock).toBeLessThan(47); expect(saved.dock).toBeGreaterThanOrEqual(25);
    await press("Home");
    expect(container.current!.style.getPropertyValue("--director-dock-width")).toBe("38%");
    expect(JSON.parse(localStorage.getItem(preference)!).dock).toBe(38);
  });

  it.each([[1440, 28], [1200, 30]])("resets Floating Home at %ipx to its current %i percent default", async (width, expected) => {
    document.documentElement.dataset.design = "floating"; viewport = width;
    localStorage.setItem(preference, '{"history":224,"dock":47}');
    render(); await flush();
    await press("Home");
    expect(container.current!.style.getPropertyValue("--director-dock-width")).toBe(`${expected}%`);
    expect(JSON.parse(localStorage.getItem(preference)!)).toEqual({ history: 224, dock: expected });
    const chat = host.querySelector('[aria-label="聊天草稿"]'), draft = host.querySelector<HTMLInputElement>('[aria-label="方案草稿"]');
    expect(chat).not.toBeNull(); expect(draft?.value).toBe("原方案草稿"); expect(paneMounts).toBe(1);
  });

  it("keeps both actual draft DOM trees mounted through dock close / reopen", async () => {
    render(); await flush();
    const chat = host.querySelector<HTMLInputElement>('[aria-label="聊天草稿"]')!, plan = host.querySelector<HTMLInputElement>('[aria-label="方案草稿"]')!, dock = host.querySelector<HTMLElement>(".ai-director-dock")!;
    chat.value = "继续保留的聊天草稿";
    act(() => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "修改草稿")!.click());
    render(false); await flush();
    expect(dock.hidden).toBe(true); expect(dock.hasAttribute("inert")).toBe(true);
    expect(host.querySelector('[aria-label="方案草稿"]')).toBe(plan);
    render(true); await flush();
    expect(host.querySelector('[aria-label="聊天草稿"]')).toBe(chat); expect(chat.value).toBe("继续保留的聊天草稿");
    expect(host.querySelector('[aria-label="方案草稿"]')).toBe(plan); expect(plan.value).toBe("未保存的方案修改");
    expect(paneMounts).toBe(1); expect(dock.hidden).toBe(false);
  });

  it("uses the narrow overlay without remounting drafts or saving its temporary zero-width layout", async () => {
    localStorage.setItem(preference, '{"history":224,"dock":47}'); render(); await flush();
    const chat = host.querySelector('[aria-label="聊天草稿"]'), plan = host.querySelector('[aria-label="方案草稿"]');
    viewport = 700; groupWidth = workspaceWidth = 700;
    act(() => window.dispatchEvent(new Event("resize"))); await flush();
    expect(host.querySelector("[data-director-overlay]")).not.toBeNull();
    expect(host.querySelector('[role="separator"]')?.getAttribute("aria-disabled")).toBe("true");
    expect(host.querySelector<HTMLElement>(".director-resizable-dock")?.style.position).toBe("absolute");
    expect(host.querySelector('[aria-label="聊天草稿"]')).toBe(chat); expect(host.querySelector('[aria-label="方案草稿"]')).toBe(plan);
    expect(JSON.parse(localStorage.getItem(preference)!)).toEqual({ history: 224, dock: 47 });
    viewport = 1440; groupWidth = workspaceWidth = 1000;
    act(() => window.dispatchEvent(new Event("resize"))); await flush();
    expect(host.querySelector("[data-director-overlay]")).toBeNull(); expect(paneMounts).toBe(1);
    expect(JSON.parse(localStorage.getItem(preference)!).dock).toBe(47);
  });

  it("imports the root dependency and replaces only the old dock drag handler in the real page", () => {
    const repository = path.resolve(import.meta.dirname, ".."), wrapper = fs.readFileSync(path.join(repository, "src/renderer/DirectorResizableWorkspace.tsx"), "utf8"), page = fs.readFileSync(path.join(repository, "src/renderer/AiDirectorPage.tsx"), "utf8");
    expect(wrapper).toContain('from "react-resizable-panels"'); expect(wrapper).not.toContain("prototypes/");
    expect(wrapper).toContain("meta.isUserInteraction"); expect(wrapper).toContain("meta.requestedLayout");
    expect(wrapper).not.toMatch(/onPointerMove|setPointerCapture|motion\.|framer-motion/);
    expect(page).not.toContain('<DirectorResizeHandle side="dock"'); expect(page).toContain('<DirectorResizeHandle side="history"');
    expect(page.indexOf("<DirectorResizableWorkspace")).toBeLessThan(page.indexOf("<AiAssistantThread"));
    expect(page.indexOf("</AiAssistantThread>")).toBeLessThan(page.indexOf("</DirectorResizableWorkspace>"));
    expect(page.indexOf("<AiDirectorDock")).toBeLessThan(page.indexOf("</DirectorResizableWorkspace>"));
  });
});
