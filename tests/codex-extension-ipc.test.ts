import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";

const fixture = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>(), openPath: vi.fn() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: {}, shell: { openPath: fixture.openPath }, ipcMain: {
  removeHandler: (channel: string) => fixture.handlers.delete(channel),
  handle: (channel: string, handler: any) => fixture.handlers.set(channel, handler),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

describe("optional external Codex extension IPC", () => {
  let frame: { url: string }, closed: boolean, contentsClosed: boolean;
  const status = vi.fn(), install = vi.fn();
  const target = path.resolve("test-results/synthetic-external-codex/skills/xinying-pro-generate");
  const trusted = () => ({ sender: { id: 97 }, senderFrame: frame });
  const invoke = (channel: string, event: any, ...args: unknown[]) => fixture.handlers.get(channel)!(event, ...args);
  beforeEach(() => {
    fixture.handlers.clear(); vi.resetAllMocks(); closed = false; contentsClosed = false;
    frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    status.mockResolvedValue({ installed: true, skillPath: target });
    install.mockResolvedValue({ state: "installed" }); fixture.openPath.mockResolvedValue("");
    registerIpcHandlers({ isDestroyed: () => closed, webContents: { id: 97, isDestroyed: () => contentsClosed, mainFrame: frame, on: vi.fn() } } as any,
      {} as any, {} as any, { status, install } as any, {} as any, {} as any);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("registers without inspecting or changing external Codex", () => {
    expect(status).not.toHaveBeenCalled(); expect(install).not.toHaveBeenCalled(); expect(fixture.openPath).not.toHaveBeenCalled();
  });

  it("allows status and explicit install/update only from the live main frame", async () => {
    await expect(invoke(IPC.codexExtensionStatus, trusted())).resolves.toEqual({ installed: true, skillPath: target });
    await expect(invoke(IPC.codexExtensionInstall, trusted())).resolves.toEqual({ state: "installed" });
    await invoke(IPC.codexExtensionInstall, trusted(), true);
    expect(install.mock.calls).toEqual([[false], [true]]);
  });

  it.each(["other-window", "subframe", "remote", "navigated", "closed-window", "closed-contents"])("rejects %s before reading or changing external Codex", async reason => {
    const event = trusted();
    if (reason === "other-window") event.sender.id = 98;
    if (reason === "subframe") event.senderFrame = { ...frame };
    if (reason === "remote") event.senderFrame = { url: "https://blueaivideo.com/home" };
    if (reason === "navigated") frame.url = "https://example.invalid/";
    if (reason === "closed-window") closed = true;
    if (reason === "closed-contents") contentsClosed = true;
    const mkdir = vi.spyOn(fs.promises, "mkdir").mockResolvedValue(undefined);
    for (const channel of [IPC.codexExtensionStatus, IPC.codexExtensionInstall, IPC.codexExtensionOpenFolder]) {
      await expect(Promise.resolve().then(() => invoke(channel, event, true))).rejects.toThrow("无权");
    }
    expect(status).not.toHaveBeenCalled(); expect(install).not.toHaveBeenCalled();
    expect(mkdir).not.toHaveBeenCalled(); expect(fixture.openPath).not.toHaveBeenCalled();
  });

  it.each(["false", 1, null, {}, []])("does not coerce an untrusted replacement flag %j into consent", value => {
    expect(() => invoke(IPC.codexExtensionInstall, trusted(), value)).toThrow("布尔值"); expect(install).not.toHaveBeenCalled();
  });

  it("opens a folder only after an explicit trusted action", async () => {
    const mkdir = vi.spyOn(fs.promises, "mkdir").mockResolvedValue(undefined);
    await expect(invoke(IPC.codexExtensionOpenFolder, trusted())).resolves.toBe(target);
    expect(mkdir).toHaveBeenCalledWith(target, { recursive: true }); expect(fixture.openPath).toHaveBeenCalledWith(target);
    expect(install).not.toHaveBeenCalled();
  });
  it("does not create or open any external directory when the preview disables integration", async () => {
    status.mockResolvedValue({ state: "disabled", skillPath: "", message: "体验版不修改外部配置" });
    const mkdir = vi.spyOn(fs.promises, "mkdir").mockResolvedValue(undefined);
    await expect(invoke(IPC.codexExtensionOpenFolder, trusted())).rejects.toThrow("体验版不修改");
    expect(mkdir).not.toHaveBeenCalled(); expect(fixture.openPath).not.toHaveBeenCalled();
  });

  it("does not create a directory if the window closes during status lookup", async () => {
    let resolve!: (value: unknown) => void;
    status.mockReturnValue(new Promise(done => { resolve = done; }));
    const mkdir = vi.spyOn(fs.promises, "mkdir").mockResolvedValue(undefined);
    const pending = invoke(IPC.codexExtensionOpenFolder, trusted());
    closed = true; resolve({ installed: true, skillPath: target });
    await expect(pending).rejects.toThrow("窗口已失效");
    expect(mkdir).not.toHaveBeenCalled(); expect(fixture.openPath).not.toHaveBeenCalled();
  });

  it("does not open a folder if the main frame navigates during mkdir", async () => {
    vi.spyOn(fs.promises, "mkdir").mockImplementation(async () => { frame.url = "https://blueaivideo.com/home"; return undefined; });
    await expect(invoke(IPC.codexExtensionOpenFolder, trusted())).rejects.toThrow("窗口已失效");
    expect(fixture.openPath).not.toHaveBeenCalled();
  });
});
