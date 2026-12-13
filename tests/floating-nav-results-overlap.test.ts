// @vitest-environment jsdom
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { defaultGlassTheme, LiquiThemeProvider } from "@liqui-design/glass";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { SuiteSidebar } from "../src/renderer/SuiteSidebar";

let host: HTMLDivElement, root: Root;
const navigate = vi.fn();
const tick = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network or generation in navigation layout checks"); }));
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", design: "floating", theme: "light" });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); navigate.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  for (const key of ["ui", "shell", "design", "theme"]) delete document.documentElement.dataset[key];
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("navigation tooltips escape isolated surfaces", () => {
  it("places the keyboard tooltip outside the rail and page, retains the real route and closes on Escape", async () => {
    await act(async () => root.render(h(LiquiThemeProvider, { injectTokens: false, theme: { glass: { ...defaultGlassTheme, material: "clear", specular: 0 } } },
      h(SuiteSidebar, { page: "dashboard", theme: "light", connectionLabel: "MCP 未连接", busy: false, taskCount: 0,
        onNavigate: navigate, onSelectTarget: vi.fn(), onToggleTheme: vi.fn() }))));
    const trigger = host.querySelector<HTMLButtonElement>('[aria-label="生成工作台"]')!;
    await act(async () => trigger.focus()); await tick(300);
    const tooltip = document.querySelector<HTMLElement>(".floating-navigation-tooltip")!;
    expect(tooltip).not.toBeNull(); expect(tooltip.textContent).toBe("生成工作台");
    expect(host.contains(tooltip)).toBe(false);
    expect(tooltip.closest(".floating-navigation,.page-stage,.floating-home-stage")).toBeNull();
    expect(host.querySelector(".floating-navigation-label")).toBeNull();
    await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await tick(150);
    expect(document.querySelector(".floating-navigation-tooltip")).toBeNull(); expect(document.activeElement).toBe(trigger);
    act(() => trigger.click()); expect(navigate).toHaveBeenCalledExactlyOnceWith("studio");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("result-library collision prevention", () => {
  const css = postcss.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../src/renderer/floating-results.css"), "utf8"));
  const declaration = (suffix: string, name: string, media?: string) => {
    let result: string | undefined;
    css.walkRules(rule => {
      if (!rule.selectors.some(selector => selector.endsWith(` ${suffix}`))) return;
      const parentMedia = rule.parent?.type === "atrule" && rule.parent.name === "media" ? rule.parent.params : undefined;
      if (parentMedia !== media) return;
      rule.walkDecls(name, node => { result = node.value; });
    });
    return result;
  };
  it("gives batch tools their own flow cell instead of an absolute sort-label coordinate", () => {
    expect(declaration(".results-page", "display")).toBe("grid");
    expect(declaration(".floating-results-grid-heading", "grid-column")).toBe("1");
    expect(declaration(".floating-results-grid-heading", "grid-row")).toBe("3");
    expect(declaration(".floating-results-batch-tools", "grid-column")).toBe("2");
    expect(declaration(".floating-results-batch-tools", "grid-row")).toBe("3");
    expect(declaration(".floating-results-batch-tools", "position")).toBe("relative");
    expect(declaration(".floating-results-batch-tools", "top")).toBe("auto");
    expect(declaration(".floating-results-batch-tools", "margin-top", "(max-width:800px)")).toBe("0");
  });
  it("separates upper-corner actions from bottom quality text and in-flow marks/keyboard hints", () => {
    expect(declaration(".result-preview > .result-quality-badge", "top")).toBe("auto");
    expect(declaration(".result-preview > .result-quality-badge", "bottom")).toBe("11px");
    expect(declaration(".result-card .result-kind", "max-width")).toBe("calc(100% - 100px)");
    expect(declaration(".result-card .result-mark", "position")).toBe("static");
    expect(declaration(".result-card .result-shortcut-hint", "position")).toBe("static");
  });
  it("removes inherited 38px small-label width and gives sorting guidance a complete line", () => {
    expect(declaration(".result-size-control", "display")).toBe("grid");
    expect(declaration(".result-size-control > small", "width")).toBe("auto");
    expect(declaration(".result-size-control > small:first-child", "grid-column")).toBe("1/-1");
    expect(declaration(".result-size-control input", "min-width")).toBe("0");
  });
});
