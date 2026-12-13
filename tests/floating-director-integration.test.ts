// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import postcss from "postcss";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AiDirectorPage } from "../src/renderer/AiDirectorPage";
import type { AiApi, AiConversationDetail, AiEvent } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, historyHost: HTMLDivElement, root: Root;
let record: AiConversationDetail, api: AiApi, notify: (event: AiEvent) => void;
const consumed = vi.fn();
const settle = async () => act(async () => { await Promise.resolve(); });
const input = () => document.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!;
const render = async (request?: { token: string; text: string }) => {
  await act(async () => root.render(createElement(AiDirectorPage, { historyHost, onSettings: vi.fn(), composeRequest: request, onComposeConsumed: consumed })));
  await settle();
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); consumed.mockClear(); localStorage.clear();
  document.documentElement.dataset.ui = "liquid"; document.documentElement.dataset.shell = "suite"; document.documentElement.dataset.design = "floating";
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  host = document.createElement("div"); historyHost = document.createElement("div"); document.body.append(historyHost, host); root = createRoot(host);
  record = { conversation: { id: "existing", title: "已有真实会话", projectId: null, engineThreadId: null, workspace: null, skillName: null, draft: "尚未发送的草稿", createdAt: "", updatedAt: "" }, messages: [] };
  api = {
    status: vi.fn().mockResolvedValue({ configured: true, model: "configured", supportedEfforts: [] }), skills: vi.fn().mockResolvedValue([]),
    conversationHistory: vi.fn(async () => ({ items: [record.conversation], nextCursor: null })),
    conversation: vi.fn(async () => structuredClone(record)),
    updateConversation: vi.fn(async (_id, patch) => { record.conversation = { ...record.conversation, ...patch }; return structuredClone(record.conversation); }),
    onEvent: vi.fn(listener => { notify = listener; return () => undefined; }),
    createConversation: vi.fn(), send: vi.fn(), submitGenerationPlan: vi.fn(),
  } as unknown as AiApi;
  window.xinying = { ai: api, references: { mediaUrl: (file: string) => `https://fixture.invalid/${file}` } } as unknown as XinyingApi;
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); historyHost.remove();
  delete document.documentElement.dataset.ui; delete document.documentElement.dataset.shell; delete document.documentElement.dataset.design;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("adopts home text once through the existing draft path without overwriting or submitting", async () => {
  await render({ token: "home-idea-1", text: "把这些素材剪成一支短片" });
  expect(input().value).toBe("尚未发送的草稿\n\n把这些素材剪成一支短片");
  expect(consumed).toHaveBeenCalledExactlyOnceWith("home-idea-1");
  await render({ token: "home-idea-1", text: "把这些素材剪成一支短片" });
  expect(input().value).toBe("尚未发送的草稿\n\n把这些素材剪成一支短片");
  expect(consumed).toHaveBeenCalledOnce();
  expect(api.createConversation).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 330)); });
  expect(api.updateConversation).toHaveBeenCalledExactlyOnceWith("existing", { draft: "尚未发送的草稿\n\n把这些素材剪成一支短片" });
});

it("keeps the handoff pending while the existing conversation is replying", async () => {
  record.messages = [{ id: "reply", conversationId: "existing", role: "assistant", status: "streaming", text: "处理中", createdAt: "" }];
  await render({ token: "waiting-idea", text: "等空闲后追加" });
  expect(input().value).toBe("尚未发送的草稿"); expect(consumed).not.toHaveBeenCalled();
  await act(async () => notify({ type: "message", message: { ...record.messages[0], status: "completed" } })); await settle();
  expect(input().value).toBe("尚未发送的草稿\n\n等空闲后追加"); expect(consumed).toHaveBeenCalledExactlyOnceWith("waiting-idea");
  expect(api.send).not.toHaveBeenCalled(); expect(api.createConversation).not.toHaveBeenCalled();
});

it("does not create a conversation merely to consume home input", async () => {
  vi.mocked(api.conversationHistory).mockResolvedValue({ items: [], nextCursor: null });
  await render({ token: "unbound-idea", text: "请保留这个想法" });
  expect(input().disabled).toBe(true); expect(consumed).not.toHaveBeenCalled(); expect(api.createConversation).not.toHaveBeenCalled();
  expect(api.send).not.toHaveBeenCalled(); expect(api.updateConversation).not.toHaveBeenCalled();
});

it("uses one real glass inspector and stable pane editing DOM", async () => {
  await render();
  expect(document.querySelectorAll("#ai-conversation-history")).toHaveLength(1);
  expect(historyHost.querySelector(".floating-history-title")?.textContent).toBe("导演对话");
  expect(host.querySelectorAll(".floating-inspector-glass")).toHaveLength(1);
  expect(host.querySelectorAll(".director-resizable-workspace")).toHaveLength(1);
  const original = input();
  document.documentElement.dataset.theme = "dark"; await render();
  expect(input()).toBe(original); expect(host.querySelectorAll(".floating-inspector-glass")).toHaveLength(1);
  delete document.documentElement.dataset.theme;
});

it("moves floating header shortcuts into its real existing menu without duplicating or removing controls", async () => {
  await render();
  const shortcuts = host.querySelector(".floating-director-shortcuts")!;
  for (const label of ["快速新建导演对话", "切换创作备忘", "切换本地文件工作区", "切换对话素材"]) {
    const matches = host.querySelectorAll<HTMLButtonElement>(`[aria-label="${label}"]`);
    expect(matches).toHaveLength(1); expect(shortcuts.contains(matches[0])).toBe(true); expect(matches[0].disabled).toBe(false);
  }
  const menu = host.querySelector<HTMLDetailsElement>(".ai-director-more")!;
  expect(menu.open).toBe(false); expect(menu.querySelector(".ai-chat-model")?.textContent).toBe("configured");
  expect(shortcuts.contains(host.querySelector('[aria-label="对话历史"]'))).toBe(false);
  const title = host.querySelector(".ai-conversation-title-trigger"), original = input();
  menu.open = true;
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
  expect(host.querySelector('[aria-label="切换本地文件工作区"]')?.getAttribute("aria-expanded")).toBe("true");
  expect(host.querySelector("#ai-file-sidebar")).not.toBeNull();
  expect(host.querySelector(".ai-conversation-title-trigger")).toBe(title); expect(input()).toBe(original);
  expect(api.send).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
});

it("keeps the target picker and Skill selector single and reachable in existing menus", async () => {
  const target = vi.fn();
  await act(async () => root.render(createElement(AiDirectorPage, { historyHost, onSettings: vi.fn(), onSelectTarget: target })));
  await settle();
  const menu = host.querySelector<HTMLDetailsElement>(".ai-director-more")!;
  const picker = host.querySelector<HTMLElement>('[aria-label="AI 导演生成目标"]')!;
  expect(host.querySelectorAll('[aria-label="AI 导演生成目标"]')).toHaveLength(1); expect(menu.contains(picker)).toBe(true);
  expect(picker.querySelector<HTMLButtonElement>("button")?.disabled).toBe(false);
  menu.open = true; await act(async () => picker.querySelector<HTMLButtonElement>("button")!.click());
  expect(target).toHaveBeenCalledOnce();
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(menu.querySelector("summary"));
  const parameters = host.querySelector<HTMLDetailsElement>(".ai-composer-reasoning")!;
  const skill = host.querySelector<HTMLSelectElement>('[aria-label="本次对话 Skill"]')!;
  expect(host.querySelectorAll('[aria-label="本次对话 Skill"]')).toHaveLength(1); expect(parameters.contains(skill)).toBe(true);
  expect(skill.disabled).toBe(false);
  const original = input(); parameters.open = true;
  await render();
  expect(input()).toBe(original); expect(host.querySelector('[aria-label="本次对话 Skill"]')).toBe(skill);
  expect(api.send).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
});

it("leaves native dialog Escape to the browser without closing or refocusing the parent menu", async () => {
  await render();
  const menu = host.querySelector<HTMLDetailsElement>(".ai-director-more")!;
  menu.open = true;
  const dialog = document.createElement("dialog"), field = document.createElement("input");
  dialog.open = true; dialog.append(field); document.body.append(dialog); field.focus();
  try {
    for (let index = 0; index < 2; index++) {
      const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => field.dispatchEvent(escape));
      expect(escape.defaultPrevented).toBe(false);
      expect(menu.open).toBe(true); expect(document.activeElement).toBe(field);
    }
  } finally { dialog.remove(); }
  const summary = menu.querySelector<HTMLElement>("summary")!;
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  act(() => summary.dispatchEvent(escape));
  expect(escape.defaultPrevented).toBe(true); expect(menu.open).toBe(false); expect(document.activeElement).toBe(summary);
  expect(api.send).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
});

it("respects an Escape already consumed by a child control", async () => {
  await render();
  const menu = host.querySelector<HTMLDetailsElement>(".ai-director-more")!;
  menu.open = true;
  const control = menu.querySelector<HTMLButtonElement>("button")!;
  control.addEventListener("keydown", event => event.preventDefault(), { once: true });
  act(() => control.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  expect(menu.open).toBe(true);
});

it("scopes the new material and density rules and preserves keyboard/reduced-effects support", () => {
  const css = postcss.parse(fs.readFileSync(path.resolve("src/renderer/floating-director.css"), "utf8"));
  css.walkRules(rule => expect(rule.selector.startsWith(':root[data-ui="liquid"][data-shell="suite"][data-design="floating"]')).toBe(true));
  expect(css.toString()).toContain("font-size: 14px"); expect(css.toString()).toContain("border-radius: 26px");
  expect(css.toString()).toContain("prefers-reduced-transparency"); expect(css.toString()).toContain("prefers-reduced-motion");
  expect(css.toString()).toContain(":focus-visible");
  css.walkRules(rule => expect(rule.selector).not.toMatch(/\[hidden\]|\[inert\]/));
});
