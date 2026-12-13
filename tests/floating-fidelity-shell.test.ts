// @vitest-environment jsdom
import { act, createElement as h, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { defaultGlassTheme, LiquiThemeProvider } from "@liqui-design/glass";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import ts from "typescript";
import { SuiteSidebar } from "../src/renderer/SuiteSidebar";
import { directorDockPreference } from "../src/renderer/DirectorResizableWorkspace";
import type { PageKey } from "../src/renderer/components/AppNavigation";

const repo = path.resolve(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(repo, file), "utf8");
const shell = postcss.parse(read("src/renderer/floating-shell.css"));
const navigation = postcss.parse(read("src/renderer/floating-navigation.css"));
const prefix = ':root[data-ui="liquid"][data-shell="suite"][data-design="floating"]';
const desktop = "(min-width:901px)";
const preference = "xinying:director-column-widths:v1";
const appSource = ts.createSourceFile("App.tsx", read("src/renderer/App.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let host: HTMLDivElement, root: Root, viewport: number;
let previous: Record<string, string | undefined>;
const onSelectTarget = vi.fn();

function rules(css: postcss.Root, selector: string, media?: string) {
  const found: postcss.Rule[] = [];
  css.walkRules(rule => {
    const query = rule.parent?.type === "atrule" ? (rule.parent as postcss.AtRule).params : undefined;
    if (rule.selectors.includes(`${prefix} ${selector}`) && query === media) found.push(rule);
  });
  expect(found, `${selector} @ ${media ?? "base"}`).toHaveLength(1);
  return Object.fromEntries(found[0].nodes.filter((node): node is postcss.Declaration => node.type === "decl").map(node => [node.prop, node.value]));
}
function jsxNodes(node: ts.Node): (ts.JsxElement | ts.JsxSelfClosingElement)[] {
  const result: (ts.JsxElement | ts.JsxSelfClosingElement)[] = [];
  const visit = (child: ts.Node) => {
    if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) result.push(child);
    ts.forEachChild(child, visit);
  };
  visit(node); return result;
}
function opening(node: ts.JsxElement | ts.JsxSelfClosingElement) { return ts.isJsxElement(node) ? node.openingElement : node; }
function attribute(node: ts.JsxElement | ts.JsxSelfClosingElement, name: string) {
  const value = opening(node).attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(appSource) === name);
  return value && ts.isJsxAttribute(value) ? value.initializer?.getText(appSource) : undefined;
}
function named(nodes: ReturnType<typeof jsxNodes>, tag: string, className?: string) {
  return nodes.filter(node => opening(node).tagName.getText(appSource) === tag && (!className || attribute(node, "className") === JSON.stringify(className)));
}
function SidebarWithDraft({ page }: { page: PageKey }) {
  const [carrier, setCarrier] = useState<HTMLDivElement | null>(null);
  return h("div", null,
    h(SuiteSidebar, { page, theme: "light", connectionLabel: "MCP 已连接", projectName: "保留的真实项目", workspaceName: "当前空间", busy: false, taskCount: 0, onNavigate: vi.fn(), onSelectTarget, onToggleTheme: vi.fn() },
      h("div", { id: "suite-director-history", ref: setCarrier })),
    carrier && createPortal(h("textarea", { "aria-label": "保留的草稿", defaultValue: "未发送草稿" }), carrier));
}
const render = (node: ReactNode) => act(() => root.render(h(LiquiThemeProvider, { injectTokens: false, theme: { glass: { ...defaultGlassTheme, material: "clear", specular: 0 } } }, node)));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Shell regression must not access the network"); }));
  previous = Object.fromEntries(["ui", "shell", "design", "theme"].map(key => [key, document.documentElement.dataset[key]]));
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", design: "floating", theme: "light" });
  viewport = 1600; vi.spyOn(window, "innerWidth", "get").mockImplementation(() => viewport);
  localStorage.removeItem(preference); onSelectTarget.mockClear();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); localStorage.removeItem(preference);
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete document.documentElement.dataset[key]; else document.documentElement.dataset[key] = value; }
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("Floating shell fidelity without losing original controls", () => {
  it("keeps the one portal and edited draft through Director/Studio native drawer transitions", () => {
    render(h(SidebarWithDraft, { page: "director" }));
    const carrier = host.querySelector("#suite-director-history")!;
    const draft = host.querySelector<HTMLTextAreaElement>('[aria-label="保留的草稿"]')!;
    const details = host.querySelector<HTMLDetailsElement>(".floating-context-disclosure")!;
    const summary = details.querySelector<HTMLElement>(":scope > summary")!;
    expect(details.open).toBe(true); expect(summary.textContent).toContain("项目与对话");
    draft.value = "持续保留的未发送内容";
    render(h(SidebarWithDraft, { page: "studio" }));
    expect(details.open).toBe(false);
    act(() => summary.click()); expect(details.open).toBe(true);
    const target = details.querySelector<HTMLButtonElement>(".suite-project-target")!;
    expect(target.disabled).toBe(false); act(() => target.click()); expect(onSelectTarget).toHaveBeenCalledOnce();
    act(() => summary.click()); expect(details.open).toBe(false);
    render(h(SidebarWithDraft, { page: "director" }));
    expect(details.open).toBe(true);
    expect(host.querySelectorAll("#suite-director-history")).toHaveLength(1);
    expect(host.querySelector("#suite-director-history")).toBe(carrier);
    expect(host.querySelector('[aria-label="保留的草稿"]')).toBe(draft);
    expect(draft.value).toBe("持续保留的未发送内容");
    expect(carrier.closest(".floating-navigation")).toBeNull(); expect(fetch).not.toHaveBeenCalled();
  });

  it("places real header tools inside reachable native details, retaining target/search outside", () => {
    const headers = named(jsxNodes(appSource), "header", "topbar"); expect(headers).toHaveLength(1);
    const top = jsxNodes(headers[0]);
    const tools = named(top, "details", "floating-header-tools"); expect(tools).toHaveLength(1);
    const inner = jsxNodes(tools[0]);
    expect(named(inner, "summary")).toHaveLength(1);
    expect(attribute(named(inner, "summary")[0], "aria-label")).toBe('"连接、移动端与更多工具"');
    expect(named(inner, "div", "floating-header-tools-content")).toHaveLength(1);
    expect(named(inner, "EmbeddedMobileAccessPanel")).toHaveLength(1);
    const connection = named(inner, "ProductButton").filter(node => attribute(node, "className")?.includes("connection-chip"));
    expect(connection).toHaveLength(1); expect(attribute(connection[0], "onClick")).toBe('{() => navigate("settings")}');
    expect(named(inner, "PopoverTrigger")).toHaveLength(1);
    const search = named(top, "ProductButton").filter(node => attribute(node, "className") === '"suite-header-icon suite-search-trigger"');
    expect(search).toHaveLength(1); expect(inner).not.toContain(search[0]);
    expect(attribute(search[0], "aria-label")).toBe('"搜索项目与对话"');
    expect(attribute(search[0], "onClick")).toBe("{() => setTargetPickerOpen(true)}");
    const target = named(top, "ProductButton").filter(node => attribute(node, "className") === '"platform-context-button"');
    expect(target).toHaveLength(1); expect(inner).not.toContain(target[0]);
    expect(attribute(target[0], "disabled")).toBe("{!snapshot || busy || studioSubmitting}");
    expect(attribute(target[0], "aria-haspopup")).toBe('"dialog"');
  });

  it("uses Floating first-use 28/30% defaults but keeps saved/inline preferences authoritative", () => {
    const workspace = document.createElement("div");
    expect(directorDockPreference(workspace)).toBe(28);
    viewport = 1250; expect(directorDockPreference(workspace)).toBe(30);
    viewport = 901; expect(directorDockPreference(workspace)).toBe(30);
    localStorage.setItem(preference, '{"history":224,"dock":47}');
    viewport = 1600; expect(directorDockPreference(workspace)).toBe(47);
    viewport = 1200; expect(directorDockPreference(workspace)).toBe(47);
    workspace.style.setProperty("--director-dock-width", "36%"); expect(directorDockPreference(workspace)).toBe(36);
    expect(JSON.parse(localStorage.getItem(preference)!)).toEqual({ history: 224, dock: 47 });
  });

  it("does not replace Suite 30/34% or legacy 38% defaults outside Floating", () => {
    delete document.documentElement.dataset.design;
    expect(directorDockPreference(null)).toBe(30);
    viewport = 1200; expect(directorDockPreference(null)).toBe(34);
    delete document.documentElement.dataset.shell; expect(directorDockPreference(null)).toBe(38);
    document.documentElement.dataset.shell = "suite"; viewport = 900; expect(directorDockPreference(null)).toBe(38);
  });

  it("matches the 1600×1000 board frame instead of restoring the older inset shell", () => {
    const frame = rules(shell, ".app-shell", desktop);
    expect(frame).toMatchObject({ width: "calc(100% - 46px)", height: "calc(100dvh - 88px)", margin: "46px 24px 42px 22px", gap: "18px", "grid-template-columns": "64px minmax(0,1fr)", overflow: "visible", background: "transparent" });
    const rail = rules(navigation, ".suite-sidebar.floating-navigation");
    expect(rail).toMatchObject({ left: "-6px", "margin-top": "-26px", width: "64px", "border-radius": "30px" });
    // Board-coordinate anchors: rail (16,20), primary content (104,106).
    expect([22 - 6, 46 - 26, 22 + 64 + 18, 46 + 60]).toEqual([16, 20, 104, 106]);
    expect(rules(shell, ".app-shell[data-page=\"director\"]", desktop)["grid-template-columns"]).toBe("64px var(--floating-context-width) minmax(0,1fr)");
    expect(rules(shell, ".topbar", desktop)).toMatchObject({ height: "60px", margin: "-18px 0 18px", background: "transparent" });
  });

  it("keeps the Results canvas transparent and the Studio drawer outside clipped content", () => {
    expect(rules(shell, '.app-shell[data-page="results"] .page-content', desktop)).toMatchObject({ background: "transparent", padding: "0 0 32px 18px", "border-radius": "0", "box-shadow": "none" });
    const drawer = rules(shell, '.app-shell[data-page="studio"]>.floating-context-sidebar', desktop);
    expect(drawer).toMatchObject({ position: "fixed", inset: "106px auto 42px 104px", width: "260px", "pointer-events": "none", overflow: "visible" });
    expect(rules(shell, '.app-shell[data-page="studio"] .floating-context-disclosure[open]', desktop)).toMatchObject({ "pointer-events": "auto", background: "var(--floating-glass)" });
    expect(rules(shell, '.app-shell[data-page="studio"] .floating-context-toggle', desktop)).toMatchObject({ display: "grid", "pointer-events": "auto", cursor: "pointer" });
    expect(rules(shell, '.app-shell[data-page="studio"][data-contextual="false"]>.floating-context-sidebar', desktop).display).toBe("none");
    expect(rules(shell, ".floating-header-tools-content", desktop)).toMatchObject({ position: "absolute", right: "0", "flex-direction": "column" });
  });

  it("aligns the Director header across its conversation column and centers the shared project on the viewport", () => {
    expect(rules(shell, '.app-shell[data-page="director"] .topbar', desktop)).toMatchObject({
      width: "calc(100% + var(--floating-context-width) + 18px)",
      "margin-left": "calc(-1 * (var(--floating-context-width) + 18px))",
    });
    expect(rules(shell, ".floating-target-slot", desktop)).toMatchObject({ position: "fixed", top: "30px", left: "50%", transform: "translateX(-50%)" });
    expect(rules(shell, ".topbar-actions", desktop)).toMatchObject({ "grid-column": "3", margin: "0 -16px 0 0", gap: "12px" });
    const compact = "(min-width:901px) and (max-width:1250px)";
    expect(rules(shell, '.app-shell[data-page="director"] .topbar', compact)).toMatchObject({
      width: "calc(100% + var(--floating-context-width) + 12px)",
      "margin-left": "calc(-1 * (var(--floating-context-width) + 12px))",
    });
    expect(rules(shell, ".topbar-actions", compact)).toMatchObject({ "margin-right": "0", gap: "8px" });
  });

  it("keeps homepage project covers beside their names and gives overlapping menus a readable surface", () => {
    const home = postcss.parse(read("src/renderer/floating-home.css"));
    expect(rules(home, ".floating-home-page .dashboard-cover-card")["flex-direction"]).toBe("row");
    expect(rules(home, ".floating-home-scene")["object-position"]).toBe("center");
    expect(rules(navigation, ".floating-navigation-menu > .liqui-glass__content").background).toBe("color-mix(in srgb,var(--floating-paper) 94%,transparent)");
  });

  it("pins the native details footer through the actual content box and matches circular navigation optics", () => {
    expect(rules(shell, ".floating-context-disclosure[open]::details-content", desktop)).toMatchObject({ display: "flex", "flex-direction": "column", height: "100%", "min-height": "0" });
    expect(rules(navigation, ".floating-navigation-lens")).toMatchObject({ inset: "1px", "border-radius": "50%" });
    const foundation = read("src/renderer/floating-foundation.css");
    expect(foundation).toContain("scrollbar-width:thin");
    expect(foundation).toContain("::-webkit-scrollbar-button{display:none;width:0;height:0}");
    const sidebar = read("src/renderer/SuiteSidebar.tsx");
    expect(sidebar).toContain("{ dashboard: Home, director: Sparkle, studio: CalendarDays, results: LayoutGrid }");
    expect(sidebar).toContain("const Icon = floatingIcons[key] ?? item.icon;");
  });

  it("uses the exact approved local photographic ambient asset with its provenance sidecar", () => {
    const asset = "src/renderer/assets/floating-ambient.jpg";
    const sidecar = JSON.parse(read(`${asset}.json`));
    const digest = (file: string) => createHash("sha256").update(fs.readFileSync(path.join(repo, file))).digest("hex");
    expect(sidecar.source).toBe("prototypes/floating-studio-20261213/public/assets/coast.jpg");
    expect(sidecar.sha256).toBe("3bd5dcb098949de6413066d4f7fd02ec0d23d1b3ac094c1402961c151d341a2c");
    expect(digest(asset)).toBe(sidecar.sha256); expect(digest(sidecar.source)).toBe(sidecar.sha256);
    expect(sidecar.newGenerationOrDownload).toBe(false); expect(sidecar.purpose).toContain("not a crop of the rendered UI");
    const provenance = JSON.parse(read("prototypes/floating-studio-20261213/public/assets/sources.json"));
    expect(provenance.offline).toBe(true); expect(provenance.assets.find((item: { name: string }) => item.name === "coast").source).toBe("prototypes/opensource-suite-20261213/light-11-image.png");
    const foundation = read("src/renderer/floating-foundation.css");
    expect(foundation).toContain('url("./assets/floating-ambient.jpg")'); expect(foundation).not.toContain('url("../../prototypes/');
  });
});
