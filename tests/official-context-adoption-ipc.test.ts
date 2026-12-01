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
let prepare: ReturnType<typeof vi.fn>, adopt: ReturnType<typeof vi.fn>, status: ReturnType<typeof vi.fn>;
const original = { connected: true, busy: false, projectName: "原验收项目", remoteProjectId: "exact-project", sessionId: "original-session" };
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
const invoke = (confirm: unknown = true) => electron.handlers.get(IPC.officialMcpAdoptContext)!(event, "exact-project", "approved-session", confirm);
beforeEach(() => {
  electron.handlers.clear(); electron.dialog.mockReset(); electron.dialog.mockResolvedValue({ response: 1 });
  frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
  contents = Object.assign(new EventEmitter(), { id: 45, mainFrame: frame, isDestroyed: () => false });
  window = { isDestroyed: () => false, webContents: contents }; event = { sender: { id: 45 }, senderFrame: frame };
  activity = new AppActivityGate(); status = vi.fn().mockResolvedValue(original);
  adopt = vi.fn().mockResolvedValue({ ...original, sessionId: "approved-session" });
  prepare = vi.fn(() => ({ projectName: original.projectName, projectId: original.remoteProjectId, previousSessionId: original.sessionId, sessionId: "approved-session", adopt }));
  registerIpcHandlers(window, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { status, prepareContextAdoption: prepare } as any, activity);
});
afterEach(() => vi.restoreAllMocks());

describe("native explicit same-project session adoption IPC", () => {
  it("requires exact true and defaults to cancel, displaying both session identities", async () => {
    expect(prepare).not.toHaveBeenCalled();
    for (const value of [false, null, "true", 1, {}]) await expect(invoke(value)).rejects.toThrow("明确确认");
    electron.dialog.mockResolvedValue({ response: 0 });
    await expect(invoke()).resolves.toMatchObject({ contextAdopted: false, sessionId: "original-session" });
    const options = electron.dialog.mock.calls[0][1]; expect(options).toMatchObject({ defaultId: 0, cancelId: 0 });
    for (const identity of ["exact-project", "original-session", "approved-session"]) expect(options.detail).toContain(identity);
    expect(options.detail).toContain("不请求切换或新建"); expect(options.detail).not.toContain("context_ref"); expect(adopt).not.toHaveBeenCalled();
  });
  it.each(["foreign", "subframe", "remote", "closed"])("rejects %s origins before preparation", async reason => {
    if (reason === "foreign") event.sender.id++;
    if (reason === "subframe") event.senderFrame = { ...frame };
    if (reason === "remote") frame.url = "https://blueaivideo.com/home";
    if (reason === "closed") window.isDestroyed = () => true;
    await expect(invoke()).rejects.toThrow("无权"); expect(prepare).not.toHaveBeenCalled(); expect(electron.dialog).not.toHaveBeenCalled();
  });
  it("freezes the exact main-process selection and dispatches it only once after acceptance", async () => {
    await expect(invoke()).resolves.toMatchObject({ contextAdopted: true, sessionId: "approved-session" });
    expect(prepare).toHaveBeenCalledExactlyOnceWith("exact-project", "approved-session"); expect(adopt).toHaveBeenCalledExactlyOnceWith();
    for (const name of ["did-start-navigation", "destroyed", "render-process-gone"]) expect(contents.listenerCount(name)).toBe(0);
  });
  it.each(["navigation", "destroyed", "render-process-gone", "freeze"])("cancels on %s before dispatch", async reason => {
    const pending = deferred<any>(); electron.dialog.mockReturnValue(pending.promise); const operation = invoke();
    if (reason === "navigation") contents.emit("did-start-navigation", {}, "file:///other", false, true);
    else if (reason === "freeze") activity.freeze(); else contents.emit(reason);
    expect(electron.dialog.mock.calls[0][1].signal.aborted).toBe(true); pending.resolve({ response: 1 });
    await expect(operation).resolves.toMatchObject({ contextAdopted: false }); expect(adopt).not.toHaveBeenCalled();
  });
  it("rechecks the frame after confirmation, even if no event was emitted", async () => {
    const pending = deferred<any>(); electron.dialog.mockReturnValue(pending.promise); const operation = invoke();
    contents.mainFrame = { ...frame }; pending.resolve({ response: 1 });
    await expect(operation).rejects.toThrow("已变化"); expect(adopt).not.toHaveBeenCalled();
  });
  it("does not stack confirmations and releases listeners after dialog failure", async () => {
    const pending = deferred<any>(); electron.dialog.mockReturnValueOnce(pending.promise); const operation = invoke();
    await expect(invoke()).rejects.toThrow("已有"); pending.resolve({ response: 0 }); await operation;
    electron.dialog.mockRejectedValueOnce(Error("fixture failure")); await expect(invoke()).rejects.toThrow("fixture failure");
    await invoke(); expect(adopt).toHaveBeenCalledTimes(1);
  });
  it("drains an already dispatched read rather than repeating it on exit", async () => {
    const pending = deferred<any>(); adopt.mockReturnValue(pending.promise); const operation = invoke();
    await vi.waitFor(() => expect(adopt).toHaveBeenCalledTimes(1)); activity.freeze();
    let drained = false; const drain = activity.drain().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    pending.resolve(original); await operation; await drain; expect(drained).toBe(true); expect(adopt).toHaveBeenCalledTimes(1);
  });
});
