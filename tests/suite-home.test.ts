// @vitest-environment jsdom

import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import postcss, { type Container } from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardPage, type DashboardPageProps } from "../src/renderer/DashboardPage";
import type { PlatformResult, Project, XinyingApi } from "../src/shared/contracts";

const repository = path.resolve(import.meta.dirname, "..");
const readCss = (name: string) => fs.readFileSync(path.join(repository, "src/renderer", name), "utf8");
const suiteCss = readCss("suite-home.css");
const makeProject = (index: number) => ({ id: `project-${index}`, name: `真实项目 ${index}`, mode: "reference-to-video", aspectRatio: "16:9", duration: 12, resolution: "1080p", createdAt: "2026-12-10T08:00:00Z", updatedAt: "2026-12-13T06:32:00Z" }) as Project;
const makeProjects = (count: number) => Array.from({ length: count }, (_, index) => makeProject(index));
const makeResult = (id: string, patch: Partial<PlatformResult> = {}) => ({ id, projectId: "project-0", mediaKind: "image", previewUrl: `https://media.example/${id}.png`, available: true, createdAt: "2026-12-13T00:00:00Z", ...patch }) as PlatformResult;
let host: HTMLDivElement, root: Root, props: DashboardPageProps;
let previousShell: string | undefined, previousUi: string | undefined, previousTheme: string | undefined;
const cards = () => [...host.querySelectorAll<HTMLButtonElement>(".dashboard-cover-card[data-project-id]")];
const more = () => host.querySelector<HTMLButtonElement>(".dashboard-spaces-more");
function render(patch: Partial<DashboardPageProps> = {}) {
  props = { ...props, ...patch };
  act(() => root.render(createElement(DashboardPage, props)));
}
function restoreAttribute(key: "shell" | "ui" | "theme", value: string | undefined) {
  if (value === undefined) delete document.documentElement.dataset[key];
  else document.documentElement.dataset[key] = value;
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  previousShell = document.documentElement.dataset.shell;
  previousUi = document.documentElement.dataset.ui;
  previousTheme = document.documentElement.dataset.theme;
  Object.assign(document.documentElement.dataset, { shell: "suite", ui: "liquid", theme: "light" });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  props = { projects: makeProjects(19), results: [], theme: "light", onNavigate: vi.fn(), onOpenProject: vi.fn() };
  window.xinying = { references: { mediaUrl: vi.fn(value => `xinying-media://local/${value}`) } } as unknown as XinyingApi;
});
afterEach(() => {
  act(() => root.unmount()); host.remove();
  for (const style of document.querySelectorAll("style[data-suite-home-test]")) style.remove();
  restoreAttribute("shell", previousShell); restoreAttribute("ui", previousUi); restoreAttribute("theme", previousTheme);
  vi.unstubAllGlobals();
});

describe("approved suite homepage with real project data", () => {
  it("preserves brand copy and local assets in the retained suite fallback", () => {
    render();
    expect(host.querySelector(".suite-home-page")).not.toBeNull();
    expect(host.querySelector(".hero-visual img")?.getAttribute("src")).toContain("dashboard-logo-reference.png");
    expect(host.querySelector(".suite-home-brand img")?.getAttribute("src")).toContain("xinying-logo.svg");
    expect(host.querySelector("h1")?.textContent).toBe("/DEASWork PRO");
    expect(host.querySelector(".hero-tagline")?.textContent).toBe("心之所影，自在其中。");
    expect(host.querySelector(".hero-copy h2")?.textContent).toBe("基于心影MCP集成打造的一站式生成平台。");
    expect(host.querySelector("#dashboard-welcome-description")?.textContent).toBe("下一部作品，从一句话开始。带上你的图片、音频、视频与想法，和 AI 导演一起，把灵感推进到成片。");
    expect(host.querySelector(".dashboard-feature")?.getAttribute("aria-labelledby")).toBe("dashboard-welcome-title");
  });

  it("routes both hero actions through the existing real navigation callback", () => {
    render();
    const actions = host.querySelectorAll<HTMLButtonElement>(".suite-home-actions button");
    expect([...actions].map(button => button.textContent)).toEqual(["开始创作", "探索工作台"]);
    act(() => actions[0].click()); act(() => actions[1].click());
    expect(props.onNavigate).toHaveBeenNthCalledWith(1, "director");
    expect(props.onNavigate).toHaveBeenNthCalledWith(2, "studio");
    expect(props.onOpenProject).not.toHaveBeenCalled();
  });

  it("places the real project name, parameters and update time below its thumbnail", () => {
    render();
    const first = cards()[0], cover = first.querySelector(".suite-home-cover")!, copy = first.querySelector(".dashboard-cover-copy")!;
    expect(first.children[0]).toBe(cover); expect(first.children[1]).toBe(copy);
    expect(copy.querySelector("strong")?.textContent).toBe("真实项目 0");
    expect(copy.querySelector("small")?.textContent).toBe("多模态参考 · 16:9 · 12s");
    expect(copy.querySelector("time")?.getAttribute("datetime")).toBe("2026-12-13T06:32:00Z");
    expect(first.querySelector(".dashboard-cover-shade")).toBeNull();
    act(() => cards()[3].click()); expect(props.onOpenProject).toHaveBeenCalledExactlyOnceWith("project-3");
  });

  it("never fabricates timestamps or project conversation counts", () => {
    render({ projects: [{ ...makeProject(0), updatedAt: "invalid", createdAt: "" }] });
    expect(cards()[0].querySelector("time")).toBeNull();
    expect(cards()[0].textContent).toContain("更新时间未提供");
    expect(cards()[0].textContent).not.toMatch(/\d+\s*个对话/);
  });

  it("appends eight real projects without recreating existing nodes and focuses keyboard additions", () => {
    render(); const first = cards()[0];
    expect(cards()).toHaveLength(8);
    act(() => more()!.click());
    expect(cards()).toHaveLength(16); expect(cards()[0]).toBe(first); expect(document.activeElement).toBe(cards()[8]);
    act(() => more()!.click());
    expect(cards().map(card => card.dataset.projectId)).toEqual(makeProjects(19).map(project => project.id));
    expect(document.activeElement).toBe(cards()[16]); expect(more()).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toBe("已显示 19 / 19");
    expect(props.onNavigate).not.toHaveBeenCalled(); expect(props.onOpenProject).not.toHaveBeenCalled();
  });

  it("does not steal focus for a pointer pagination click and retains expanded pages on refresh", () => {
    render(); const trigger = more()!; trigger.focus();
    act(() => trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(document.activeElement).toBe(trigger); expect(cards()).toHaveLength(16);
    render({ projects: makeProjects(25) }); expect(cards()).toHaveLength(16);
  });

  it("keeps exact-project newest-available media selection and the existing local fallback", () => {
    const results = [makeResult("older", { createdAt: "2026-12-12T00:00:00Z" }), makeResult("newest"), makeResult("unavailable", { available: false, createdAt: "2026-12-14T00:00:00Z" }), makeResult("other", { projectId: "project-1" })];
    render({ results });
    expect(cards()[0].querySelector("img")?.getAttribute("src")).toBe("https://media.example/newest.png");
    expect(cards()[1].querySelector("img")?.getAttribute("src")).toBe("https://media.example/other.png");
    act(() => cards()[0].querySelector("img")!.dispatchEvent(new Event("error")));
    expect(cards()[0].querySelector("img")?.getAttribute("src")).toContain("dashboard-director.webp");
    expect(results.map(result => result.id)).toEqual(["older", "newest", "unavailable", "other"]);
  });

  it("keeps local video playback URLs instead of substituting stock media", () => {
    render({ results: [makeResult("video", { mediaKind: "video", previewUrl: null, outputPath: "real-result.mp4" })] });
    expect(cards()[0].querySelector("video")?.getAttribute("src")).toBe("xinying-media://local/real-result.mp4");
    expect(window.xinying.references.mediaUrl).toHaveBeenCalledWith("real-result.mp4");
  });

  it("keeps empty-list and all-projects actions on the existing directory route", () => {
    render({ projects: [] });
    expect(cards()).toHaveLength(0); expect(host.querySelector('[role="status"]')).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>(".dashboard-cover-empty")!.click());
    act(() => host.querySelector<HTMLButtonElement>(".dashboard-section-heading button")!.click());
    expect(props.onNavigate).toHaveBeenNthCalledWith(1, "projects");
    expect(props.onNavigate).toHaveBeenNthCalledWith(2, "projects");
    expect(props.onOpenProject).not.toHaveBeenCalled();
  });

  it("keeps the same original hero in both themes and preserves the non-suite fallback", () => {
    render(); const image = host.querySelector(".hero-visual img");
    render({ theme: "dark" }); expect(host.querySelector(".hero-visual img")).toBe(image);
    delete document.documentElement.dataset.shell; render();
    expect(host.querySelector(".suite-home-actions")).toBeNull();
    expect(host.querySelector(".hero-visual img")?.getAttribute("src")).toContain("dashboard-logo-reference.png");
    expect(host.querySelector(".hero-brand-logo")?.getAttribute("src")).toContain("xinying-logo.svg");
  });
});

function atViewport(source: string, width: number, height: number) {
  const output: string[] = [];
  const visit = (container: Container) => container.each(node => {
    if (node.type === "rule") output.push(node.toString());
    else if (node.type === "atrule" && node.name === "media") {
      if (/prefers-|hover:|pointer:|print/.test(node.params)) return;
      for (const [dimension, size] of [["width", width], ["height", height]] as const) {
        const min = new RegExp(`min-${dimension}\\s*:\\s*(\\d+)px`).exec(node.params);
        const max = new RegExp(`max-${dimension}\\s*:\\s*(\\d+)px`).exec(node.params);
        if (min && size < Number(min[1]) || max && size > Number(max[1])) return;
      }
      visit(node);
    }
  });
  visit(postcss.parse(source)); return output.join("\n");
}
function installStyles(width = 1440, height = 960) {
  const style = document.createElement("style"); style.dataset.suiteHomeTest = "";
  style.textContent = ["ios27-shell.css", "liquid-foundation.css", "suite-home.css"].map(file => atViewport(readCss(file), width, height)).join("\n");
  document.head.append(style);
  return (selector: string) => getComputedStyle(host.querySelector(selector)!);
}

describe("suite homepage layer above the real legacy dashboard CSS", () => {
  it.each(["light", "dark"] as const)("keeps original blue hero pixels and thumbnail captions below images in %s", theme => {
    document.documentElement.dataset.theme = theme;
    render({ theme }); const style = installStyles();
    expect(style(".hero-visual img").filter).toBe("none");
    expect(style(".hero-visual img").mixBlendMode).toBe("normal");
    expect(style(".hero-visual img").position).toBe("static");
    expect(style(".hero-visual img").maskImage).toBe("none");
    expect(style(".hero-artboard").height).toBe("auto");
    expect(style(".dashboard-cover-card").height).toBe("auto");
    expect(style(".dashboard-cover-copy").position).toBe("static");
    expect(style(".dashboard-cover-grid").gridTemplateColumns).toContain("repeat(4");
  });

  it("uses the compact-height hero and two-column narrow-window fallback", () => {
    render(); let style = installStyles(1440, 800);
    expect(style(".hero-visual").height).toBe("11.875rem");
    for (const sheet of document.querySelectorAll("style[data-suite-home-test]")) sheet.remove();
    style = installStyles(800, 900);
    expect(style(".dashboard-cover-grid").gridTemplateColumns).toContain("repeat(2");
    expect(style(".dashboard-feature").minHeight).toBe("0");
  });

  it("scopes every rule, uses scalable text, and supplies reduced-motion feedback", () => {
    postcss.parse(suiteCss).walkRules(rule => {
      for (const selector of rule.selectors) expect(selector.trim().startsWith(':root[data-ui="liquid"][data-shell="suite"]')).toBe(true);
    });
    expect(suiteCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(suiteCss).toContain("transition: none");
    expect(suiteCss).not.toContain("!important");
    expect(suiteCss).not.toMatch(/font-size:\s*\d+px/);
    expect(suiteCss).not.toContain("url(");
  });

  it("preserves the archived RGBA asset but no longer imports prototype media into the product", () => {
    const asset = fs.readFileSync(path.join(repository, "prototypes/graphite-studio-20261213/assets/home-logo-transparent.png"));
    expect(asset.subarray(1, 4).toString()).toBe("PNG");
    expect(asset[25]).toBe(6); // PNG colour type 6 is RGB with an alpha channel.
    expect(asset.readUInt32BE(16)).toBe(1766); expect(asset.readUInt32BE(20)).toBe(1427);
    const component = fs.readFileSync(path.join(repository, "src/renderer/DashboardPage.tsx"), "utf8");
    expect(component).not.toContain('from "../../prototypes/');
    expect(component).toContain('from "./assets/suite-landscape.jpg"');
    expect(component).toContain('from "./assets/xinying-logo.svg"');
    expect(component).not.toContain("images.unsplash.com");
  });
});
