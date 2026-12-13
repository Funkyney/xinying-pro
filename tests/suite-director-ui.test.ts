// @vitest-environment jsdom

import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import postcss, { type AtRule, type Rule } from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiDirectorPage } from "../src/renderer/AiDirectorPage";
import type { AiApi, AiConversationDetail, AiGenerationSubmission } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import { planFixture } from "./ai-generation-plan-fixture";

let host: HTMLDivElement, historyHost: HTMLDivElement, root: Root;
let records: AiConversationDetail[];
let api: AiApi;
let generationStarted: ReturnType<typeof vi.fn>;
const css = postcss.parse(fs.readFileSync(path.resolve("src/renderer/suite-director.css"), "utf8"));
const all = <T extends Element = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
const find = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const namedButton = (label: string) => all<HTMLButtonElement>("button").find(button => button.textContent === label)!;
const settle = async () => { await act(async () => { await Promise.resolve(); }); };
const resize = (width: number) => act(() => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
});
const edit = (selector: string, value: string) => act(() => {
  const input = find<HTMLTextAreaElement>(selector);
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
async function render(portal: HTMLElement | null = historyHost) {
  await act(async () => root.render(createElement(AiDirectorPage, {
    historyHost: portal, projectName: "真实项目名", onSettings: vi.fn(),
    onPlanApplied: vi.fn(), onGenerationStarted: generationStarted,
  })));
  await settle();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  document.documentElement.dataset.ui = "liquid";
  document.documentElement.dataset.shell = "suite";
  document.documentElement.dataset.theme = "light";
  host = document.createElement("div"); historyHost = document.createElement("div");
  historyHost.id = "suite-director-history";
  document.body.append(historyHost, host); root = createRoot(host);
  records = ["first", "second"].map((id, index) => ({
    conversation: { id, title: `真实导演对话 ${index + 1}`, projectId: null, engineThreadId: null,
      workspace: null, skillName: null, draft: `已有草稿 ${index + 1}`, createdAt: "", updatedAt: "" },
    messages: [{ id: `message-${id}`, conversationId: id, role: "assistant", text: `已有回复 ${index + 1}`, status: "completed", createdAt: "" }],
  }));
  generationStarted = vi.fn();
  api = {
    status: vi.fn().mockResolvedValue({ configured: true, model: "真实配置模型", supportedEfforts: [] }),
    skills: vi.fn().mockResolvedValue([]),
    conversationHistory: vi.fn(async () => ({ items: records.map(record => record.conversation), nextCursor: null })),
    conversation: vi.fn(async id => structuredClone(records.find(record => record.conversation.id === id)!)),
    updateConversation: vi.fn(async (id, patch) => {
      const record = records.find(record => record.conversation.id === id)!;
      record.conversation = { ...record.conversation, ...patch };
      return structuredClone(record.conversation);
    }),
    onEvent: vi.fn(() => () => undefined),
    send: vi.fn(async input => { records.find(record => record.conversation.id === input.conversationId)!.conversation.draft = ""; }),
    createConversation: vi.fn(),
    removeConversations: vi.fn(),
    saveGenerationPlan: vi.fn(),
    submitGenerationPlan: vi.fn().mockResolvedValue({ id: "real-fixture-receipt", conversationId: "first", planId: "plan", planRevision: 1,
      status: "submitted", stage: "finished", jobs: [], target: planFixture().target, count: 3, authorizedAt: "", updatedAt: "2026-12-13" } as unknown as AiGenerationSubmission),
  } as unknown as AiApi;
  window.xinying = { ai: api, references: { mediaUrl: (file: string) => `https://fixture.invalid/${file}` } } as unknown as XinyingApi;
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); historyHost.remove();
  delete document.documentElement.dataset.ui; delete document.documentElement.dataset.shell; delete document.documentElement.dataset.theme;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("suite Director uses the existing data and actions in the approved layout", () => {
  it("places one real history in the app sidebar without a second data hook or local list", async () => {
    await render();
    const history = find<HTMLElement>("#ai-conversation-history");
    expect(historyHost.contains(history)).toBe(true);
    expect(host.querySelector(".ai-conversations")).toBeNull();
    expect(all("#ai-conversation-history")).toHaveLength(1);
    expect(history.textContent).toContain("真实导演对话 1");
    expect(history.textContent).toContain("真实导演对话 2");
    expect(api.conversationHistory).toHaveBeenCalledOnce();
    expect(api.onEvent).toHaveBeenCalledOnce();
    expect(find(".ai-workspace").getAttribute("data-history-portaled")).toBe("true");
    expect(find(".ai-workspace").getAttribute("data-history-collapsed")).toBe("true");
    expect(host.querySelector(".director-resize-history, .ai-drawer-backdrop")).toBeNull();
    document.documentElement.dataset.theme = "dark"; await render();
    expect(find("#ai-conversation-history")).toBe(history);
    expect(api.conversationHistory).toHaveBeenCalledOnce();
    await act(async () => namedButton("真实导演对话 2").click()); await settle();
    expect(find<HTMLTextAreaElement>("#ai-director-prompt").value).toBe("已有草稿 2");
    expect(api.conversation).toHaveBeenLastCalledWith("second");
  });

  it("retains the original local history grid slot without a host", async () => {
    await render(null);
    expect(find(".ai-workspace").querySelector(":scope > .suite-director-history-fallback .ai-conversations")).not.toBeNull();
    expect(find<HTMLElement>(".suite-director-history-fallback").style.display).toBe("contents");
    expect(find<HTMLElement>(".suite-director-local-history").style.display).toBe("contents");
    expect(historyHost.children).toHaveLength(0);
    expect(find(".ai-workspace").hasAttribute("data-history-portaled")).toBe(false);
    expect(find(".director-resize-history")).not.toBeNull();
  });

  it("preserves the saved collapsed preference, hidden/inert semantics and both real expand controls", async () => {
    localStorage.setItem("xinying:ai-history-collapsed", "true");
    await render();
    const history = find<HTMLElement>("#ai-conversation-history");
    expect(history.hidden).toBe(true); expect(history.hasAttribute("inert")).toBe(true);
    const input = find<HTMLTextAreaElement>("#ai-director-prompt");
    await act(async () => namedButton("展开导演对话").click());
    expect(history.hidden).toBe(false); expect(history.hasAttribute("inert")).toBe(false);
    expect(localStorage.getItem("xinying:ai-history-collapsed")).toBe("false");
    expect(document.activeElement).toBe(history.querySelector("input[type=search]"));
    act(() => find<HTMLButtonElement>('[aria-label="对话历史"]').click());
    expect(history.hidden).toBe(true);
    expect(localStorage.getItem("xinying:ai-history-collapsed")).toBe("true");
    expect(find("#ai-director-prompt")).toBe(input);
  });

  it.each([900, 800, 768, 430])("keeps both existing drawer dismissal actions available at %ipx", async width => {
    resize(width); await render();
    act(() => find<HTMLButtonElement>('[aria-label="对话历史"]').click());
    const history = find<HTMLElement>("#ai-conversation-history");
    const close = history.querySelector<HTMLButtonElement>('[aria-label="关闭对话历史"]')!;
    expect(close).not.toBeNull(); expect(close.disabled).toBe(false);
    act(() => { close.focus(); close.click(); });
    expect(history.hidden).toBe(true);
    expect(document.activeElement).toBe(find('[aria-label="对话历史"]'));
    act(() => find<HTMLButtonElement>('[aria-label="对话历史"]').click());
    act(() => find<HTMLElement>(".ai-drawer-backdrop").click());
    expect(history.hidden).toBe(true);
    expect(document.activeElement).toBe(find('[aria-label="对话历史"]'));
    expect(find<HTMLTextAreaElement>("#ai-director-prompt").value).toBe("已有草稿 1");
    expect(api.send).not.toHaveBeenCalled(); expect(api.createConversation).not.toHaveBeenCalled();
  });

  it("returns sidebar keyboard focus to its existing trigger without touching a composer edit", async () => {
    await render();
    edit("#ai-director-prompt", "关闭历史时不要改动这份草稿");
    const input = find<HTMLTextAreaElement>("#ai-director-prompt");
    const close = find<HTMLButtonElement>('[aria-label="关闭对话历史"]');
    act(() => { close.focus(); close.click(); });
    expect(find<HTMLElement>("#ai-conversation-history").hidden).toBe(true);
    expect(document.activeElement).toBe(find('[aria-label="对话历史"]'));
    expect(document.activeElement?.closest("[hidden],[inert]")).toBeNull();
    expect(input.value).toBe("关闭历史时不要改动这份草稿");
    expect(localStorage.getItem("xinying:ai-history-collapsed")).toBe("true");
    expect(api.send).not.toHaveBeenCalled();
  });

  it.each(["light", "dark"] as const)("defines the Director theme tokens on the actual portaled carrier in %s", async theme => {
    document.documentElement.dataset.theme = theme; await render();
    const history = find("#ai-conversation-history");
    const carrier = history.parentElement!;
    expect(carrier.matches(".suite-director-history.ai-director-page")).toBe(true);
    expect(host.contains(carrier)).toBe(false);
    const applied = new Map<string, string>();
    // The carrier itself matches the token scopes after leaving the page; CSS
    // custom properties therefore inherit to History normally in the browser.
    css.walkRules(rule => {
      if (rule.parent?.type !== "root" || !carrier.matches(rule.selector)) return;
      rule.walkDecls(declaration => { if (declaration.prop.startsWith("--director-")) applied.set(declaration.prop, declaration.value); });
    });
    expect(applied.get("--director-canvas")).toBe(theme === "light"
      ? "var(--suite-canvas, rgba(250, 252, 255, .95))" : "var(--suite-canvas, rgba(17, 26, 42, .95))");
    expect(applied.get("--director-panel")).toContain("var(--suite-glass,");
    expect(applied.get("--director-line")).toContain("var(--suite-line,");
  });

  it("uses the original small-window drawer and retains the active chat draft while crossing the portal boundary", async () => {
    await render();
    const input = find<HTMLTextAreaElement>("#ai-director-prompt");
    edit("#ai-director-prompt", "切换窗口大小不丢失的草稿");
    resize(900);
    expect(host.querySelector(".ai-workspace > .suite-director-history-fallback .ai-conversations")).not.toBeNull();
    expect(historyHost.children).toHaveLength(0);
    expect(all("#ai-conversation-history")).toHaveLength(1);
    expect(find<HTMLElement>("#ai-conversation-history").hidden).toBe(true);
    act(() => find<HTMLButtonElement>('[aria-label="对话历史"]').click());
    expect(find<HTMLElement>("#ai-conversation-history").hidden).toBe(false);
    expect(host.querySelector(".ai-drawer-backdrop")).not.toBeNull();
    expect(find("#ai-director-prompt")).toBe(input); expect(input.value).toBe("切换窗口大小不丢失的草稿");
    resize(1440);
    expect(historyHost.querySelector("#ai-conversation-history")).not.toBeNull();
    expect(find("#ai-director-prompt")).toBe(input); expect(input.value).toBe("切换窗口大小不丢失的草稿");
    expect(api.conversation).toHaveBeenCalledOnce(); expect(api.createConversation).not.toHaveBeenCalled();
  });

  it("keeps the exact History subtree and an unsubmitted rename while moving its carrier", async () => {
    await render();
    const history = find("#ai-conversation-history");
    const carrier = history.parentElement!;
    act(() => find<HTMLElement>('[aria-label="管理对话：真实导演对话 1"]').click());
    act(() => namedButton("重命名").click());
    const rename = find<HTMLInputElement>("#ai-history-conversation-name");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(rename, "尚未保存的会话新名称");
      rename.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(api.updateConversation).not.toHaveBeenCalled();
    resize(900);
    expect(find("#ai-conversation-history")).toBe(history);
    expect(history.parentElement).toBe(carrier);
    expect(host.contains(carrier)).toBe(true);
    expect(find("#ai-history-conversation-name")).toBe(rename);
    expect(rename.value).toBe("尚未保存的会话新名称");
    expect(document.activeElement).toBe(find('[aria-label="对话历史"]'));
    expect(localStorage.getItem("xinying:ai-history-collapsed")).toBeNull();
    act(() => find<HTMLButtonElement>('[aria-label="对话历史"]').click());
    act(() => rename.focus());
    resize(1440);
    expect(historyHost.contains(carrier)).toBe(true);
    expect(find("#ai-history-conversation-name")).toBe(rename);
    expect(rename.value).toBe("尚未保存的会话新名称");
    expect(document.activeElement).toBe(rename);
    await render(null);
    expect(host.contains(carrier)).toBe(true);
    expect(find("#ai-history-conversation-name")).toBe(rename);
    await render();
    expect(historyHost.contains(carrier)).toBe(true);
    expect(find("#ai-history-conversation-name")).toBe(rename);
    expect(rename.value).toBe("尚未保存的会话新名称");
    expect(api.conversationHistory).toHaveBeenCalledOnce(); expect(api.onEvent).toHaveBeenCalledOnce();
    await act(async () => namedButton("保存名称").click());
    expect(api.updateConversation).toHaveBeenCalledExactlyOnceWith("first", { title: "尚未保存的会话新名称" });
    expect(find(".ai-conversation-title-trigger").textContent).toBe("尚未保存的会话新名称");
  });

  it("preserves the existing submit path and user-owned model/access controls", async () => {
    await render();
    expect(find<HTMLSelectElement>('[aria-label="生图模型"]').value).toContain("Nanobanana 2.1");
    expect(find<HTMLSelectElement>('[aria-label="视频模型"]').value).toBe("Seedance 2.5 全能参考");
    expect(find('[role="switch"][aria-label="完全访问"]')).not.toBeNull();
    edit("#ai-director-prompt", "继续分析真实资料");
    await act(async () => find<HTMLFormElement>(".ai-composer").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(api.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ conversationId: "first", text: "继续分析真实资料", attachmentIds: [] }));
    expect(api.createConversation).not.toHaveBeenCalled();
  });

  it("retains the real plan actions and an unsaved plan editor across inspector tabs", async () => {
    const plan = { ...planFixture(), conversationId: "first" };
    plan.manifest = { ...plan.manifest, materials: [], prompt: "真实生成方案" };
    plan.materialLabels = [];
    records[0].generationPlan = plan;
    await render();
    const prompt = find<HTMLTextAreaElement>('[aria-label="生成方案提示词"]');
    expect(namedButton("保存方案")).toBeDefined(); expect(namedButton("填入工作台")).toBeDefined();
    expect(namedButton("确认生成").disabled).toBe(false);
    await act(async () => namedButton("确认生成").click());
    expect(api.submitGenerationPlan).toHaveBeenCalledExactlyOnceWith("first", 1, true);
    expect(generationStarted).toHaveBeenCalledOnce();
    edit('[aria-label="生成方案提示词"]', "右侧未保存的编辑");
    const tab = (name: string) => all<HTMLButtonElement>('[role="tab"]').find(button => button.textContent === name)!;
    act(() => tab("本地文件").click());
    expect(find<HTMLElement>("#director-panel-plan").hidden).toBe(true);
    expect(find<HTMLElement>("#director-panel-plan").hasAttribute("inert")).toBe(true);
    act(() => tab("生成方案").click());
    expect(find('[aria-label="生成方案提示词"]')).toBe(prompt); expect(prompt.value).toBe("右侧未保存的编辑");
  });

  it("shows the existing honest empty plan rather than a fabricated cover or generation task", async () => {
    await render();
    const planTab = all<HTMLButtonElement>('[role="tab"]').find(button => button.textContent === "生成方案")!;
    act(() => planTab.click());
    expect(find("#ai-plan-sidebar").textContent).toContain("和导演讨论创意后");
    expect(find("#ai-plan-sidebar").querySelector("img, .plan-cover, .ai-plan-actions")).toBeNull();
    expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });

  it("confines the new presentation to suite, supplies chat/inspector columns and respects reduced effects", () => {
    css.walkRules(rule => expect(rule.selector.startsWith(':root[data-ui="liquid"][data-shell="suite"]')).toBe(true));
    const source = css.toString();
    expect(source).toContain("--director-history-track: 0px");
    expect(source).toContain("var(--director-dock-width, 30%)");
    expect(source).toContain("grid-template-columns: minmax(320px, 1fr) var(--director-dock-track)");
    expect(source).toContain("border-radius: 19px");
    expect(source).toContain("backdrop-filter: blur(24px)");
    expect(source).toContain("prefers-reduced-transparency");
    expect(source).toContain("prefers-reduced-motion");
    expect(source).toContain(".suite-director-history-fallback .ai-conversations");
    css.walkRules(rule => expect(rule.selector).not.toMatch(/\[hidden\]|\[inert\]/));
  });

  it("overrides the desktop inspector blur with the same selector specificity for reduced transparency or more contrast", () => {
    const selector = ':root[data-ui="liquid"][data-shell="suite"] .ai-director-page .ai-workspace.ai-workspace-docked > .ai-director-dock';
    const relevant: { media: string; rule: Rule }[] = [];
    css.walkRules(rule => {
      if (rule.selector === selector) relevant.push({ media: (rule.parent as AtRule).params ?? "", rule });
    });
    const regular = relevant.find(item => item.media === "(min-width: 901px)")!;
    const reduced = relevant.find(item => item.media.includes("prefers-reduced-transparency") && item.media.includes("prefers-contrast"))!;
    expect(regular).toBeDefined(); expect(reduced).toBeDefined();
    const values = (rule: Rule) => Object.fromEntries(rule.nodes.flatMap(node => node.type === "decl" ? [[node.prop, node.value]] : []));
    expect(values(regular.rule)["backdrop-filter"]).toBe("blur(24px) saturate(135%)");
    expect(values(reduced.rule)).toMatchObject({ background: "var(--director-canvas)", "backdrop-filter": "none", "-webkit-backdrop-filter": "none" });
    expect(reduced.rule.source!.start!.offset).toBeGreaterThan(regular.rule.source!.start!.offset!);
  });

  it("places the fallback drawer above its working outside-close layer and overrides legacy hidden close buttons", () => {
    const media = [...css.nodes].find(node => node.type === "atrule" && node.name === "media" && node.params === "(max-width: 1190px)") as AtRule;
    const values = new Map<string, Record<string, string>>();
    media.walkRules(rule => { values.set(rule.selector, Object.fromEntries(rule.nodes.flatMap(node => node.type === "decl" ? [[node.prop, node.value]] : []))); });
    const backdrop = [...values].find(([selector]) => selector.endsWith(" > .ai-drawer-backdrop"))!;
    const drawer = [...values].find(([selector]) => selector.endsWith(" .suite-director-history-fallback .ai-conversations"))!;
    const close = [...values].find(([selector]) => selector.endsWith(" .suite-director-history-fallback .ai-conversations-close"))!;
    expect(backdrop[1]).toMatchObject({ display: "block", position: "absolute", "z-index": "11" });
    expect(drawer[1]["z-index"]).toBe("12");
    expect(close[1].display).toBe("inline-flex");
    // These added selectors contain no functional pseudo-classes; their root
    // attributes plus descendant classes outrank mobile's later bare classes.
    expect(close[0].match(/\.[\w-]+|\[[^\]]+\]|:root/g)!.length).toBeGreaterThan(1);
    expect(backdrop[0].match(/\.[\w-]+|\[[^\]]+\]|:root/g)!.length).toBeGreaterThan(1);
  });
});
