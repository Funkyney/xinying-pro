import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiAttachmentService } from "../src/main/ai/attachments";
import type { AiDirectorService } from "../src/main/ai/service";
import { IPC } from "../src/shared/ipc";

const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), showMessageBox: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, clipboard: {}, shell: {}, dialog: { showMessageBox: electron.showMessageBox },
  ipcMain: { removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, handler: any) => electron.handlers.set(name, handler) } }));
import { registerAiIpc } from "../src/main/ai/ipc";

describe("host-owned generation-reference upload consent", () => {
  let root: string, db: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService, id: string;
  let resume: ReturnType<typeof vi.fn>, window: BrowserWindow, contents: EventEmitter & { id: number; mainFrame: { url: string }; send: ReturnType<typeof vi.fn> };
  let cleanup: () => void, event: any, attachments: AiAttachmentService;
  const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "xinying-video-consent-ipc-")));
    db = new XinyingDatabase(createAppPaths(path.join(root, "data")).databasePath);
    store = new AiStore(db, { available: () => false, encrypt: value => value, decrypt: value => value });
    id = store.create().conversation.id; workspace = new AiWorkspaceService(store, db);
    workspace.grant(id, { root, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: false });
    contents = Object.assign(new EventEmitter(), { id: 19, mainFrame: { url: pathToFileURL(path.resolve("dist/index.html")).href }, send: vi.fn() });
    window = { isDestroyed: () => false, webContents: contents } as unknown as BrowserWindow;
    event = { sender: { id: 19 }, senderFrame: contents.mainFrame };
    resume = vi.fn(async (_id, check: () => void) => { check(); return {}; });
    attachments = new AiAttachmentService(store, workspace);
    const ai = Object.assign(new EventEmitter(), { store, workspace, attachments, generationPlans: { resumeVideoReferencesAfterUploadGrant: resume },
      status: () => ({ operationInProgress: false }), cancelSkillChanges: vi.fn() });
    electron.showMessageBox.mockReset().mockResolvedValue({ response: 1 });
    cleanup = registerAiIpc(window, ai as unknown as AiDirectorService);
  });
  afterEach(async () => {
    cleanup(); await flush(); await workspace.drainPending(); db.close(); vi.restoreAllMocks();
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-video-consent-ipc-/);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const full = (enabled = true, owner = event) => electron.handlers.get(IPC.aiFullAccess)!(owner, id, enabled);
  const configure = (upload = true, owner = event) => electron.handlers.get(IPC.aiWorkspaceConfigure)!(owner, id,
    { root, mode: "full-access", cloudAnalysis: true, platformUpload: upload });

  it.each(["full", "configure"] as const)("starts existing generation references only after an explicit false-to-true %s grant", async kind => {
    const grant = await (kind === "full" ? full() : configure()); await flush();
    expect(grant.platformUpload).toBe(true); expect(store.getConversation(id).workspace?.platformUpload).toBe(true);
    expect(resume).toHaveBeenCalledOnce(); expect(resume.mock.calls[0][0]).toBe(id);
    expect(electron.showMessageBox).toHaveBeenCalledOnce();
    const detail = electron.showMessageBox.mock.calls[0][1].detail;
    expect(detail).toContain("点击生成前"); expect(detail).toContain("普通聊天分析附件");
    expect(detail).toContain("官方"); expect(detail).toContain("已取得必要人物授权"); expect(detail).toContain("不会免除官方审核");
  });
  it.each(["full", "configure"] as const)("does not restart reviews for an already-true %s upload grant", async kind => {
    workspace.grant(id, { root, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: true });
    expect((await (kind === "full" ? full() : configure())).platformUpload).toBe(true); await flush();
    expect(resume).not.toHaveBeenCalled(); expect(electron.showMessageBox).not.toHaveBeenCalled();
  });
  it.each(["full", "configure"] as const)("does not start a review after a cancelled %s permission request", async kind => {
    electron.showMessageBox.mockResolvedValue({ response: 0 });
    if (kind === "full") expect((await full()).platformUpload).toBe(false);
    else await expect(configure()).rejects.toThrow("已取消");
    await flush(); expect(resume).not.toHaveBeenCalled(); expect(store.getConversation(id).workspace?.platformUpload).toBe(false);
  });
  it.each(["full", "configure"] as const)("preserves the successful %s permission receipt while background preparation fails", async kind => {
    let reject!: (error: Error) => void;
    resume.mockImplementationOnce(() => new Promise((_resolve, no) => { reject = no; }));
    const grant = await (kind === "full" ? full() : configure());
    expect(grant.platformUpload).toBe(true); expect(resume).toHaveBeenCalledOnce();
    reject(new Error("synthetic source failure Bearer synthetic-never-a-real-token")); await flush();
    expect(store.getConversation(id).workspace?.platformUpload).toBe(true);
    const failure = contents.send.mock.calls.find(([channel, value]) => channel === IPC.aiEvent && value.type === "error")?.[1];
    expect(failure.message).toContain("权限设置已保留"); expect(failure.message).toContain("未因此提交生成");
    expect(failure.message).not.toContain("synthetic-never-a-real-token");
  });
  it.each(["revoke", "navigation"] as const)("does not begin background preparation when %s follows the saved grant", async change => {
    const save = workspace.grant.bind(workspace);
    vi.spyOn(workspace, "grant").mockImplementationOnce((conversationId, grant) => {
      const result = save(conversationId, grant);
      queueMicrotask(() => {
        if (change === "revoke") workspace.revoke(id);
        else contents.emit("did-start-navigation", {}, contents.mainFrame.url, false, true);
      });
      return result;
    });
    await full(); await flush(); expect(resume).not.toHaveBeenCalled();
    if (change === "revoke") expect(store.getConversation(id).workspace).toBeNull();
  });
  it("rejects a late advanced grant after revocation rather than restoring it", async () => {
    let resolve!: (value: { response: number }) => void;
    electron.showMessageBox.mockImplementationOnce(() => new Promise(yes => { resolve = yes; }));
    const pending = configure(); workspace.revoke(id); resolve({ response: 1 });
    await expect(pending).rejects.toThrow("权限已变化"); await flush();
    expect(store.getConversation(id).workspace).toBeNull(); expect(resume).not.toHaveBeenCalled();
  });
  it("keeps revocation available and denies untrusted host callers", async () => {
    await full(false); await flush(); expect(resume).not.toHaveBeenCalled(); expect(store.getConversation(id).workspace).toBeNull();
    await expect(full(true, { ...event, sender: { id: 999 } })).rejects.toThrow("无权调用");
    await expect(configure(true, { ...event, sender: { id: 999 } })).rejects.toThrow("无权调用");
    expect(electron.showMessageBox).not.toHaveBeenCalled();
  });
});
