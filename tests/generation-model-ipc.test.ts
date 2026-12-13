import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";

const mock = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: {}, shell: {}, ipcMain: {
  removeHandler: (channel: string) => mock.handlers.delete(channel),
  handle: (channel: string, action: any) => mock.handlers.set(channel, action),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

describe("generation model settings main-frame IPC", () => {
  let event: any, official: any;
  const invoke = (channel: string, ...args: unknown[]) => Promise.resolve().then(() => mock.handlers.get(channel)!(event, ...args));
  beforeEach(() => {
    mock.handlers.clear();
    const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    const window = { isDestroyed: () => false, webContents: { id: 17, mainFrame: frame, isDestroyed: () => false, on: vi.fn() } };
    event = { sender: { id: 17 }, senderFrame: frame };
    official = { generationModelStatus: vi.fn(() => ({ items: [] })), refreshGenerationModels: vi.fn(async () => ({ items: [] })), configureGenerationModels: vi.fn(() => ({ autoCheck: false })) };
    registerIpcHandlers(window as any, {} as any, {} as any, {} as any, {} as any, {} as any, official);
  });
  it("routes the exact read/check/configure contracts without uploading or generating", async () => {
    expect(await invoke(IPC.generationModelsStatus)).toEqual({ items: [] });
    await invoke(IPC.generationModelsRefresh, { automatic: true });
    await invoke(IPC.generationModelsConfigure, { autoCheck: false });
    expect(official.refreshGenerationModels).toHaveBeenCalledExactlyOnceWith({ automatic: true });
    expect(official.configureGenerationModels).toHaveBeenCalledExactlyOnceWith({ autoCheck: false });
  });
  it("rejects foreign frames, arrays, unknown fields and extra arguments before any model service call", async () => {
    const original = event;
    for (const bad of [{ sender: { id: 23 } }, { senderFrame: { ...event.senderFrame } }, { senderFrame: { url: "https://untrusted.invalid" } }]) {
      event = { ...original, ...bad };
      for (const channel of [IPC.generationModelsStatus, IPC.generationModelsRefresh, IPC.generationModelsConfigure]) await expect(invoke(channel)).rejects.toMatchObject({ code: "GENERATION_MODELS_FORBIDDEN" });
    }
    event = original;
    await expect(invoke(IPC.generationModelsStatus, {})).rejects.toMatchObject({ code: "GENERATION_MODELS_INVALID" });
    for (const value of [[], null, { automatic: "yes" }, { path: "C:/private" }]) await expect(invoke(IPC.generationModelsRefresh, value)).rejects.toMatchObject({ code: "GENERATION_MODELS_INVALID" });
    await expect(invoke(IPC.generationModelsRefresh, {}, "extra")).rejects.toMatchObject({ code: "GENERATION_MODELS_INVALID" });
    for (const value of [[], null, { autoCheck: 1 }, { autoCheck: false, create: true }]) await expect(invoke(IPC.generationModelsConfigure, value)).rejects.toMatchObject({ code: "GENERATION_MODELS_INVALID" });
    await expect(invoke(IPC.generationModelsConfigure, { autoCheck: false }, "extra")).rejects.toMatchObject({ code: "GENERATION_MODELS_INVALID" });
    expect(official.generationModelStatus).not.toHaveBeenCalled(); expect(official.refreshGenerationModels).not.toHaveBeenCalled(); expect(official.configureGenerationModels).not.toHaveBeenCalled();
  });
});
