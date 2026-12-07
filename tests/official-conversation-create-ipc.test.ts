import { EventEmitter } from "node:events";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppActivityGate } from "../src/main/app-activity";
import { IPC } from "../src/shared/ipc";

const mock = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), dialog: vi.fn() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: { showMessageBox: mock.dialog }, shell: {}, ipcMain: {
  removeHandler: (channel: string) => mock.handlers.delete(channel),
  handle: (channel: string, listener: any) => mock.handlers.set(channel, listener),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

describe("new official conversation native IPC confirmation", () => {
  let contents: EventEmitter & { id: number; mainFrame: any; isDestroyed(): boolean };
  let window: any, event: any, official: any, activity: AppActivityGate, create: ReturnType<typeof vi.fn>, log: string[];
  const channels = [IPC.officialMcpCreateConversation, IPC.officialMcpCreateDirectoryConversation];
  const invoke = (channel = channels[0], ...extra: unknown[]) => mock.handlers.get(channel)!(event, channel === channels[0] ? "local" : "opaque-directory-selection", ...extra);
  beforeEach(() => {
    mock.handlers.clear(); mock.dialog.mockReset(); log = [];
    contents = Object.assign(new EventEmitter(), { id: 201, mainFrame: { url: pathToFileURL(path.resolve("dist/index.html")).href }, isDestroyed: () => false });
    window = { webContents: contents, isDestroyed: () => false, isMinimized: () => true, isVisible: () => false,
      restore: () => log.push("restore"), show: () => log.push("show"), focus: () => log.push("focus") };
    event = { sender: { id: contents.id }, senderFrame: contents.mainFrame }; activity = new AppActivityGate();
    create = vi.fn(async () => ({ connected: true, sessionId: "new-session" }));
    official = { status: vi.fn(async () => ({ connected: true, projectName: "当前项目", sessionId: "original-session" })),
      directorySelection: vi.fn(() => ({ projectName: "目标项目", groupName: "组织", teamName: "团队" })),
      createConversation: create, createDirectoryConversation: create,
      prepareConversationCreation: vi.fn(() => ({ currentProjectName: "当前项目", projectName: "目标项目", projectId: "remote-project",
        targetLabel: "组织 / 团队 / 目标项目", create })) };
    mock.dialog.mockImplementation(async () => { log.push("dialog"); return { response: 0 }; });
    registerIpcHandlers(window, { getProject: () => ({ name: "目标项目" }) } as any, {} as any, {} as any, {} as any, {} as any, official, activity);
  });
  it.each(channels)("reveals the parent and prepares the exact target before cancellable native confirmation: %s", async channel => {
    expect(await invoke(channel)).toMatchObject({ sessionId: "original-session" });
    expect(log).toEqual(["restore", "show", "focus", "dialog"]);
    expect(official.prepareConversationCreation).toHaveBeenCalledExactlyOnceWith(channel === channels[0] ? "local" : "directory", channel === channels[0] ? "local" : "opaque-directory-selection");
    expect(mock.dialog.mock.calls[0][1]).toMatchObject({ defaultId: 0, cancelId: 0, buttons: ["取消", "新建并绑定"], signal: expect.any(AbortSignal) });
    expect(create).not.toHaveBeenCalled(); expect(contents.eventNames()).toEqual(["before-input-event"]);
  });
  it.each(channels.flatMap(channel => ["other-window", "subframe", "remote", "extra-approval", "frozen"].map(reason => ({ channel, reason }))))("rejects $reason on $channel before preparing or prompting", async ({ channel, reason }) => {
    if (reason === "other-window") event.sender.id++;
    if (reason === "subframe") event.senderFrame = { ...contents.mainFrame };
    if (reason === "remote") contents.mainFrame.url = "https://blueaivideo.com/home";
    if (reason === "frozen") activity.freeze();
    await expect(invoke(channel, ...(reason === "extra-approval" ? [true] : []))).rejects.toThrow();
    expect(mock.dialog).not.toHaveBeenCalled(); expect(official.prepareConversationCreation).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
  });
  it("accepts only the prepared one-shot closure after a real native affirmative response", async () => {
    mock.dialog.mockResolvedValue({ response: 1 });
    expect(await invoke()).toEqual({ connected: true, sessionId: "new-session" });
    expect(create).toHaveBeenCalledExactlyOnceWith(); expect(contents.eventNames()).toEqual(["before-input-event"]);
  });
  it("shares one pending gate across both new-conversation entry points", async () => {
    let finish!: (value: any) => void;
    mock.dialog.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = invoke(); await vi.waitFor(() => expect(mock.dialog).toHaveBeenCalledTimes(1));
    try { await expect(invoke(channels[1])).rejects.toThrow("已有"); expect(mock.dialog).toHaveBeenCalledTimes(1); }
    finally { finish({ response: 0 }); await pending; }
    await invoke(channels[1]); expect(mock.dialog).toHaveBeenCalledTimes(2); expect(create).not.toHaveBeenCalled();
  });
  it.each(["freeze", "navigation", "destroyed", "crash"])("cancels an unapproved native modal on %s without creating or blocking quit", async reason => {
    let finish!: (value: any) => void;
    mock.dialog.mockImplementation((_window, options) => new Promise(resolve => {
      finish = resolve; options.signal?.addEventListener("abort", () => resolve({ response: 1 }), { once: true });
    }));
    const pending = invoke(); await vi.waitFor(() => expect(mock.dialog).toHaveBeenCalledTimes(1));
    try {
      const signal = mock.dialog.mock.calls[0][1].signal;
      expect(signal).toBeInstanceOf(AbortSignal);
      if (reason === "freeze") activity.freeze();
      if (reason === "navigation") contents.emit("did-start-navigation", {}, "https://example.invalid", false, true);
      if (reason === "destroyed") contents.emit("destroyed");
      if (reason === "crash") contents.emit("render-process-gone");
      expect(signal.aborted).toBe(true); expect(await pending).toMatchObject({ sessionId: "original-session" });
    } finally { finish({ response: 0 }); await pending; }
    activity.freeze(); await activity.drain();
    expect(create).not.toHaveBeenCalled(); expect(contents.eventNames()).toEqual(["before-input-event"]);
  });
  it("does not accept a confirmation from a replaced trusted frame", async () => {
    mock.dialog.mockImplementation(async () => { contents.mainFrame = { ...contents.mainFrame }; return { response: 1 }; });
    await expect(invoke()).rejects.toThrow("页面"); expect(create).not.toHaveBeenCalled();
  });
  it("treats native abort rejection as cancellation, not a new-session failure or retry", async () => {
    mock.dialog.mockImplementation((_window, options) => new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(Error("native abort")), { once: true })));
    const pending = invoke(); await vi.waitFor(() => expect(mock.dialog).toHaveBeenCalledTimes(1)); activity.freeze();
    await expect(pending).resolves.toMatchObject({ sessionId: "original-session" }); expect(create).not.toHaveBeenCalled(); await activity.drain();
  });
  it("releases the gate and listeners on native failure, permitting a later explicit request", async () => {
    mock.dialog.mockRejectedValueOnce(Error("native failure")); await expect(invoke()).rejects.toThrow("native failure");
    expect(contents.eventNames()).toEqual(["before-input-event"]); await invoke(channels[1]); expect(create).not.toHaveBeenCalled();
  });
  it("keeps an accepted operation in the quit drain and does not pretend the remote request was cancelled", async () => {
    let finish!: (value: any) => void; mock.dialog.mockResolvedValue({ response: 1 });
    create.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = invoke(); await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1)); activity.freeze();
    let drained = false; const drain = activity.drain().then(() => { drained = true; });
    await Promise.resolve(); expect(drained).toBe(false);
    finish({ connected: true, sessionId: "new-session" });
    expect(await pending).toMatchObject({ sessionId: "new-session" }); await drain; expect(drained).toBe(true);
    expect(create).toHaveBeenCalledTimes(1); expect(contents.eventNames()).toEqual(["before-input-event"]);
  });
});
