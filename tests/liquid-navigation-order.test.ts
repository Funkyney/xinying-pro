// @vitest-environment jsdom

import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import postcss, { type AtRule, type Rule } from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalTabBar, type GlobalTabBarProps } from "../src/renderer/components/AppNavigation";

// Mock only layout geometry. The real nav key handler receives cancellable DOM
// key events; no reading-flow behavior is assumed or simulated by JSDOM.
const foundation = postcss.parse(fs.readFileSync(path.resolve("src/renderer/liquid-foundation.css"), "utf8"));
const expectedVisual = ["总览", "AI 导演", "生成工作台", "结果库", "虚拟人像", "原网页模式", "更多"];
const expectedDomFallback = ["总览", "生成工作台", "虚拟人像", "AI 导演", "结果库", "原网页模式", "更多"];

function desktopRule(rule: Rule) {
  for (let current = rule.parent; current; current = current.parent) {
    if (current.type === "atrule" && (current as AtRule).name === "media") {
      return /min-width\s*:\s*901px/.test((current as AtRule).params);
    }
  }
  return false;
}

let host: HTMLDivElement;
let root: Root;
let props: GlobalTabBarProps;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
  document.documentElement.dataset.ui = "liquid";
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  props = {
    page: "director", moreOpen: false, theme: "light", busy: false,
    updateState: { status: "idle", currentVersion: "1.0.0" },
    onNavigate: vi.fn(), onToggleMore: vi.fn(), onToggleTheme: vi.fn(), onUpdate: vi.fn(), onRefresh: vi.fn(),
  };
  act(() => root.render(createElement(GlobalTabBar, props)));
  for (const button of host.querySelectorAll<HTMLButtonElement>("nav button")) {
    const index = expectedVisual.indexOf(button.getAttribute("aria-label")!);
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue(new DOMRect(8, 64 + index * 61, 56, 55));
  }
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete document.documentElement.dataset.ui;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function navButton(label: string) {
  const button = host.querySelector<HTMLButtonElement>(`nav button[aria-label="${label}"]`);
  if (!button) throw new Error(`Missing nav button: ${label}`);
  return button;
}

function key(button: HTMLButtonElement, init: KeyboardEventInit = {}) {
  button.focus();
  const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true, ...init });
  act(() => { button.dispatchEvent(event); });
  return event;
}

describe("Liquid desktop navigation reading order", () => {
  it("keeps the original three-by-three mobile DOM and the browser's natural focusability as fallback", () => {
    const buttons = [...host.querySelectorAll<HTMLButtonElement>("nav button")];
    expect(buttons.map(button => button.getAttribute("aria-label"))).toEqual(expectedDomFallback);
    expect(host.querySelectorAll(".global-tab-group-left button")).toHaveLength(3);
    expect(host.querySelectorAll(".global-tab-group-right button")).toHaveLength(3);
    // Real Liqui/Base UI may explicitly write tabindex=0; it must still leave
    // every native button in the natural order without positive tabindex.
    expect(buttons.every(button => button.tabIndex === 0)).toBe(true);
    expect(host.querySelectorAll("nav .global-director-button")).toHaveLength(1);
  });

  it("declares the intended desktop order on the flattened flex items", () => {
    const buttons = [...host.querySelectorAll<HTMLButtonElement>("nav button")];
    const ordered = buttons.map((button, domIndex) => {
      const flexItem = button.closest(".global-director-slot") ?? button;
      let order = 0;
      foundation.walkRules(rule => {
        if (desktopRule(rule) && flexItem.matches(rule.selector)) {
          rule.walkDecls("order", declaration => { order = Number(declaration.value); });
        }
      });
      return { label: button.getAttribute("aria-label"), order, domIndex };
    }).sort((a, b) => a.order - b.order || a.domIndex - b.domIndex);
    expect(ordered.map(item => item.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(ordered.map(item => item.label)).toEqual(expectedVisual);
    const flattenedGroups: string[] = [];
    foundation.walkRules(rule => {
      if (desktopRule(rule) && rule.selector === ':root[data-ui="liquid"] .global-tab-group') {
        rule.walkDecls("display", declaration => { flattenedGroups.push(declaration.value); });
      }
    });
    expect(flattenedGroups).toContain("contents");
  });

  it("retains every primary navigation callback and the More control", () => {
    for (const button of host.querySelectorAll<HTMLButtonElement>("nav button")) act(() => button.click());
    expect(props.onNavigate).toHaveBeenCalledTimes(6);
    expect(vi.mocked(props.onNavigate).mock.calls.map(([page]) => page)).toEqual(["dashboard", "studio", "portraits", "director", "results", "platform"]);
    expect(props.onToggleMore).toHaveBeenCalledOnce();
    expect(props.onToggleTheme).not.toHaveBeenCalled();
    expect(props.onUpdate).not.toHaveBeenCalled();
    expect(props.onRefresh).not.toHaveBeenCalled();
  });

  it("tabs through the seven desktop entries in visual order without navigating", () => {
    for (let i = 0; i < expectedVisual.length - 1; i++) {
      const event = key(navButton(expectedVisual[i]));
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(navButton(expectedVisual[i + 1]));
    }
    expect(props.onNavigate).not.toHaveBeenCalled();
    expect(props.onToggleMore).not.toHaveBeenCalled();
  });

  it("shift-tabs through the same seven desktop entries in reverse visual order", () => {
    for (let i = expectedVisual.length - 1; i > 0; i--) {
      const event = key(navButton(expectedVisual[i]), { shiftKey: true });
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(navButton(expectedVisual[i - 1]));
    }
    expect(props.onNavigate).not.toHaveBeenCalled();
    expect(props.onToggleMore).not.toHaveBeenCalled();
  });

  it("does not trap Tab or Shift-Tab at the visual endpoints", () => {
    expect(key(navButton("更多")).defaultPrevented).toBe(false);
    expect(key(navButton("总览"), { shiftKey: true }).defaultPrevented).toBe(false);
  });

  it("does not intercept mobile navigation or a non-liquid presentation", () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: false } as MediaQueryList);
    expect(key(navButton("总览")).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(navButton("总览"));
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList);
    delete document.documentElement.dataset.ui;
    expect(key(navButton("总览")).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(navButton("总览"));
  });

  it("leaves other keys, browser-modified Tab and already-consumed keys unchanged", () => {
    for (const init of [{ key: "ArrowDown" }, { key: "Enter" }, { key: "Escape" }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      expect(key(navButton("总览"), init).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(navButton("总览"));
    }
    const button = navButton("总览");
    const consume = (event: Event) => event.preventDefault();
    button.addEventListener("keydown", consume);
    key(button);
    expect(document.activeElement).toBe(button);
    button.removeEventListener("keydown", consume);
    expect(props.onNavigate).not.toHaveBeenCalled();
    expect(props.onToggleMore).not.toHaveBeenCalled();
  });

  it("skips hidden, disabled, negative-tabindex and zero-area buttons", () => {
    navButton("AI 导演").hidden = true;
    navButton("结果库").disabled = true;
    navButton("虚拟人像").tabIndex = -1;
    vi.mocked(navButton("原网页模式").getBoundingClientRect).mockReturnValue(new DOMRect(8, 369, 0, 0));
    key(navButton("总览"));
    expect(document.activeElement).toBe(navButton("生成工作台"));
    key(navButton("生成工作台"));
    expect(document.activeElement).toBe(navButton("更多"));
    key(navButton("更多"), { shiftKey: true });
    expect(document.activeElement).toBe(navButton("生成工作台"));
    expect(props.onNavigate).not.toHaveBeenCalled();
  });

  it("breaks a shared top-coordinate tie by the actual left coordinate", () => {
    vi.mocked(navButton("总览").getBoundingClientRect).mockReturnValue(new DOMRect(8, 64, 56, 55));
    vi.mocked(navButton("AI 导演").getBoundingClientRect).mockReturnValue(new DOMRect(72, 64, 56, 55));
    key(navButton("总览"));
    expect(document.activeElement).toBe(navButton("AI 导演"));
  });
});
