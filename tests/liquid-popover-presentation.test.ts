// @vitest-environment jsdom

import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import postcss, { type AtRule, type Rule } from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GlobalTabBar } from "../src/renderer/components/AppNavigation";

const legacy = postcss.parse(fs.readFileSync(path.resolve("src/renderer/ios27-shell.css"), "utf8"));
const foundation = postcss.parse(fs.readFileSync(path.resolve("src/renderer/liquid-foundation.css"), "utf8"));
let host: HTMLDivElement;
let root: Root;
let sheet: HTMLStyleElement;

// JSDOM does not evaluate media queries or @starting-style. Project only the
// source's applicable static desktop declarations into a stylesheet, and then
// ask its CSS engine for the actual cascade result. Native animation/focus
// behavior remains a separate Electron QA check, not a claim of these tests.
function applicable(rule: Rule, reduced: boolean) {
  for (let current = rule.parent; current; current = current.parent) {
    if (current.type !== "atrule") continue;
    const at = current as AtRule;
    if (at.name === "starting-style" || at.name.endsWith("keyframes")) return false;
    if (at.name !== "media") continue;
    const matches = at.params.split(",").some(query => {
      if (/prefers-reduced-transparency|prefers-contrast/.test(query)) return false;
      if (/prefers-reduced-motion\s*:\s*reduce/.test(query) && !reduced) return false;
      const maximum = query.match(/max-width\s*:\s*(\d+)px/);
      const minimum = query.match(/min-width\s*:\s*(\d+)px/);
      if (maximum && 1280 > Number(maximum[1])) return false;
      if (minimum && 1280 < Number(minimum[1])) return false;
      return true;
    });
    if (!matches) return false;
  }
  return true;
}

function applySourceStyles({ reduced = false, keyboard = false } = {}) {
  document.documentElement.dataset.uiInput = keyboard ? "keyboard" : "pointer";
  const rules: string[] = [];
  for (const source of [legacy, foundation]) source.walkRules(rule => {
    if (/global-nav-(?:popover|utilities)/.test(rule.selector) && applicable(rule, reduced)) rules.push(rule.toString());
  });
  sheet.textContent = rules.join("\n");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.documentElement.dataset.ui = "liquid";
  host = document.createElement("div");
  document.body.append(host);
  sheet = document.createElement("style");
  document.head.append(sheet);
  root = createRoot(host);
  act(() => root.render(createElement(GlobalTabBar, {
    page: "settings", moreOpen: true, theme: "light", busy: false,
    updateState: { status: "idle", currentVersion: "1.0.0" },
    onNavigate: vi.fn(), onToggleMore: vi.fn(), onToggleTheme: vi.fn(), onUpdate: vi.fn(), onRefresh: vi.fn(),
  })));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  sheet.remove();
  delete document.documentElement.dataset.ui;
  delete document.documentElement.dataset.uiInput;
  vi.unstubAllGlobals();
});

describe("Liquid desktop More popover presentation", () => {
  it("computes animation:none over the legacy translated keyframe and keeps the menu at its rail anchor", () => {
    applySourceStyles();
    const style = getComputedStyle(host.querySelector(".global-nav-popover")!);
    expect(style.animation).toBe("none");
    expect(style.transform).toBe("translateY(0)");
    expect(style.left).toBe("82px");
    expect(style.width).toBe("300px");
    expect(style.overflow).toBe("auto");
  });

  it("uses one column for real secondary links and utilities", () => {
    applySourceStyles();
    for (const selector of [".global-nav-popover-links", ".global-nav-utilities"]) {
      const style = getComputedStyle(host.querySelector(selector)!);
      expect(style.display).toBe("grid");
      expect(style.gridTemplateColumns.replace(/\s/g, "")).toBe("minmax(0,1fr)");
    }
    expect(host.querySelectorAll(".global-nav-popover-links button")).toHaveLength(4);
    expect(host.querySelectorAll(".global-nav-utilities button")).toHaveLength(3);
  });

  it("keeps the small entry transform inside @starting-style only", () => {
    const starting: Record<string, string>[] = [];
    foundation.walkAtRules("starting-style", at => {
      at.walkRules(rule => {
        if (rule.selector !== ':root[data-ui="liquid"] .global-nav-popover') return;
        const values: Record<string, string> = {};
        rule.walkDecls(declaration => { values[declaration.prop] = declaration.value; });
        starting.push(values);
      });
    });
    expect(starting).toContainEqual({ opacity: "0", transform: "translateY(5px) scale(.97)" });
    applySourceStyles();
    expect(getComputedStyle(host.querySelector(".global-nav-popover")!).transform).toBe("translateY(0)");
  });

  it("makes keyboard opening quiet without restoring the old animation", () => {
    applySourceStyles({ keyboard: true });
    const style = getComputedStyle(host.querySelector(".global-nav-popover")!);
    expect(style.animation).toBe("none");
    expect(style.transition).toBe("none");
  });

  it("keeps reduced-motion opening static and nonblocking", () => {
    applySourceStyles({ reduced: true });
    const style = getComputedStyle(host.querySelector(".global-nav-popover")!);
    expect(style.animation).toBe("none");
    expect(style.transition).toBe("none");
    expect(style.scrollBehavior).toBe("auto");
    expect(host.querySelectorAll<HTMLButtonElement>(".global-nav-popover button:disabled")).toHaveLength(0);
  });
});
