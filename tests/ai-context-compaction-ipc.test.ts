import path from "node:path";
import { pathToFileURL } from "node:url";
import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { IPC } from "../src/shared/ipc";
import { AppActivityGate } from "../src/main/app-activity";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), dialog: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: electron.dialog }, shell: {}, ipcMain: {
  removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, handler: any) => electron.handlers.set(name, handler),
} }));
import { registerAiIpc } from "../src/main/ai/ipc";

let database: XinyingDatabase, ai: AiDirectorService, dispose: () => void, event: any, frame: { url: string }, contents: any, id: string, activity: AppActivityGate;
const deferred = <T,>() => { let resolve!: (x: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; };
beforeEach(() => {
  database = new XinyingDatabase(":memory:");
  ai = new AiDirectorService(new AiStore(database, { available: () => true, encrypt: x => x, decrypt: x => x }), new AiRuntime("unused-isolated-runtime"), undefined, undefined, null);
  ai.configure({ baseUrl: "https://fixture.invalid/v1", apiKey: "fixture-original-last4" });
  id = ai.store.create().conversation.id; ai.store.update(id, { engineThreadId: "native-original", draft: "待发送原文" });
  frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; contents = Object.assign(new EventEmitter(), { id: 72, mainFrame: frame, send: vi.fn() }); event = { sender: { id: 72 }, senderFrame: frame };
  activity = new AppActivityGate(); dispose = registerAiIpc({ isDestroyed: () => false, webContents: contents } as unknown as BrowserWindow, ai, activity);
  electron.dialog.mockReset(); electron.dialog.mockResolvedValue({ response: 1 }); vi.spyOn(ai, "compactContext").mockResolvedValue();
});
afterEach(async () => { dispose(); await ai.shutdown(); database.close(); vi.restoreAllMocks(); });
const call = (value: unknown = id, confirm: unknown = true) => electron.handlers.get(IPC.aiCompactContext)!(event, value, confirm);

describe("trusted native-confirmed context compaction IPC", () => {
  it("requires explicit true and a valid original conversation before showing consent", async () => {
    for (const [value, confirm] of [[id, false], [id, undefined], ["arbitrary", true], [null, true]]) {
      // Bypass helper defaults when testing missing fields.
      await expect(electron.handlers.get(IPC.aiCompactContext)!(event, value, confirm)).rejects.toThrow();
    }
    ai.store.update(id, { engineThreadId: null }); await expect(call()).rejects.toThrow("尚无");
    expect(electron.dialog).not.toHaveBeenCalled(); expect(ai.compactContext).not.toHaveBeenCalled();
  });
  it.each(["foreign-window", "subframe", "remote"])("rejects %s before dialog or service", async origin => {
    if (origin === "foreign-window") event.sender.id++; if (origin === "subframe") event.senderFrame = { ...frame }; if (origin === "remote") frame.url = "https://blueaivideo.com/home";
    await expect(call()).rejects.toThrow("无权"); expect(electron.dialog).not.toHaveBeenCalled(); expect(ai.compactContext).not.toHaveBeenCalled();
  });
  it("defaults to cancellation, discloses API use and never exposes the key in consent", async () => {
    electron.dialog.mockResolvedValue({ response: 0 }); await call(); expect(ai.compactContext).not.toHaveBeenCalled();
    const options = electron.dialog.mock.calls[0][1]; expect(options).toMatchObject({ defaultId: 0, cancelId: 0 });
    expect(options.detail).toContain("gpt-6.1-sol"); expect(options.detail).toContain("摘要可能省略细节"); expect(options.detail).not.toContain("fixture-original-last4");
    electron.dialog.mockResolvedValue({ response: 1 }); await call(); expect(ai.compactContext).toHaveBeenCalledExactlyOnceWith(id, expect.any(AbortSignal));
  });
  it.each(["thread", "workspace", "frame", "connection"])("rejects a changed %s after consent", async change => {
    const pending = deferred<any>(); electron.dialog.mockReturnValue(pending.promise); const operation = call();
    if (change === "thread") ai.store.update(id, { engineThreadId: "changed" });
    if (change === "workspace") ai.store.update(id, { workspace: { root: "C:\\fixture", mode: "read-only", cloudAnalysis: false, platformUpload: false } });
    if (change === "frame") contents.mainFrame = { ...frame };
    // Same endpoint and masked last4, but an entirely different credential.
    if (change === "connection") ai.configure({ baseUrl: "https://fixture.invalid/v1", apiKey: "fixture-different-last4" });
    pending.resolve({ response: 1 }); await expect(operation).rejects.toThrow("变化"); expect(ai.compactContext).not.toHaveBeenCalled();
  });
  it.each(["navigation", "destroyed", "freeze", "dispose"])("cancels pending consent on %s without stopping unrelated work", async trigger => {
    const pending = deferred<any>(); electron.dialog.mockReturnValue(pending.promise); const operation = call(), interrupt = vi.spyOn(ai, "interrupt");
    const signal = electron.dialog.mock.calls[0][1].signal as AbortSignal;
    if (trigger === "navigation") contents.emit("did-start-navigation", {}, "file:///new", false, true);
    if (trigger === "destroyed") contents.emit("destroyed");
    if (trigger === "freeze") activity.freeze();
    if (trigger === "dispose") dispose();
    expect(signal.aborted).toBe(true); pending.resolve({ response: 1 });
    if (trigger === "dispose") await expect(operation).rejects.toThrow("已关闭"); else await operation;
    expect(ai.compactContext).not.toHaveBeenCalled(); expect(interrupt).not.toHaveBeenCalled();
  });
  it("has one confirmation at a time and allows a later explicit request after cancellation", async () => {
    const pending = deferred<any>(); electron.dialog.mockReturnValueOnce(pending.promise); const operation = call();
    await expect(call()).rejects.toThrow("已有"); pending.resolve({ response: 0 }); await operation; await call(); expect(ai.compactContext).toHaveBeenCalledTimes(1);
  });
  it("passes its owned cancellation to the accepted operation", async () => {
    let owned: AbortSignal | undefined; const pending = deferred<void>();
    vi.mocked(ai.compactContext).mockImplementation(async (_id, signal) => { owned = signal; await pending.promise; });
    const operation = call(); await vi.waitFor(() => expect(owned).toBeDefined()); contents.emit("render-process-gone");
    expect(owned!.aborted).toBe(true); pending.resolve(); await operation;
  });
});
