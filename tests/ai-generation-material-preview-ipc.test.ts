import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { IPC } from "../src/shared/ipc";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), message: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: electron.message }, shell: { trashItem: vi.fn() },
  ipcMain: { removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, callback: any) => electron.handlers.set(name, callback) } }));
import { registerAiIpc } from "../src/main/ai/ipc";

describe("saved material preview trusted IPC and cancellation", () => {
  let id: string, db: XinyingDatabase, ai: AiDirectorService, release: () => void, event: any, contents: EventEmitter;
  beforeEach(() => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-material-ipc-")), paths = createAppPaths(path.join(root, "data"));
    db = new XinyingDatabase(paths.databasePath); const core = new XinyingService(db, paths), store = new AiStore(db, { available: () => false });
    id = store.create(core.createProject({ name: "本地预览" }).id).conversation.id;
    ai = new AiDirectorService(store, new AiRuntime(path.join(root, "engine")), undefined, core, null);
    const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    contents = Object.assign(new EventEmitter(), { id: 23, mainFrame: frame, send: vi.fn() });
    release = registerAiIpc({ isDestroyed: () => false, webContents: contents } as unknown as BrowserWindow, ai);
    event = { sender: { id: 23 }, senderFrame: frame }; electron.message.mockReset().mockRejectedValue(Error("No approvals expected"));
  });
  afterEach(async () => { release(); await ai.shutdown(); db.close(); vi.restoreAllMocks(); /* Keep synthetic evidence. */ });
  const input = () => ({ requestId: randomUUID(), revision: 1, materialIndex: 0 });
  const invoke = (raw: unknown, sender = event) => electron.handlers.get(IPC.aiGenerationMaterialPreview)!(sender, id, raw);
  const cancel = (owner: string, request: string) => electron.handlers.get(IPC.aiGenerationMaterialPreviewCancel)!(event, owner, request);
  it("accepts only revision/index/request identity from a trusted main frame", async () => {
    const read = vi.spyOn(ai.generationPlans!, "previewMaterial").mockResolvedValue({ planId: "plan", revision: 1, materialIndex: 0, label: "@图1", path: "local.png", kind: "image" });
    const value = input(); await invoke(value); expect(read).toHaveBeenCalledWith(id, value, expect.any(AbortSignal), expect.any(Function));
    for (const sender of [{ ...event, sender: { id: 999 } }, { ...event, senderFrame: { ...event.senderFrame } }]) await expect(invoke(input(), sender)).rejects.toThrow("无权");
    for (const patch of [{ path: "secret" }, { cloudAnalysis: true }, { revision: 0 }, { materialIndex: 50 }, { approved: true }]) await expect(invoke({ ...input(), ...patch })).rejects.toThrow();
    expect(read).toHaveBeenCalledOnce(); expect(electron.message).not.toHaveBeenCalled();
  });
  it("cancels only the exact request and retains its concurrency slot until the reader actually settles", async () => {
    let finish!: () => void; let signal!: AbortSignal;
    vi.spyOn(ai.generationPlans!, "previewMaterial").mockImplementation(async (_id, _input, active) => { signal = active!; await new Promise<void>(resolve => { finish = resolve; }); throw Error("stopped"); });
    const value = input(), pending = invoke(value); const failed = expect(pending).rejects.toThrow("stopped");
    await cancel(randomUUID(), value.requestId); expect(signal.aborted).toBe(false);
    await cancel(id, randomUUID()); expect(signal.aborted).toBe(false);
    await cancel(id, value.requestId); expect(signal.aborted).toBe(true);
    await expect(invoke(value)).rejects.toThrow("仍在处理"); finish(); await failed;
    vi.mocked(ai.generationPlans!.previewMaterial).mockResolvedValue({} as any); await invoke(input());
  });
  it.each(["reload", "gone", "destroyed", "dispose"] as const)("aborts a pending read on %s and does not release a late result", async change => {
    let signal!: AbortSignal, finish!: () => void;
    vi.spyOn(ai.generationPlans!, "previewMaterial").mockImplementation(async (_id, _input, active, assertOwner) => {
      signal = active!; await new Promise<void>(resolve => { finish = resolve; }); assertOwner!(); if (signal.aborted) throw Error("stopped"); return {} as any;
    });
    const pending = invoke(input()), failed = expect(pending).rejects.toThrow();
    if (change === "reload") contents.emit("did-start-navigation", {}, "file:///reload", false, true);
    if (change === "gone") contents.emit("render-process-gone");
    if (change === "destroyed") contents.emit("destroyed");
    if (change === "dispose") release();
    expect(signal.aborted).toBe(true); finish(); await failed;
  });
  it("ignores subframe/in-place navigation but aborts when the trusted document is replaced", async () => {
    let finish!: () => void, signal!: AbortSignal;
    vi.spyOn(ai.generationPlans!, "previewMaterial").mockImplementation(async (_id, _input, active) => { signal = active!; await new Promise<void>(resolve => { finish = resolve; }); throw Error("stopped"); });
    const pending = invoke(input()), failed = expect(pending).rejects.toThrow();
    contents.emit("did-start-navigation", {}, "https://blueaivideo.com/", false, false); expect(signal.aborted).toBe(false);
    contents.emit("did-start-navigation", {}, "file:///same#fragment", true, true); expect(signal.aborted).toBe(false);
    contents.emit("did-start-navigation", {}, "file:///next", false, true); expect(signal.aborted).toBe(true); finish(); await failed;
  });
});
