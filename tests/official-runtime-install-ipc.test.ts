import { EventEmitter } from "node:events";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppActivityGate } from "../src/main/app-activity";
const mock = vi.hoisted(() => ({ dialog: vi.fn() }));
vi.mock("electron", () => ({ dialog: { showMessageBox: (...args: unknown[]) => mock.dialog(...args) } }));
import { createOfficialRuntimeInstallHandler } from "../src/main/official-mcp/runtime-install-ipc";

describe("official Runtime automatic-setup retry lifecycle", () => {
  let contents: EventEmitter & { id: number; mainFrame: any; isDestroyed(): boolean };
  let window: any, event: any, activity: AppActivityGate, official: any, handler: ReturnType<typeof createOfficialRuntimeInstallHandler>;
  beforeEach(() => {
    mock.dialog.mockReset();
    contents = Object.assign(new EventEmitter(), { id: 145, mainFrame: { url: pathToFileURL(path.resolve("dist/index.html")).href }, isDestroyed: () => false });
    window = { webContents: contents, isDestroyed: () => false };
    event = { sender: { id: 145 }, senderFrame: contents.mainFrame }; activity = new AppActivityGate();
    official = { status: vi.fn(), installRuntime: vi.fn(async () => ({ runtimeAvailable: true })) };
    handler = createOfficialRuntimeInstallHandler(window, official, activity);
  });
  it("prepares only the fixed component without a second native confirmation", async () => {
    expect(await handler(event)).toEqual({ runtimeAvailable: true });
    expect(official.installRuntime).toHaveBeenCalledExactlyOnceWith(); expect(mock.dialog).not.toHaveBeenCalled();
    expect(contents.eventNames()).toEqual([]);
  });
  it.each(["other-window", "subframe", "remote", "closed-window", "closed-contents", "extra-approval", "extra-url", "frozen"])("rejects %s before setup", async reason => {
    if (reason === "other-window") event.sender.id++;
    if (reason === "subframe") event.senderFrame = { ...contents.mainFrame };
    if (reason === "remote") contents.mainFrame.url = "https://blueaivideo.com/home";
    if (reason === "closed-window") window.isDestroyed = () => true;
    if (reason === "closed-contents") contents.isDestroyed = () => true;
    if (reason === "frozen") activity.freeze();
    const extra = reason === "extra-approval" ? [true] : reason === "extra-url" ? ["https://example.invalid/component"] : [];
    await expect(handler(event, ...extra)).rejects.toThrow(); expect(official.installRuntime).not.toHaveBeenCalled();
  });
  it("coalesces double clicks rather than starting two installers", async () => {
    let finish!: (value: any) => void;
    official.installRuntime.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const first = handler(event), second = handler(event); expect(official.installRuntime).toHaveBeenCalledOnce();
    finish({ runtimeAvailable: true }); expect(await first).toEqual(await second);
  });
  it("does not silently retry a rejected download and permits a later explicit retry", async () => {
    official.installRuntime.mockRejectedValueOnce(Error("download failed"));
    await expect(handler(event)).rejects.toThrow("download failed"); expect(official.installRuntime).toHaveBeenCalledOnce();
    expect(await handler(event)).toEqual({ runtimeAvailable: true }); expect(official.installRuntime).toHaveBeenCalledTimes(2);
  });
  it("holds the quit drain until actual setup finishes", async () => {
    let finish!: (value: any) => void;
    official.installRuntime.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = activity.run(() => handler(event)); activity.freeze();
    let drained = false; const drain = activity.drain().then(() => { drained = true; });
    await Promise.resolve(); expect(drained).toBe(false); finish({ runtimeAvailable: true });
    expect(await pending).toEqual({ runtimeAvailable: true }); await drain; expect(drained).toBe(true);
  });
  it("does not claim cancellation or replay if the original renderer disappears", async () => {
    let finish!: (value: any) => void;
    official.installRuntime.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = handler(event); contents.mainFrame = { ...contents.mainFrame };
    finish({ runtimeAvailable: true }); await expect(pending).rejects.toThrow("页面已变化");
    expect(official.installRuntime).toHaveBeenCalledOnce(); expect(official.status).not.toHaveBeenCalled();
  });
});
