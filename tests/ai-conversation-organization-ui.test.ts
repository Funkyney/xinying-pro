// @vitest-environment jsdom
import { act, createElement, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiConversationHistory, useAiConversationHistory } from "../src/renderer/AiConversationHistory";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import type { AiApi } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/ipc";

let host: HTMLDivElement, root: Root, db: XinyingDatabase, store: AiStore, api: AiApi, chatId: string;
function Harness() {
  const history = useAiConversationHistory(), ref = useRef<HTMLInputElement>(null);
  useEffect(() => { void history.refresh(); }, []);
  return createElement(AiConversationHistory, { history, searchRef: ref, disabled: false, onCreate: vi.fn(), onSelect: vi.fn(), onManage: async () => undefined });
}
const click = async (text: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(x => x.textContent === text)!.click());
const edit = (selector: string, value: string) => {
  const element = host.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!;
  Object.getOwnPropertyDescriptor(element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  db = new XinyingDatabase(":memory:"); store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x });
  chatId = store.create().conversation.id; store.update(chatId, { title: "正在创作的歌曲", draft: "不动草稿" });
  api = { conversationHistory: vi.fn(async value => store.history(value)), updateConversation: vi.fn(async (id, value) => store.update(id, value)), organizeConversation: vi.fn(async (id, value) => store.organizeConversation(id, value)), changeConversationGroup: vi.fn(async value => store.changeConversationGroup(value)) } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); db.close(); vi.unstubAllGlobals(); });
const menu = async (label = "管理对话：正在创作的歌曲") => act(async () => host.querySelector<HTMLElement>(`summary[aria-label='${label}']`)!.click());
describe("director sidebar organization controls", () => {
  it("renames an older grouped conversation from its menu while preserving its draft and organization", async () => {
    store.changeConversationGroup({ action: "create", name: "歌曲企划" });
    const group = store.conversationGroups()[0];
    store.organizeConversation(chatId, { groupId: group.id, pinned: true, status: "working", color: "purple" });
    for (let i = 0; i < 52; i++) store.organizeConversation(store.create().conversation.id, { pinned: true });
    expect(store.history().items.some(item => item.id === chatId)).toBe(false);
    await act(async () => root.render(createElement(Harness)));
    await act(async () => host.querySelector<HTMLButtonElement>("[aria-label='展开分组：歌曲企划']")!.click());
    await menu(); await click("重命名");
    const name = host.querySelector<HTMLInputElement>("#ai-history-conversation-name")!;
    expect(document.activeElement).toBe(name); expect(name.value).toBe("正在创作的歌曲");
    act(() => edit("#ai-history-conversation-name", "  JIN 单人演唱  ")); await click("保存名称");
    expect(api.updateConversation).toHaveBeenCalledExactlyOnceWith(chatId, { title: "JIN 单人演唱" });
    expect(store.get(chatId).conversation.draft).toBe("不动草稿");
    expect(store.history({ groupId: group.id }).items[0]).toMatchObject({ title: "JIN 单人演唱", groupId: group.id, pinned: true, status: "working", color: "purple" });
    expect(host.querySelector("#ai-history-conversation-rename")).toBeNull();
    expect(host.querySelector("[aria-label='歌曲企划中的对话'] .ai-conversation-open")?.textContent).toBe("JIN 单人演唱");
    expect(store.conversationGroups()[0].count).toBe(1);
  });
  it("keeps a failed sidebar rename editable and cancels without a write", async () => {
    await act(async () => root.render(createElement(Harness))); await menu(); await click("重命名");
    act(() => edit("#ai-history-conversation-name", "暂存的新名称"));
    vi.mocked(api.updateConversation).mockRejectedValueOnce(Error("名称保存失败")); await click("保存名称");
    expect(host.querySelector("[role='alert']")?.textContent).toBe("名称保存失败");
    expect(host.querySelector<HTMLInputElement>("#ai-history-conversation-name")!.value).toBe("暂存的新名称");
    expect(store.get(chatId).conversation.title).toBe("正在创作的歌曲");
    await click("保存名称"); expect(store.get(chatId).conversation.title).toBe("暂存的新名称");
    await menu("管理对话：暂存的新名称"); await click("重命名");
    act(() => edit("#ai-history-conversation-name", "不要保存"));
    act(() => host.querySelector("#ai-history-conversation-name")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(host.querySelector("#ai-history-conversation-rename")).toBeNull(); expect(api.updateConversation).toHaveBeenCalledTimes(2);
    expect(store.get(chatId).conversation.title).toBe("暂存的新名称");
  });
  it("creates, quickly renames and pins a group; moves chats through an accessible select and keeps exact drafts", async () => {
    await act(async () => root.render(createElement(Harness))); await click("新建分组");
    act(() => edit("[aria-label='分组名称']", "音乐企划")); await click("保存分组");
    const group = store.conversationGroups()[0]; expect(group.name).toBe("音乐企划");
    await menu(); act(() => edit("[aria-label='移动对话到分组：正在创作的歌曲']", group.id)); await act(async () => { await Promise.resolve(); });
    expect(store.history().items[0].groupId).toBe(group.id); expect(store.get(chatId).conversation.draft).toBe("不动草稿");
    await menu("管理分组：音乐企划"); await click("重命名分组");
    act(() => edit("[aria-label='分组名称']", "JIN演唱")); await click("保存分组");
    await menu("管理分组：JIN演唱"); await click("置顶分组");
    expect(store.conversationGroups()[0]).toMatchObject({ name: "JIN演唱", pinned: true, count: 1 });
    await menu(); await click("置顶对话"); expect(store.history().items[0].pinned).toBe(true);
    await menu(); act(() => edit("[aria-label='状态标记：正在创作的歌曲']", "done")); await act(async () => { await Promise.resolve(); });
    act(() => edit("[aria-label='颜色标记：正在创作的歌曲']", "purple")); await act(async () => { await Promise.resolve(); });
    expect(store.history().items[0]).toMatchObject({ status: "done", color: "purple" }); expect(host.querySelector("[aria-label='用户标记：已完成']")).not.toBeNull();
  });
  it("moves an internal dragged conversation, rejects external drag IDs, and filters through native history pagination", async () => {
    store.changeConversationGroup({ action: "create", name: "新片" }); const group = store.conversationGroups()[0];
    await act(async () => root.render(createElement(Harness)));
    const data = new Map<string, string>(), transfer = { setData: (key: string, value: string) => data.set(key, value), getData: (key: string) => data.get(key) ?? "", effectAllowed: "", dropEffect: "" };
    const fire = (node: Element, type: string) => { const event = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(event, "dataTransfer", { value: transfer }); node.dispatchEvent(event); };
    const target = () => host.querySelector(".ai-conversation-group")!;
    await act(async () => { data.set("application/x-xinying-ai-conversation", chatId); fire(target(), "drop"); });
    expect(api.organizeConversation).not.toHaveBeenCalled();
    await act(async () => fire(host.querySelector(".ai-conversation-open")!, "dragstart"));
    await act(async () => { fire(target(), "dragover"); fire(target(), "drop"); });
    expect(api.organizeConversation).toHaveBeenCalledExactlyOnceWith(chatId, { groupId: group.id });
    expect(api.conversationHistory).toHaveBeenCalledWith({ query: "", groupId: group.id });
    expect(host.querySelector(`[aria-label='新片中的对话'] .ai-conversation-open`)).not.toBeNull();
    await act(async () => target().querySelector<HTMLButtonElement>("button")!.click());
    expect(host.querySelector(`[aria-label='新片中的对话']`)).toBeNull();
    await act(async () => target().querySelector<HTMLButtonElement>("button")!.click());
    expect(host.querySelectorAll(".ai-conversation-open")).toHaveLength(1);
    await menu("管理分组：新片"); await click("移除分组（保留对话）");
    expect(store.get(chatId).conversation.draft).toBe("不动草稿"); expect(store.history({ groupId: null }).items).toHaveLength(1);
  });
  it("places scoped search immediately below the title and searches group names independently of conversation titles", async () => {
    store.changeConversationGroup({ action: "create", name: "音乐企划" });
    store.changeConversationGroup({ action: "create", name: "广告企划" });
    await act(async () => root.render(createElement(Harness)));
    expect(host.querySelector(".ai-conversations-top-row")?.nextElementSibling?.className).toBe("ai-history-search");
    expect(host.querySelector(".ai-history-toolbar")?.parentElement?.className).toBe("ai-conversations-top-row");
    await act(async () => edit("[aria-label='搜索范围']", "groups"));
    await act(async () => edit("[aria-label='按名称搜索 AI 分组']", "音乐"));
    expect(host.querySelector("[aria-label='分组：音乐企划']")).not.toBeNull();
    expect(host.querySelector("[aria-label='分组：广告企划']")).toBeNull();
    expect(api.conversationHistory).not.toHaveBeenCalledWith(expect.objectContaining({ query: "音乐" }));
    await act(async () => edit("[aria-label='搜索范围']", "conversations"));
    expect(api.conversationHistory).toHaveBeenLastCalledWith({ query: "音乐" });
    expect(host.textContent).toContain("没有匹配的对话标题");
    expect(store.get(chatId).conversation.draft).toBe("不动草稿");
  });
  it("lazily pages older groups with independent cursors instead of treating the recent global page as complete", async () => {
    store.changeConversationGroup({ action: "create", name: "旧企划" });
    const group = store.conversationGroups()[0];
    for (let i = 0; i < 62; i++) {
      const row = store.create().conversation; store.update(row.id, { title: `旧对话 ${i}`, draft: `保留 ${i}` });
      store.organizeConversation(row.id, { groupId: group.id });
    }
    for (let i = 0; i < 52; i++) store.create();
    await act(async () => root.render(createElement(Harness)));
    expect(api.conversationHistory).not.toHaveBeenCalledWith({ query: "", groupId: group.id });
    await act(async () => host.querySelector<HTMLButtonElement>("[aria-label='展开分组：旧企划']")!.click());
    const children = () => host.querySelector("[aria-label='旧企划中的对话']")!;
    expect(children().querySelectorAll(".ai-conversation-open")).toHaveLength(50);
    await act(async () => children().querySelector<HTMLButtonElement>(".ai-history-more")!.click());
    expect(children().querySelectorAll(".ai-conversation-open")).toHaveLength(62);
    expect(api.conversationHistory).toHaveBeenCalledWith(expect.objectContaining({ groupId: group.id, cursor: expect.objectContaining({ groupId: group.id }) }));
    expect(host.querySelectorAll("[aria-label='未分组中的对话'] .ai-conversation-open")).toHaveLength(50);
    expect(store.history({ groupId: group.id }).items).toHaveLength(50);
  });
  it("discards an in-flight folder page after a group is removed and keeps its chats in ungrouped", async () => {
    store.changeConversationGroup({ action: "create", name: "稍后移除" });
    const group = store.conversationGroups()[0]; store.organizeConversation(chatId, { groupId: group.id });
    let release!: (page: ReturnType<AiStore["history"]>) => void;
    const old = store.history({ groupId: group.id });
    api.conversationHistory = vi.fn(async input => input?.groupId === group.id ? new Promise(resolve => { release = resolve; }) : store.history(input));
    await act(async () => root.render(createElement(Harness)));
    await act(async () => host.querySelector<HTMLButtonElement>("[aria-label='展开分组：稍后移除']")!.click());
    await menu("管理分组：稍后移除"); await click("移除分组（保留对话）");
    await act(async () => release(old));
    expect(host.querySelector("[aria-label='分组：稍后移除']")).toBeNull();
    expect(host.querySelectorAll(".ai-conversation-open")).toHaveLength(1);
    expect(host.querySelector("[aria-label='未分组中的对话'] .ai-conversation-open")?.textContent).toBe("正在创作的歌曲");
    expect(store.get(chatId).conversation.draft).toBe("不动草稿");
  });
  it("shows a retry for a failed folder read rather than falsely reporting an empty folder", async () => {
    store.changeConversationGroup({ action: "create", name: "重试分组" });
    const group = store.conversationGroups()[0]; store.organizeConversation(chatId, { groupId: group.id });
    let fail = true;
    api.conversationHistory = vi.fn(async input => { if (input?.groupId === group.id && fail) throw Error("本机列表暂不可读"); return store.history(input); });
    await act(async () => root.render(createElement(Harness)));
    await act(async () => host.querySelector<HTMLButtonElement>("[aria-label='展开分组：重试分组']")!.click());
    const children = () => host.querySelector("[aria-label='重试分组中的对话']")!;
    expect(children().textContent).toContain("本机列表暂不可读"); expect(children().textContent).not.toContain("暂无对话");
    fail = false; await click("重试读取分组");
    expect(children().querySelectorAll(".ai-conversation-open")).toHaveLength(1);
    expect(children().textContent).not.toContain("本机列表暂不可读");
  });
});
