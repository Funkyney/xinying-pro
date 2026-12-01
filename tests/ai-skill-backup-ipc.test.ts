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
import { IPC } from "../src/shared/ipc";

const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), confirm: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: electron.confirm }, shell: {},
  ipcMain: { removeHandler: (channel: string) => electron.handlers.delete(channel), handle: (channel: string, handler: any) => electron.handlers.set(channel, handler) } }));
import { registerAiIpc } from "../src/main/ai/ipc";

describe("retained Skill backup trusted native restore gate", () => {
  let root: string, ai: AiDirectorService, db: XinyingDatabase, release: () => void, frame: { url: string }, destroyed: boolean, event: any, versionId: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-backup-ipc-")); db = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(db, { available: () => false, encrypt: text => text, decrypt: text => text });
    ai = new AiDirectorService(store, new AiRuntime(path.join(root, "private"), () => path.join(root, "NO-ENGINE")), () => { throw Error("NO MODEL"); }, undefined, null);
    const source = path.join(root, "source"); fs.mkdirSync(source); fs.writeFileSync(path.join(source, "SKILL.md"), "---\nname: director-fixture\ndescription: Isolated backup\nversion: '1'\n---\nNever run.\n");
    ai.skillManager.importDirectory(source); ai.skillManager.setEnabled("director-fixture", false); ai.skillManager.remove("director-fixture"); versionId = ai.skillManager.listBackups().items[0].versionId!;
    frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; destroyed = false;
    event = { sender: { id: 73 }, senderFrame: frame };
    release = registerAiIpc({ isDestroyed: () => destroyed, webContents: { id: 73, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow, ai);
    electron.confirm.mockReset().mockResolvedValue({ response: 0 });
  });
  afterEach(async () => {
    release(); await ai.shutdown(); db.close(); vi.restoreAllMocks();
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-skill-backup-ipc-/); expect(fs.realpathSync(root)).toBe(root);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 });
  });
  const call = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!(event, ...args);
  const inspect = () => call(IPC.aiSkillBackupInspect, "director-fixture", versionId);
  const restore = async () => call(IPC.aiSkillBackupRestore, "director-fixture", versionId, (await inspect()).token);
  it("discovers and inspects without API or approval, but restore defaults to native cancellation", async () => {
    expect((await call(IPC.aiSkillBackups)).items).toHaveLength(1); expect((await inspect()).skill.enabled).toBe(false); expect(electron.confirm).not.toHaveBeenCalled();
    expect(await restore()).toBeNull(); expect(ai.skillManager.list()).toEqual([]);
    const options = electron.confirm.mock.calls[0][1]; expect(options).toMatchObject({ title: "恢复完整 Skill 备份", defaultId: 0, cancelId: 0 });
    expect(options.signal).toBeInstanceOf(AbortSignal); expect(options.detail).toContain("当前未安装"); expect(options.detail).toContain("恢复后状态：停用");
  });
  it("restores only after native approval and retains the backup's disabled state", async () => {
    electron.confirm.mockResolvedValueOnce({ response: 1 }); expect((await restore())[0]).toMatchObject({ name: "director-fixture", enabled: false });
    expect(electron.confirm).toHaveBeenCalledOnce(); expect(ai.skillManager.listBackups().items).toEqual([]);
  });
  it.each(["other-window", "subframe", "remote-page"])("rejects %s for all three backup entry points before inspecting or approving", async kind => {
    const token = (await inspect()).token, spy = vi.spyOn(ai.skillManager, "inspectBackup");
    if (kind === "other-window") event.sender.id = 11;
    if (kind === "subframe") event.senderFrame = { ...frame };
    if (kind === "remote-page") frame.url = "https://blueaivideo.com/home";
    for (const [channel, args] of [[IPC.aiSkillBackups, []], [IPC.aiSkillBackupInspect, ["director-fixture", versionId]], [IPC.aiSkillBackupRestore, ["director-fixture", versionId, token]]] as const) await expect(call(channel, ...args)).rejects.toThrow("无权");
    expect(spy).not.toHaveBeenCalled(); expect(electron.confirm).not.toHaveBeenCalled();
  });
  it.each(["dispose", "destroy", "navigate", "close"])("rejects a late approval after %s without consuming the backup", async action => {
    electron.confirm.mockImplementationOnce(async () => {
      if (action === "dispose") release(); if (action === "destroy") destroyed = true; if (action === "navigate") frame.url = "https://blueaivideo.com/home"; if (action === "close") ai.close();
      return { response: 1 };
    });
    await expect(restore()).rejects.toThrow(); expect(ai.skillManager.list()).toEqual([]); expect(ai.skillManager.listBackups().items).toHaveLength(1);
  });
  it("revalidates complete bytes after approval and never retries a changed backup", async () => {
    electron.confirm.mockImplementationOnce(async () => { fs.appendFileSync(path.join(root, "private/skill-versions/director-fixture", versionId, "SKILL.md"), "changed"); return { response: 1 }; });
    await expect(restore()).rejects.toThrow("变化"); expect(electron.confirm).toHaveBeenCalledOnce(); expect(ai.skillManager.list()).toEqual([]);
  });
  it("rejects stale inspection before opening a native dialog", async () => {
    const token = (await inspect()).token; fs.appendFileSync(path.join(root, "private/skill-versions/director-fixture", versionId, "SKILL.md"), "changed");
    await expect(call(IPC.aiSkillBackupRestore, "director-fixture", versionId, token)).rejects.toThrow("变化"); expect(electron.confirm).not.toHaveBeenCalled();
  });
  it("rejects renderer paths, invalid versions and truthy approval substitutes", async () => {
    for (const args of [[root, versionId, "a".repeat(64)], ["director-fixture", "../escape", "a".repeat(64)], ["director-fixture", versionId, true]]) await expect(call(IPC.aiSkillBackupRestore, ...args)).rejects.toThrow();
    expect(electron.confirm).not.toHaveBeenCalled();
  });
  it("holds AI/script exclusion through confirmation and aborts the native request on close", async () => {
    let choose!: (value: { response: number }) => void;
    electron.confirm.mockImplementationOnce(() => new Promise(resolve => { choose = resolve; })); const pending = restore();
    await vi.waitFor(() => expect(electron.confirm).toHaveBeenCalledOnce()); const signal = electron.confirm.mock.calls[0][1].signal as AbortSignal;
    await expect(restore()).rejects.toThrow("管理技能"); const conversation = ai.store.create().conversation.id;
    await expect(ai.send({ conversationId: conversation, text: "never", skillName: null })).rejects.toThrow();
    const workspace = path.join(root, "workspace"); fs.mkdirSync(workspace); const script = path.join(workspace, "never.cjs"); fs.writeFileSync(script, 'throw Error("NEVER");');
    ai.workspace.grant(conversation, { root: workspace, mode: "full-access", cloudAnalysis: false, platformUpload: false });
    await expect(ai.workspace.runScript(conversation, { path: script, args: [], timeoutMs: 1000, requestId: randomUUID(), expectedVersion: ai.workspace.read(conversation, script).version! })).rejects.toThrow("维护");
    ai.close(); expect(signal.aborted).toBe(true); choose({ response: 1 }); await expect(pending).rejects.toThrow("停止"); expect(ai.skillManager.list()).toEqual([]);
  });
});
