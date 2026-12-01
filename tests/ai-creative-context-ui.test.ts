// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiCreativeContextPanel } from "../src/renderer/AiCreativeContextPanel";
import { emptyAiCreativeContent, type AiCreativeContext } from "../src/shared/ai-creative-context";
import type { AiApi, AiEvent } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement, root: Root, state: AiCreativeContext, api: AiApi, listeners: Set<(event: AiEvent) => void>;
const content = { ...emptyAiCreativeContent(), characters: "用户确认蓝衣", materials: "@图片1 角色；@图片2 产品" };
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)!;
const field = (label: string) => [...host.querySelectorAll<HTMLLabelElement>("label")].find(item => item.textContent?.startsWith(label))!.querySelector<HTMLTextAreaElement>("textarea")!;
const edit = (label: string, value: string) => {
  const node = field(label); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(node, value); node.dispatchEvent(new Event("input", { bubbles: true }));
};
const notify = (value: AiCreativeContext) => act(() => { for (const listener of listeners) listener({ type: "creative-context", conversationId: value.conversationId, context: structuredClone(value) }); });
const render = async (busy = false, id = "first") => { await act(async () => root.render(createElement(AiCreativeContextPanel, { key: id, conversationId: id, busy, onClose: vi.fn() }))); await settle(); };
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; localStorage.clear(); listeners = new Set();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  state = { conversationId: "first", revision: 1, enabled: true, confirmed: { content, updatedAt: "2026-11-28T00:00:00Z" }, proposal: null, updatedAt: "2026-11-28T00:00:00Z" };
  api = {
    creativeContext: vi.fn(async id => structuredClone({ ...state, conversationId: id })),
    changeCreativeContext: vi.fn(async (id, input) => {
      if (input.expectedRevision !== state.revision) throw Error("创作备忘已变化");
      state = { ...state, conversationId: id, revision: state.revision + 1, ...(input.action === "confirm" ? { confirmed: { content: input.content, updatedAt: "2026-11-28T01:00:00Z" }, proposal: null, enabled: input.enabled } : input.action === "configure" ? { enabled: input.enabled } : { proposal: null }) };
      for (const listener of listeners) listener({ type: "creative-context", conversationId: id, context: structuredClone(state) });
      return structuredClone(state);
    }),
    onEvent: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  } as AiApi;
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
describe("creative brief editor, explicit confirmation and draft protection", () => {
  it("shows confirmed data without any model, file, generation or automatic save call", async () => {
    await render(); expect(field("角色设定").value).toBe("用户确认蓝衣"); expect(host.textContent).toContain("保存本身不调用 API");
    expect(button("保存为已确认备忘").disabled).toBe(true); expect(api.changeCreativeContext).not.toHaveBeenCalled();
  });
  it("keeps AI suggestions separate until the human loads, edits and explicitly saves", async () => {
    state.proposal = { content: { ...content, characters: "AI建议红衣" }, updatedAt: "2026-11-28T00:30:00Z" };
    await render(); expect(field("角色设定").value).toBe("用户确认蓝衣"); expect(host.querySelector<HTMLDetailsElement>("details")!.open).toBe(false);
    await act(async () => button("载入建议后编辑").click()); expect(field("角色设定").value).toBe("AI建议红衣"); expect(api.changeCreativeContext).not.toHaveBeenCalled();
    await act(async () => edit("角色设定", "人工修正绿衣")); await act(async () => button("保存为已确认备忘").click());
    expect(api.changeCreativeContext).toHaveBeenCalledWith("first", { action: "confirm", expectedRevision: 1, enabled: true, content: { ...content, characters: "人工修正绿衣" } });
    expect(state.proposal).toBeNull(); expect(host.textContent).toContain("已保存");
    expect(localStorage.getItem("xinying:creative-context-draft:first")).toBeNull();
  });
  it("preserves an unsaved draft against a newer event and requires explicit conflict reconciliation", async () => {
    await render(); await act(async () => edit("角色设定", "尚未保存"));
    state = { ...state, revision: 2, confirmed: { ...state.confirmed!, content: { ...content, characters: "其他窗口已保存" } } }; notify(state);
    expect(field("角色设定").value).toBe("尚未保存"); expect(button("保存为已确认备忘").disabled).toBe(true); expect(host.textContent).toContain("本机修改已保留");
    await act(async () => button("已核对，保留我的修改").click()); expect(button("保存为已确认备忘").disabled).toBe(false);
    await act(async () => button("保存为已确认备忘").click()); expect(state.confirmed!.content.characters).toBe("尚未保存");
    expect(vi.mocked(api.changeCreativeContext).mock.calls[0][1].expectedRevision).toBe(2);
  });
  it("restores unsaved per-conversation drafts on remount without copying them to another conversation", async () => {
    await render(); await act(async () => edit("镜头连续性", "接上镜向左出画"));
    await render(false, "second"); expect(field("镜头连续性").value).toBe("");
    await render(false, "first"); expect(field("镜头连续性").value).toBe("接上镜向左出画"); expect(api.changeCreativeContext).not.toHaveBeenCalled();
  });
  it("ignores a late initial read, stale events and another conversation's notes", async () => {
    let resolve!: (value: AiCreativeContext) => void; vi.mocked(api.creativeContext).mockReturnValueOnce(new Promise(yes => { resolve = yes; }));
    await render(); notify({ ...state, revision: 3, confirmed: { ...state.confirmed!, content: { ...content, characters: "新版本" } } });
    await act(async () => resolve(structuredClone(state))); notify({ ...state, revision: 99, conversationId: "other" });
    expect(field("角色设定").value).toBe("新版本"); expect(host.textContent).toContain("版本 3");
  });
  it("disables use without losing the local draft, and blocks mutation while a reply is busy", async () => {
    await render(); await act(async () => edit("创作决策", "本机草稿"));
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(api.changeCreativeContext).toHaveBeenCalledWith("first", { action: "configure", expectedRevision: 1, enabled: false }); expect(field("创作决策").value).toBe("本机草稿");
    await render(true); expect(button("保存为已确认备忘").disabled).toBe(true); expect(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.disabled).toBe(true);
  });
  it("keeps text and surfaces a save error, without automatic retries", async () => {
    await render(); await act(async () => edit("角色设定", "不能丢的修改"));
    vi.mocked(api.changeCreativeContext).mockRejectedValueOnce(Error("创作备忘已变化")); await act(async () => button("保存为已确认备忘").click());
    expect(field("角色设定").value).toBe("不能丢的修改"); expect(host.querySelector('[role="alert"]')!.textContent).toContain("已变化"); expect(api.changeCreativeContext).toHaveBeenCalledOnce();
  });
  it("does not claim a disabled brief will be used after a local save", async () => {
    state.enabled = false; await render(); await act(async () => edit("角色设定", "只保存在本机"));
    await act(async () => button("保存为已确认备忘").click());
    expect(state.enabled).toBe(false); expect(host.textContent).toContain("已保存到本机；创作备忘仍停用");
  });
  it("does not apply a late response after switching to another conversation", async () => {
    await render(); await act(async () => edit("角色设定", "第一对话草稿"));
    let resolve!: (value: AiCreativeContext) => void; vi.mocked(api.changeCreativeContext).mockReturnValueOnce(new Promise(yes => { resolve = yes; }));
    act(() => button("保存为已确认备忘").click()); await render(false, "second");
    await act(async () => resolve({ ...state, revision: 2 })); expect(field("角色设定").value).toBe("用户确认蓝衣");
    expect(localStorage.getItem("xinying:creative-context-draft:first")).toContain("第一对话草稿");
  });
});
