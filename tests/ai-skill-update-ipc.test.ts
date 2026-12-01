import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { IPC } from "../src/shared/ipc";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), choose: vi.fn(), confirm: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showOpenDialog: electron.choose, showMessageBox: electron.confirm }, shell: {},
  ipcMain: { removeHandler: (channel: string) => electron.handlers.delete(channel), handle: (channel: string, handler: any) => electron.handlers.set(channel, handler) } }));
import { registerAiIpc } from "../src/main/ai/ipc";

describe("trusted explicit Skill update selection and confirmation", () => {
  let root: string, source: string, ai: AiDirectorService, db: XinyingDatabase, release: () => void, frame: { url: string }, destroyed: boolean, event: any;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-update-ipc-")); source = path.join(root, "source"); fs.mkdirSync(source);
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    ai = new AiDirectorService(new AiStore(db, { available: () => false, encrypt: text => text, decrypt: text => text }), new AiRuntime(path.join(root, "private"), () => path.join(root, "NO-ENGINE")), () => { throw Error("NO MODEL"); }, undefined, null);
    fs.writeFileSync(path.join(source, "SKILL.md"), "---\nname: director-fixture\ndescription: Isolated Skill\nversion: '1'\n---\nNever execute.\n");
    ai.skillManager.importDirectory(source); ai.skillManager.setEnabled("director-fixture", false); fs.appendFileSync(path.join(source, "SKILL.md"), "\nUpdated content, same version.\n");
    frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; destroyed = false; event = { sender: { id: 73 }, senderFrame: frame };
    release = registerAiIpc({ isDestroyed: () => destroyed, webContents: { id: 73, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow, ai);
    electron.choose.mockReset().mockResolvedValue({ canceled: false, filePaths: [source] }); electron.confirm.mockReset().mockResolvedValue({ response: 0 });
  });
  afterEach(async () => {
    release(); await ai.shutdown(); db.close(); vi.restoreAllMocks(); expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-skill-update-ipc-/);
    expect(fs.realpathSync(root)).toBe(root); await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const call = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!(event, ...args);
  const preview = () => call(IPC.aiSkillUpdatePreview, "director-fixture", "folder");
  it("uses a native source chooser, not a renderer path, and previews without mutation or model startup", async () => {
    const result = await preview(); expect(result.changes.modified).toBe(1); expect(electron.choose).toHaveBeenCalledOnce(); expect(electron.confirm).not.toHaveBeenCalled();
    expect(ai.skillManager.get("director-fixture")).toMatchObject({ enabled: false, previousVersions: [] }); expect(ai.status().running).toBe(false);
    await expect(call(IPC.aiSkillUpdatePreview, source, "folder")).rejects.toThrow(); await expect(call(IPC.aiSkillUpdatePreview, "director-fixture", source)).rejects.toThrow();
    expect(electron.choose).toHaveBeenCalledOnce();
  });
  it("cancels source selection before preparing a candidate", async () => {
    electron.choose.mockResolvedValueOnce({ canceled: true, filePaths: [] }); const spy = vi.spyOn(ai.skillManager, "prepareUpdate");
    expect(await preview()).toBeNull(); expect(spy).not.toHaveBeenCalled(); expect(electron.confirm).not.toHaveBeenCalled();
  });
  it("defaults to cancelling update and allows the same valid preview to be explicitly confirmed later", async () => {
    const result = await preview(); expect(await call(IPC.aiSkillUpdateApply, result.token)).toBeNull();
    const options = electron.confirm.mock.calls[0][1]; expect(options).toMatchObject({ title: "确认更新完整 Skill", defaultId: 0, cancelId: 0 }); expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.detail).toContain("保持停用"); expect(options.detail).toContain("不自动安装依赖");
    electron.confirm.mockResolvedValueOnce({ response: 1 }); expect(await call(IPC.aiSkillUpdateApply, result.token)).toMatchObject({ enabled: false, previousVersions: [expect.any(String)] });
    expect(fs.readFileSync(path.join(ai.skillManager.skillRoot, "director-fixture/SKILL.md"), "utf8")).toContain("Updated content");
    await expect(call(IPC.aiSkillUpdateApply, result.token)).rejects.toThrow("失效"); expect(electron.confirm).toHaveBeenCalledTimes(2);
  });
  it.each(["other-window", "subframe", "remote-page"])("rejects %s before selecting, updating or discarding", async kind => {
    const result = await preview(), read = vi.spyOn(ai.skillManager, "inspectUpdate"); electron.choose.mockClear();
    if (kind === "other-window") event.sender.id = 5; if (kind === "subframe") event.senderFrame = { ...frame }; if (kind === "remote-page") frame.url = "https://blueaivideo.com/home";
    for (const [channel, args] of [[IPC.aiSkillUpdatePreview, ["director-fixture", "folder"]], [IPC.aiSkillUpdateApply, [result.token]], [IPC.aiSkillUpdateDiscard, [result.token]]] as const) await expect(call(channel, ...args)).rejects.toThrow("无权");
    expect(read).not.toHaveBeenCalled(); expect(electron.choose).not.toHaveBeenCalled(); expect(electron.confirm).not.toHaveBeenCalled();
  });
  it.each(["dispose", "destroy", "navigate", "close"])("rejects late native approval after %s", async action => {
    const result = await preview(); electron.confirm.mockImplementationOnce(async () => {
      if (action === "dispose") release(); if (action === "destroy") destroyed = true; if (action === "navigate") frame.url = "https://blueaivideo.com/home"; if (action === "close") ai.close(); return { response: 1 };
    });
    await expect(call(IPC.aiSkillUpdateApply, result.token)).rejects.toThrow(); expect(ai.skillManager.get("director-fixture").previousVersions).toEqual([]);
  });
  it("revalidates the active Skill after approval and retains edits instead of updating", async () => {
    const result = await preview(); electron.confirm.mockImplementationOnce(async () => { ai.skillManager.setEnabled("director-fixture", true); return { response: 1 }; });
    await expect(call(IPC.aiSkillUpdateApply, result.token)).rejects.toThrow("变化"); expect(ai.skillManager.get("director-fixture")).toMatchObject({ enabled: true, previousVersions: [] });
  });
  it("holds maintenance through native selection and discards only the named preview", async () => {
    let finish!: (value: unknown) => void; electron.choose.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = preview(); await vi.waitFor(() => expect(electron.choose).toHaveBeenCalledOnce()); await expect(preview()).rejects.toThrow("管理技能");
    finish({ canceled: false, filePaths: [source] }); const result = await pending;
    await expect(call(IPC.aiSkillUpdateDiscard, "f".repeat(64))).rejects.toThrow("失效"); expect(ai.skillManager.inspectUpdate(result.token)).toBeTruthy();
    await call(IPC.aiSkillUpdateDiscard, result.token); expect(fs.existsSync(path.dirname(result.candidate.path))).toBe(false); expect(ai.skillManager.get("director-fixture").previousVersions).toEqual([]);
  });
  it("rejects a late source selection after shutdown, before reading that source", async () => {
    const spy = vi.spyOn(ai.skillManager, "prepareUpdate"); electron.choose.mockImplementationOnce(async () => { ai.close(); return { canceled: false, filePaths: [source] }; });
    await expect(preview()).rejects.toThrow("停止"); expect(spy).not.toHaveBeenCalled();
  });
  it("cleans its unconfirmed candidate on normal service shutdown", async () => {
    const result = await preview(); await ai.shutdown(); expect(fs.existsSync(path.dirname(result.candidate.path))).toBe(false);
    expect(ai.skillManager.get("director-fixture").previousVersions).toEqual([]);
  });
  it("does not close the AI engine merely to discard an inactive preview", async () => {
    const result = await preview(), close = vi.spyOn(ai, "close"); await call(IPC.aiSkillUpdateDiscard, result.token);
    expect(close).not.toHaveBeenCalled(); expect(fs.existsSync(path.dirname(result.candidate.path))).toBe(false);
  });
});
