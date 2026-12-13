// @vitest-environment jsdom

import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { defaultGlassTheme, LiquiThemeProvider } from "@liqui-design/glass";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { installLiquidInputTracking, LiquidGlassLayer, useLiquidStage, WorkspaceSwitcher } from "../src/renderer/liquid-presentation";
import type { PageKey } from "../src/renderer/components/AppNavigation";

// Genuine Liqui controls and DOM; only Motion's scheduler is controlled so
// interruption/cleanup can be asserted deterministically, without a fake clock
// driving an unrelated business page. No account, network or generation calls.
const scheduler = vi.hoisted(() => ({ animate: vi.fn() }));
vi.mock("motion", async importOriginal => ({ ...await importOriginal<typeof import("motion")>(), animate: scheduler.animate }));

let host: HTMLDivElement;
let root: Root | null;
let originalAnimate: PropertyDescriptor | undefined;
let originalApi: PropertyDescriptor | undefined;
const trackingCleanups: Array<() => void> = [];
const styleNodes: HTMLStyleElement[] = [];

function mediaFixture(initial = false) {
  let matches = initial;
  const listeners = new Set<EventListenerOrEventListenerObject>();
  const media = {
    get matches() { return matches; },
    media: "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more)",
    onchange: null,
    addEventListener: vi.fn((_name: string, listener: EventListenerOrEventListenerObject) => { listeners.add(listener); }),
    removeEventListener: vi.fn((_name: string, listener: EventListenerOrEventListenerObject) => { listeners.delete(listener); }),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(() => true),
  } as MediaQueryList;
  const matchMedia = vi.fn(() => media);
  return { media, matchMedia, change(value: boolean) {
    matches = value;
    const event = new Event("change");
    for (const listener of listeners) typeof listener === "function" ? listener(event) : listener.handleEvent(event);
  }, listeners };
}

function pointer() { document.dispatchEvent(new Event("pointerdown", { bubbles: true })); }
function keyboard() { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); }
function trackInput() { const cleanup = installLiquidInputTracking(); trackingCleanups.push(cleanup); return cleanup; }
function unmount() { if (root) { const current = root; root = null; act(() => current.unmount()); } }
function render(element: ReturnType<typeof createElement>) { act(() => root!.render(createElement(LiquiThemeProvider, {
  injectTokens: false, theme: { glass: { ...defaultGlassTheme, material: "clear", specular: 0 } },
}, element))); }
function tabs() { return [...host.querySelectorAll<HTMLButtonElement>('button[role="tab"]')]; }
async function press(element: HTMLElement, key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => { element.dispatchEvent(event); await new Promise(resolve => requestAnimationFrame(resolve)); });
  return event;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("WebGL2RenderingContext", undefined);
  vi.stubGlobal("matchMedia", mediaFixture().matchMedia);
  originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
  originalApi = Object.getOwnPropertyDescriptor(window, "xinying");
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, writable: true, value: undefined });
  scheduler.animate.mockReset(); scheduler.animate.mockImplementation(() => animationFixture());
  const reset = installLiquidInputTracking(); pointer(); reset();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(() => {
  unmount();
  for (const cleanup of trackingCleanups.splice(0)) cleanup();
  for (const style of styleNodes.splice(0)) style.remove();
  host.remove();
  if (originalAnimate) Object.defineProperty(HTMLElement.prototype, "animate", originalAnimate);
  else delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  if (originalApi) Object.defineProperty(window, "xinying", originalApi);
  else delete (window as unknown as Record<string, unknown>).xinying;
  delete document.documentElement.dataset.uiInput;
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.ui;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

function insertStyle(css: string) {
  const style = document.createElement("style"); style.textContent = css;
  document.head.append(style); styleNodes.push(style);
}
describe("Liquid CSS retains functional overlays and user color markings", () => {
  it("uses an AA-readable white-on-primary fill in day and night without substituting the pale dark accent", () => {
    const foundation = readFileSync(path.join(process.cwd(), "src/renderer/liquid-foundation.css"), "utf8");
    const director = readFileSync(path.join(process.cwd(), "src/renderer/liquid-director.css"), "utf8");
    const primaryTokens = [...foundation.matchAll(/--ui-primary\s*:\s*(#[\da-f]{6})/gi)].map(match => match[1]);
    expect(primaryTokens.length).toBeGreaterThan(0);
    // Read the actual token source, not jsdom's incomplete CSS-var resolution.
    const luminance = (hex: string) => {
      const channels = hex.slice(1).match(/../g)!.map(value => parseInt(value, 16) / 255)
        .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
      return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
    };
    for (const fill of primaryTokens) expect(1.05 / (luminance(fill) + .05)).toBeGreaterThanOrEqual(4.5);
    const planPrimaryRule = director.match(/\.ai-plan-actions\s*>\s*button\.primary\s*\{([^}]+)\}/)?.[1];
    expect(planPrimaryRule).toBeDefined();
    expect(planPrimaryRule).toMatch(/background\s*:\s*var\(--ui-primary/);
    expect(planPrimaryRule).not.toMatch(/background\s*:\s*var\(--director-blue/);
    expect(foundation).toMatch(/:is\(\.button\.primary,button\.primary\)\s*\{[^}]*background\s*:\s*var\(--ui-primary/);
  });

  it("keeps direct slash and reference listboxes absolute above the composer, without changing normal wrappers", () => {
    document.documentElement.dataset.ui = "liquid";
    const page = document.createElement("section"); page.className = "ai-director-page";
    page.innerHTML = '<form class="ai-composer"><div class="ai-slash-menu" role="listbox">slash fixture</div><div class="reference-fixture" role="listbox">reference fixture</div><div class="ai-prompt-input">input fixture</div></form>';
    host.append(page);
    insertStyle('.ai-director-page .ai-slash-menu,.ai-composer>[role="listbox"]{position:absolute;z-index:36}');
    insertStyle(readFileSync(path.join(process.cwd(), "src/renderer/liquid-foundation.css"), "utf8"));
    for (const menu of page.querySelectorAll<HTMLElement>('[role="listbox"]')) {
      const computed = getComputedStyle(menu);
      expect(computed.position).toBe("absolute"); expect(computed.zIndex).toBe("36");
    }
    const wrapper = getComputedStyle(page.querySelector<HTMLElement>(".ai-prompt-input")!);
    expect(wrapper.position).toBe("relative"); expect(wrapper.zIndex).toBe("1");
  });

  it.each([
    ["blue", "rgb(82, 139, 218)"], ["green", "rgb(69, 164, 121)"],
    ["amber", "rgb(203, 150, 63)"], ["purple", "rgb(156, 123, 207)"], ["red", "rgb(207, 106, 114)"],
  ])("retains a visible %s marker on both current and noncurrent conversation rows", (color, expected) => {
    document.documentElement.dataset.ui = "liquid";
    const page = document.createElement("section"); page.className = "ai-director-page";
    page.innerHTML = `<div class="ai-conversation-row" data-color="${color}">other conversation</div><div class="ai-conversation-row" data-color="${color}" data-current="true">current conversation</div>`;
    host.append(page);
    insertStyle('.ai-conversation-row{border:1px solid transparent}.ai-conversation-row[data-current="true"]{border-color:transparent}');
    insertStyle(readFileSync(path.join(process.cwd(), "src/renderer/liquid-director.css"), "utf8"));
    for (const row of page.querySelectorAll<HTMLElement>(".ai-conversation-row")) {
      const computed = getComputedStyle(row);
      expect(computed.borderLeftWidth).toBe("2px"); expect(computed.borderLeftStyle).toBe("solid");
      expect(computed.borderLeftColor).toBe(expected);
    }
  });
});

describe("Liquid workspace navigation preserves business controls", () => {
  it.each([0, 1, 2])("calls only the exact real route for workspace button %s and never submits its enclosing form", index => {
    const navigate = vi.fn(), submit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(createElement("form", { onSubmit: submit }, createElement(WorkspaceSwitcher, { page: "director", onNavigate: navigate })));
    expect(tabs().map(tab => tab.textContent)).toEqual(["AI 导演", "生成工作台", "结果库"]);
    expect(tabs().every(tab => tab.type === "button")).toBe(true);
    act(() => tabs()[index].click());
    expect(navigate).toHaveBeenCalledExactlyOnceWith(["director", "studio", "results"][index]);
    expect(submit).not.toHaveBeenCalled();
  });

  it("uses the current route for selection and leaves one roving focus stop on other pages", () => {
    const navigate = vi.fn();
    render(createElement(WorkspaceSwitcher, { page: "studio", onNavigate: navigate }));
    expect(host.querySelector('[role="tablist"]')?.getAttribute("aria-label")).toBe("创作工作区");
    expect(tabs().map(tab => [tab.getAttribute("aria-selected"), tab.tabIndex])).toEqual([["false", -1], ["true", 0], ["false", -1]]);
    expect(host.querySelectorAll(".product-workspace-lens.liqui-glass")).toHaveLength(1);
    render(createElement(WorkspaceSwitcher, { page: "settings", onNavigate: navigate }));
    expect(tabs().map(tab => tab.getAttribute("aria-selected"))).toEqual(["false", "false", "false"]);
    expect(tabs().map(tab => tab.tabIndex)).toEqual([0, -1, -1]);
    expect(host.querySelectorAll('[role="tab"][aria-selected="true"]')).toHaveLength(0);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("does not navigate on ordinary focus and delivers one callback for the full pointer focus/click sequence", async () => {
    const navigate = vi.fn();
    function Harness() { const [page, setPage] = useState<PageKey>("director"); return createElement(WorkspaceSwitcher, { page, onNavigate: next => { navigate(next); setPage(next); } }); }
    render(createElement(Harness));
    await act(async () => { tabs()[1].focus(); await new Promise(resolve => requestAnimationFrame(resolve)); });
    expect(navigate).not.toHaveBeenCalled(); expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
    for (const index of [2, 2, 0]) {
      const before = navigate.mock.calls.length;
      await act(async () => {
        tabs()[index].dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
        tabs()[index].focus();
        tabs()[index].dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
        tabs()[index].click();
        await new Promise(resolve => requestAnimationFrame(resolve));
      });
      expect(navigate).toHaveBeenCalledTimes(before + 1);
      expect(navigate).toHaveBeenLastCalledWith(["director", "studio", "results"][index]);
    }
  });

  it("supports ArrowRight/ArrowLeft/Home/End with wraparound focus and exactly one route callback per key", async () => {
    const navigate = vi.fn();
    function Harness() {
      const [page, setPage] = useState<PageKey>("director");
      return createElement(WorkspaceSwitcher, { page, onNavigate: next => { navigate(next); setPage(next); } });
    }
    render(createElement(Harness));
    const steps = [[0, "ArrowRight", 1, "studio"], [1, "ArrowRight", 2, "results"], [2, "ArrowRight", 0, "director"], [0, "ArrowLeft", 2, "results"], [2, "Home", 0, "director"], [0, "End", 2, "results"]] as const;
    for (const [from, key, to, route] of steps) {
      const before = navigate.mock.calls.length;
      const event = await press(tabs()[from], key);
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(tabs()[to]);
      expect(tabs().map(tab => tab.tabIndex)).toEqual(tabs().map((_tab, index) => index === to ? 0 : -1));
      expect(navigate).toHaveBeenCalledTimes(before + 1);
      expect(navigate).toHaveBeenLastCalledWith(route);
    }
    const before = navigate.mock.calls.length;
    expect((await press(tabs()[2], "Tab")).defaultPrevented).toBe(false);
    expect((await press(tabs()[2], "Enter")).defaultPrevented).toBe(false);
    expect(navigate).toHaveBeenCalledTimes(before);
    // Native Enter activation delivers one click; it is not also handled as navigation in keydown.
    act(() => tabs()[2].click()); expect(navigate).toHaveBeenCalledTimes(before + 1);
  });

  it("does not read the business bridge, write settings, alter theme or native model values", () => {
    const bridgeRead = vi.fn(() => { throw Error("Presentation must not access the business bridge"); });
    Object.defineProperty(window, "xinying", { configurable: true, get: bridgeRead });
    const write = vi.spyOn(Storage.prototype, "setItem"), navigate = vi.fn();
    document.documentElement.dataset.theme = "dark";
    const model = document.createElement("select");
    model.innerHTML = '<option value="banana">BANANA 2.1</option><option value="seedance">Seedance 2.5</option>';
    model.value = "seedance"; document.body.append(model);
    const change = vi.fn(); model.addEventListener("change", change);
    try {
      render(createElement("div", null, createElement(LiquidGlassLayer), createElement(WorkspaceSwitcher, { page: "director", onNavigate: navigate })));
      act(() => { for (const tab of tabs()) tab.click(); });
      expect(navigate.mock.calls).toEqual([["director"], ["studio"], ["results"]]);
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(model.value).toBe("seedance"); expect(change).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled(); expect(bridgeRead).not.toHaveBeenCalled();
    } finally { model.remove(); }
  });
});

describe("Liquid presentation source contract", () => {
  const repository = process.cwd();
  const capturedBaseline = path.join(repository, "artifacts/ui-liquid-20261213/source-baseline.json");

  it("has no business bridge, storage, network, model or generation execution of its own", () => {
    const source = readFileSync(path.join(repository, "src/renderer/liquid-presentation.tsx"), "utf8");
    expect(source).not.toMatch(/window\.xinying|localStorage|sessionStorage|\bfetch\s*\(|\bXMLHttpRequest\b/);
    expect(source).not.toMatch(/from\s+["'][^"']*(?:\/main\/|\/core\/|\/official-mcp\/)/);
    expect(source).toContain('type="button"');
    expect(source).toContain('from "motion"');
    expect(source).toContain('duration: .18');
    expect(source).toContain('type: "spring", duration: .28, bounce: 0');
    expect(source).not.toMatch(/from\s+["'][^"']*vendor\/liquid-glass/);
  });

  // A local source snapshot is acceptance evidence, not a large committed test
  // fixture. A clean checkout must capture it before using this local check.
  it.skipIf(!existsSync(capturedBaseline))("retains captured UI-only evidence and verifies the separately authorized model/cover business transition read-only", () => {
    const report = JSON.parse(execFileSync(process.execPath, ["scripts/qa/model-adaptation-business-transition.mjs", "--verify"], {
      cwd: repository, encoding: "utf8", windowsHide: true, timeout: 20_000,
    }));
    const liquid = report.baselines.find((item: { id: string }) => item.id === "liquid");
    expect(liquid).toMatchObject({ originalBaselineFiles: 307, currentFiles: 317, historicalPackageProjectionPreserved: true, originalBaselinePreserved: true, previousTransitionPreserved: true });
    expect(liquid).not.toHaveProperty("dependenciesUnchanged");
    expect(report.securityDependencyChanges).toEqual(["ws"]);
    expect(liquid.adaptationChangedFiles).toHaveLength(17); expect(liquid.adaptationAddedFiles).toHaveLength(3);
    const original = JSON.parse(readFileSync(capturedBaseline, "utf8"));
    const currentPresentation = createHash("sha256").update(readFileSync(path.join(repository, "src/renderer/liquid-presentation.tsx"))).digest("hex");
    expect(currentPresentation).not.toBe(original.renderer["src/renderer/liquid-presentation.tsx"]);
  });
});

describe("Liquid input tracking and optical fallbacks", () => {
  it("keeps the real lens while keyboard input suppresses movement, then restores pointer feedback", async () => {
    trackInput(); document.documentElement.dataset.ui = "liquid";
    insertStyle('.product-workspace-lens{transition:translate 220ms ease}');
    insertStyle(readFileSync(path.join(process.cwd(), "src/renderer/liquid-foundation.css"), "utf8"));
    const navigate = vi.fn();
    render(createElement(WorkspaceSwitcher, { page: "director", onNavigate: navigate }));
    const lens = host.querySelector<HTMLElement>(".product-workspace-lens.liqui-glass")!; expect(lens).not.toBeNull();
    expect(getComputedStyle(lens).transition).not.toBe("none");
    await press(tabs()[0], "ArrowRight");
    expect(navigate).toHaveBeenCalledExactlyOnceWith("studio");
    render(createElement(WorkspaceSwitcher, { page: "studio", onNavigate: navigate }));
    expect(host.querySelector(".product-workspace-lens")).toBe(lens);
    expect(getComputedStyle(lens).transition).toBe("none");
    act(() => tabs()[1].dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(getComputedStyle(lens).transition).not.toBe("none");
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("registers capture listeners and removes those same listeners; cleanup is safe twice", () => {
    const add = vi.spyOn(document, "addEventListener"), remove = vi.spyOn(document, "removeEventListener");
    const cleanup = trackInput();
    const pointerHandler = add.mock.calls.find(([name]) => name === "pointerdown")![1];
    const keyHandler = add.mock.calls.find(([name]) => name === "keydown")![1];
    keyboard(); expect(document.documentElement.dataset.uiInput).toBe("keyboard");
    pointer(); expect(document.documentElement.dataset.uiInput).toBe("pointer");
    cleanup(); cleanup(); keyboard();
    expect(document.documentElement.dataset.uiInput).toBe("pointer");
    expect(remove).toHaveBeenCalledWith("pointerdown", pointerHandler, true);
    expect(remove).toHaveBeenCalledWith("keydown", keyHandler, true);
  });

  it.each(["missing-webgl", "missing-matchmedia", "reduced-preferences"])("keeps all real buttons working with %s", fallback => {
    if (fallback !== "missing-webgl") vi.stubGlobal("WebGL2RenderingContext", class {});
    if (fallback === "missing-matchmedia") vi.stubGlobal("matchMedia", undefined);
    if (fallback === "reduced-preferences") vi.stubGlobal("matchMedia", mediaFixture(true).matchMedia);
    const navigate = vi.fn();
    expect(() => render(createElement("div", null, createElement(LiquidGlassLayer), createElement(WorkspaceSwitcher, { page: "director", onNavigate: navigate })))).not.toThrow();
    expect(host.querySelectorAll(".liqui-glass__content").length).toBeGreaterThan(0);
    expect(host.querySelector("canvas")).toBeNull();
    expect(Boolean(host.querySelector(".product-composer-glass"))).toBe(fallback !== "reduced-preferences");
    act(() => tabs()[1].click()); expect(navigate).toHaveBeenCalledExactlyOnceWith("studio");
  });

  it("uses genuine Liqui surfaces and cleans preference listeners on unmount", () => {
    const media = mediaFixture(false); vi.stubGlobal("matchMedia", media.matchMedia);
    render(createElement("div", null, createElement(LiquidGlassLayer), createElement(WorkspaceSwitcher, { page: "director", onNavigate: vi.fn() })));
    const layer = host.querySelector(".product-composer-glass.liqui-glass"), lens = host.querySelector(".product-workspace-lens.liqui-glass");
    expect(layer).not.toBeNull(); expect(lens).not.toBeNull();
    expect(layer!.getAttribute("aria-hidden")).toBe("true"); expect(layer!.hasAttribute("inert")).toBe(true);
    expect(media.listeners.size).toBeGreaterThan(0);
    act(() => media.change(true));
    expect(host.querySelector(".product-composer-glass")).toBeNull();
    expect(host.querySelector(".product-workspace-lens")).toBe(lens);
    unmount(); expect(media.listeners.size).toBe(0);
    expect(media.media.removeEventListener).toHaveBeenCalled();
  });
});

function StageHarness({ page = "director", stage = true }: { page?: string; stage?: boolean }) {
  const ref = useRef<HTMLElement>(null); useLiquidStage(page, ref);
  return createElement("section", { ref }, stage && createElement("div", { className: "page-stage", "data-page": page }, createElement("input", { defaultValue: "keep draft", "aria-label": "draft" })));
}
function animationFixture(cancelSettles = false) {
  let finish!: () => void, reject!: (reason?: unknown) => void;
  const finished = new Promise<void>((resolve, rejectPromise) => { finish = resolve; reject = rejectPromise; });
  const stop = vi.fn(() => { if (cancelSettles) reject(new DOMException("cancelled", "AbortError")); });
  return { stop, finished, finish, then: finished.then.bind(finished) };
}
function mockAnimate(cancelSettles = false) {
  const animations: ReturnType<typeof animationFixture>[] = [];
  const animate = scheduler.animate.mockImplementation((_element: unknown, _frames: unknown, options: { type?: string }) => {
    const animation = animationFixture(cancelSettles && options.type === "spring"); animations.push(animation); return animation;
  });
  return { animate, animations };
}
function panel(className = "ai-dock-panel") {
  const element = document.createElement("div"); element.className = className;
  Object.defineProperty(element, "getClientRects", { configurable: true, value: () => [new DOMRect(0, 0, 100, 100)] });
  return element;
}

describe("Liquid stage animation is presentation-only and interruptible", () => {
  it("observes only child lists and hidden visibility attributes, without watching frame styles", () => {
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    render(createElement(StageHarness));
    expect(observe).toHaveBeenCalledExactlyOnceWith(host.querySelector("section"), {
      subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"],
    });
  });

  it("does not require animate, matchMedia, WebGL or even a page stage to mount safely", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(() => render(createElement(StageHarness, { stage: false }))).not.toThrow();
    expect(() => render(createElement(StageHarness, { page: "studio" }))).not.toThrow();
    expect(host.querySelector<HTMLInputElement>("input")?.value).toBe("keep draft");
  });

  it("cancels the previous page animation and the current one on unmount without remounting or rewriting a draft", () => {
    const { animate, animations } = mockAnimate();
    render(createElement(StageHarness, { page: "director" }));
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0][2]).toMatchObject({ duration: .18, ease: [.23, 1, .32, 1] });
    const input = host.querySelector<HTMLInputElement>("input")!; input.value = "edited draft";
    render(createElement(StageHarness, { page: "studio" }));
    expect(animations[0].stop).toHaveBeenCalledOnce(); expect(animate).toHaveBeenCalledTimes(2);
    expect(host.querySelector("input")).toBe(input); expect(input.value).toBe("edited draft");
    unmount(); expect(animations[1].stop).toHaveBeenCalledOnce();
  });

  it("skips keyboard-initiated transitions and resumes pointer transitions", () => {
    trackInput(); keyboard(); const { animate } = mockAnimate();
    render(createElement(StageHarness)); expect(animate).not.toHaveBeenCalled();
    render(createElement(StageHarness, { page: "studio" })); expect(animate).not.toHaveBeenCalled();
    pointer(); render(createElement(StageHarness, { page: "results" })); expect(animate).toHaveBeenCalledOnce();
  });

  it("skips both page and newly mounted panel movement for reduced preferences", async () => {
    vi.stubGlobal("matchMedia", mediaFixture(true).matchMedia); const { animate } = mockAnimate();
    render(createElement(StageHarness));
    await act(async () => { host.querySelector("section")!.append(panel()); await Promise.resolve(); });
    expect(animate).not.toHaveBeenCalled();
  });

  it("only animates visible supported panel roots and cancels pending panel animation on cleanup", async () => {
    const { animate, animations } = mockAnimate(); render(createElement(StageHarness));
    const section = host.querySelector("section")!, visible = panel(), hidden = panel("ai-plan-panel"), unrelated = panel("unrelated"); hidden.hidden = true;
    await act(async () => { section.append(visible, hidden, unrelated); await Promise.resolve(); });
    expect(animate).toHaveBeenCalledTimes(2);
    expect(animate.mock.calls[1][2]).toMatchObject({ type: "spring", duration: .28, bounce: 0 });
    unmount(); expect(animations[0].stop).toHaveBeenCalledOnce(); expect(animations[1].stop).toHaveBeenCalledOnce();
    await act(async () => { section.append(panel()); await Promise.resolve(); });
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it("retains cancellation ownership for a replacement animation after the older .finished rejects", async () => {
    const { animate, animations } = mockAnimate(true); render(createElement(StageHarness));
    const section = host.querySelector("section")!, surface = panel();
    await act(async () => { section.append(surface); await Promise.resolve(); });
    await act(async () => { surface.remove(); section.append(surface); await Promise.resolve(); });
    expect(animate).toHaveBeenCalledTimes(3); expect(animations[1].stop).toHaveBeenCalledOnce();
    // A cancelled predecessor must not delete the new animation from the map.
    unmount(); expect(animations[2].stop).toHaveBeenCalledOnce();
  });

  it.each(["keyboard", "reduced-preference"])("restores stopped mid-flight pane styles before quiet reopening under %s", async mode => {
    trackInput(); const media = mediaFixture(false); vi.stubGlobal("matchMedia", media.matchMedia);
    const { animate } = mockAnimate(true); render(createElement(StageHarness));
    const section = host.querySelector("section")!, surface = panel();
    surface.style.opacity = ".91"; surface.style.transform = "translateY(2px)";
    await act(async () => { section.append(surface); await Promise.resolve(); });
    // Model an actual Motion-composited in-flight value, not only a stop spy.
    surface.style.opacity = ".47"; surface.style.transform = "translateX(4px)";
    await act(async () => { surface.hidden = true; await Promise.resolve(); });
    expect(surface.style.opacity).toBe("0.47");
    if (mode === "keyboard") keyboard(); else act(() => media.change(true));
    await act(async () => { surface.hidden = false; await Promise.resolve(); });
    expect(animate).toHaveBeenCalledTimes(2);
    expect(surface.style.opacity).toBe("0.91"); expect(surface.style.transform).toBe("translateY(2px)");
  });

  it("restores interrupted hidden panes on cleanup and never lets a rejected predecessor clear a replacement", async () => {
    const { animations } = mockAnimate(true); render(createElement(StageHarness));
    const section = host.querySelector("section")!, surface = panel();
    await act(async () => { section.append(surface); await Promise.resolve(); });
    surface.style.opacity = ".63"; surface.style.transform = "translateX(3px)";
    await act(async () => { surface.remove(); section.append(surface); await Promise.resolve(); });
    expect(animations[1].stop).toHaveBeenCalledOnce();
    // Retargeting a visible pane starts from its current presentation value.
    expect(surface.style.opacity).toBe("0.63"); expect(surface.style.transform).toBe("translateX(3px)");
    await act(async () => { surface.hidden = true; await Promise.resolve(); });
    unmount(); expect(surface.style.opacity).toBe(""); expect(surface.style.transform).toBe("");
  });

  it("does not leave a retained page dimmed after a mid-flight keyboard-quiet route change", () => {
    trackInput(); const { animations } = mockAnimate(); render(createElement(StageHarness));
    const stage = host.querySelector<HTMLElement>(".page-stage")!, draft = stage.querySelector<HTMLInputElement>("input")!;
    draft.value = "不能遗失的草稿"; stage.style.opacity = ".42"; stage.style.transform = "translateY(3px)";
    keyboard(); render(createElement(StageHarness, { page: "studio" }));
    expect(animations[0].stop).toHaveBeenCalledOnce();
    expect(stage.style.opacity).toBe(""); expect(stage.style.transform).toBe("");
    expect(stage.querySelector("input")).toBe(draft); expect(draft.value).toBe("不能遗失的草稿");
  });

  it("animates a retained visited pane each time it becomes visible and cancels immediately when hidden", async () => {
    trackInput();
    const { animate, animations } = mockAnimate(true); render(createElement(StageHarness));
    const section = host.querySelector("section")!, surface = panel(); surface.hidden = true;
    const draft = document.createElement("input"); draft.value = "retained pane draft"; surface.append(draft);
    await act(async () => { section.append(surface); await Promise.resolve(); });
    expect(animate).toHaveBeenCalledTimes(1);
    await act(async () => { surface.hidden = false; await Promise.resolve(); });
    expect(animate).toHaveBeenCalledTimes(2);
    // Keyboard quiet must not prevent cancellation of an already-running animation.
    keyboard();
    await act(async () => { surface.hidden = true; await Promise.resolve(); });
    expect(animations[1].stop).toHaveBeenCalledOnce();
    pointer();
    await act(async () => { surface.hidden = false; await Promise.resolve(); });
    expect(animate).toHaveBeenCalledTimes(3);
    expect(surface.querySelector("input")).toBe(draft); expect(draft.value).toBe("retained pane draft");
    unmount(); expect(animations[2].stop).toHaveBeenCalledOnce();
  });

  it.each(["keyboard", "reduced-preference"])("does not animate a hidden-to-visible retained pane under %s", async mode => {
    if (mode === "keyboard") { trackInput(); keyboard(); }
    else vi.stubGlobal("matchMedia", mediaFixture(true).matchMedia);
    const { animate } = mockAnimate(); render(createElement(StageHarness));
    const surface = panel(); surface.hidden = true;
    await act(async () => { host.querySelector("section")!.append(surface); await Promise.resolve(); });
    await act(async () => { surface.hidden = false; await Promise.resolve(); });
    expect(animate).not.toHaveBeenCalled();
  });

  it("deduplicates added and repeated hidden mutations for the same pane in one observer batch", async () => {
    const { animate, animations } = mockAnimate(true); render(createElement(StageHarness));
    const surface = panel();
    await act(async () => {
      host.querySelector("section")!.append(surface);
      surface.hidden = true; surface.hidden = false; surface.hidden = true; surface.hidden = false;
      await Promise.resolve();
    });
    expect(animate).toHaveBeenCalledTimes(2);
    await act(async () => {
      surface.hidden = true; surface.hidden = false; surface.hidden = true; surface.hidden = false;
      await Promise.resolve();
    });
    expect(animate).toHaveBeenCalledTimes(3); expect(animations[1].stop).toHaveBeenCalledOnce();
    unmount(); expect(animations[2].stop).toHaveBeenCalledOnce();
  });
});
