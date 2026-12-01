import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { AiDarwinPythonRuntime } from "../src/main/ai/darwin-python-runtime";
import { IPC } from "../src/shared/ipc";

const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), showMessageBox: vi.fn(), trashItem: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: electron.showMessageBox }, shell: { trashItem: electron.trashItem },
  ipcMain: { removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, handler: any) => electron.handlers.set(name, handler) } }));
import { registerAiIpc } from "../src/main/ai/ipc";

describe("cache maintenance trusted native gate and script/runtime lifecycle", () => {
  let root: string, state: string, cache: string, file: string, db: XinyingDatabase, ai: AiDirectorService;
  let dispose: () => void, frame: { url: string }, destroyed: boolean, event: any;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-cache-ipc-")); fs.chmodSync(root, 0o700);
    state = path.join(root, "private-ai"); fs.mkdirSync(state, { mode: 0o700 }); cache = path.join(state, "python-runtime-cache");
    const content = path.join(cache, "20261124/darwin-arm64/python/bin"); fs.mkdirSync(content, { recursive: true, mode: 0o700 });
    file = path.join(content, "fixture.bin"); fs.writeFileSync(file, "fixture-only, never execute");
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(db, { available: () => false, encrypt: text => text, decrypt: text => text });
    const python = new AiDarwinPythonRuntime(state, { arch: "arm64", archiveRoot: path.join(root, "no-archives") });
    ai = new AiDirectorService(store, new AiRuntime(state, () => path.join(root, "no-engine")), undefined, undefined, python);
    frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; destroyed = false;
    const window = { isDestroyed: () => destroyed, webContents: { id: 51, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow;
    event = { sender: { id: 51 }, senderFrame: frame };
    dispose = registerAiIpc(window, ai); electron.showMessageBox.mockReset().mockResolvedValue({ response: 0 }); electron.trashItem.mockReset();
  });
  afterEach(async () => {
    dispose(); await ai.shutdown(); db.close(); vi.restoreAllMocks();
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-cache-ipc-/);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 });
  });
  const call = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!(event, ...args);
  const preview = () => call(IPC.aiPythonCacheStatus);
  const recycle = async (token?: string, confirm: unknown = true) => call(IPC.aiPythonCacheRecycle, token ?? (await preview()).token, confirm);
  const script = () => {
    const content = path.join(root, "workspace"); fs.mkdirSync(content); const source = path.join(content, "test.cjs"); fs.writeFileSync(source, 'throw Error("NEVER");');
    const id = ai.store.create().conversation.id; ai.workspace.grant(id, { root: content, mode: "full-access", cloudAnalysis: false, platformUpload: false });
    return { id, request: { path: source, requestId: randomUUID(), expectedVersion: ai.workspace.read(id, source).version!, args: [], timeoutMs: 1000 } };
  };
  it("read-only inspection needs no API and native reset defaults to cancel", async () => {
    expect(await preview()).toMatchObject({ exists: true, files: 1 }); expect(electron.showMessageBox).not.toHaveBeenCalled();
    await expect(recycle()).rejects.toThrow("已取消"); expect(electron.trashItem).not.toHaveBeenCalled();
    const options = electron.showMessageBox.mock.calls[0][1]; expect(options).toMatchObject({ defaultId: 0, cancelId: 0, title: "重置 Python 私有缓存" });
    expect(options.detail).toContain(cache); expect(options.detail).toContain("不会自动继续旧脚本"); expect(options.signal).toBeInstanceOf(AbortSignal);
  });
  it.each(["other-window", "subframe", "remote-page"])("rejects %s before inspecting or asking native approval", async kind => {
    const token = (await preview()).token;
    if (kind === "other-window") event.sender.id = 99;
    if (kind === "subframe") event.senderFrame = { ...frame };
    if (kind === "remote-page") frame.url = "https://blueaivideo.com/home";
    await expect(recycle(token)).rejects.toThrow("无权"); expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(electron.trashItem).not.toHaveBeenCalled();
  });
  it("accepts no renderer target path or truthy confirmation", async () => {
    for (const confirm of ["true", 1, false, undefined]) await expect(call(IPC.aiPythonCacheRecycle, (await preview()).token, confirm)).rejects.toThrow();
    await expect(recycle(cache)).rejects.toThrow(); expect(electron.showMessageBox).not.toHaveBeenCalled();
  });
  it.each(["dispose", "destroy", "navigate", "close"])("does not use late native approval after %s", async action => {
    electron.showMessageBox.mockImplementationOnce(async () => {
      if (action === "dispose") dispose();
      if (action === "destroy") destroyed = true;
      if (action === "navigate") frame.url = "https://blueaivideo.com/home";
      if (action === "close") ai.close();
      return { response: 1 };
    });
    await expect(recycle()).rejects.toThrow(); expect(electron.trashItem).not.toHaveBeenCalled(); expect(fs.existsSync(file)).toBe(true);
  });
  it("rechecks bytes metadata after approval instead of trusting a renderer token", async () => {
    electron.showMessageBox.mockImplementationOnce(async () => { fs.appendFileSync(file, "changed"); return { response: 1 }; });
    await expect(recycle()).rejects.toThrow("变化"); expect(electron.trashItem).not.toHaveBeenCalled();
  });
  it("prevents duplicate dialogs, AI turns, and new manual scripts while maintenance is awaiting approval", async () => {
    const fixture = script(), token = (await preview()).token; let choose!: (value: { response: number }) => void;
    electron.showMessageBox.mockImplementationOnce(() => new Promise(resolve => { choose = resolve; }));
    const pending = recycle(token); await vi.waitFor(() => expect(electron.showMessageBox).toHaveBeenCalledOnce());
    await expect(recycle(token)).rejects.toThrow("停止 AI");
    await expect(ai.send({ conversationId: fixture.id, text: "never send", skillName: null })).rejects.toThrow();
    await expect(ai.workspace.runScript(fixture.id, fixture.request)).rejects.toThrow("维护"); expect(ai.workspace.scriptRuns(fixture.id)).toHaveLength(0);
    choose({ response: 0 }); await expect(pending).rejects.toThrow("取消"); expect(electron.trashItem).not.toHaveBeenCalled();
  });
  it("rejects maintenance while a script awaits independent native confirmation", async () => {
    const fixture = script(); let choose!: (value: { response: number }) => void;
    electron.showMessageBox.mockImplementationOnce(() => new Promise(resolve => { choose = resolve; }));
    const pending = ai.workspace.runScript(fixture.id, fixture.request);
    await vi.waitFor(() => expect(electron.showMessageBox).toHaveBeenCalledOnce());
    await expect(recycle()).rejects.toThrow("准备、确认或运行"); expect(electron.showMessageBox).toHaveBeenCalledOnce();
    choose({ response: 0 }); expect((await pending).status).toBe("cancelled"); expect(electron.trashItem).not.toHaveBeenCalled();
  });
  it("shutdown awaits an already-started native recycle operation and never retries it", async () => {
    electron.showMessageBox.mockResolvedValueOnce({ response: 1 }); let finish!: () => void;
    electron.trashItem.mockImplementationOnce((file: string) => new Promise<void>(resolve => { finish = () => { fs.renameSync(file, path.join(root, "fixture-recycled")); resolve(); }; }));
    const pending = recycle(); await vi.waitFor(() => expect(electron.trashItem).toHaveBeenCalledOnce());
    let closed = false; const stopping = ai.shutdown().then(() => { closed = true; }); await Promise.resolve(); expect(closed).toBe(false);
    finish(); expect(await pending).toMatchObject({ exists: false, token: null }); await stopping; expect(closed).toBe(true); expect(electron.trashItem).toHaveBeenCalledExactlyOnceWith(cache);
  });
  it("does not delete bundled Windows Python when no managed-cache provider exists", async () => {
    const other = new AiDirectorService(ai.store, new AiRuntime(state, () => path.join(root, "missing")), undefined, undefined, null);
    try { expect(await other.pythonCacheStatus()).toMatchObject({ supported: false, path: null }); await expect(other.recyclePythonCache("a".repeat(64), vi.fn(), vi.fn())).rejects.toThrow("随包组件"); }
    finally { await other.shutdown(); }
  });
});
