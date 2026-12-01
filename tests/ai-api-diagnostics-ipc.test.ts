import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { AiDirectorService } from "../src/main/ai/service";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiStore } from "../src/main/ai/store";
import { XinyingDatabase } from "../src/core/database";
import { IPC } from "../src/shared/ipc";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), showMessageBox: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: electron.showMessageBox }, shell: { trashItem: vi.fn() }, ipcMain: {
  removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, handler: any) => electron.handlers.set(name, handler),
} }));
import { registerAiIpc } from "../src/main/ai/ipc";
let root: string, db: XinyingDatabase, ai: AiDirectorService, dispose: () => void, frame: { url: string }, event: any, destroyed: boolean;
let request: ReturnType<typeof vi.fn>, createRuntime: ReturnType<typeof vi.fn>;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-api-probe-ipc-")); db = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
  const store = new AiStore(db, { available: () => true, encrypt: text => text, decrypt: text => text }); store.configure("https://fixture.invalid/v1", "fixture-only-private-key");
  request = vi.fn(async () => { throw Error("NO REAL API"); }); createRuntime = vi.fn(directory => new AiRuntime(directory, () => path.join(root, "missing-engine")));
  ai = new AiDirectorService(store, new AiRuntime(path.join(root, "private")), undefined, undefined, null, undefined, { request: request as typeof fetch, runtime: createRuntime });
  destroyed = false; frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; event = { sender: { id: 92 }, senderFrame: frame };
  const window = { isDestroyed: () => destroyed, webContents: { id: 92, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow;
  electron.showMessageBox.mockReset().mockResolvedValue({ response: 0 }); dispose = registerAiIpc(window, ai);
});
afterEach(async () => {
  dispose(); await ai.shutdown(); db.close(); vi.restoreAllMocks(); expect(path.dirname(root)).toBe(os.tmpdir()); expect(path.basename(root)).toMatch(/^xinying-api-probe-ipc-/);
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
});
const call = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!(event, ...args);
describe("native human-only paid API diagnostic approval", () => {
  it("starts with no result and defaults to cancel, without any engine or model request", async () => {
    expect(await call(IPC.aiApiDiagnostics)).toBeNull(); const result = await call(IPC.aiApiDiagnosticsRun, true);
    expect(result.status).toBe("cancelled"); expect(request).not.toHaveBeenCalled(); expect(createRuntime).not.toHaveBeenCalled();
    const options = electron.showMessageBox.mock.calls[0][1]; expect(options).toMatchObject({ defaultId: 0, cancelId: 0, title: "逐项验证 AI API（可能收费）" });
    expect(options.detail).toContain("最多5次"); expect(options.detail).toContain("2048"); expect(options.detail).toContain("不读取用户文件"); expect(options.detail).not.toContain("fixture-only-private-key");
    expect(ai.store.list()).toHaveLength(0);
  });
  it.each(["window", "subframe", "remote"])("rejects %s before status, stopping or a paid confirmation", async origin => {
    if (origin === "window") event.sender.id = 93; if (origin === "subframe") event.senderFrame = { ...frame }; if (origin === "remote") frame.url = "https://blueaivideo.com/home";
    for (const channel of [IPC.aiApiDiagnostics, IPC.aiApiDiagnosticsRun, IPC.aiApiDiagnosticsStop]) await expect(call(channel, true)).rejects.toThrow("无权");
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
  });
  it.each(["dispose", "destroy", "navigate", "close"])("does not adopt an approval arriving after %s", async action => {
    electron.showMessageBox.mockImplementationOnce(async () => {
      if (action === "dispose") dispose(); if (action === "destroy") destroyed = true; if (action === "navigate") frame.url = "https://blueaivideo.com/home"; if (action === "close") ai.close();
      return { response: 1 };
    });
    const report = await call(IPC.aiApiDiagnosticsRun, true).catch(error => error);
    if (!(report instanceof Error)) expect(report.status).not.toBe("completed");
    expect(createRuntime).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
  });
  it("requires literal confirmation and refuses key changes, chat, Skill changes and duplicate probes during approval", async () => {
    for (const value of [false, "true", 1, undefined]) await expect(call(IPC.aiApiDiagnosticsRun, value)).rejects.toThrow();
    expect(electron.showMessageBox).not.toHaveBeenCalled();
    electron.showMessageBox.mockImplementationOnce(async () => {
      expect(() => ai.configure({ baseUrl: "https://different.invalid/v1", apiKey: "other" })).toThrow("停止"); expect(() => ai.clearKey()).toThrow("停止");
      await expect(ai.send({ conversationId: ai.store.create().conversation.id, text: "continue" })).rejects.toThrow("正在进行");
      await expect(ai.changeSkills(async () => {})).rejects.toThrow("停止");
      await expect(call(IPC.aiApiDiagnosticsRun, true)).rejects.toThrow("停止"); return { response: 0 };
    });
    expect((await call(IPC.aiApiDiagnosticsRun, true)).status).toBe("cancelled"); expect(request).not.toHaveBeenCalled();
  });
  it("invalidates previous capability results on a saved API change instead of displaying old passes", async () => {
    await call(IPC.aiApiDiagnosticsRun, true); expect(await call(IPC.aiApiDiagnostics)).not.toBeNull();
    await call(IPC.aiConfigure, { baseUrl: "https://different.invalid/v1", apiKey: "different-fixture-key" }); expect(await call(IPC.aiApiDiagnostics)).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
});
