import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { AiDirectorService } from "../src/main/ai/service";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiStore } from "../src/main/ai/store";
import { XinyingDatabase } from "../src/core/database";
import { IPC } from "../src/shared/ipc";
import { writeSeedanceFixture } from "./fixtures/seedance-evaluation";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), showMessageBox: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: electron.showMessageBox }, shell: { trashItem: vi.fn() }, ipcMain: {
  removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, handler: any) => electron.handlers.set(name, handler),
} }));
import { registerAiIpc } from "../src/main/ai/ipc";
let root: string, db: XinyingDatabase, ai: AiDirectorService, dispose: () => void, frame: { url: string }, event: any, destroyed: boolean;
let request: ReturnType<typeof vi.fn>, createRuntime: ReturnType<typeof vi.fn>;
let webContents: EventEmitter;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-seedance-eval-ipc-")); db = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
  const store = new AiStore(db, { available: () => true, encrypt: text => text, decrypt: text => text }); store.configure("https://fixture.invalid/v1", "fixture-private-key");
  request = vi.fn(async () => { throw Error("NO REAL API"); }); createRuntime = vi.fn(directory => new AiRuntime(directory, () => path.join(root, "missing-engine")));
  ai = new AiDirectorService(store, new AiRuntime(path.join(root, "private")), undefined, undefined, null, undefined, {}, undefined, { request: request as typeof fetch, runtime: createRuntime });
  const source = path.join(root, "source"); writeSeedanceFixture(source); ai.skillManager.importDirectory(source);
  destroyed = false; frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; event = { sender: { id: 92 }, senderFrame: frame };
  webContents = Object.assign(new EventEmitter(), { id: 92, mainFrame: frame, send: vi.fn() });
  const window = { isDestroyed: () => destroyed, webContents } as unknown as BrowserWindow;
  electron.showMessageBox.mockReset().mockResolvedValue({ response: 0, checkboxChecked: false }); dispose = registerAiIpc(window, ai);
});
afterEach(async () => { dispose(); await ai.shutdown(); db.close(); vi.restoreAllMocks(); });
const call = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!(event, ...args);
async function selection() { const preview = await call(IPC.aiSeedanceEvaluationPreview); return { token: preview.token, requestId: randomUUID(), caseIds: [preview.cases[0].id] }; }
describe("native user-only Seedance evaluation cloud/cost approval and lifecycle", () => {
  it("previews locally without a key, and defaults the separate cloud/cost checkbox and dialog to cancel", async () => {
    ai.clearKey(); const input = await selection(); expect(request).not.toHaveBeenCalled(); expect(createRuntime).not.toHaveBeenCalled();
    await expect(call(IPC.aiSeedanceEvaluationRun, input, true)).rejects.toThrow("API配置"); expect(electron.showMessageBox).not.toHaveBeenCalled();
    ai.configure({ baseUrl: "https://fixture.invalid/v1", apiKey: "fixture-private-key" }); const next = await selection();
    const report = await call(IPC.aiSeedanceEvaluationRun, next, true); expect(report.status).toBe("cancelled");
    const options = electron.showMessageBox.mock.calls[0][1]; expect(options).toMatchObject({ defaultId: 0, cancelId: 0, checkboxChecked: false, title: "Seedance20 模型评测（可能收费）" });
    for (const marker of ["最多2次", "4096", "gpt-6.1-sol", "不上传心影", "不证明动态激活"]) expect(options.detail).toContain(marker);
    expect(options.detail).not.toContain("fixture-private-key"); expect(request).not.toHaveBeenCalled(); expect(createRuntime).not.toHaveBeenCalled(); expect(ai.store.list()).toHaveLength(0);
  });
  it("does not treat clicking continue without the explicit cloud/cost checkbox as approval", async () => {
    const input = await selection(); electron.showMessageBox.mockResolvedValueOnce({ response: 1, checkboxChecked: false });
    expect((await call(IPC.aiSeedanceEvaluationRun, input, true)).status).toBe("cancelled"); expect(createRuntime).not.toHaveBeenCalled();
    electron.showMessageBox.mockResolvedValueOnce({ response: 1, checkboxChecked: true });
    const report = await call(IPC.aiSeedanceEvaluationRun, { ...input, requestId: randomUUID() }, true);
    expect(report.status).toBe("failed"); expect(createRuntime).toHaveBeenCalledOnce(); expect(request).not.toHaveBeenCalled();
  });
  it.each(["window", "subframe", "remote"])("rejects %s before any read, stop or cost prompt", async origin => {
    if (origin === "window") event.sender.id = 93; if (origin === "subframe") event.senderFrame = { ...frame }; if (origin === "remote") frame.url = "https://blueaivideo.com/home";
    for (const channel of [IPC.aiSeedanceEvaluationPreview, IPC.aiSeedanceEvaluationStatus, IPC.aiSeedanceEvaluationRun, IPC.aiSeedanceEvaluationStop]) await expect(call(channel, true)).rejects.toThrow("无权");
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
  });
  it.each(["dispose", "destroy", "navigate", "close"])("rejects late approval after %s", async action => {
    const input = await selection();
    electron.showMessageBox.mockImplementationOnce(async () => {
      if (action === "dispose") dispose(); if (action === "destroy") destroyed = true; if (action === "navigate") frame.url = "https://blueaivideo.com/home"; if (action === "close") ai.close();
      return { response: 1, checkboxChecked: true };
    });
    const report = await call(IPC.aiSeedanceEvaluationRun, input, true).catch(error => error);
    if (!(report instanceof Error)) expect(report.status).not.toBe("completed"); expect(createRuntime).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled();
  });
  it("requires literal confirmation and serializes chat, settings, Skill changes and other diagnostics", async () => {
    const input = await selection();
    for (const value of [false, "true", 1, undefined]) await expect(call(IPC.aiSeedanceEvaluationRun, input, value)).rejects.toThrow();
    expect(electron.showMessageBox).not.toHaveBeenCalled();
    electron.showMessageBox.mockImplementationOnce(async () => {
      expect(() => ai.configure({ baseUrl: "https://different.invalid/v1" })).toThrow("停止"); expect(() => ai.clearKey()).toThrow("停止");
      await expect(ai.send({ conversationId: ai.store.create().conversation.id, text: "continue" })).rejects.toThrow("正在进行");
      await expect(ai.changeSkills(async () => {})).rejects.toThrow("停止");
      await expect(call(IPC.aiApiDiagnosticsRun, true)).rejects.toThrow("停止");
      await expect(call(IPC.aiSeedanceEvaluationRun, { ...input, requestId: randomUUID() }, true)).rejects.toThrow("停止");
      return { response: 0 };
    });
    expect((await call(IPC.aiSeedanceEvaluationRun, input, true)).status).toBe("cancelled"); expect(request).not.toHaveBeenCalled();
  });
  it("cancels its own start before the first report, while an old engine is still draining", async () => {
    const input = await selection(); let release!: () => void;
    vi.spyOn(ai as any, "waitForEngines").mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const pending = call(IPC.aiSeedanceEvaluationRun, input, true);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    await call(IPC.aiSeedanceEvaluationStop, input.requestId); release(); await expect(pending).rejects.toThrow("尚未发送");
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled(); expect(createRuntime).not.toHaveBeenCalled();
  });
  it.each(["did-start-navigation", "render-process-gone", "destroyed"])("host %s cancels a start without relying on renderer cleanup", async name => {
    const input = await selection(); let release!: () => void;
    vi.spyOn(ai as any, "waitForEngines").mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const pending = call(IPC.aiSeedanceEvaluationRun, input, true);
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    webContents.emit(name, {}, frame.url, false, true); release();
    await expect(pending).rejects.toThrow("尚未发送");
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(request).not.toHaveBeenCalled(); expect(createRuntime).not.toHaveBeenCalled();
  });
  it("does not treat subframe or same-document navigation as a renderer replacement, and removes host listeners on dispose", () => {
    const cancel = vi.spyOn(ai, "cancelSeedanceEvaluation");
    webContents.emit("did-start-navigation", {}, frame.url, false, false);
    webContents.emit("did-start-navigation", {}, frame.url + "#local", true, true);
    expect(cancel).not.toHaveBeenCalled();
    dispose(); expect(cancel).toHaveBeenCalledOnce();
    for (const name of ["did-start-navigation", "render-process-gone", "destroyed"]) expect(webContents.listenerCount(name)).toBe(0);
    webContents.emit("render-process-gone"); expect(cancel).toHaveBeenCalledOnce();
  });
  it("invalidates reports and previews when the saved API changes", async () => {
    const input = await selection(); await call(IPC.aiSeedanceEvaluationRun, input, true); expect(await call(IPC.aiSeedanceEvaluationStatus)).not.toBeNull();
    ai.configure({ baseUrl: "https://different.invalid/v1", apiKey: "different-fixture" }); expect(await call(IPC.aiSeedanceEvaluationStatus)).toBeNull();
    await expect(call(IPC.aiSeedanceEvaluationRun, { ...input, requestId: randomUUID() }, true)).rejects.toThrow("预览");
  });
});
