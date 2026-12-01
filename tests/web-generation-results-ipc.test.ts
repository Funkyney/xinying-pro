import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";

const fixture = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: {}, shell: {}, ipcMain: {
  removeHandler: (channel: string) => fixture.handlers.delete(channel),
  handle: (channel: string, handler: any) => fixture.handlers.set(channel, handler),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

describe("batch result refresh trusted IPC boundary", () => {
  let window: any, event: any, worker: any;
  beforeEach(() => {
    fixture.handlers.clear();
    const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    window = { isDestroyed: vi.fn(() => false), webContents: {
      id: 83, mainFrame: frame, isDestroyed: vi.fn(() => false), on: vi.fn(),
    } };
    event = { sender: { id: 83 }, senderFrame: frame };
    worker = { refreshGenerationReceipts: vi.fn(async ids => ids) };
    registerIpcHandlers(window, {} as any, {} as any, {} as any, {} as any, worker, {} as any);
  });
  const invoke = (value: any) => fixture.handlers.get(IPC.jobsRefreshReceipts)!(value, ["batch-job-1", "batch-job-2"]);
  it("forwards only explicit IDs to the read-only worker route", async () => {
    expect(await invoke(event)).toEqual(["batch-job-1", "batch-job-2"]);
    expect(worker.refreshGenerationReceipts).toHaveBeenCalledExactlyOnceWith(["batch-job-1", "batch-job-2"]);
  });
  it("denies remote frames, subframes and other windows before querying", () => {
    for (const invalid of [{ ...event, sender: { id: 99 } },
      { ...event, senderFrame: { ...event.senderFrame } },
      { ...event, senderFrame: { url: "https://blueaivideo.com/agentlab" } }]) {
      expect(() => invoke(invalid)).toThrow("无权");
    }
    expect(worker.refreshGenerationReceipts).not.toHaveBeenCalled();
  });
  it.each(["window", "contents", "navigation"])("denies stale %s before querying", kind => {
    if (kind === "window") window.isDestroyed.mockReturnValue(true);
    if (kind === "contents") window.webContents.isDestroyed.mockReturnValue(true);
    if (kind === "navigation") event.senderFrame.url = "https://blueaivideo.com/agentlab";
    expect(() => invoke(event)).toThrow("无权");
    expect(worker.refreshGenerationReceipts).not.toHaveBeenCalled();
  });
});
