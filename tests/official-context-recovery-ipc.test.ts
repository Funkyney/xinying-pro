import path from "node:path";
import { pathToFileURL } from "node:url";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";
import { AppActivityGate } from "../src/main/app-activity";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), dialog: vi.fn() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, shell: {}, dialog: { showMessageBox: electron.dialog }, ipcMain: {
  removeHandler: (channel: string) => electron.handlers.delete(channel), handle: (channel: string, callback: any) => electron.handlers.set(channel, callback),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

let frame: { url: string }, contents: any, window: any, event: any, activity: AppActivityGate;
let prepare: ReturnType<typeof vi.fn>, restore: ReturnType<typeof vi.fn>, status: ReturnType<typeof vi.fn>;
const original = { connected: true, busy: false, projectName: "原验收项目", remoteProjectId: "exact-project", sessionId: "exact-session" };
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
const invoke = (confirm: unknown = true, selectedEvent: any = event) => electron.handlers.get(IPC.officialMcpRestoreContext)!(selectedEvent, confirm);
beforeEach(() => {
  electron.handlers.clear(); electron.dialog.mockReset(); electron.dialog.mockResolvedValue({ response: 1 });
  frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
  contents = Object.assign(new EventEmitter(), { id: 45, mainFrame: frame, isDestroyed: () => false });
  window = { isDestroyed: () => false, webContents: contents }; event = { sender: { id: 45 }, senderFrame: frame };
  activity = new AppActivityGate(); status = vi.fn().mockResolvedValue(original); restore = vi.fn().mockResolvedValue(original);
  prepare = vi.fn(() => ({ projectName: original.projectName, projectId: original.remoteProjectId, sessionId: original.sessionId, restore }));
  registerIpcHandlers(window, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { status, prepareContextRecovery: prepare } as any, activity);
});
afterEach(() => vi.restoreAllMocks());

describe("native exact official recovery confirmation through production IPC", () => {
  it("does nothing at registration, requires exact true, and defaults to cancellation", async () => {
    expect(prepare).not.toHaveBeenCalled();
    for (const value of [false, null, "true", 1, {}]) await expect(invoke(value)).rejects.toThrow("明确确认");
    electron.dialog.mockResolvedValue({ response: 0 });
    await expect(invoke()).resolves.toMatchObject({ contextRestored: false, sessionId: "exact-session" });
    const options = electron.dialog.mock.calls[0][1]; expect(options).toMatchObject({ defaultId: 0, cancelId: 0 });
    expect(options.detail).toContain("exact-project"); expect(options.detail).toContain("exact-session"); expect(options.detail).toContain("不请求新建");
    expect(options.detail).toContain("不会自动重试"); expect(options.detail).not.toContain("context_ref"); expect(restore).not.toHaveBeenCalled();
  });
  it.each(["foreign", "subframe", "remote", "closed"])("rejects %s origins before preparing or confirming", async kind => {
    if (kind === "foreign") event.sender.id++;
    if (kind === "subframe") event.senderFrame = { ...frame };
    if (kind === "remote") frame.url = "https://blueaivideo.com/home";
    if (kind === "closed") window.isDestroyed = () => true;
    await expect(invoke()).rejects.toThrow("无权"); expect(prepare).not.toHaveBeenCalled(); expect(electron.dialog).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled();
  });
  it("only restores the main-process frozen selection after explicit acceptance, with no renderer target arguments", async () => {
    await expect(invoke()).resolves.toMatchObject({ contextRestored: true, sessionId: "exact-session" });
    expect(prepare).toHaveBeenCalledExactlyOnceWith(); expect(restore).toHaveBeenCalledExactlyOnceWith(); expect(activity.active).toBe(0);
    for (const name of ["did-start-navigation", "destroyed", "render-process-gone"]) expect(contents.listenerCount(name)).toBe(0);
  });
  it.each(["navigation", "destroyed", "render-process-gone", "freeze"])("cancels pending confirmation on %s without dispatch", async reason => {
    const pending = deferred<any>(); electron.dialog.mockReturnValue(pending.promise); const operation = invoke();
    const signal = electron.dialog.mock.calls[0][1].signal as AbortSignal;
    if (reason === "navigation") contents.emit("did-start-navigation", {}, "file:///other", false, true);
    else if (reason === "freeze") activity.freeze(); else contents.emit(reason);
    expect(signal.aborted).toBe(true); pending.resolve({ response: 1 });
    await expect(operation).resolves.toMatchObject({ contextRestored: false }); expect(restore).not.toHaveBeenCalled(); expect(activity.active).toBe(0);
  });
  it("rechecks main frame after consent even without a navigation event", async () => {
    const pending = deferred<any>(); electron.dialog.mockReturnValue(pending.promise); const operation = invoke();
    contents.mainFrame = { ...frame }; pending.resolve({ response: 1 });
    await expect(operation).rejects.toThrow("已变化"); expect(restore).not.toHaveBeenCalled();
  });
  it("does not stack confirmations and releases the gate after native failure", async () => {
    const pending = deferred<any>(); electron.dialog.mockReturnValueOnce(pending.promise); const first = invoke();
    await expect(invoke()).rejects.toThrow("已有"); pending.resolve({ response: 0 }); await first;
    electron.dialog.mockRejectedValueOnce(Error("fixture dialog closed")); await expect(invoke()).rejects.toThrow("fixture dialog closed");
    await invoke(); expect(restore).toHaveBeenCalledTimes(1);
  });
  it("waits for an accepted in-flight restoration during application drain rather than replaying", async () => {
    const pending = deferred<any>(); restore.mockReturnValue(pending.promise); const operation = invoke();
    await vi.waitFor(() => expect(restore).toHaveBeenCalledTimes(1)); activity.freeze();
    let drained = false; const drain = activity.drain().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    pending.resolve(original); await operation; await drain; expect(drained).toBe(true); expect(restore).toHaveBeenCalledTimes(1);
  });
});
