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
import { AiAttachmentStorage } from "../src/main/ai/attachment-storage";
import { IPC } from "../src/shared/ipc";
import type { AiMessage } from "../src/shared/ai-contracts";

const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), showMessageBox: vi.fn(), trashItem: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: electron.showMessageBox }, shell: { trashItem: electron.trashItem },
  ipcMain: { removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, handler: any) => electron.handlers.set(name, handler) } }));
import { registerAiIpc } from "../src/main/ai/ipc";

describe("message attachment copies: native recycling, durable unknowns and verified restoration", () => {
  let root: string, content: string, id: string, db: XinyingDatabase, ai: AiDirectorService, message: AiMessage;
  let dispose: () => void, frame: { url: string }, event: any, destroyed: boolean;
  const bridge = vi.fn(() => { throw Error("NEVER call a model in this fixture"); });
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-attachment-storage-")); content = path.join(root, "content"); fs.mkdirSync(content);
    fs.writeFileSync(path.join(content, "script.txt"), "唯一原稿：镜头一，保持参考顺序。");
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    ai = new AiDirectorService(new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }), new AiRuntime(path.join(root, "engine"), () => path.join(root, "NO-ENGINE")), bridge, undefined, null);
    id = ai.store.create().conversation.id; ai.store.update(id, { title: "测试宣传片", draft: "未发送草稿，不得删除" });
    ai.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    message = await save();
    frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; destroyed = false;
    const window = { isDestroyed: () => destroyed, webContents: { id: 71, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow;
    event = { sender: { id: 71 }, senderFrame: frame }; dispose = registerAiIpc(window, ai);
    electron.showMessageBox.mockReset().mockResolvedValue({ response: 0 }); electron.trashItem.mockReset(); bridge.mockClear();
  });
  afterEach(async () => {
    dispose(); await ai.shutdown(); db.close(); vi.restoreAllMocks();
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-attachment-storage-/);
    expect(fs.realpathSync(root)).toBe(root); await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  const save = async () => {
    ai.store.update(id, { draftAttachments: [] }); ai.attachments.add(id, [path.join(content, "script.txt")]);
    const items = ai.attachments.forSend(id), messageId = randomUUID();
    const stage = await ai.attachments.archive.stage(id, messageId, items, new AbortController().signal, () => {});
    const message: AiMessage = { id: messageId, conversationId: id, role: "user", text: "原聊天文字不得删除", attachments: stage.attachments, status: "completed", createdAt: new Date().toISOString() };
    stage.commit(() => ai.store.saveMessage(message)); stage.discard(); return message;
  };
  const call = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!(event, ...args);
  const inspect = () => call(IPC.aiAttachmentStorageInspect, id, message.id);
  const recycle = async (token?: string) => call(IPC.aiAttachmentStorageRecycle, id, message.id, token ?? (await inspect()).token, true);
  const preview = () => ai.attachments.archive.preview(id, message.id, message.attachments![0].id);
  const directory = () => path.join(root, "ai-chat-attachments", message.id);
  const copy = () => path.join(directory(), `${message.attachments![0].id}.txt`);
  const source = () => path.join(content, "script.txt");
  const moved = () => path.join(root, "fixture-recycled-message");
  const nativeMove = () => { electron.showMessageBox.mockResolvedValueOnce({ response: 1 }); electron.trashItem.mockImplementationOnce(async file => { expect(file).toBe(directory()); fs.renameSync(file, moved()); }); };

  it("lists metadata without reading payloads or any cloud call and verifies exact bytes on explicit inspection", async () => {
    const read = vi.spyOn(fs.promises, "open");
    const page = await call(IPC.aiAttachmentStorage); expect(page.entries).toHaveLength(1); expect(page.entries[0]).toMatchObject({ messageId: message.id, files: 1, bytes: fs.statSync(source()).size, state: "available" });
    expect(read).not.toHaveBeenCalled(); expect(await inspect()).toMatchObject({ path: directory(), token: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(bridge).not.toHaveBeenCalled(); expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(electron.trashItem).not.toHaveBeenCalled();
  });
  it("bounds keyset pages and keeps all registered messages, even with identical timestamps", async () => {
    for (let i = 0; i < 21; i++) await save();
    const first = await call(IPC.aiAttachmentStorage), second = await call(IPC.aiAttachmentStorage, first.nextBefore);
    expect(first.entries).toHaveLength(20); expect(second.entries).toHaveLength(2); expect(second.nextBefore).toBeNull();
    expect(new Set([...first.entries, ...second.entries].map(entry => entry.messageId)).size).toBe(22);
    for (const value of [0, -1, 1.5, "1", Infinity]) await expect(call(IPC.aiAttachmentStorage, value)).rejects.toThrow();
  });
  it("native confirmation defaults to cancel, describes irreplaceable copies and does not alter data", async () => {
    const original = fs.readFileSync(copy()); await expect(recycle()).rejects.toThrow("取消");
    expect(electron.trashItem).not.toHaveBeenCalled(); expect(fs.readFileSync(copy())).toEqual(original);
    const options = electron.showMessageBox.mock.calls[0][1]; expect(options).toMatchObject({ defaultId: 0, cancelId: 0, title: "回收此消息的附件副本" });
    expect(options.detail).toContain("不是可自动重建的缓存"); expect(options.detail).toContain("核对恢复"); expect(options.detail).toContain(directory());
    expect(db.db.prepare("SELECT * FROM ai_attachment_recycling").all()).toEqual([]);
  });
  it("recycles only the selected message and keeps sources, other copies, drafts, text and registry", async () => {
    const other = await save(), original = fs.readFileSync(source()); nativeMove(); await recycle();
    expect(electron.trashItem).toHaveBeenCalledExactlyOnceWith(directory()); expect(fs.existsSync(directory())).toBe(false);
    expect(fs.readFileSync(source())).toEqual(original); expect(fs.existsSync(path.join(root, "ai-chat-attachments", other.id))).toBe(true);
    expect(ai.store.message(id, message.id).text).toBe("原聊天文字不得删除"); expect(ai.store.getConversation(id).draft).toBe("未发送草稿，不得删除");
    expect(db.db.prepare("SELECT * FROM ai_attachment_archives").all()).toHaveLength(2);
    await expect(preview()).rejects.toThrow("副本已回收");
    expect((await call(IPC.aiAttachmentStorage)).entries.find(entry => entry.messageId === message.id).state).toBe("recycled");
  });
  it("does not fall back to same-name sources and restores only a full verified message directory", async () => {
    const bytes = fs.readFileSync(source()); nativeMove(); await recycle(); fs.writeFileSync(source(), "同名新稿，不得读取");
    await expect(preview()).rejects.toThrow("核对恢复");
    fs.renameSync(moved(), directory()); await expect(preview()).rejects.toThrow("核对恢复");
    expect(await call(IPC.aiAttachmentStorageRecover, id, message.id)).toMatchObject({ state: "available", bytes: bytes.length });
    expect((await preview()).file!.text).toBe(bytes.toString("utf8")); expect(fs.readFileSync(source(), "utf8")).toBe("同名新稿，不得读取");
    expect(electron.trashItem).toHaveBeenCalledOnce(); expect(bridge).not.toHaveBeenCalled();
  });
  it.each(["reject", "resolve-without-moving", "move-then-reject"])("journals %s before native dispatch, survives restart and never automatically retries", async action => {
    const token = (await inspect()).token; electron.showMessageBox.mockResolvedValueOnce({ response: 1 });
    electron.trashItem.mockImplementationOnce(async () => {
      expect(db.db.prepare("SELECT state FROM ai_attachment_recycling").get()).toEqual({ state: "unknown" });
      if (action === "move-then-reject") fs.renameSync(directory(), moved());
      if (action !== "resolve-without-moving") throw Error("simulated native failure");
    });
    await expect(recycle(token)).rejects.toThrow("未知");
    const restarted = new AiAttachmentStorage(ai.store, ai.attachments.archive);
    expect(restarted.list().entries[0].state).toBe("unknown");
    await expect(restarted.recycle(id, message.id, token, vi.fn(), electron.trashItem)).rejects.toThrow("不会自动重试");
    expect(electron.trashItem).toHaveBeenCalledOnce();
    if (action === "move-then-reject") fs.renameSync(moved(), directory());
    expect(await call(IPC.aiAttachmentStorageRecover, id, message.id)).toMatchObject({ state: "available" });
  });
  it.each(["corrupt", "extra", "missing"])("rejects %s restored directories without reactivating reads", async action => {
    nativeMove(); await recycle(); fs.renameSync(moved(), directory());
    if (action === "corrupt") fs.writeFileSync(copy(), Buffer.alloc(message.attachments![0].size, 65));
    if (action === "extra") fs.writeFileSync(path.join(directory(), "unregistered.txt"), "keep");
    if (action === "missing") fs.unlinkSync(copy());
    await expect(call(IPC.aiAttachmentStorageRecover, id, message.id)).rejects.toThrow(); await expect(preview()).rejects.toThrow("核对恢复");
    expect((await call(IPC.aiAttachmentStorage)).entries[0].state).toBe("recycled");
  });
  it.each(["hardlink", "extra", "corrupt", "missing", "registry"])("refuses %s before showing a destructive confirmation", async action => {
    if (action === "hardlink") fs.linkSync(copy(), path.join(root, "outside-link"));
    if (action === "extra") fs.writeFileSync(path.join(directory(), "unknown.txt"), "do not delete");
    if (action === "corrupt") fs.writeFileSync(copy(), Buffer.alloc(message.attachments![0].size, 65));
    if (action === "missing") fs.unlinkSync(copy());
    if (action === "registry") db.db.prepare("UPDATE ai_attachment_archives SET data_json = '{}' WHERE message_id = ?").run(message.id);
    await expect(inspect()).rejects.toThrow(); expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(electron.trashItem).not.toHaveBeenCalled();
  });
  it("does not follow a message-directory junction", async () => {
    fs.renameSync(directory(), moved()); fs.symlinkSync(moved(), directory(), process.platform === "win32" ? "junction" : "dir");
    await expect(inspect()).rejects.toThrow("链接"); expect(electron.trashItem).not.toHaveBeenCalled();
  });
  it.each(["other-window", "subframe", "remote-page"])("rejects %s for every native-only maintenance entry", async kind => {
    const token = (await inspect()).token;
    if (kind === "other-window") event.sender.id = 99;
    if (kind === "subframe") event.senderFrame = { ...frame };
    if (kind === "remote-page") frame.url = "https://blueaivideo.com/home";
    for (const [channel, args] of [[IPC.aiAttachmentStorage, []], [IPC.aiAttachmentStorageInspect, [id, message.id]], [IPC.aiAttachmentStorageRecover, [id, message.id]], [IPC.aiAttachmentStorageRecycle, [id, message.id, token, true]]] as const)
      await expect(call(channel, ...args)).rejects.toThrow("无权");
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(electron.trashItem).not.toHaveBeenCalled();
  });
  it("accepts only exact IDs, an inspected token and literal true, never a renderer path", async () => {
    for (const confirm of [false, "true", 1, undefined]) await expect(call(IPC.aiAttachmentStorageRecycle, id, message.id, (await inspect()).token, confirm)).rejects.toThrow();
    await expect(call(IPC.aiAttachmentStorageInspect, id, directory())).rejects.toThrow();
    await expect(call(IPC.aiAttachmentStorageInspect, randomUUID(), message.id)).rejects.toThrow();
    await expect(recycle("a".repeat(64))).rejects.toThrow("变化"); expect(electron.showMessageBox).not.toHaveBeenCalled();
  });
  it.each(["dispose", "destroy", "navigate", "close"])("ignores late approval after %s without dispatching trash", async action => {
    electron.showMessageBox.mockImplementationOnce(async () => {
      if (action === "dispose") dispose(); if (action === "destroy") destroyed = true;
      if (action === "navigate") frame.url = "https://blueaivideo.com/home"; if (action === "close") ai.close();
      return { response: 1 };
    });
    await expect(recycle()).rejects.toThrow(); expect(electron.trashItem).not.toHaveBeenCalled(); expect(fs.existsSync(copy())).toBe(true);
  });
  it("revalidates content after native approval and refuses changed data", async () => {
    electron.showMessageBox.mockImplementationOnce(async () => { fs.writeFileSync(copy(), Buffer.alloc(message.attachments![0].size, 65)); return { response: 1 }; });
    await expect(recycle()).rejects.toThrow("校验失败"); expect(electron.trashItem).not.toHaveBeenCalled();
  });
  it("holds archive and script maintenance locks through approval and blocks new AI turns even after close", async () => {
    const token = (await inspect()).token; let choose!: (value: { response: number }) => void;
    electron.showMessageBox.mockImplementationOnce(() => new Promise(resolve => { choose = resolve; }));
    const pending = recycle(token); await vi.waitFor(() => expect(electron.showMessageBox).toHaveBeenCalledOnce());
    await expect(preview()).rejects.toThrow("维护"); await expect(inspect()).rejects.toThrow();
    await expect(ai.send({ conversationId: id, text: "never", skillName: null })).rejects.toThrow("维护");
    fs.writeFileSync(path.join(content, "test.cjs"), "throw Error('NEVER')"); ai.workspace.grant(id, { root: content, mode: "full-access", cloudAnalysis: false, platformUpload: false });
    const version = ai.workspace.read(id, path.join(content, "test.cjs")).version!;
    await expect(ai.workspace.runScript(id, { requestId: randomUUID(), path: path.join(content, "test.cjs"), expectedVersion: version, args: [], timeoutMs: 1000 })).rejects.toThrow("维护");
    ai.close(); await expect(ai.send({ conversationId: id, text: "never", skillName: null })).rejects.toThrow("维护");
    choose({ response: 1 }); await expect(pending).rejects.toThrow(); expect(electron.trashItem).not.toHaveBeenCalled();
  });
  it("does not recycle staged-but-uncommitted copies or permit committing a discarded stage", async () => {
    const items = ai.attachments.forSend(id), stage = await ai.attachments.archive.stage(id, randomUUID(), items, new AbortController().signal, () => {});
    await expect(inspect()).rejects.toThrow("保存"); stage.discard(); expect(() => stage.commit(() => {})).toThrow("取消");
    expect(await inspect()).toMatchObject({ files: 1 });
  });
  it("shutdown waits for one in-flight native operation and records completion, never dispatching again", async () => {
    const token = (await inspect()).token; electron.showMessageBox.mockResolvedValueOnce({ response: 1 }); let finish!: () => void;
    electron.trashItem.mockImplementationOnce(() => new Promise<void>(resolve => { finish = () => { fs.renameSync(directory(), moved()); resolve(); }; }));
    const pending = recycle(token); await vi.waitFor(() => expect(electron.trashItem).toHaveBeenCalledOnce());
    let closed = false; const stopping = ai.shutdown().then(() => { closed = true; }); await Promise.resolve(); expect(closed).toBe(false);
    finish(); await pending; await stopping; expect(closed).toBe(true); expect(electron.trashItem).toHaveBeenCalledOnce();
    expect(db.db.prepare("SELECT state FROM ai_attachment_recycling").get()).toEqual({ state: "recycled" });
  });
});
