// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { defaultGlassTheme, LiquiThemeProvider } from "@liqui-design/glass";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { SuiteSidebar } from "../src/renderer/SuiteSidebar";
import { DASHBOARD_IDEA_DRAFT_KEY, DashboardPage, type DashboardPageProps } from "../src/renderer/DashboardPage";
import type { PlatformResult, Project, XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root;
let oldAttributes: { ui?: string; shell?: string; design?: string; theme?: string };
const sidebarProps = () => ({ page: "director" as const, theme: "light" as const, projectName: "真实项目", workspaceName: "团队空间", connectionLabel: "MCP 已连接", busy: false, taskCount: 3, onNavigate: vi.fn(), onSelectTarget: vi.fn(), onToggleTheme: vi.fn() });
const projects = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `local-${i}`, name: `真实项目 ${i}`, mode: "reference-to-video", aspectRatio: "16:9", duration: 12, resolution: "1080p", updatedAt: "2026-12-13T04:00:00Z" }) as Project);
const dashboardProps = (): DashboardPageProps => ({ projects: projects(19), results: [], theme: "light", onNavigate: vi.fn(), onOpenProject: vi.fn(), onStartIdea: vi.fn() });
const cards = () => [...host.querySelectorAll<HTMLButtonElement>(".dashboard-cover-card[data-project-id]")];
const label = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
const settle = async () => { await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); }); };
const render = (node: ReactNode) => act(() => root.render(h(LiquiThemeProvider, { injectTokens: false, theme: { glass: { ...defaultGlassTheme, material: "clear", specular: 0 } } }, node)));
const edit = (input: HTMLTextAreaElement, value: string) => act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("UI tests must not access a network or submit generation"); }));
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  oldAttributes = { ui: document.documentElement.dataset.ui, shell: document.documentElement.dataset.shell, design: document.documentElement.dataset.design, theme: document.documentElement.dataset.theme };
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", design: "floating", theme: "light" });
  localStorage.removeItem(DASHBOARD_IDEA_DRAFT_KEY);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  window.xinying = { references: { mediaUrl: vi.fn(value => `xinying-media://local/${value}`) } } as unknown as XinyingApi;
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); localStorage.removeItem(DASHBOARD_IDEA_DRAFT_KEY);
  for (const key of ["ui", "shell", "design", "theme"] as const) { if (oldAttributes[key] === undefined) delete document.documentElement.dataset[key]; else document.documentElement.dataset[key] = oldAttributes[key]; }
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("approved Floating Studio rail on real navigation callbacks", () => {
  it("keeps exactly four primary routes, in the approved order, without binding or submitting", () => {
    const props = sidebarProps(); render(h(SuiteSidebar, props));
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".floating-primary-navigation button")];
    expect(buttons.map(item => item.getAttribute("aria-label"))).toEqual(["总览", "AI 导演", "生成工作台", "结果库"]);
    buttons.forEach(button => {
      const icons = button.querySelectorAll("svg.lucide");
      expect(icons, `${button.getAttribute("aria-label")} must keep its visible navigation icon`).toHaveLength(1);
      const icon = icons[0];
      expect(icon.getAttribute("width")).toBe("21"); expect(icon.getAttribute("height")).toBe("21");
      expect(icon.querySelector("path,rect,circle,line,polyline,polygon")).not.toBeNull();
      expect(icon.hasAttribute("hidden")).toBe(false);
      expect(getComputedStyle(icon).display).not.toBe("none"); expect(getComputedStyle(icon).visibility).not.toBe("hidden");
    });
    buttons.forEach(button => act(() => button.click()));
    expect(props.onNavigate.mock.calls.map(call => call[0])).toEqual(["dashboard", "director", "studio", "results"]);
    expect(props.onSelectTarget).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps icon-only routes opaque when the legacy light theme hides trailing navigation SVGs", () => {
    // JSDOM does not implement @scope. Apply the real legacy rule in its light
    // theme scope, followed by the real floating icon rule in import order.
    const legacy = postcss.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../src/renderer/theme-light.css"), "utf8"));
    const floating = postcss.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../src/renderer/floating-navigation.css"), "utf8"));
    let legacyRule = "", floatingRule = "";
    legacy.walkRules("nav button > svg:last-child", rule => { legacyRule = rule.clone({ selector: `:root[data-theme="light"] ${rule.selector}` }).toString(); });
    floating.walkRules(rule => { if (rule.selector.endsWith(" .floating-navigation .floating-rail-button svg")) floatingRule = rule.toString(); });
    expect(legacyRule).toContain("opacity: 0"); expect(floatingRule).not.toBe("");
    const styles = document.createElement("style"); styles.textContent = `${legacyRule}\n${floatingRule}`; document.head.append(styles);
    try {
      render(h(SuiteSidebar, sidebarProps()));
      for (const theme of ["light", "dark"] as const) {
        document.documentElement.dataset.theme = theme;
        const icons = host.querySelectorAll<SVGElement>(".floating-primary-navigation button > svg.lucide");
        expect(icons).toHaveLength(4);
        icons.forEach(icon => expect(getComputedStyle(icon).opacity, icon.parentElement?.getAttribute("aria-label") ?? "route icon").toBe("1"));
      }
    } finally { styles.remove(); }
  });

  it("preserves every secondary route in the real glass popover and closes after selecting once", async () => {
    const props = sidebarProps(); render(h(SuiteSidebar, props));
    for (const [name, route] of [["虚拟人像", "portraits"], ["空间与项目", "projects"], ["任务队列", "jobs"], ["扩展", "codex"], ["设置", "settings"], ["原网页模式", "platform"]]) {
      await act(async () => label("更多页面与任务").click()); await settle();
      const menu = document.querySelector<HTMLElement>(".floating-navigation-menu")!;
      expect(menu).not.toBeNull(); expect(menu.classList.contains("liqui-glass")).toBe(true); expect(host.contains(menu)).toBe(false);
      const routeButton = [...menu.querySelectorAll<HTMLButtonElement>("button")].find(button => button.querySelector("span")?.textContent === name)!;
      await act(async () => routeButton.click()); await settle();
      expect(props.onNavigate).toHaveBeenLastCalledWith(route); expect(document.querySelector(".floating-navigation-menu")).toBeNull();
    }
    expect(props.onNavigate).toHaveBeenCalledTimes(6); expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps one stable conversation host outside the rail across page and theme changes", () => {
    const props = sidebarProps(); const child = h("div", { id: "suite-director-history" }, "真实会话宿主");
    render(h(SuiteSidebar, props, child)); const carrier = host.querySelector("#suite-director-history")!, context = host.querySelector<HTMLElement>(".floating-context-sidebar")!;
    expect(carrier.closest(".floating-navigation")).toBeNull(); expect(carrier.closest(".floating-context-sidebar")).toBe(context); expect(context.hidden).toBe(false);
    render(h(SuiteSidebar, { ...props, page: "dashboard", theme: "dark" }, child));
    expect(host.querySelector("#suite-director-history")).toBe(carrier); expect(host.querySelector(".floating-context-sidebar")).toBe(context); expect(context.hidden).toBe(true);
    render(h(SuiteSidebar, { ...props, page: "studio" }, child)); expect(host.querySelector("#suite-director-history")).toBe(carrier); expect(context.hidden).toBe(false);
    expect(props.onNavigate).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves target busy protection, real connection labels, tasks, theme and settings actions", () => {
    const props = sidebarProps(); render(h(SuiteSidebar, props));
    const target = host.querySelector<HTMLButtonElement>(".suite-project-target")!;
    expect(target.textContent).toContain("真实项目"); expect(target.textContent).toContain("团队空间 · MCP 已连接");
    act(() => target.click()); expect(props.onSelectTarget).toHaveBeenCalledTimes(1);
    act(() => label("切换夜间模式").click()); expect(props.onToggleTheme).toHaveBeenCalledTimes(1);
    act(() => label("打开连接与 API 设置").click()); expect(props.onNavigate).toHaveBeenCalledExactlyOnceWith("settings");
    expect(host.querySelector(".floating-task-count")?.textContent).toBe("3");
    render(h(SuiteSidebar, { ...props, busy: true, taskCount: 0 }));
    expect(target.disabled).toBe(true); act(() => target.click()); expect(props.onSelectTarget).toHaveBeenCalledTimes(1); expect(host.querySelector(".floating-task-count")).toBeNull(); expect(fetch).not.toHaveBeenCalled();
  });

  it("dismisses the glass menu on Escape and returns focus without disturbing the portal host", async () => {
    const props = sidebarProps(); render(h(SuiteSidebar, props, h("div", { id: "suite-director-history" }, "保留历史")));
    const carrier = host.querySelector("#suite-director-history"), trigger = label("更多页面与任务"); trigger.focus();
    await act(async () => trigger.click()); await settle();
    const menu = document.querySelector<HTMLElement>(".floating-navigation-menu")!;
    await act(async () => menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))); await settle();
    expect(document.querySelector(".floating-navigation-menu")).toBeNull(); expect(document.activeElement).toBe(trigger); expect(host.querySelector("#suite-director-history")).toBe(carrier); expect(props.onNavigate).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });
});

describe("approved Floating Studio home on real project data", () => {
  it("uses the approved centered hierarchy and local landscape without synthetic project facts", () => {
    const props = dashboardProps(); render(h(DashboardPage, props));
    expect(host.querySelector("h1")?.textContent).toBe("/DEASWork PRO"); expect(host.querySelector(".hero-tagline")?.textContent).toBe("心之所影，自在其中。");
    expect(host.querySelector(".floating-home-story h2")?.textContent).toBe("下一部作品，从一句话开始。");
    const scene = host.querySelector<HTMLVideoElement>(".floating-home-scene")!;
    // Authorized feature transition: the exact approved still is retained as
    // poster while the same box can now play a local, muted loop.
    expect(scene.getAttribute("src")).toContain("floating-logo-lake-motion-day.mp4");
    expect(scene.getAttribute("poster")).toContain("floating-logo-lake-flow-day.webp");
    expect(scene.muted).toBe(true); expect(scene.loop).toBe(true);
    expect(scene.getAttribute("aria-label")).toContain("青山绿水");
    expect(scene.getAttribute("aria-label")).toContain("水面映出倒影");
    expect(host.querySelector(".floating-home-scene")?.getAttribute("width")).toBe("2400");
    expect(cards()[0].querySelector("strong")?.textContent).toBe("真实项目 0"); expect(cards()[0].textContent).not.toMatch(/\d+\s*个对话/);
    expect(cards()[0].querySelector(".floating-project-placeholder")?.textContent).toContain("暂无项目封面"); expect(fetch).not.toHaveBeenCalled();
  });

  it("switches day and night lake scenes in place without losing draft, focus or project state", () => {
    const props = dashboardProps(); render(h(DashboardPage, props));
    const input = host.querySelector<HTMLTextAreaElement>("#dashboard-idea")!;
    const projectCard = cards()[0];
    edit(input, "保留我的素材分析与创作想法"); input.focus(); input.setSelectionRange(2, 6);
    expect(host.querySelector(".floating-home-scene")?.getAttribute("poster")).toContain("floating-logo-lake-flow-day.webp");
    for (const theme of ["dark", "light", "dark"] as const) {
      render(h(DashboardPage, { ...props, theme }));
      const scene = host.querySelector<HTMLVideoElement>(".floating-home-scene")!;
      expect(scene.getAttribute("src")).toContain(theme === "dark" ? "floating-logo-lake-motion-night.mp4" : "floating-logo-lake-motion-day.mp4");
      expect(scene.getAttribute("poster")).toContain(theme === "dark" ? "floating-logo-lake-flow.webp" : "floating-logo-lake-flow-day.webp");
      expect(scene.getAttribute("aria-label")).toContain(theme === "dark" ? "暮色山湖" : "青山绿水");
      expect(scene.getAttribute("aria-label")).toContain("水面映出倒影");
      expect(host.querySelector("#dashboard-idea")).toBe(input);
      expect(input.value).toBe("保留我的素材分析与创作想法");
      expect(document.activeElement).toBe(input); expect([input.selectionStart, input.selectionEnd]).toEqual([2, 6]);
      expect(cards()).toHaveLength(8); expect(cards()[0]).toBe(projectCard);
    }
    expect(localStorage.getItem(DASHBOARD_IDEA_DRAFT_KEY)).toBe(input.value);
    expect(props.onNavigate).not.toHaveBeenCalled(); expect(props.onStartIdea).not.toHaveBeenCalled();
    expect(props.onOpenProject).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("hands the actual idea to the parent without sending and preserves it across theme/reentry", () => {
    const props = dashboardProps(); render(h(DashboardPage, props)); const input = host.querySelector<HTMLTextAreaElement>("#dashboard-idea")!;
    edit(input, "分析我准备好的素材，先帮我构思提示词");
    render(h(DashboardPage, { ...props, theme: "dark" })); expect(host.querySelector("#dashboard-idea")).toBe(input); expect(input.value).toBe("分析我准备好的素材，先帮我构思提示词");
    act(() => label("开始导演创作").click()); expect(props.onStartIdea).toHaveBeenCalledExactlyOnceWith(input.value); expect(props.onNavigate).not.toHaveBeenCalled();
    expect(localStorage.getItem(DASHBOARD_IDEA_DRAFT_KEY)).toBe(input.value);
    act(() => root.unmount()); root = createRoot(host); render(h(DashboardPage, props)); expect(host.querySelector<HTMLTextAreaElement>("#dashboard-idea")!.value).toBe(input.value); expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps eight-at-a-time pagination, keyboard focus, existing tile nodes and exact project callbacks", () => {
    const props = dashboardProps(); render(h(DashboardPage, props)); const first = cards()[0];
    expect(cards()).toHaveLength(8); act(() => host.querySelector<HTMLButtonElement>(".dashboard-spaces-more")!.click());
    expect(cards()).toHaveLength(16); expect(cards()[0]).toBe(first); expect(document.activeElement).toBe(cards()[8]);
    act(() => cards()[5].click()); expect(props.onOpenProject).toHaveBeenCalledExactlyOnceWith("local-5");
    act(() => host.querySelector<HTMLButtonElement>(".dashboard-spaces-more")!.click()); expect(cards()).toHaveLength(19); expect(host.querySelector(".dashboard-spaces-more")).toBeNull(); expect(fetch).not.toHaveBeenCalled();
  });

  it("uses only the newest available exact-project result and labels an unavailable cover honestly", () => {
    const props = dashboardProps(); const rows = [
      { id: "old", projectId: "local-0", available: true, mediaKind: "image", previewUrl: "https://media.example/old.png", createdAt: "2026-12-12T00:00:00Z" },
      { id: "new", projectId: "local-0", available: true, mediaKind: "image", previewUrl: "https://media.example/new.png", createdAt: "2026-12-13T00:00:00Z" },
      { id: "unavailable", projectId: "local-0", available: false, mediaKind: "image", previewUrl: "https://media.example/unavailable.png", createdAt: "2026-12-14T00:00:00Z" },
    ] as PlatformResult[];
    render(h(DashboardPage, { ...props, results: rows })); const image = cards()[0].querySelector("img")!; expect(image.getAttribute("src")).toBe("https://media.example/new.png");
    act(() => image.dispatchEvent(new Event("error"))); expect(cards()[0].querySelector("img")?.getAttribute("src")).toContain("suite-landscape.jpg"); expect(cards()[0].textContent).toContain("封面暂不可用");
    expect(rows.map(row => row.id)).toEqual(["old", "new", "unavailable"]); expect(fetch).not.toHaveBeenCalled();
  });

  it("retains a directory action for an empty list and safe navigation when no handoff callback exists", () => {
    const props = dashboardProps(); render(h(DashboardPage, { ...props, projects: [], onStartIdea: undefined }));
    expect(cards()).toHaveLength(0); act(() => host.querySelector<HTMLButtonElement>(".dashboard-cover-empty")!.click()); expect(props.onNavigate).toHaveBeenLastCalledWith("projects");
    edit(host.querySelector<HTMLTextAreaElement>("#dashboard-idea")!, "保留这份想法"); act(() => label("开始导演创作").click()); expect(props.onNavigate).toHaveBeenLastCalledWith("director");
    expect(localStorage.getItem(DASHBOARD_IDEA_DRAFT_KEY)).toBe("保留这份想法"); expect(props.onOpenProject).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps an idea in the current window and warns honestly if local persistence fails", () => {
    const props = dashboardProps(); render(h(DashboardPage, props));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage unavailable"); });
    const input = host.querySelector<HTMLTextAreaElement>("#dashboard-idea")!; edit(input, "不要丢掉这个想法");
    expect(input.value).toBe("不要丢掉这个想法"); expect(host.querySelector(".floating-home-draft-note")?.textContent).toContain("本机草稿存储不可用");
    act(() => label("开始导演创作").click()); expect(props.onStartIdea).toHaveBeenCalledExactlyOnceWith("不要丢掉这个想法"); expect(fetch).not.toHaveBeenCalled();
  });

  it("scopes the new styles, provides accessible fallbacks and does not import preview-only assets", () => {
    const prefix = ':root[data-ui="liquid"][data-shell="suite"][data-design="floating"]';
    for (const file of ["floating-home.css", "floating-navigation.css"]) {
      const source = fs.readFileSync(path.resolve(import.meta.dirname, "../src/renderer", file), "utf8");
      postcss.parse(source).walkRules(rule => { for (const selector of rule.selectors) expect(selector.startsWith(prefix)).toBe(true); });
      expect(source).toContain("prefers-reduced-motion"); expect(source).toContain("prefers-reduced-transparency"); expect(source).toContain(":focus-visible"); expect(source).not.toContain("transition: all");
    }
    const component = fs.readFileSync(path.resolve(import.meta.dirname, "../src/renderer/DashboardPage.tsx"), "utf8");
    expect(component).not.toContain("../../prototypes/"); expect(component).not.toContain("images.unsplash.com");
  });
});
