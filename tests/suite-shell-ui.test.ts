// @vitest-environment jsdom

import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import postcss, { type Container } from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SuiteSidebar } from "../src/renderer/SuiteSidebar";
import { GlobalTabBar, navigation, type PageKey } from "../src/renderer/components/AppNavigation";
import type { AppUpdateState } from "../src/shared/contracts";

const repository = path.resolve(import.meta.dirname, "..");
const renderer = path.join(repository, "src/renderer");
const read = (file: string) => fs.readFileSync(path.join(renderer, file), "utf8");
const shellCss = read("suite-shell.css");
const appSource = read("App.tsx");
const app = ts.createSourceFile("App.tsx", appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const cssFiles = [...read("main.tsx").matchAll(/import "\.\/([^"\n]+\.css)"/g)].map(match => match[1]);
const pages: PageKey[] = ["dashboard", "director", "studio", "results", "portraits", "projects", "jobs", "codex", "settings", "platform"];
type Props = ComponentProps<typeof SuiteSidebar>;
let host: HTMLDivElement, root: Root, props: Props;
let previous: Record<string, string | undefined>;

function render(patch: Partial<Props> = {}, moreOpen = false) {
  props = { ...props, ...patch };
  act(() => root.render(createElement("div", { className: "app-shell app-shell-dashboard" },
    createElement(SuiteSidebar, props, createElement("div", { id: "suite-director-history" }, "当前导演历史宿主")),
    createElement("main", { className: "main-content" }, createElement("header", { className: "topbar" }), createElement("div", { className: "page-content page-content-dashboard" }, createElement("div", { className: "page-stage" }, "真实页面宿主"))),
    createElement(GlobalTabBar, { page: props.page, moreOpen, theme: props.theme, busy: props.busy,
      updateState: { status: "not-available", currentVersion: "1.0.6-local.6" } as AppUpdateState,
      onNavigate: props.onNavigate, onToggleMore: vi.fn(), onToggleTheme: props.onToggleTheme, onUpdate: vi.fn(), onRefresh: vi.fn() }),
  )));
}
const element = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const style = (selector: string) => getComputedStyle(element(selector));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  previous = Object.fromEntries(["ui", "shell", "theme"].map(key => [key, document.documentElement.dataset[key]]));
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", theme: "light" });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  props = { page: "dashboard", theme: "light", projectName: "真实项目名称", workspaceName: "团队创作空间", connectionLabel: "MCP 已连接", busy: false, taskCount: 3, onNavigate: vi.fn(), onSelectTarget: vi.fn(), onToggleTheme: vi.fn() };
});
afterEach(() => {
  act(() => root.unmount()); host.remove();
  document.querySelectorAll("style[data-suite-shell-test]").forEach(node => node.remove());
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete document.documentElement.dataset[key]; else document.documentElement.dataset[key] = value;
  }
  vi.unstubAllGlobals();
});

describe("real SuiteSidebar callbacks and accessible state", () => {
  it.each(pages)("navigates to the exact existing %s route", page => {
    render({ page });
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".suite-navigation button")];
    expect(buttons).toHaveLength(10);
    expect(buttons.map(button => button.querySelector("span")?.textContent)).toEqual(pages.map(key => navigation.find(item => item.key === key)!.label));
    expect(host.querySelectorAll('.suite-navigation [aria-current="page"]')).toHaveLength(1);
    const button = buttons[pages.indexOf(page)];
    expect(button.getAttribute("aria-current")).toBe("page");
    expect(button.type).toBe("button"); expect(button.disabled).toBe(false);
    act(() => button.click());
    expect(props.onNavigate).toHaveBeenCalledExactlyOnceWith(page);
    expect(props.onSelectTarget).not.toHaveBeenCalled(); expect(props.onToggleTheme).not.toHaveBeenCalled();
  });

  it("opens the existing project picker and preserves real target/connection labels", () => {
    render(); const target = element(".suite-project-target") as HTMLButtonElement;
    expect(target.getAttribute("aria-haspopup")).toBe("dialog"); expect(target.disabled).toBe(false);
    expect(target.querySelector("strong")?.textContent).toBe("真实项目名称");
    expect(target.querySelector("small")?.textContent).toBe("团队创作空间 · MCP 已连接");
    act(() => target.click()); expect(props.onSelectTarget).toHaveBeenCalledTimes(1);
    expect(props.onNavigate).not.toHaveBeenCalled();
  });

  it("disables only target switching while busy, without inventing another bind action", () => {
    render({ busy: true, projectName: undefined, workspaceName: undefined, connectionLabel: "MCP 未连接" });
    const target = element(".suite-project-target") as HTMLButtonElement;
    expect(target.disabled).toBe(true);
    expect(target.querySelector("strong")?.textContent).toBe("选择项目与对话");
    expect(target.querySelector("small")?.textContent).toBe("本机工作空间 · MCP 未连接");
    act(() => target.click()); expect(props.onSelectTarget).not.toHaveBeenCalled();
    expect([...host.querySelectorAll<HTMLButtonElement>(".suite-navigation button")].every(button => !button.disabled)).toBe(true);
  });

  it.each(["light", "dark"] as const)("toggles the existing theme callback from %s with the correct action label", theme => {
    render({ theme });
    const button = host.querySelector<HTMLButtonElement>(`.suite-account-row button[aria-label="${theme === "light" ? "切换夜间模式" : "切换日间模式"}"]`)!;
    expect(button).not.toBeNull(); act(() => button.click());
    expect(props.onToggleTheme).toHaveBeenCalledTimes(1);
    expect(props.onNavigate).not.toHaveBeenCalled();
  });

  it("keeps connection/API settings and the provided history host on their existing paths", () => {
    render(); const history = element("#suite-director-history");
    act(() => host.querySelector<HTMLButtonElement>('.suite-account-row button[title="打开连接与 API 设置"]')!.click());
    expect(props.onNavigate).toHaveBeenCalledExactlyOnceWith("settings");
    render({ page: "director" }); expect(element("#suite-director-history")).toBe(history);
    expect(history.textContent).toBe("当前导演历史宿主");
  });

  it("shows only the real active task count and omits an empty badge", () => {
    render(); const jobs = host.querySelectorAll(".suite-navigation button")[pages.indexOf("jobs")];
    expect(jobs.querySelector("small")?.textContent).toBe("3");
    expect(host.querySelectorAll(".suite-navigation small")).toHaveLength(1);
    render({ taskCount: 0 }); expect(host.querySelector(".suite-navigation small")).toBeNull();
  });

  it("contains no fake window controls and permits only the exact native title-bar presentation options", () => {
    render();
    expect(host.querySelector(".traffic,.traffic-lights,.window-controls,[data-window-control]")).toBeNull();
    expect(element(".suite-sidebar-brand").querySelector("button")).toBeNull();
    expect(element(".suite-sidebar-brand").querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    const main = ts.createSourceFile("main.ts", fs.readFileSync(path.join(repository, "src/main/main.ts"), "utf8"), ts.ScriptTarget.Latest, true);
    let options: ts.ObjectLiteralExpression | undefined;
    const visit = (node: ts.Node) => {
      if (ts.isNewExpression(node) && node.expression.getText(main) === "BrowserWindow" && node.arguments?.[0] && ts.isObjectLiteralExpression(node.arguments[0])) options = node.arguments[0];
      ts.forEachChild(node, visit);
    };
    visit(main); expect(options).toBeDefined();
    const names = options!.properties.filter(ts.isPropertyAssignment).map(property => property.name.getText(main));
    expect(names).not.toContain("frame");
    const permitted = Object.fromEntries(options!.properties.filter(ts.isPropertyAssignment).filter(property => ["autoHideMenuBar", "titleBarStyle", "titleBarOverlay"].includes(property.name.getText(main))).map(property => [property.name.getText(main), property.initializer.getText(main)]));
    expect(permitted).toEqual({ autoHideMenuBar: "true", titleBarStyle: 'process.platform === "darwin" ? "hiddenInset" : "hidden"', titleBarOverlay: 'process.platform === "win32" ? { color: "#00000000", symbolColor: "#718197", height: 36 } : false' });
  });
});

type Preferences = { transparency?: boolean; contrast?: boolean; motion?: boolean };
function mediaMatches(query: string, width: number, height: number, preferences: Preferences) {
  return query.split(",").some(part => {
    if (/hover:|pointer:|print|prefers-color-scheme/.test(part)) return false;
    if (/prefers-reduced-transparency\s*:\s*reduce/.test(part) && !preferences.transparency) return false;
    if (/prefers-contrast\s*:\s*more/.test(part) && !preferences.contrast) return false;
    if (/prefers-reduced-motion\s*:\s*reduce/.test(part) && !preferences.motion) return false;
    for (const [dimension, value] of [["width", width], ["height", height]] as const) {
      const min = new RegExp(`min-${dimension}\\s*:\\s*(\\d+)px`).exec(part), max = new RegExp(`max-${dimension}\\s*:\\s*(\\d+)px`).exec(part);
      if (min && value < Number(min[1]) || max && value > Number(max[1])) return false;
    }
    return true;
  });
}
function flatten(source: string, theme: "light" | "dark", width: number, height: number, preferences: Preferences) {
  const output: string[] = [];
  const visit = (container: Container) => container.each(node => {
    if (node.type === "rule") output.push(node.toString());
    else if (node.type === "atrule" && node.name === "scope" && node.params.includes('data-theme="light"') && theme === "light") visit(node);
    else if (node.type === "atrule" && node.name === "media" && mediaMatches(node.params, width, height, preferences)) visit(node);
  });
  visit(postcss.parse(source)); return output.join("\n");
}
const cssCache = new Map<string, string>();
function installCss(width = 1440, height = 920, theme: "light" | "dark" = "light", preferences: Preferences = {}) {
  document.documentElement.dataset.theme = theme;
  const key = JSON.stringify({ width, height, theme, preferences });
  if (!cssCache.has(key)) cssCache.set(key, cssFiles.map(file => flatten(read(file), theme, width, height, preferences)).join("\n"));
  const sheet = document.createElement("style"); sheet.dataset.suiteShellTest = ""; sheet.textContent = cssCache.get(key)!;
  document.head.append(sheet); return sheet.textContent;
}

// jsdom does not expose backdrop-filter in getComputedStyle. The new sidebar
// has no legacy counterpart: read its matching flattened declarations in order.
function sidebarBackdrop(source: string) {
  let value: string | undefined;
  postcss.parse(source).walkRules(rule => {
    if (!rule.selectors.some(selector => {
      try { return element(".suite-sidebar").matches(selector); } catch { return false; }
    })) return;
    rule.walkDecls("backdrop-filter", declaration => { value = declaration.value; });
  });
  return value;
}

// These tests project matching media queries through the actual import order.
// jsdom checks selector/cascade contracts, not native geometry or GPU blur.
describe("suite shell material/layout cascade with the actual application styles", () => {
  it("clears the opaque legacy #root only for desktop Liquid suite so the body landscape remains visible", () => {
    render(); host.id = "root";
    const suiteRootSelector = ':root[data-ui="liquid"][data-shell="suite"] #root';
    let scopedRule: postcss.Rule | undefined;
    postcss.parse(shellCss).walkRules(rule => { if (rule.selector === suiteRootSelector) scopedRule = rule; });
    expect(scopedRule).toBeDefined();
    expect(scopedRule!.parent?.type).toBe("atrule");
    expect((scopedRule!.parent as postcss.AtRule).params).toBe("(min-width:901px)");
    // The new selector retains #root's ID specificity and adds :root plus two
    // attributes; it outranks the legacy bare #root without !important.
    expect(scopedRule!.nodes.some(node => node.type === "decl" && node.prop === "background" && node.value === "transparent" && !node.important)).toBe(true);
    for (const scenario of [
      { width: 1440, ui: "liquid", shell: "suite", transparent: true },
      { width: 900, ui: "liquid", shell: "suite", transparent: false },
      { width: 1440, ui: "liquid", shell: undefined, transparent: false },
      { width: 1440, ui: undefined, shell: "suite", transparent: false },
    ]) {
      for (const theme of ["light", "dark"] as const) {
        document.querySelectorAll("style[data-suite-shell-test]").forEach(node => node.remove());
        if (scenario.ui === undefined) delete document.documentElement.dataset.ui; else document.documentElement.dataset.ui = scenario.ui;
        if (scenario.shell === undefined) delete document.documentElement.dataset.shell; else document.documentElement.dataset.shell = scenario.shell;
        const source = installCss(scenario.width, 920, theme);
        const backgrounds: { selector: string; value: string }[] = [];
        postcss.parse(source).walkRules(rule => {
          let matches = false;
          try { matches = host.matches(rule.selector); } catch { /* Unrelated unsupported selectors cannot match this root. */ }
          if (matches) rule.walkDecls("background", declaration => { backgrounds.push({ selector: rule.selector, value: declaration.value }); });
        });
        expect(backgrounds.some(item => item.selector.includes("#root") && item.value === "var(--ios27-canvas)")).toBe(true);
        expect(backgrounds.at(-1)?.value).toBe(scenario.transparent ? "transparent" : "var(--ios27-canvas)");
        if (scenario.transparent) {
          expect(backgrounds.at(-1)?.selector).toBe(suiteRootSelector);
          expect(getComputedStyle(host).backgroundColor).toBe("rgba(0, 0, 0, 0)");
        }
      }
    }
  });

  it.each(["light", "dark"] as const)("uses the local landscape and 22px shell / 19px reading canvas in %s", theme => {
    render({ theme }); const source = installCss(1440, 920, theme);
    expect(getComputedStyle(document.documentElement).getPropertyValue("--suite-sidebar-width").trim()).toBe("216px");
    expect(style(".app-shell").gridTemplateColumns).toBe("var(--suite-sidebar-width) minmax(0,1fr)");
    expect(style(".app-shell").borderRadius).toBe("22px");
    expect(style(".app-shell").margin).toBe("16px 18px");
    expect(style(".main-content").backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(style(".page-content.page-content-dashboard").borderRadius).toBe("19px");
    expect(style(".page-content.page-content-dashboard").background).toContain("var(--suite-canvas)");
    expect(style(".suite-sidebar").display).toBe("flex");
    // Liqui now owns this optical surface. Do not stack the old CSS blur on
    // top of its real kernel, or the selected material becomes cloudy.
    expect(sidebarBackdrop(source)).toBe("none");
    expect(host.querySelectorAll(".suite-sidebar > .liqui-glass.product-glass-backdrop")).toHaveLength(1);
    expect(style(".suite-sidebar").backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(style(".global-tabbar").display).toBe("none");
    expect(source).toContain('url("./assets/suite-landscape.jpg") center/cover fixed');
    const image = fs.readFileSync(path.join(renderer, "assets/suite-landscape.jpg"));
    expect(image.subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(shellCss).not.toContain("https://"); expect(shellCss).not.toContain("http://");
  });

  it.each([1380, 1280, 1120, 901])("uses the actual compact 194px sidebar at %ipx without removing routes", width => {
    render(); installCss(width);
    expect(getComputedStyle(document.documentElement).getPropertyValue("--suite-sidebar-width").trim()).toBe("194px");
    expect(style(".suite-sidebar").display).toBe("flex");
    expect(host.querySelectorAll(".suite-navigation button")).toHaveLength(10);
    expect(style(".page-content").borderRadius).toBe("19px");
  });

  it.each([900, 800, 768, 430])("hides the new sidebar but retains the existing mobile navigation at %ipx", width => {
    render({ page: "director" }, true); installCss(width);
    expect(style(".suite-sidebar").display).toBe("none");
    expect(style(".global-tabbar").display).not.toBe("none");
    expect(host.querySelectorAll(".global-tabbar button")).toHaveLength(7);
    expect(host.querySelector('.global-tabbar button[aria-label="AI 导演"]')?.getAttribute("aria-current")).toBe("page");
    const settings = [...host.querySelectorAll<HTMLButtonElement>(".global-nav-popover-links button")].find(button => button.textContent === "设置")!;
    act(() => settings.click()); expect(props.onNavigate).toHaveBeenCalledExactlyOnceWith("settings");
  });

  it("anchors More to the desktop top-right trigger rather than the retired rail bottom-left", () => {
    render({}, true); installCss();
    const popover = style(".global-nav-popover");
    expect(popover.top).toBe("84px"); expect(popover.right).toBe("27px");
    expect(popover.bottom).toBe("auto"); expect(popover.left).toBe("auto");
    expect(popover.zIndex).toBe("200");
  });

  it.each([{ transparency: true }, { contrast: true }])("uses the solid readable material fallback for %j", preference => {
    render(); const source = installCss(1440, 920, "light", preference);
    expect(style(".suite-sidebar").background).toContain("var(--ui-bg)");
    expect(sidebarBackdrop(source)).toBe("none");
    expect(style(".page-content").background).toContain("var(--ui-bg)");
  });

  it("keeps reduced motion non-animated without hiding controls or active state", () => {
    render({ page: "studio" }); installCss(1440, 920, "light", { motion: true });
    expect(style(".suite-navigation button").transition).toBe("none");
    expect(host.querySelectorAll(".suite-navigation button")).toHaveLength(10);
    expect(host.querySelector('.suite-navigation [aria-current="page"]')?.textContent).toBe("生成工作台");
  });

  it("imports the suite override after legacy styles but before mobile and retains no fake traffic-light CSS", () => {
    expect(cssFiles.indexOf("suite-shell.css")).toBeGreaterThan(cssFiles.indexOf("liquid-foundation.css"));
    expect(cssFiles.indexOf("suite-shell.css")).toBeLessThan(cssFiles.indexOf("mobile-iphone.css"));
    expect(shellCss).not.toMatch(/\.traffic\b|\.window-controls\b|\.traffic-lights\b/);
  });
});

function jsxElements(source: ts.SourceFile, className?: string) {
  const matches: (ts.JsxOpeningElement | ts.JsxSelfClosingElement)[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attribute = node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(source) === "className") as ts.JsxAttribute | undefined;
      if (!className || attribute?.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text.split(" ").includes(className)) matches.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source); return matches;
}
function attribute(element: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) {
  return element.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(app) === name) as ts.JsxAttribute | undefined;
}
function expression(element: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) {
  const value = attribute(element, name)?.initializer;
  if (!value || !ts.isJsxExpression(value) || !value.expression) throw Error(`Missing real ${name} callback/expression`);
  return value.expression.getText(app);
}

describe("existing App header and live result-density contracts", () => {
  it("keeps Search and More wired only to the existing picker/menu state callbacks", () => {
    const search = jsxElements(app, "suite-search-trigger"), more = jsxElements(app, "suite-more-trigger");
    expect(search).toHaveLength(1); expect(more).toHaveLength(1);
    expect(expression(search[0], "onClick")).toBe("() => setTargetPickerOpen(true)");
    // The real Liqui trigger supplies expanded/focus/Escape/outside handling;
    // its controlled root still changes only the original local menu state.
    expect(attribute(more[0], "onClick")).toBeUndefined();
    const popover = jsxElements(app).find(node => node.tagName.getText(app) === "Popover")!;
    expect(expression(popover, "open")).toBe("moreNavigationOpen");
    expect(expression(popover, "onOpenChange")).toBe("setMoreNavigationOpen");
    const trigger = jsxElements(app).find(node => node.tagName.getText(app) === "PopoverTrigger")!;
    expect(expression(trigger, "render")).toContain('className="suite-header-icon suite-more-trigger"');
    expect(attribute(search[0], "aria-label")?.initializer?.getText(app)).toBe('"搜索项目与对话"');
    expect(attribute(more[0], "aria-label")?.initializer?.getText(app)).toBe('"更多功能"');
  });

  it("uses the approved Floating 390px, Suite 340px and legacy 245px initial densities and retains the range handler/grid expression", () => {
    let state: ts.VariableDeclaration | undefined;
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name) && node.name.elements[0]?.getText(app) === "cardWidth") state = node;
      ts.forEachChild(node, visit);
    };
    visit(app);
    expect(state?.initializer?.getText(app)).toBe('useState(() => document.documentElement.dataset.design === "floating" ? 390 : document.documentElement.dataset.shell === "suite" ? 340 : 245)');
    const initial = (design: string, shell: string) => new Function("document", "useState", `return (${state!.initializer!.getText(app)});`)({ documentElement: { dataset: { design, shell } } }, (factory: () => number) => factory());
    expect(initial("floating", "suite")).toBe(390);
    expect(initial("", "suite")).toBe(340);
    expect(initial("", "")).toBe(245);
    const range = jsxElements(app).find(node => node.tagName.getText(app) === "input" && attribute(node, "aria-label")?.initializer?.getText(app) === '"结果卡片大小"')!;
    expect(attribute(range, "min")?.initializer?.getText(app)).toBe('"170"');
    expect(attribute(range, "max")?.initializer?.getText(app)).toBe('"390"');
    expect(attribute(range, "step")?.initializer?.getText(app)).toBe('"5"');
    expect(expression(range, "value")).toBe("cardWidth");
    const setter = vi.fn();
    const handler = new Function("setCardWidth", `return (${expression(range, "onChange")});`)(setter) as (event: { target: { value: string } }) => void;
    const grid = jsxElements(app).find(node => expressionOrEmpty(node, "style").includes("gridTemplateColumns") && expressionOrEmpty(node, "style").includes("cardWidth"))!;
    const gridStyle = attribute(grid, "style")!.initializer as ts.JsxExpression;
    const object = gridStyle.expression as ts.ObjectLiteralExpression;
    const template = object.properties.find(node => ts.isPropertyAssignment(node) && node.name.getText(app) === "gridTemplateColumns") as ts.PropertyAssignment;
    for (const width of [170, 280, 390]) {
      handler({ target: { value: String(width) } }); expect(setter).toHaveBeenLastCalledWith(width);
      expect(new Function("cardWidth", `return (${template.initializer.getText(app)});`)(width)).toBe(`repeat(auto-fill, minmax(${width}px, 1fr))`);
    }
    for (const file of cssFiles.filter(file => file.startsWith("suite-"))) postcss.parse(read(file)).walkRules(rule => {
      if (rule.selector.includes(".result-grid")) expect(rule.nodes.some(node => node.type === "decl" && node.prop === "grid-template-columns")).toBe(false);
    });
  });
});
function expressionOrEmpty(element: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) {
  const value = attribute(element, name)?.initializer;
  return value && ts.isJsxExpression(value) && value.expression ? value.expression.getText(app) : "";
}
