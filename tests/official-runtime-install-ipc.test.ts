import { EventEmitter } from "node:events";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppActivityGate } from "../src/main/app-activity";
const mock = vi.hoisted(() => ({ dialog: vi.fn() }));
vi.mock("electron", () => ({ dialog: { showMessageBox: (...args: unknown[]) => mock.dialog(...args) } }));
import { createOfficialRuntimeInstallHandler } from "../src/main/official-mcp/runtime-install-ipc";

describe("official Runtime installation confirmation lifecycle", () => {
  let contents: EventEmitter & { id: number; mainFrame: any; isDestroyed(): boolean };
  let window: any, event: any, activity: AppActivityGate, official: any, handler: ReturnType<typeof createOfficialRuntimeInstallHandler>, log: string[];
  beforeEach(() => {
    log = []; mock.dialog.mockReset();
    contents = Object.assign(new EventEmitter(), { id: 145, mainFrame: { url: pathToFileURL(path.resolve("dist/index.html")).href }, isDestroyed: () => false });
    window = { webContents: contents, isDestroyed: () => false, isMinimized: () => true, isVisible: () => false,
      restore: () => log.push("restore"), show: () => log.push("show"), focus: () => log.push("focus") };
    event = { sender: { id: 145 }, senderFrame: contents.mainFrame }; activity = new AppActivityGate();
    official = { status: vi.fn(async () => ({ runtimeAvailable: false })), installRuntime: vi.fn(async () => ({ runtimeAvailable: true })) };
    handler = createOfficialRuntimeInstallHandler(window, official, activity);
    mock.dialog.mockImplementation(async () => { log.push("dialog"); return { response: 0 }; });
  });
  it("reveals the exact parent before a cancellable native prompt and never installs on cancel", async () => {
    expect(await handler(event)).toEqual({ runtimeAvailable: false });
    expect(log).toEqual(["restore", "show", "focus", "dialog"]); expect(official.installRuntime).not.toHaveBeenCalled();
    expect(mock.dialog.mock.calls[0][0]).toBe(window); expect(mock.dialog.mock.calls[0][1]).toMatchObject({ defaultId: 0, cancelId: 0, buttons: ["取消", "安装"], signal: expect.any(AbortSignal) });
    expect(contents.eventNames()).toEqual([]);
  });
  it.each(["other-window", "subframe", "remote", "closed-window", "closed-contents", "extra-approval", "frozen"])("rejects %s before any dialog or download", async reason => {
    if (reason === "other-window") event.sender.id++;
    if (reason === "subframe") event.senderFrame = { ...contents.mainFrame };
    if (reason === "remote") contents.mainFrame.url = "https://blueaivideo.com/home";
    if (reason === "closed-window") window.isDestroyed = () => true;
    if (reason === "closed-contents") contents.isDestroyed = () => true;
    if (reason === "frozen") activity.freeze();
    await expect(handler(event, ...(reason === "extra-approval" ? [true] : []))).rejects.toThrow();
    expect(mock.dialog).not.toHaveBeenCalled(); expect(official.installRuntime).not.toHaveBeenCalled();
  });
  it("does not stack a second approval and releases the single-flight guard on cancellation", async () => {
    let finish!: (value: any) => void; mock.dialog.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = handler(event); await expect(handler(event)).rejects.toThrow("已有"); expect(mock.dialog).toHaveBeenCalledTimes(1);
    finish({ response: 0 }); await pending; await handler(event); expect(mock.dialog).toHaveBeenCalledTimes(2); expect(official.installRuntime).not.toHaveBeenCalled();
  });
  it.each(["freeze", "navigation", "destroyed", "crash"])("cancels an unaccepted native modal on %s", async reason => {
    mock.dialog.mockImplementation((_window, options) => new Promise(resolve => options.signal.addEventListener("abort", () => resolve({ response: 0 }), { once: true })));
    const pending = activity.run(() => handler(event));
    if (reason === "freeze") activity.freeze();
    if (reason === "navigation") contents.emit("did-start-navigation", {}, "https://example.invalid", false, true);
    if (reason === "destroyed") contents.emit("destroyed");
    if (reason === "crash") contents.emit("render-process-gone");
    await expect(pending).resolves.toEqual({ runtimeAvailable: false }); activity.freeze(); await activity.drain();
    expect(official.installRuntime).not.toHaveBeenCalled(); expect(contents.eventNames()).toEqual([]);
  });
  it("handles a native dialog abort rejection without installing or retaining listeners", async () => {
    mock.dialog.mockImplementation((_window, options) => new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(new Error("native abort")), { once: true })));
    const pending = activity.run(() => handler(event)); activity.freeze();
    await expect(pending).resolves.toEqual({ runtimeAvailable: false }); await activity.drain();
    expect(official.installRuntime).not.toHaveBeenCalled(); expect(contents.eventNames()).toEqual([]);
  });
  it("does not cancel for a subframe or same-document navigation", async () => {
    let finish!: (value: any) => void; mock.dialog.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = handler(event), signal = mock.dialog.mock.calls[0][1].signal as AbortSignal;
    contents.emit("did-start-navigation", {}, "https://example.invalid/frame", false, false);
    contents.emit("did-start-navigation", {}, `${contents.mainFrame.url}#section`, true, true);
    expect(signal.aborted).toBe(false); finish({ response: 0 }); await pending;
    expect(official.installRuntime).not.toHaveBeenCalled(); expect(contents.eventNames()).toEqual([]);
  });
  it("does not swallow unrelated native-dialog errors and releases the prompt guard", async () => {
    mock.dialog.mockRejectedValueOnce(new Error("native dialog failed"));
    await expect(handler(event)).rejects.toThrow("native dialog failed"); expect(contents.eventNames()).toEqual([]);
    await expect(handler(event)).resolves.toEqual({ runtimeAvailable: false });
    expect(official.installRuntime).not.toHaveBeenCalled(); expect(mock.dialog).toHaveBeenCalledTimes(2);
  });
  it("does not show a prompt if its parent closes before reveal", async () => {
    window.isDestroyed = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    await expect(handler(event)).rejects.toThrow("安装窗口已关闭");
    expect(mock.dialog).not.toHaveBeenCalled(); expect(official.installRuntime).not.toHaveBeenCalled(); expect(contents.eventNames()).toEqual([]);
  });
  it("cleans up if revealing the parent fails, permitting a later explicit request", async () => {
    window.restore = vi.fn().mockImplementationOnce(() => { throw Error("restore failed"); });
    await expect(handler(event)).rejects.toThrow("restore failed"); expect(contents.eventNames()).toEqual([]);
    expect(mock.dialog).not.toHaveBeenCalled(); await expect(handler(event)).resolves.toEqual({ runtimeAvailable: false });
    expect(mock.dialog).toHaveBeenCalledTimes(1); expect(official.installRuntime).not.toHaveBeenCalled();
  });
  it("withholds installation if the trusted frame is replaced while the approval is open", async () => {
    mock.dialog.mockImplementation(async () => { contents.mainFrame = { ...contents.mainFrame }; return { response: 1 }; });
    await expect(handler(event)).rejects.toThrow("页面"); expect(official.installRuntime).not.toHaveBeenCalled();
  });
  it("installs exactly once only after the actual native confirmation", async () => {
    mock.dialog.mockResolvedValue({ response: 1 }); expect(await handler(event)).toEqual({ runtimeAvailable: true });
    expect(official.installRuntime).toHaveBeenCalledExactlyOnceWith(); expect(official.status).not.toHaveBeenCalled(); expect(contents.eventNames()).toEqual([]);
  });
  it("does not report success or silently retry a rejected download", async () => {
    mock.dialog.mockResolvedValue({ response: 1 }); official.installRuntime.mockRejectedValue(new Error("download failed"));
    await expect(handler(event)).rejects.toThrow("download failed"); expect(official.installRuntime).toHaveBeenCalledTimes(1); expect(official.status).not.toHaveBeenCalled();
  });
  it("does not label a started installation cancelled when quit freezes during its bounded drain", async () => {
    mock.dialog.mockResolvedValue({ response: 1 }); let finish!: (value: any) => void;
    official.installRuntime.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = activity.run(() => handler(event)); await vi.waitFor(() => expect(official.installRuntime).toHaveBeenCalledTimes(1));
    activity.freeze(); let drained = false; const drain = activity.drain().then(() => { drained = true; });
    await Promise.resolve(); expect(drained).toBe(false); finish({ runtimeAvailable: true });
    expect(await pending).toEqual({ runtimeAvailable: true }); await drain; expect(drained).toBe(true); expect(official.status).not.toHaveBeenCalled();
  });
  it("keeps single-flight protection until an approved installer actually finishes", async () => {
    mock.dialog.mockResolvedValue({ response: 1 }); let finish!: (value: any) => void;
    official.installRuntime.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = handler(event); await vi.waitFor(() => expect(official.installRuntime).toHaveBeenCalledTimes(1));
    await expect(handler(event)).rejects.toThrow("已有"); expect(mock.dialog).toHaveBeenCalledTimes(1);
    finish({ runtimeAvailable: true }); await pending;
    await expect(handler(event)).resolves.toEqual({ runtimeAvailable: true });
    expect(official.installRuntime).toHaveBeenCalledTimes(2); expect(mock.dialog).toHaveBeenCalledTimes(2);
  });
});
