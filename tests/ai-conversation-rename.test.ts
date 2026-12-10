// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiConversationRename } from "../src/renderer/AiConversationRename";

describe("local AI conversation title editor", () => {
  let host: HTMLDivElement, root: Root;
  const save = vi.fn<(title: string) => Promise<void>>(), close = vi.fn();
  const input = () => host.querySelector<HTMLInputElement>("input")!;
  const set = (value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = async () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); save.mockReset().mockResolvedValue(undefined); close.mockReset();
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    act(() => root.render(createElement(AiConversationRename, { title: "原有创作", onSave: save, onClose: close })));
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  it("selects the current title and saves a trimmed local title without browser prompts", async () => {
    const prompt = vi.spyOn(window, "prompt").mockImplementation(() => { throw Error("Electron prompt is unsupported"); });
    expect(document.activeElement).toBe(input()); expect(input().selectionStart).toBe(0); expect(input().selectionEnd).toBe("原有创作".length);
    expect(input().maxLength).toBe(120); set("  新的宣传片  "); await submit();
    expect(save).toHaveBeenCalledExactlyOnceWith("新的宣传片"); expect(close).toHaveBeenCalledOnce(); expect(prompt).not.toHaveBeenCalled();
  });
  it("keeps the sidebar editor's label, help and error IDs independent of the header editor", async () => {
    act(() => root.render(createElement("div", null,
      createElement(AiConversationRename, { title: "当前对话", onSave: save, onClose: close }),
      createElement(AiConversationRename, { title: "另一条对话", idPrefix: "ai-history-conversation", label: "重命名对话：另一条对话", onSave: save, onClose: close }))));
    const ids = [...host.querySelectorAll("[id]")].map(element => element.id);
    expect(new Set(ids).size).toBe(ids.length);
    const sidebar = host.querySelector<HTMLInputElement>("#ai-history-conversation-name")!;
    expect(host.querySelector<HTMLLabelElement>(`label[for='${sidebar.id}']`)?.control).toBe(sidebar);
    expect(sidebar.getAttribute("aria-describedby")).toBe("ai-history-conversation-name-note");
    expect(host.querySelector("#ai-history-conversation-rename")?.getAttribute("aria-label")).toBe("重命名对话：另一条对话");
  });
  it("cancels with Escape without saving or sending", () => {
    set("不保存的修改"); act(() => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(close).toHaveBeenCalledOnce(); expect(save).not.toHaveBeenCalled();
  });
  it("closes an unchanged title without writing", async () => {
    await submit(); expect(close).toHaveBeenCalledOnce(); expect(save).not.toHaveBeenCalled();
  });
  it("rejects empty or overlong titles without silently truncating", async () => {
    set("   "); expect(host.querySelector<HTMLButtonElement>('[type="submit"]')!.disabled).toBe(true); await submit();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("1至120");
    set("字".repeat(121)); await submit(); expect(input().value).toHaveLength(121); expect(save).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
  });
  it("deduplicates pending saves and disables conflicting form actions", async () => {
    let finish!: () => void; save.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    set("等待保存"); await submit(); await submit();
    expect(save).toHaveBeenCalledOnce(); expect(input().disabled).toBe(true); expect([...host.querySelectorAll("button")].every(button => button.disabled)).toBe(true);
    act(() => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(close).not.toHaveBeenCalled(); await act(async () => finish()); expect(close).toHaveBeenCalledOnce();
  });
  it("keeps the edit and restores focus after failure without retrying", async () => {
    save.mockRejectedValueOnce(Error("本机名称保存失败")); set("需要保留的名字"); await submit();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("本机名称保存失败"); expect(input().value).toBe("需要保留的名字");
    expect(input().disabled).toBe(false); expect(document.activeElement).toBe(input()); expect(close).not.toHaveBeenCalled(); expect(save).toHaveBeenCalledOnce();
    await submit(); expect(save).toHaveBeenCalledTimes(2); expect(close).toHaveBeenCalledOnce();
  });
  it.each(["resolve", "reject"])("ignores a late %s after the editor has unmounted", async outcome => {
    let finish!: () => void; save.mockImplementation(() => new Promise((resolve, reject) => { finish = () => outcome === "resolve" ? resolve() : reject(Error("old save failed")); }));
    set("旧对话的新名"); await submit(); act(() => root.render(null)); await act(async () => finish());
    expect(close).not.toHaveBeenCalled(); expect(host.textContent).toBe(""); expect(save).toHaveBeenCalledOnce();
  });
});
