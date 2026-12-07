// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardPage, type DashboardPageProps } from "../src/renderer/DashboardPage";
import type { PlatformResult, Project, XinyingApi } from "../src/shared/contracts";

const project = (index: number) => ({ id: `local-${index}`, platformProjectId: `official-${index}`, name: `创作 ${index}`,
  mode: "reference-to-video", aspectRatio: "16:9", duration: 8, resolution: "1080p" }) as Project;
const projects = (count: number) => Array.from({ length: count }, (_, index) => project(index));
const result = (id: string, patch: Partial<PlatformResult> = {}) => ({ id, projectId: "local-0", mediaKind: "image", previewUrl: `https://media.example/${id}.png`,
  available: true, createdAt: "2026-12-05T00:00:00Z", ...patch }) as PlatformResult;
let host: HTMLDivElement, root: Root, props: DashboardPageProps;
const cards = () => [...host.querySelectorAll<HTMLButtonElement>(".dashboard-cover-card[data-project-id]")];
const more = () => host.querySelector<HTMLButtonElement>(".dashboard-spaces-more");
function render(patch: Partial<DashboardPageProps> = {}) {
  props = { ...props, ...patch };
  act(() => root.render(createElement(DashboardPage, props)));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  props = { projects: projects(19), results: [], theme: "light", onNavigate: vi.fn(), onOpenProject: vi.fn() };
  window.xinying = { references: { mediaUrl: vi.fn(path => `xinying-media://local/${path}`) } } as unknown as XinyingApi;
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("simplified dashboard and progressive recent projects", () => {
  it("keeps the welcome artwork free of extra cards, toggles, and action buttons", () => {
    render();
    expect(host.querySelector(".featured-project-glass, .featured-progress, .featured-continue")).toBeNull();
    expect(host.textContent).not.toContain("继续创作");
    expect(host.querySelectorAll(".dashboard-feature button")).toHaveLength(0);
    expect(host.querySelectorAll(".hero-visual img")).toHaveLength(1);
    expect(host.querySelector(".dashboard-section-heading p")?.textContent).toBe("最近在 Pro 打开的项目");
  });

  it("uses the supplied light-trail logo image with the approved centered hierarchy and exact product copy", () => {
    render();
    const welcome = host.querySelector(".dashboard-feature")!;
    expect([...welcome.querySelector(".hero-artboard")!.children].map(node => node.className)).toEqual(["hero-brand", "hero-visual", "hero-copy"]);
    expect(welcome.getAttribute("aria-labelledby")).toBe("dashboard-welcome-title");
    expect(welcome.getAttribute("aria-describedby")).toBe("dashboard-welcome-description");
    expect(welcome.querySelector(".hero-brand-logo")?.getAttribute("src")).toContain("xinying-logo.svg");
    expect(welcome.querySelector(".hero-brand-logo")?.getAttribute("alt")).toBe("心影Pro 金色标志");
    expect(welcome.querySelector("h1")?.textContent).toBe("/DEASWork PRO");
    expect(welcome.querySelector(".hero-tagline")?.textContent).toBe("心之所影，自在其中。");
    expect(welcome.querySelector(".hero-copy h2")?.textContent).toBe("基于心影MCP集成打造的一站式生成平台。");
    expect(welcome.querySelector("#dashboard-welcome-description")?.textContent).toBe("下一部作品，从一句话开始。带上你的图片、音频、视频与想法，和 AI 导演一起，把灵感推进到成片。");
    expect(welcome.querySelectorAll("#dashboard-welcome-description > span")).toHaveLength(2);
    expect([...welcome.querySelectorAll(".hero-visual img")].map(node => node.getAttribute("src"))).toEqual([
      expect.stringContaining("dashboard-logo-reference.png"),
    ]);
    expect(welcome.querySelector(".hero-visual img")?.getAttribute("width")).toBe("2816");
    expect(welcome.querySelector(".hero-visual img")?.getAttribute("height")).toBe("1584");
    expect(welcome.querySelectorAll("h1")).toHaveLength(1);
    expect(welcome.textContent).not.toContain("CREATIVE OPERATIONS");
  });

  it("appends 8 at a time, keeps existing tiles, and ends without duplicating or binding anything", () => {
    render(); const first = cards()[0];
    expect(cards().map(card => card.dataset.projectId)).toEqual(projects(8).map(item => item.id));
    expect(host.querySelector('[role="status"]')?.textContent).toBe("已显示 8 / 19");
    act(() => more()!.click());
    expect(cards()).toHaveLength(16); expect(cards()[0]).toBe(first);
    expect(document.activeElement).toBe(cards()[8]);
    act(() => more()!.click());
    expect(cards().map(card => card.dataset.projectId)).toEqual(projects(19).map(item => item.id));
    expect(document.activeElement).toBe(cards()[16]); expect(more()).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toBe("已显示 19 / 19");
    expect(props.onNavigate).not.toHaveBeenCalled(); expect(props.onOpenProject).not.toHaveBeenCalled();
    expect(window.xinying.references.mediaUrl).not.toHaveBeenCalled();
  });

  it.each([0, 1, 8, 9, 16, 17, 32])("handles %i recent projects, including exact boundaries", count => {
    render({ projects: projects(count) });
    expect(cards()).toHaveLength(Math.min(8, count));
    for (let shown = 8; shown < count; shown += 8) {
      expect(more()).not.toBeNull(); act(() => more()!.click());
      expect(cards()).toHaveLength(Math.min(shown + 8, count));
    }
    expect(more()).toBeNull();
    expect(new Set(cards().map(card => card.dataset.projectId)).size).toBe(count);
  });

  it("preserves expanded pages on an ordinary snapshot refresh without exposing new pages eagerly", () => {
    render(); act(() => more()!.click());
    render({ projects: projects(25) }); expect(cards()).toHaveLength(16);
    render({ projects: projects(10) }); expect(cards()).toHaveLength(10); expect(more()).toBeNull();
    render({ projects: projects(25) }); expect(cards()).toHaveLength(16);
    expect(props.onOpenProject).not.toHaveBeenCalled();
  });

  it("does not move focus away from a mouse-clicked More button while it remains", () => {
    render(); const trigger = more()!; trigger.focus();
    act(() => trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(cards()).toHaveLength(16); expect(document.activeElement).toBe(trigger);
  });

  it("opens only the exact clicked local draft; all-projects is still the existing directory route", () => {
    render(); act(() => cards()[3].click());
    expect(props.onOpenProject).toHaveBeenCalledExactlyOnceWith("local-3");
    expect(props.onNavigate).not.toHaveBeenCalled();
    act(() => host.querySelector<HTMLButtonElement>(".dashboard-section-heading button")!.click());
    expect(props.onNavigate).toHaveBeenCalledExactlyOnceWith("projects");
  });

  it("guides an empty local list to the directory instead of creating a project", () => {
    render({ projects: [] });
    act(() => host.querySelector<HTMLButtonElement>(".dashboard-cover-empty")!.click());
    expect(props.onNavigate).toHaveBeenCalledExactlyOnceWith("projects");
    expect(props.onOpenProject).not.toHaveBeenCalled(); expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it("uses the newest available cover in the exact local project, without mutating results", () => {
    const rows = [result("old", { createdAt: "2026-12-04T23:00:00Z" }), result("new"),
      result("unavailable", { available: false, createdAt: "2026-12-06T00:00:00Z" }),
      result("other-project", { projectId: "local-1", createdAt: "2026-12-07T00:00:00Z" })];
    render({ results: rows });
    expect(cards()[0].querySelector("img")?.getAttribute("src")).toBe("https://media.example/new.png");
    expect(cards()[1].querySelector("img")?.getAttribute("src")).toBe("https://media.example/other-project.png");
    expect(rows.map(row => row.id)).toEqual(["old", "new", "unavailable", "other-project"]);
    act(() => cards()[0].querySelector("img")!.dispatchEvent(new Event("error")));
    expect(cards()[0].querySelector("img")?.getAttribute("src")).toContain("dashboard-director.webp");
  });

  it("keeps the supplied light-trail logo artwork and approved copy identical across app themes", () => {
    render();
    const image = host.querySelector(".hero-visual img");
    expect(host.querySelector("h1")?.textContent).toBe("/DEASWork PRO");
    expect(host.querySelector(".hero-copy h2")?.textContent).toBe("基于心影MCP集成打造的一站式生成平台。");
    render({ theme: "dark" }); expect(host.querySelector(".hero-ceo-toggle")).toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe("/DEASWork PRO");
    expect(host.querySelector(".hero-visual img")).toBe(image);
    render({ theme: "light" }); expect(host.querySelector(".hero-visual img")).toBe(image);
    expect(host.querySelector(".hero-ceo-toggle")).toBeNull();
  });
});
