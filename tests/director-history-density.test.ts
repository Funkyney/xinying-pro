// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import postcss from "postcss";
import { AiConversationHistory, type useAiConversationHistory } from "../src/renderer/AiConversationHistory";
import type { AiConversationSummary } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root;
let history: ReturnType<typeof useAiConversationHistory>;
let current: AiConversationSummary;
let select: ReturnType<typeof vi.fn>, manage: ReturnType<typeof vi.fn>;
let originalShowModal: PropertyDescriptor | undefined, originalClose: PropertyDescriptor | undefined;
const render = async (managementDisabled = false) => act(async () => root.render(createElement(AiConversationHistory, {
  history, current, searchRef: createRef<HTMLInputElement>(), disabled: false, managementDisabled,
  onCreate: vi.fn(), onClose: vi.fn(), onSelect: select, onManage: manage,
})));
const button = (label: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
const click = async (label: string) => act(async () => button(label).click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
  originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } });
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", design: "floating", theme: "light" });
  current = { id: "current", title: "正在制作的长标题对话", groupId: "cloud", projectId: "local", createdAt: "", updatedAt: "" };
  history = {
    items: [current], groups: [{ id: "cloud", name: "云雀与多项视频企划", pinned: true, count: 3 }], nextCursor: null,
    query: "", deleted: false, loading: false, error: "", revision: 0, groupId: undefined,
    refresh: vi.fn(), filterGroup: vi.fn(), search: vi.fn(), more: vi.fn(), renamed: vi.fn(), removed: vi.fn(), showDeleted: vi.fn(),
  } as unknown as ReturnType<typeof useAiConversationHistory>;
  window.xinying = { ai: { conversationHistory: vi.fn(async ({ groupId }) => ({ items: groupId === "cloud" ? [current] : [], nextCursor: null })) } } as unknown as XinyingApi;
  select = vi.fn(); manage = vi.fn(async () => undefined);
  host = document.createElement("div"); host.className = "suite-director-history ai-director-page"; document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  for (const [key, descriptor] of [["showModal", originalShowModal], ["close", originalClose]] as const) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, key, descriptor); else Reflect.deleteProperty(HTMLDialogElement.prototype, key);
  }
  for (const key of ["ui", "shell", "design", "theme"]) delete document.documentElement.dataset[key];
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("non-overlapping Director history hierarchy", () => {
  it("keeps header actions in normal flow, search directly after it and create-group outside the folder list", async () => {
    await render();
    const top = host.querySelector(".ai-conversations-top-row")!;
    expect(top.contains(host.querySelector(".ai-history-toolbar"))).toBe(true);
    expect(top.contains(button("新建导演对话"))).toBe(true);
    expect(top.nextElementSibling?.className).toBe("ai-history-search");
    const addGroup = host.querySelector(".ai-new-group")!;
    expect(addGroup.parentElement?.className).toBe("ai-history-group-tools");
    expect(addGroup.closest(".ai-conversation-folder")).toBeNull();
    expect(host.querySelector("button button")).toBeNull();
  });

  it("really removes a collapsed active folder's children without duplicating its chat in a pinned current row", async () => {
    await render();
    expect(host.querySelectorAll(".ai-conversation-open")).toHaveLength(1);
    await click("收起分组：云雀与多项视频企划");
    expect(button("展开分组：云雀与多项视频企划").getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector('[aria-label="云雀与多项视频企划中的对话"]')).toBeNull();
    expect(host.querySelector(".ai-conversation-current")).toBeNull();
    expect(host.querySelectorAll(".ai-conversation-open")).toHaveLength(0);
    await click("展开分组：云雀与多项视频企划");
    expect(host.querySelectorAll(".ai-conversation-open")).toHaveLength(1);
    expect(select).not.toHaveBeenCalled(); expect(manage).not.toHaveBeenCalled();
  });

  it("closes child management on folder collapse and never resurrects an expanded action panel", async () => {
    await render();
    await act(async () => host.querySelector<HTMLElement>('[aria-label="管理对话：正在制作的长标题对话"]')!.click());
    expect(host.querySelectorAll(".ai-conversation-menu[open]")).toHaveLength(1);
    await click("收起分组：云雀与多项视频企划");
    await click("展开分组：云雀与多项视频企划");
    expect(host.querySelectorAll(".ai-conversation-menu[open]")).toHaveLength(0);
    expect(host.querySelectorAll(".ai-conversation-open")).toHaveLength(1);
  });

  it("dismisses management with Escape and outside press without choosing or changing a conversation", async () => {
    await render();
    const trigger = host.querySelector<HTMLElement>('[aria-label="管理分组：云雀与多项视频企划"]')!;
    await act(async () => trigger.click());
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => trigger.dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(true); expect(document.activeElement).toBe(trigger);
    await act(async () => trigger.click());
    await act(async () => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(host.querySelectorAll(".ai-conversation-menu[open]")).toHaveLength(0);
    expect(select).not.toHaveBeenCalled(); expect(manage).not.toHaveBeenCalled();
  });

  it.each(["light", "dark"] as const)("gives %s rows one more-action slot and keeps deletion reachable through the original confirmation", async theme => {
    document.documentElement.dataset.theme = theme;
    await render();
    expect(host.querySelector(".ai-conversation-row > .ai-conversation-action")).toBeNull();
    expect(host.querySelectorAll(".ai-conversation-row > .ai-conversation-menu")).toHaveLength(1);
    const openMenu = async () => act(async () => host.querySelector<HTMLElement>('[aria-label="管理对话：正在制作的长标题对话"]')!.click());
    const dialog = () => document.querySelector<HTMLDialogElement>(".ai-conversation-delete-dialog")!;
    await openMenu();
    expect(button("删除对话：正在制作的长标题对话").closest(".ai-conversation-menu")).not.toBeNull();
    await click("删除对话：正在制作的长标题对话");
    expect(host.querySelectorAll(".ai-conversation-menu[open]")).toHaveLength(0);
    expect(dialog().open).toBe(true); expect(dialog().textContent).toContain("可随时恢复");
    expect(manage).not.toHaveBeenCalled();
    await act(async () => [...dialog().querySelectorAll("button")].find(node => node.textContent === "取消")!.click());
    expect(dialog()).toBeNull(); expect(manage).not.toHaveBeenCalled();
    await openMenu(); await click("删除对话：正在制作的长标题对话");
    await act(async () => [...dialog().querySelectorAll("button")].find(node => node.textContent === "删除对话")!.click());
    expect(manage).toHaveBeenCalledExactlyOnceWith(["current"], true);
    expect(dialog()).toBeNull(); expect(select).not.toHaveBeenCalled();
  });

  it("keeps the original direct delete outside Floating and direct restore in its deleted view", async () => {
    delete document.documentElement.dataset.design;
    await render();
    expect(button("删除对话：正在制作的长标题对话").className).toBe("ai-conversation-action");
    document.documentElement.dataset.design = "floating"; history = { ...history, deleted: true };
    await render();
    expect(host.querySelector(".ai-conversation-menu")).toBeNull();
    expect(button("恢复对话：正在制作的长标题对话").className).toBe("ai-conversation-action");
    await click("恢复对话：正在制作的长标题对话");
    expect(manage).toHaveBeenCalledExactlyOnceWith(["current"], false);
    expect(document.querySelector(".ai-conversation-delete-dialog")).toBeNull();
  });

  it("keeps the menu delete disabled under the existing management lock", async () => {
    await render(true);
    await act(async () => host.querySelector<HTMLElement>('[aria-label="管理对话：正在制作的长标题对话"]')!.click());
    const remove = button("删除对话：正在制作的长标题对话");
    expect(remove.disabled).toBe(true);
    await act(async () => remove.click());
    expect(manage).not.toHaveBeenCalled(); expect(document.querySelector(".ai-conversation-delete-dialog")).toBeNull();
  });

  it("reserves one compact action slot per row or group and places open action content in its own layout row", () => {
    const css = postcss.parse(fs.readFileSync(path.resolve("src/renderer/floating-director.css"), "utf8"));
    const declarations = (suffix: string) => {
      const result: Record<string, string> = {};
      css.walkRules(rule => { if (rule.selector.endsWith(suffix)) rule.walkDecls(decl => { result[decl.prop] = decl.value; }); });
      return result;
    };
    expect(declarations(".suite-director-history .ai-history-toolbar").position).toBe("static");
    expect(declarations(".suite-director-history .ai-new-group").position).toBe("static");
    expect(declarations(".suite-director-history .ai-conversation-row")["grid-template-columns"]).toBe("minmax(0, 1fr) 26px");
    expect(declarations(".suite-director-history .ai-conversation-group")["grid-template-columns"]).toBe("minmax(0, 1fr) 26px");
    expect(declarations(".suite-director-history .ai-conversation-menu > div")["grid-row"]).toBe("2");
    expect(declarations(".suite-director-history .ai-conversation-menu > div")["grid-column"]).toBe("1 / -1");
  });
});
