import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";
import { resultEditLocks } from "../src/main/result-edit-locks";

const fixture = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), confirm: vi.fn(), pick: vi.fn() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: { showMessageBox: fixture.confirm, showOpenDialog: fixture.pick }, shell: {}, ipcMain: {
  removeHandler: (channel: string) => fixture.handlers.delete(channel), handle: (channel: string, handler: any) => fixture.handlers.set(channel, handler),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

describe("image-result native approval belongs only to the trusted main frame", () => {
  let window: any, event: any, core: any;
  const input = { requestId: "request", prompt: "原样提示词", count: 2 };
  beforeEach(() => {
    fixture.handlers.clear(); fixture.confirm.mockReset().mockResolvedValue({ response: 0 });
    fixture.pick.mockReset().mockResolvedValue({ canceled: false, filePaths: ["native-picked.png"] });
    const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    window = { isDestroyed: vi.fn(() => false), webContents: { id: 83, mainFrame: frame, isDestroyed: vi.fn(() => false), on: vi.fn() } };
    event = { sender: { id: 83 }, senderFrame: frame };
    core = { getResult: vi.fn(() => ({ mediaKind: "image" })), previewImageResultReuse: vi.fn(() => ({ fingerprint: "exact-approved-snapshot", detail: "图片生成；独立任务数：2；保留审核" })), previewResultReuse: vi.fn(() => ({ fingerprint: "video-approved-snapshot", detail: "视频生成；独立任务数：2；保留审核" })), submitResultReuseAsync: vi.fn(async () => ({ count: 2 })),
      listResultEditReferences: vi.fn(() => []), importResultEditReferences: vi.fn(async () => [{ id: "imported" }]), discardResultEditReferences: vi.fn(), resultReuseBatch: vi.fn(() => null) };
    registerIpcHandlers(window, core, {} as any, {} as any, {} as any, {} as any);
  });
  const invoke = (event: any, value = input) => fixture.handlers.get(IPC.resultsReuse)!(event, "result", value);
  const pick = (event: any, replace = false) => fixture.handlers.get(IPC.resultsImportEditReferences)!(event, "result", "request", replace);
  it("exposes project-wide history editing only to the trusted frame, without upload/generation approval", async () => {
    const official = { prepareResultHistoryEdit: vi.fn(async () => ({ selectionId: "selection" })), copyResultHistoryEdit: vi.fn(() => ({ id: "independent-draft" })) };
    registerIpcHandlers(window, core, {} as any, {} as any, {} as any, {} as any, official as any);
    const read = fixture.handlers.get(IPC.resultsPrepareHistoryEdit)!, copy = fixture.handlers.get(IPC.resultsCopyHistoryEdit)!;
    await expect(read(event, "project-result")).resolves.toEqual({ selectionId: "selection" });
    expect(copy(event, "selection", true)).toEqual({ id: "independent-draft" });
    const remote = { ...event, sender: { id: 99 } };
    await expect(read(remote, "project-result")).rejects.toThrow("无权"); expect(() => copy(remote, "selection")).toThrow("无权");
    expect(official.prepareResultHistoryEdit).toHaveBeenCalledExactlyOnceWith("project-result");
    expect(official.copyResultHistoryEdit).toHaveBeenCalledExactlyOnceWith("selection", true);
    expect(fixture.confirm).not.toHaveBeenCalled(); expect(core.submitResultReuseAsync).not.toHaveBeenCalled();
  });
  it("does not return late result-history authority after the renderer navigates away", async () => {
    const official = { prepareResultHistoryEdit: vi.fn(async () => { event.senderFrame.url = "https://blueaivideo.com"; return { selectionId: "selection" }; }) };
    registerIpcHandlers(window, core, {} as any, {} as any, {} as any, {} as any, official as any);
    await expect(fixture.handlers.get(IPC.resultsPrepareHistoryEdit)!(event, "project-result")).rejects.toThrow("失效");
    expect(fixture.confirm).not.toHaveBeenCalled(); expect(core.submitResultReuseAsync).not.toHaveBeenCalled();
  });
  it("only imports native-selected paths, and replacement opens a single-file picker", async () => {
    await pick(event, true);
    expect(fixture.pick.mock.calls[0][1].properties).toEqual(["openFile"]);
    expect(core.importResultEditReferences).toHaveBeenCalledWith("result", "request", ["native-picked.png"], expect.any(Function));
    expect(core.submitResultReuseAsync).not.toHaveBeenCalled();
  });
  it("does not import on picker cancel or a late response after navigation", async () => {
    fixture.pick.mockResolvedValueOnce({ canceled: true, filePaths: [] }); expect(await pick(event)).toEqual([]);
    fixture.pick.mockImplementationOnce(async () => { event.senderFrame.url = "https://blueaivideo.com"; return { canceled: false, filePaths: ["native-picked.png"] }; });
    await expect(pick(event)).rejects.toThrow("失效"); expect(core.importResultEditReferences).not.toHaveBeenCalled();
  });
  it("blocks editing/cleanup while confirming and exposes a read-only pending state", async () => {
    let finish!: (value: any) => void; fixture.confirm.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = invoke(event);
    await expect(pick(event)).rejects.toThrow("等待");
    expect(() => fixture.handlers.get(IPC.resultsDiscardEditReferences)!(event, "result", "request")).toThrow("暂不清理");
    expect(fixture.handlers.get(IPC.resultsReuseState)!(event, "result", "request")).toEqual({ batch: null, pending: true });
    finish({ response: 0 }); await expect(pending).rejects.toThrow("取消");
    expect(fixture.handlers.get(IPC.resultsReuseState)!(event, "result", "request")).toEqual({ batch: null, pending: false });
  });
  it("shares the exact result lock with chat-image imports", async () => {
    const locks = resultEditLocks(core); locks.add("result");
    await expect(pick(event)).rejects.toThrow("等待"); await expect(invoke(event)).rejects.toThrow("正在确认");
    expect(() => fixture.handlers.get(IPC.resultsDiscardEditReferences)!(event, "result", "request")).toThrow("暂不清理");
    expect(fixture.handlers.get(IPC.resultsReuseState)!(event, "result", "request")).toMatchObject({ pending: true });
    expect(fixture.pick).not.toHaveBeenCalled(); expect(fixture.confirm).not.toHaveBeenCalled();
    locks.delete("result"); await pick(event); expect(core.importResultEditReferences).toHaveBeenCalledOnce();
  });
  it("keeps file import, cache cleanup and request lookup inaccessible to remote frames", async () => {
    const remote = { ...event, sender: { id: 99 } };
    await expect(pick(remote)).rejects.toThrow("无权");
    for (const channel of [IPC.resultsEditReferences, IPC.resultsDiscardEditReferences, IPC.resultsReuseState]) {
      expect(() => fixture.handlers.get(channel)!(remote, "result", "request")).toThrow("无权");
    }
    expect(fixture.pick).not.toHaveBeenCalled(); expect(core.listResultEditReferences).not.toHaveBeenCalled(); expect(core.resultReuseBatch).not.toHaveBeenCalled();
  });
  it("uses cancel as default and creates no jobs on cancel", async () => {
    await expect(invoke(event)).rejects.toThrow("已取消"); expect(core.submitResultReuseAsync).not.toHaveBeenCalled();
    expect(fixture.confirm.mock.calls[0][1]).toMatchObject({ defaultId: 0, cancelId: 0, title: "确认图片重新编辑（可能扣费）" });
  });
  it("passes an immutable approved input and fingerprint to the final core check", async () => {
    const value = { ...input }; let finish!: (value: any) => void;
    fixture.confirm.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = invoke(event, value); value.prompt = "确认期间替换"; finish({ response: 1 }); await pending;
    expect(core.submitResultReuseAsync).toHaveBeenCalledExactlyOnceWith("result", input, "exact-approved-snapshot", expect.any(Function));
  });
  it("does not stack approvals for duplicate clicks", async () => {
    let finish!: (value: any) => void; fixture.confirm.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = invoke(event); await expect(invoke(event)).rejects.toThrow("正在确认"); finish({ response: 0 });
    await expect(pending).rejects.toThrow("已取消"); expect(fixture.confirm).toHaveBeenCalledTimes(1); expect(core.submitResultReuseAsync).not.toHaveBeenCalled();
    fixture.confirm.mockResolvedValue({ response: 1 }); await invoke(event); expect(core.submitResultReuseAsync).toHaveBeenCalledTimes(1);
  });
  it("denies webviews, subframes and other windows before reading local result data", async () => {
    for (const untrusted of [{ ...event, sender: { id: 99 } }, { ...event, senderFrame: { ...event.senderFrame } }, { ...event, senderFrame: { url: "https://blueaivideo.com" } }]) await expect(invoke(untrusted)).rejects.toThrow("无权");
    expect(core.getResult).not.toHaveBeenCalled(); expect(fixture.confirm).not.toHaveBeenCalled();
  });
  it.each(["closed", "navigated"])("rejects a late approval after the window is %s", async kind => {
    fixture.confirm.mockImplementation(async () => { if (kind === "closed") window.isDestroyed.mockReturnValue(true); else event.senderFrame.url = "https://blueaivideo.com/home"; return { response: 1 }; });
    await expect(invoke(event)).rejects.toThrow("已失效"); expect(core.submitResultReuseAsync).not.toHaveBeenCalled();
  });
  it("applies the same native immutable paid confirmation to official video reuse", async () => {
    core.getResult.mockReturnValue({ mediaKind: "video" }); fixture.confirm.mockResolvedValue({ response: 1 }); await invoke(event);
    expect(core.previewResultReuse).toHaveBeenCalledWith("result", input);
    expect(fixture.confirm.mock.calls[0][1]).toMatchObject({ defaultId: 0, cancelId: 0, title: "确认视频重新编辑（可能扣费）" });
    expect(core.submitResultReuseAsync).toHaveBeenCalledWith("result", input, "video-approved-snapshot", expect.any(Function));
  });
  it("offers mixed native files only for a server-validated video result", async () => {
    core.getResult.mockReturnValue({ mediaKind: "video" }); await pick(event);
    expect(fixture.pick.mock.calls[0][1].filters[0].extensions).toEqual(expect.arrayContaining(["mp4", "mov", "mp3", "wav", "png"]));
  });
});
