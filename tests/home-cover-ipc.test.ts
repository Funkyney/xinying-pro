import path from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppActivityGate } from "../src/main/app-activity";
import { HOME_COVER_IPC, HOME_COVER_SCHEME, defaultHomeCoverState } from "../src/shared/home-cover";
import type { HomeCoverService } from "../src/main/home-cover-service";

const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), pick: vi.fn() }));
vi.mock("electron", () => ({ dialog: { showOpenDialog: electron.pick }, ipcMain: {
  removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, listener: any) => electron.handlers.set(name, listener),
} }));
import { registerHomeCoverIpc, registerHomeCoverProtocol } from "../src/main/home-cover-ipc";
let window: any, service: HomeCoverService, event: any, release: () => void, activity: AppActivityGate;
const call = (channel: string, ...args: any[]) => Promise.resolve().then(() => electron.handlers.get(channel)!(event, ...args));

beforeEach(() => {
  electron.handlers.clear(); electron.pick.mockReset().mockResolvedValue({ canceled: true, filePaths: [] }); activity = new AppActivityGate();
  const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }, events = new Map<string, (...args: any[]) => void>();
  window = { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false,
    on: vi.fn((name, listener) => events.set(name, listener)), removeListener: vi.fn(), events,
    webContents: { id: 41, mainFrame: frame, isDestroyed: () => false, send: vi.fn() } };
  event = { sender: { id: 41 }, senderFrame: frame };
  service = { get: vi.fn(async () => defaultHomeCoverState()), importFile: vi.fn(async () => ({ ...defaultHomeCoverState(), revision: 1 })),
    update: vi.fn(async () => ({ ...defaultHomeCoverState(), revision: 1 })), reset: vi.fn(async () => ({ ...defaultHomeCoverState(), revision: 1 })), response: vi.fn(async () => new Response("local-only")),
  } as unknown as HomeCoverService;
  release = registerHomeCoverIpc(window as BrowserWindow, service, { activity });
});
afterEach(() => { release(); vi.restoreAllMocks(); });

describe("home cover main-frame native IPC boundary", () => {
  it("rejects foreign IDs, subframes, remote pages and renderer file paths before native chooser or service", async () => {
    for (const changed of [{ sender: { id: 999 } }, { senderFrame: { ...event.senderFrame } }, { senderFrame: { url: "https://untrusted.invalid/" } }]) {
      const original = event; event = { ...event, ...changed }; await expect(call(HOME_COVER_IPC.get)).rejects.toThrow(/主窗口/); event = original;
    }
    await expect(call(HOME_COVER_IPC.import, { theme: "light", path: "C:/private/file.png" })).rejects.toThrow(/不接受页面文件路径/);
    await expect(call(HOME_COVER_IPC.get, "C:/private/file.png")).rejects.toThrow(/额外参数/);
    expect(service.get).not.toHaveBeenCalled(); expect(electron.pick).not.toHaveBeenCalled(); expect(service.importFile).not.toHaveBeenCalled();
  });

  it("cancellation stays quiet, accepts only one native-picked path, and publishes completed changes", async () => {
    expect(await call(HOME_COVER_IPC.import, { theme: "both" })).toBeNull(); expect(service.importFile).not.toHaveBeenCalled();
    electron.pick.mockResolvedValueOnce({ canceled: false, filePaths: ["C:/fixture/native.png"] });
    const next = await call(HOME_COVER_IPC.import, { theme: "both" }); expect(service.importFile).toHaveBeenCalledExactlyOnceWith("C:/fixture/native.png", "both", 0);
    expect(window.webContents.send).toHaveBeenCalledWith(HOME_COVER_IPC.changed, next);
    expect(electron.pick.mock.calls[0][1].properties).toEqual(["openFile"]);
    electron.pick.mockResolvedValueOnce({ canceled: false, filePaths: ["one", "two"] }); await expect(call(HOME_COVER_IPC.import, { theme: "light" })).rejects.toThrow(/一个封面/);
  });

  it("stops a late native selection after navigation and prevents duplicate native pickers", async () => {
    let finish: (value: any) => void = () => {};
    electron.pick.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = call(HOME_COVER_IPC.import, { theme: "dark" }); await Promise.resolve(); await Promise.resolve();
    await expect(call(HOME_COVER_IPC.import, { theme: "dark" })).rejects.toThrow(/已打开/);
    window.webContents.mainFrame = { url: event.senderFrame.url };
    finish({ canceled: false, filePaths: ["C:/fixture/native.png"] }); await expect(pending).rejects.toThrow(/主窗口|窗口已变化/); expect(service.importFile).not.toHaveBeenCalled();
  });

  it("holds the existing app activity gate through native import and rejects new work after freeze", async () => {
    let finish: (value: any) => void = () => {};
    electron.pick.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = call(HOME_COVER_IPC.import, { theme: "light" }); await Promise.resolve(); await Promise.resolve();
    expect(activity.active).toBe(1); activity.freeze(); let drained = false;
    const drain = activity.drain().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    finish({ canceled: true, filePaths: [] }); await pending; await drain; expect(drained).toBe(true); expect(activity.active).toBe(0);
    await expect(call(HOME_COVER_IPC.get)).rejects.toThrow(/正在退出/);
  });

  it("publishes native minimize/show visibility and removes all handlers/listeners on disposal", async () => {
    window.isMinimized = () => true; window.events.get("minimize")(); expect(window.webContents.send).toHaveBeenLastCalledWith(HOME_COVER_IPC.visibility, false);
    window.isMinimized = () => false; window.events.get("show")(); expect(window.webContents.send).toHaveBeenLastCalledWith(HOME_COVER_IPC.visibility, true);
    release(); expect(electron.handlers.size).toBe(0); expect(window.removeListener).toHaveBeenCalledTimes(4);
  });

  it("registers only the dedicated scheme and delegates media requests without a path/net fallback", async () => {
    const protocol = { handle: vi.fn(), unhandle: vi.fn() }, dispose = registerHomeCoverProtocol(protocol, service);
    expect(protocol.handle).toHaveBeenCalledWith(HOME_COVER_SCHEME, expect.any(Function));
    const request = new Request("xinying-home-cover://asset/12345678-1234-4234-8234-123456789abc");
    expect(await (await protocol.handle.mock.calls[0][1](request)).text()).toBe("local-only"); expect(service.response).toHaveBeenCalledExactlyOnceWith(request);
    dispose(); expect(protocol.unhandle).toHaveBeenCalledExactlyOnceWith(HOME_COVER_SCHEME);
  });
});
