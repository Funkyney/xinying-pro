// @vitest-environment jsdom

import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import postcss from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudioPage } from "../src/renderer/App";
import type { Project, XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, conversationHost: HTMLDivElement, root: Root;
let project: Project;
let api: XinyingApi;
let opened: ReturnType<typeof vi.fn>;
const bySelector = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const input = (selector: string, value: string) => act(() => {
  const element = bySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
});
const resize = (width: number) => act(() => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
});
async function render(target: HTMLElement | null = conversationHost) {
  await act(async () => root.render(createElement(StudioPage, {
    project, conversationHost: target, platformProjectName: "真实目录项目", projects: [project], portraits: [], platformPortraits: [], jobs: [],
    onConversationOpened: opened, onSelect: vi.fn(), onNavigate: vi.fn(), run: async action => { await action(); }, onOpenPlatform: vi.fn(), onDelete: vi.fn(),
  })));
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", theme: "light" });
  project = { id: "local-project", name: "真实本地项目", description: "", prompt: "原有工作台草稿", modelName: "Seedance 2.5 全能参考",
    platformWorkspaceId: "workspace", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=bound",
    mode: "reference-to-video", aspectRatio: "16:9", duration: 5, resolution: "1080p", audioEnabled: true, networkEnabled: true,
    videoFormat: "mp4", portraitIds: [], materialOrder: [], status: "draft", createdAt: "", updatedAt: "" };
  const conversation = { id: "bound", projectId: "catalog", title: "真实 MCP 会话", updatedAt: "", isCurrent: true, source: "official-mcp", canContinue: true };
  const page = { sessionId: "bound", entries: [], beforeEventId: null, hasMore: false };
  opened = vi.fn().mockResolvedValue(undefined);
  api = {
    references: { list: vi.fn().mockResolvedValue([]), mediaUrl: (file: string) => `https://fixture.invalid/${file}` },
    sharedMedia: { list: vi.fn().mockResolvedValue([]) },
    projects: { update: vi.fn(async (_id, patch) => { project = { ...project, ...patch }; return structuredClone(project); }) },
    platformProjects: { conversations: vi.fn().mockResolvedValue([conversation]), localHistory: vi.fn().mockResolvedValue(page), history: vi.fn().mockResolvedValue(page), open: vi.fn() },
    officialMcp: { boundConversation: vi.fn().mockResolvedValue(conversation) },
    websiteHistory: { conversations: vi.fn().mockResolvedValue({ projectId: "catalog", items: [], complete: true, warning: "" }), page: vi.fn().mockResolvedValue(page) },
    session: { onLoginCompleted: vi.fn(() => () => undefined) },
    jobs: { preview: vi.fn(), submit: vi.fn() },
  } as unknown as XinyingApi;
  window.xinying = api;
  host = document.createElement("div"); conversationHost = document.createElement("div"); conversationHost.id = "suite-director-history";
  document.body.append(conversationHost, host); root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); conversationHost.remove();
  delete document.documentElement.dataset.ui; delete document.documentElement.dataset.shell; delete document.documentElement.dataset.theme;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("the sole live Studio project conversation list shares the Suite sidebar", () => {
  it("portals the actual component once and removes only the obsolete inner track", async () => {
    await render();
    const list = bySelector(".project-conversations");
    expect(conversationHost.contains(list)).toBe(true);
    expect(document.querySelectorAll(".project-conversations")).toHaveLength(1);
    expect(host.querySelector(".project-conversations")).toBeNull();
    expect(bySelector(".studio-with-conversations").getAttribute("data-conversations-portaled")).toBe("true");
    expect(list.textContent).toContain("真实目录项目"); expect(list.textContent).toContain("真实 MCP 会话");
    expect(api.platformProjects.conversations).toHaveBeenCalledOnce(); expect(api.session.onLoginCompleted).toHaveBeenCalledOnce();
    expect(api.platformProjects.open).not.toHaveBeenCalled(); expect(api.jobs.preview).not.toHaveBeenCalled();
  });

  it("preserves the same list/search DOM, local edits and workbench draft across 900px and host changes", async () => {
    await render();
    const list = bySelector(".project-conversations"), carrier = list.parentElement!;
    const search = bySelector<HTMLInputElement>('[aria-label="搜索聊天"]');
    const prompt = bySelector<HTMLTextAreaElement>('[aria-label="导演提示词"]');
    input('[aria-label="搜索聊天"]', "真实"); input('[aria-label="导演提示词"]', "未提交的工作台编辑");
    act(() => search.focus()); resize(900);
    expect(host.contains(carrier)).toBe(true); expect(conversationHost.children).toHaveLength(0);
    expect(bySelector(".project-conversations")).toBe(list); expect(bySelector('[aria-label="搜索聊天"]')).toBe(search);
    expect(document.activeElement).toBe(search); expect(search.value).toBe("真实");
    expect(bySelector('[aria-label="导演提示词"]')).toBe(prompt); expect(prompt.value).toBe("未提交的工作台编辑");
    resize(1440); expect(conversationHost.contains(carrier)).toBe(true);
    expect(bySelector(".project-conversations")).toBe(list); expect(search.value).toBe("真实");
    await render(null); expect(host.contains(carrier)).toBe(true); expect(bySelector(".project-conversations")).toBe(list);
    await render(); expect(conversationHost.contains(carrier)).toBe(true); expect(bySelector(".project-conversations")).toBe(list);
    expect(search.value).toBe("真实"); expect(prompt.value).toBe("未提交的工作台编辑");
    expect(api.platformProjects.conversations).toHaveBeenCalledOnce(); expect(api.session.onLoginCompleted).toHaveBeenCalledOnce();
  });

  it("retains mobile hidden semantics without remounting or losing the search", async () => {
    await render(); input('[aria-label="搜索聊天"]', "真实");
    const list = bySelector(".project-conversations"), search = bySelector<HTMLInputElement>('[aria-label="搜索聊天"]');
    resize(430);
    expect(bySelector(".project-conversations")).toBe(list); expect(host.contains(list)).toBe(true);
    expect(bySelector<HTMLElement>(".project-conversations-drawer-body").hidden).toBe(true);
    const toggle = bySelector<HTMLButtonElement>(".project-conversations-mobile-toggle");
    act(() => toggle.click());
    expect(bySelector<HTMLElement>(".project-conversations-drawer-body").hidden).toBe(false);
    expect(bySelector('[aria-label="搜索聊天"]')).toBe(search); expect(search.value).toBe("真实");
    resize(1440); expect(conversationHost.contains(list)).toBe(true); expect(bySelector('[aria-label="搜索聊天"]')).toBe(search);
  });

  it("keeps the original shared fieldset gate while a genuine conversation selection is pending", async () => {
    let finish!: (value: Project) => void;
    vi.mocked(api.platformProjects.open).mockImplementation(() => new Promise<Project>(resolve => { finish = resolve; }));
    await render(); input('[aria-label="导演提示词"]', "切换前必须保留的提示词");
    // The existing + action uses its original beforeOpen/save/busy callbacks.
    await act(async () => bySelector<HTMLButtonElement>('[aria-label="新建会话"]').click());
    const fieldset = bySelector<HTMLFieldSetElement>("fieldset.studio-conversation-content");
    expect(fieldset.disabled).toBe(true); expect(api.platformProjects.open).toHaveBeenCalledExactlyOnceWith("catalog", undefined, "local-project");
    resize(900); expect(fieldset.disabled).toBe(true);
    await act(async () => finish({ ...project, platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=created" }));
    expect(fieldset.disabled).toBe(false); expect(opened).toHaveBeenCalledOnce();
    expect(bySelector<HTMLTextAreaElement>('[aria-label="导演提示词"]').value).toBe("切换前必须保留的提示词");
    expect(api.jobs.preview).not.toHaveBeenCalled();
  });

  it("preserves desktop one-track and wrapper-aware local/mobile style contracts", () => {
    const css = postcss.parse(fs.readFileSync(path.resolve("src/renderer/suite-workbench.css"), "utf8"));
    const declarations = new Map<string, Record<string, string>>();
    css.walkRules(rule => declarations.set(rule.selector, Object.fromEntries(rule.nodes.flatMap(node => node.type === "decl" ? [[node.prop, node.value]] : []))));
    const track = [...declarations].find(([selector]) => selector.endsWith('.studio-with-conversations[data-conversations-portaled]'))!;
    expect(track[1]).toMatchObject({ "grid-template-columns": "minmax(0,1fr)", gap: "0" });
    expect(css.toString()).toContain(".suite-studio-conversations>.project-conversations");
    expect(css.toString()).toContain(".suite-studio-conversations-fallback .project-conversations");
    css.walkRules(rule => {
      if (!rule.selector.includes(".project-conversations") && !rule.selector.includes(".suite-studio-conversations")) return;
      rule.walkDecls("display", declaration => expect(declaration.value).not.toBe("none"));
    });
    expect(css.toString()).toContain("project-conversations-drawer-body:not([hidden])");
  });
});
