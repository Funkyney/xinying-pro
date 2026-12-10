import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";
const state = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), confirm: vi.fn() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: { showMessageBox: state.confirm }, shell: {}, ipcMain: {
  removeHandler: (key: string) => state.handlers.delete(key), handle: (key: string, handler: any) => state.handlers.set(key, handler),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";
describe("draft upgrades have a trusted, cancel-default native paid boundary", () => {
  let window: any, event: any, official: any;
  const input = { projectId: "project", taskId: 100, resolution: "4k" };
  beforeEach(() => {
    state.handlers.clear(); state.confirm.mockReset().mockResolvedValue({ response: 0 });
    const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    window = { isDestroyed: vi.fn(() => false), webContents: { id: 81, mainFrame: frame, isDestroyed: vi.fn(() => false), on: vi.fn() } };
    event = { sender: { id: 81 }, senderFrame: frame };
    official = { prepareDraftUpgrade: vi.fn(async () => ({ selectionId: "opaque-main-only", detail: "原样片100 → 4K；可能扣费" })), enqueueDraftUpgrade: vi.fn(() => ({ id: "upgrade-job" })) };
    registerIpcHandlers(window, {} as any, {} as any, {} as any, {} as any, {} as any, official);
  });
  const invoke = (value = event) => state.handlers.get(IPC.resultsUpgradeDraft)!(value, input);
  it("queues an explicitly requested upgrade without a second paid dialog", async () => {
    expect(await invoke()).toEqual({ id: "upgrade-job" });
    expect(official.enqueueDraftUpgrade).toHaveBeenCalledExactlyOnceWith("opaque-main-only");
    expect(state.confirm).not.toHaveBeenCalled();
  });
  it("only queues the opaque verified selection after native confirmation", async () => {
    state.confirm.mockResolvedValue({ response: 1 }); expect(await invoke()).toEqual({ id: "upgrade-job" });
    expect(official.enqueueDraftUpgrade).toHaveBeenCalledExactlyOnceWith("opaque-main-only");
  });
  it("returns the existing job without asking to pay again", async () => {
    official.prepareDraftUpgrade.mockResolvedValue({ existingJob: { id: "original-upgrade" } });
    expect(await invoke()).toEqual({ id: "original-upgrade" }); expect(state.confirm).not.toHaveBeenCalled(); expect(official.enqueueDraftUpgrade).not.toHaveBeenCalled();
  });
  it("denies remote frames before metadata queries or a confirmation", async () => {
    for (const invalid of [{ ...event, sender: { id: 99 } }, { ...event, senderFrame: { ...event.senderFrame } }]) await expect(invoke(invalid)).rejects.toThrow("无权");
    expect(official.prepareDraftUpgrade).not.toHaveBeenCalled(); expect(state.confirm).not.toHaveBeenCalled();
  });
  it("rejects late metadata after the original page navigates", async () => {
    official.prepareDraftUpgrade.mockImplementation(async () => { event.senderFrame.url = "https://blueaivideo.com"; return { selectionId: "opaque-main-only" }; });
    await expect(invoke()).rejects.toThrow("失效"); expect(official.enqueueDraftUpgrade).not.toHaveBeenCalled();
    expect(state.confirm).not.toHaveBeenCalled();
  });
  it("serializes duplicate clicks during metadata preparation without dialogs", async () => {
    let finish!: (value: any) => void;
    official.prepareDraftUpgrade.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = invoke(); await expect(invoke()).rejects.toThrow("等待");
    finish({ selectionId: "opaque-main-only" }); await pending;
    expect(official.prepareDraftUpgrade).toHaveBeenCalledTimes(1); expect(official.enqueueDraftUpgrade).toHaveBeenCalledTimes(1);
    expect(state.confirm).not.toHaveBeenCalled();
  });
});
