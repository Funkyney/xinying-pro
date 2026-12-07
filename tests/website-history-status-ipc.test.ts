import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";

const state = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: {}, shell: {}, ipcMain: {
  removeHandler: (channel: string) => state.handlers.delete(channel), handle: (channel: string, listener: any) => state.handlers.set(channel, listener),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

describe("independent website history status IPC", () => {
  let event: any, read: ReturnType<typeof vi.fn>, official: any, core: any;
  beforeEach(() => {
    state.handlers.clear();
    const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    const window = { isDestroyed: () => false, webContents: { id: 57, mainFrame: frame, isDestroyed: () => false, on: vi.fn() } };
    event = { sender: { id: 57 }, senderFrame: frame };
    read = vi.fn().mockResolvedValue({ uid: "42" }); core = { getPlatformCatalog: vi.fn() };
    official = { status: vi.fn(), clientSessionState: vi.fn(), connect: vi.fn() };
    registerIpcHandlers(window as any, core, { readWebsiteHistory: read } as any, {} as any, {} as any, {} as any, official);
  });
  it("uses only the fixed website account read and exposes no account identifiers", async () => {
    const status = await state.handlers.get(IPC.websiteHistoryStatus)!(event);
    expect(status).toEqual({ state: "authenticated", checkedAt: expect.any(String) });
    expect(read).toHaveBeenCalledExactlyOnceWith({ kind: "account" });
    expect(core.getPlatformCatalog).not.toHaveBeenCalled();
    for (const fn of Object.values(official)) expect(fn).not.toHaveBeenCalled();
  });
  it("rejects a foreign renderer, an embedded webpage and a subframe before reading", () => {
    for (const sender of [{ ...event, sender: { id: 5 } }, { ...event, senderFrame: { ...event.senderFrame } },
      { ...event, senderFrame: { url: "https://blueaivideo.com/" } }]) {
      expect(() => state.handlers.get(IPC.websiteHistoryStatus)!(sender)).toThrow(/无权/);
    }
    expect(read).not.toHaveBeenCalled();
  });
  it("keeps a timeout unknown rather than reading MCP auth as website login or exposing a raw failure", async () => {
    read.mockRejectedValue(Error("sensitive headers must not return"));
    expect(await state.handlers.get(IPC.websiteHistoryStatus)!(event)).toEqual({ state: "unknown", checkedAt: expect.any(String) });
    for (const fn of Object.values(official)) expect(fn).not.toHaveBeenCalled();
  });
  it("exports the same read-only channel from the sandboxed preload", () => {
    const preload = fs.readFileSync(path.resolve("src/main/preload.ts"), "utf8");
    expect(preload).toContain(`websiteHistoryStatus: "${IPC.websiteHistoryStatus}"`);
    expect(preload).toContain("status: () => ipcRenderer.invoke(IPC.websiteHistoryStatus)");
  });
});
