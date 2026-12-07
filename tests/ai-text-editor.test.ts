// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiApi, AiFileText } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import { AiTextDraftList, AiTextFileEditor } from "../src/renderer/AiTextFileEditor";
import { AiWorkspacePanel } from "../src/renderer/AiWorkspacePanel";
import { aiTextDraftKey, applyTextareaEdit, clearAiTextDraft, flushVolatileAiTextDrafts, listAiTextDrafts, readAiTextDraft, saveAiTextDraft, textareaText, type AiTextEditDraft } from "../src/renderer/ai-text-edit-draft";

const scope = { conversationId: "conversation-one", root: "C:\\fixture\\project", path: "C:\\fixture\\project\\提示词.md" };
const original: AiFileText = { path: scope.path, version: "a".repeat(64), text: "\uFEFF第一行\r\n第二行\r\n" };
const makeDraft = (text = "本机未保存的编辑"): AiTextEditDraft => ({ ...scope, version: 1, baseVersion: original.version!, baseText: original.text, text, token: crypto.randomUUID(), updatedAt: new Date().toISOString() });
let host: HTMLDivElement; let root: Root; let api: AiApi;
let snapshotChanged: ReturnType<typeof vi.fn>;
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === name)!;
const typeText = (text: string) => {
  const field = host.querySelector<HTMLTextAreaElement>('[aria-label="编辑本地文本"]')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
};
const renderEditor = async (snapshot = original, writable = true, conversationId = scope.conversationId) => {
  function Harness() {
    const [current, setCurrent] = useState(snapshot);
    return createElement(AiTextFileEditor, { conversationId, root: scope.root, snapshot: current, writable, working: false,
      run: async action => { await action(); }, onSnapshot: value => { snapshotChanged(value); setCurrent(value); }, onDirty: vi.fn() });
  }
  await act(async () => root.render(createElement(Harness)));
};
beforeEach(() => {
  localStorage.clear(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); snapshotChanged = vi.fn();
  api = {
    editText: vi.fn(async (_id, input) => ({ path: input.path, version: "b".repeat(64), changed: true, backupId: "backup" })),
    readFile: vi.fn().mockResolvedValue(original), textBackups: vi.fn().mockResolvedValue([]),
  } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  const pending = readAiTextDraft(localStorage, scope); if (pending.raw !== null) clearAiTextDraft(localStorage, scope, pending.raw);
});

describe("manual text draft storage and exact textarea edits", () => {
  it.each([
    ["\uFEFFA\r\nB\nC\rD", "\uFEFFA\nB\nC\nD", "\uFEFFA\r\nB\nC\rD"],
    ["A\r\nB\nC\rD", "A\nBB\nC\nD", "A\r\nBB\nC\rD"],
    ["A\r\nB\r\n", "A\n新行\nB\n", "A\r\n新行\r\nB\r\n"],
    ["A\rB", "A\nB\nC", "A\rB\rC"],
    ["", "第一行\n末行\n", "第一行\n末行\n"],
    ["A\r\nB\nC", "C", "C"],
  ])("preserves original EOLs and BOM when editing %j", (before, edited, expected) => {
    expect(applyTextareaEdit(before, edited)).toBe(expected); expect(textareaText(expected)).toBe(edited);
  });
  it("isolates drafts by conversation, workspace and exact file path", () => {
    const draft = makeDraft(); const saved = saveAiTextDraft(localStorage, draft, null);
    expect(readAiTextDraft(localStorage, scope).draft).toEqual(draft); expect(saved.durable).toBe(true);
    expect(readAiTextDraft(localStorage, { ...scope, conversationId: "other" }).draft).toBeNull();
    expect(readAiTextDraft(localStorage, { ...scope, root: scope.root + "-other" }).draft).toBeNull();
    expect(listAiTextDrafts(localStorage, scope)).toEqual([draft]); expect(listAiTextDrafts(localStorage, { ...scope, root: "other" })).toEqual([]);
  });
  it("retains malformed or foreign drafts without silently replacing them", () => {
    localStorage.setItem(aiTextDraftKey(scope), "{bad-json"); expect(readAiTextDraft(localStorage, scope).error).toContain("损坏");
    expect(localStorage.getItem(aiTextDraftKey(scope))).toBe("{bad-json");
    const foreign = JSON.stringify({ ...makeDraft(), conversationId: "foreign" }); localStorage.setItem(aiTextDraftKey(scope), foreign);
    expect(readAiTextDraft(localStorage, scope).error).toContain("身份"); expect(localStorage.getItem(aiTextDraftKey(scope))).toBe(foreign);
  });
  it("does not overwrite or clear a newer editor's draft", () => {
    const one = saveAiTextDraft(localStorage, makeDraft("one"), null);
    const two = saveAiTextDraft(localStorage, makeDraft("two"), one.raw);
    expect(() => saveAiTextDraft(localStorage, makeDraft("stale"), one.raw)).toThrow("另一编辑器");
    expect(() => clearAiTextDraft(localStorage, scope, one.raw)).toThrow("另一编辑器");
    expect(readAiTextDraft(localStorage, scope).raw).toBe(two.raw);
  });
  it("retains quota-failed edits across panel remounts and retries without interfering with Electron quit", () => {
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw Error("quota"); });
    const saved = saveAiTextDraft(localStorage, makeDraft(), null); expect(saved.durable).toBe(false);
    expect(readAiTextDraft(localStorage, scope).draft?.text).toBe("本机未保存的编辑");
    expect(listAiTextDrafts(localStorage, scope)).toHaveLength(1);
    const closing = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(closing); expect(closing.defaultPrevented).toBe(false);
    set.mockRestore(); expect(saveAiTextDraft(localStorage, saved.draft!, saved.raw).durable).toBe(true);
    const durableClose = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(durableClose); expect(durableClose.defaultPrevented).toBe(false);
    expect(readAiTextDraft(localStorage, scope).draft).toEqual(saved.draft);
  });
  it("discards only memory recovery if another editor has since saved a different durable draft", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw Error("quota"); });
    const memory = saveAiTextDraft(localStorage, makeDraft("memory"), null), other = JSON.stringify(makeDraft("other editor"));
    localStorage.setItem(aiTextDraftKey(scope), other);
    clearAiTextDraft(localStorage, scope, memory.raw);
    expect(localStorage.getItem(aiTextDraftKey(scope))).toBe(other); expect(readAiTextDraft(localStorage, scope).draft?.text).toBe("other editor");
  });
  it("flushes memory-only recovery before quit without editing the original file", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw Error("quota"); });
    const saved = saveAiTextDraft(localStorage, makeDraft("last edit"), null); expect(saved.durable).toBe(false);
    flushVolatileAiTextDrafts(localStorage);
    expect(readAiTextDraft(localStorage, scope)).toMatchObject({ raw: saved.raw, durable: true, draft: { text: "last edit" } });
    expect(api.editText).not.toHaveBeenCalled();
  });
  it("retains memory recovery and blocks quit while browser storage still cannot persist it", () => {
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("quota"); });
    const saved = saveAiTextDraft(localStorage, makeDraft("keep in memory"), null);
    expect(() => flushVolatileAiTextDrafts(localStorage)).toThrow("quota");
    expect(readAiTextDraft(localStorage, scope)).toMatchObject({ raw: saved.raw, durable: false });
    set.mockRestore(); flushVolatileAiTextDrafts(localStorage); expect(readAiTextDraft(localStorage, scope).durable).toBe(true);
  });
  it("blocks quit rather than overwrite a newer durable version, preserving both drafts", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw Error("quota"); });
    const saved = saveAiTextDraft(localStorage, makeDraft("memory recovery"), null), other = JSON.stringify(makeDraft("new durable text"));
    localStorage.setItem(aiTextDraftKey(scope), other);
    expect(() => flushVolatileAiTextDrafts(localStorage)).toThrow(/已有新版本/);
    expect(localStorage.getItem(aiTextDraftKey(scope))).toBe(other); expect(readAiTextDraft(localStorage, scope).raw).toBe(saved.raw);
  });
  it("retains memory recovery when storage cannot even be read during quit", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw Error("quota"); });
    const saved = saveAiTextDraft(localStorage, makeDraft("recover after storage failure"), null);
    vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => { throw Error("storage unavailable"); });
    expect(() => flushVolatileAiTextDrafts(localStorage)).toThrow("storage unavailable");
    expect(readAiTextDraft(localStorage, scope).raw).toBe(saved.raw);
    flushVolatileAiTextDrafts(localStorage); expect(readAiTextDraft(localStorage, scope).durable).toBe(true);
  });
});

describe("manual local text editor", () => {
  it("saves exact local text through existing versioned native-confirmation API without sending to a model", async () => {
    await renderEditor(); await act(async () => button("编辑文本").click());
    act(() => typeText("\uFEFF新第一行\n第二行\n"));
    expect(host.textContent).toContain("草稿已保存在本机"); expect(api.editText).not.toHaveBeenCalled();
    await act(async () => button("保存原文件").click());
    expect(api.editText).toHaveBeenCalledExactlyOnceWith(scope.conversationId, { path: scope.path, text: "\uFEFF新第一行\r\n第二行\r\n", expectedVersion: original.version });
    expect(snapshotChanged).toHaveBeenCalledWith({ path: scope.path, text: "\uFEFF新第一行\r\n第二行\r\n", version: "b".repeat(64) });
    expect(host.textContent).toContain("历史副本已保留"); expect(readAiTextDraft(localStorage, scope).draft).toBeNull();
  });
  it("restores exact edits after close, unmount and reopen without writing the original", async () => {
    await renderEditor(); await act(async () => button("编辑文本").click()); act(() => typeText("恢复后的草稿\n下一行"));
    await act(async () => button("收起编辑").click()); expect(host.querySelector("textarea")).toBeNull();
    expect(host.querySelector("pre")?.textContent).toBe(original.text);
    await act(async () => root.render(null)); await renderEditor();
    expect(host.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("恢复后的草稿\n下一行"); expect(api.editText).not.toHaveBeenCalled();
  });
  it("keeps text and its expected version when native save is cancelled", async () => {
    vi.mocked(api.editText).mockRejectedValue(Error("已取消文件修改，原文件未改变"));
    await renderEditor(); await act(async () => button("编辑文本").click()); act(() => typeText("不要丢掉的编辑"));
    await act(async () => button("保存原文件").click());
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("不要丢掉的编辑");
    expect(readAiTextDraft(localStorage, scope).draft?.baseVersion).toBe(original.version); expect(host.textContent).toContain("已取消");
    expect(api.editText).toHaveBeenCalledOnce();
  });
  it("shows external changes, requires explicit merge baseline and never retries a conflicting write automatically", async () => {
    vi.mocked(api.editText).mockRejectedValueOnce(Error("文件已变化，未覆盖原文件"));
    vi.mocked(api.readFile).mockResolvedValue({ ...original, text: "其他程序新保存的内容", version: "c".repeat(64) });
    await renderEditor(); await act(async () => button("编辑文本").click()); act(() => typeText("我的合并稿"));
    await act(async () => button("保存原文件").click()); expect(api.editText).toHaveBeenCalledOnce();
    expect(host.querySelector(".ai-text-merge pre")!.textContent).toBe("其他程序新保存的内容");
    expect(button("保存原文件").disabled).toBe(true); expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("我的合并稿");
    await act(async () => button("已合并，采用此版本").click()); expect(api.editText).toHaveBeenCalledOnce();
    await act(async () => button("保存原文件").click());
    expect(vi.mocked(api.editText).mock.calls[1][1]).toMatchObject({ text: "我的合并稿", expectedVersion: "c".repeat(64) });
  });
  it("reads back a lost reply without resending and does not falsely claim this save succeeded", async () => {
    vi.mocked(api.editText).mockRejectedValue(Error("IPC 回复丢失"));
    vi.mocked(api.readFile).mockResolvedValue({ ...original, text: "文件已经保存", version: "d".repeat(64) });
    await renderEditor(); await act(async () => button("编辑文本").click()); act(() => typeText("文件已经保存"));
    await act(async () => button("保存原文件").click());
    expect(api.editText).toHaveBeenCalledOnce(); expect(host.textContent).toContain("未重复保存"); expect(button("保存原文件").disabled).toBe(true);
    expect(readAiTextDraft(localStorage, scope).draft?.text).toBe("文件已经保存");
  });
  it("preserves a recovered draft under read-only access and does not save", async () => {
    saveAiTextDraft(localStorage, makeDraft(), null); await renderEditor(original, false);
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.readOnly).toBe(true); expect(button("保存原文件").disabled).toBe(true);
    expect(host.textContent).toContain("当前为只读权限"); expect(api.editText).not.toHaveBeenCalled();
  });
  it("retains quota-failed text across an editor unmount and exposes an explicit retry", async () => {
    await renderEditor(); await act(async () => button("编辑文本").click());
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw Error("quota"); });
    act(() => typeText("不能丢失的本次运行草稿")); expect(host.textContent).toContain("关闭 APP 可能丢失");
    await act(async () => root.render(null)); await renderEditor();
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("不能丢失的本次运行草稿");
    await act(async () => button("重试保存本机草稿").click()); expect(host.textContent).toContain("草稿已保存在本机");
    expect(api.editText).not.toHaveBeenCalled();
  });
  it("blocks an oversized save without truncating the user's draft", async () => {
    await renderEditor(); await act(async () => button("编辑文本").click());
    const large = "镜头".repeat(180_000); act(() => typeText(large));
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe(large); expect(host.textContent).toContain("超过 1 MB");
    expect(button("保存原文件").disabled).toBe(true); expect(api.editText).not.toHaveBeenCalled();
  });
  it("does not apply a late successful save to a remounted editor or clear its newer draft", async () => {
    let finish!: (result: { path: string; version: string; changed: boolean; backupId: string }) => void;
    vi.mocked(api.editText).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await renderEditor(); await act(async () => button("编辑文本").click()); act(() => typeText("已批准旧内容"));
    await act(async () => button("保存原文件").click()); expect(host.querySelector<HTMLTextAreaElement>("textarea")!.readOnly).toBe(true);
    await act(async () => root.render(null)); await renderEditor(); act(() => typeText("重开后的新草稿"));
    await act(async () => finish({ path: scope.path, version: "b".repeat(64), changed: true, backupId: "backup" }));
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("重开后的新草稿");
    expect(readAiTextDraft(localStorage, scope).draft?.text).toBe("重开后的新草稿"); expect(snapshotChanged).not.toHaveBeenCalled();
  });
  it.each([{ ...original, format: "pdf" as const }, { ...original, truncated: true }, { ...original, version: undefined }])("does not enable editing extracted or incomplete text", async snapshot => {
    await renderEditor(snapshot); expect(button("编辑文本").disabled).toBe(true); expect(host.querySelector("textarea")).toBeNull();
  });
  it("requires explicit confirmation to discard a draft and never changes original files", async () => {
    const draft = makeDraft(); saveAiTextDraft(localStorage, draft, null); await renderEditor();
    await act(async () => button("放弃编辑草稿").click()); expect(readAiTextDraft(localStorage, scope).draft).toEqual(draft);
    await act(async () => button("保留草稿").click()); expect(host.querySelector(".ai-text-discard")).toBeNull();
    await act(async () => button("放弃编辑草稿").click()); await act(async () => button("确认放弃编辑草稿").click());
    expect(readAiTextDraft(localStorage, scope).draft).toBeNull(); expect(host.querySelector("pre")!.textContent).toBe(original.text); expect(api.editText).not.toHaveBeenCalled();
  });
  it("retains a corrupt draft until explicit discard rather than silently replacing it", async () => {
    localStorage.setItem(aiTextDraftKey(scope), "broken"); await renderEditor();
    expect(button("编辑文本").disabled).toBe(true); expect(localStorage.getItem(aiTextDraftKey(scope))).toBe("broken");
    await act(async () => button("放弃损坏草稿").click()); await act(async () => button("确认放弃编辑草稿").click());
    expect(button("编辑文本").disabled).toBe(false); expect(api.editText).not.toHaveBeenCalled();
  });
  it("supports Ctrl+S without triggering a browser/global shortcut", async () => {
    await renderEditor(); await act(async () => button("编辑文本").click()); act(() => typeText("键盘保存"));
    const event = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
    await act(async () => host.querySelector("textarea")!.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true); expect(api.editText).toHaveBeenCalledOnce();
  });
  it("shows scoped recoverable drafts without reading files or submitting anything", async () => {
    saveAiTextDraft(localStorage, makeDraft(), null); const open = vi.fn();
    await act(async () => root.render(createElement(AiTextDraftList, { ...scope, working: false, onOpen: open })));
    await act(async () => host.querySelector("button")!.click()); expect(open).toHaveBeenCalledWith(scope.path); expect(api.readFile).not.toHaveBeenCalled();
  });
  it("integrates with the local sidebar, blocking stale attachment/history actions while dirty", async () => {
    Object.assign(api, { listFiles: vi.fn().mockResolvedValue({ path: scope.root, entries: [{ name: "提示词.md", path: scope.path, directory: false, size: 20 }], nextCursor: null }),
      fileInfo: vi.fn().mockResolvedValue({ path: scope.path, name: "提示词.md", directory: false, size: 20, version: "c".repeat(64), modifiedAt: "" }),
      fileOperations: vi.fn().mockResolvedValue([]) });
    const conversation = { id: scope.conversationId, title: "fixture", projectId: null, engineThreadId: null, draft: "", createdAt: "", updatedAt: "", workspace: { root: scope.root, mode: "workspace-write" as const, cloudAnalysis: false, platformUpload: false } };
    await act(async () => root.render(createElement(AiWorkspacePanel, { conversation, onChanged: vi.fn(), onReference: vi.fn() })));
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click()); await act(async () => button("编辑文本").click()); act(() => typeText("本地编辑"));
    expect(api.fileInfo).toHaveBeenCalledWith(scope.conversationId, scope.path);
    expect(button("引用到消息").disabled).toBe(true); expect(host.textContent).toContain("本机文本草稿（1）");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="关闭文件预览"]')!.click());
    expect(host.querySelector(".ai-file-preview")).toBeNull(); expect(readAiTextDraft(localStorage, scope).draft?.text).toBe("本地编辑");
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-text-draft-list button")!.click());
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("本地编辑");
    await act(async () => button("保存原文件").click());
    expect(button("引用到消息").disabled).toBe(false); expect(host.querySelector(".ai-file-list small")?.textContent).toBe(`${new TextEncoder().encode("本地编辑").byteLength} B`);
  });
});
