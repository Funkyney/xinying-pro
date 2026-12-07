import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { XinyingService } from "../src/core/service";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { IPC } from "../src/shared/ipc";
import { randomUUID } from "node:crypto";

const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), open: vi.fn(), message: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showOpenDialog: electron.open, showMessageBox: electron.message }, shell: { trashItem: vi.fn() },
  ipcMain: { removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, callback: any) => electron.handlers.set(name, callback) } }));
import { registerAiIpc } from "../src/main/ai/ipc";

describe("project media trusted IPC and native destination selection", () => {
  let temporary: string, content: string, id: string, event: any, windowGone: boolean;
  let db: XinyingDatabase, ai: AiDirectorService, release: () => void;
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-media-ipc-")); content = path.join(temporary, "content"); fs.mkdirSync(content);
    const paths = createAppPaths(path.join(temporary, "data")); db = new XinyingDatabase(paths.databasePath); const core = new XinyingService(db, paths);
    const project = core.createProject({ name: "目标项目" }), file = path.join(content, "参考.png"); fs.writeFileSync(file, "only-local-media"); core.addReferences(project.id, [file]);
    const store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }); id = store.create(project.id).conversation.id;
    ai = new AiDirectorService(store, new AiRuntime(path.join(temporary, "engine")), undefined, core, null);
    ai.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; windowGone = false;
    const window = { isDestroyed: () => windowGone, webContents: { id: 23, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow;
    event = { sender: { id: 23 }, senderFrame: frame }; release = registerAiIpc(window, ai);
    electron.open.mockReset().mockResolvedValue({ canceled: false, filePaths: [content] }); electron.message.mockReset().mockRejectedValue(Error("NO PAID OR PERMISSION DIALOG"));
  });
  afterEach(async () => {
    release(); await ai.shutdown(); db.close(); vi.restoreAllMocks();
    if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-media-ipc-")) fs.rmSync(temporary, { recursive: true, force: true });
  });
  const list = (sender = event) => electron.handlers.get(IPC.aiProjectMedia)!(sender, id, "workbench", "", 1);
  const selected = async () => { const item = (await list()).items[0]; return [{ kind: item.kind, id: item.id, token: item.token }]; };
  const copy = (items: unknown, sender = event) => electron.handlers.get(IPC.aiProjectMediaReference)!(sender, id, items);
  it("reads the complete conversation-media index and a bounded historical window without a native dialog or model", async () => {
    const messageId = randomUUID(); ai.store.saveMessage({ id: messageId, conversationId: id, role: "assistant", text: "旧的生成结果", status: "completed", createdAt: "2026-12-01T00:00:00Z", operation: "generation-delivery",
      generationDelivery: { submissionId: messageId, revision: 1, mediaKind: "image", status: "completed", jobs: [], results: [{ id: "old-result", name: "原图.png", mediaKind: "image" }] } });
    const lookup = vi.fn().mockReturnValue({ id: "old-result", name: "原图.png", mediaKind: "image", previewUrl: "https://media.bluemediacdn.com/image.png", canDownload: true, canReedit: true });
    ai.chatGenerations = { result: lookup, close: vi.fn() } as any;
    const before = ai.store.getConversation(id);
    const media = await electron.handlers.get(IPC.aiConversationMedia)!(event, id, {});
    const messages = await electron.handlers.get(IPC.aiConversationMessages)!(event, id, { messageId, direction: "around" });
    expect(media.items).toHaveLength(1); expect(media.items[0].messageId).toBe(messageId); expect(messages.messages.map((item: any) => item.id)).toEqual([messageId]);
    expect(lookup).toHaveBeenCalledExactlyOnceWith(id, messageId, "old-result"); expect(ai.store.getConversation(id)).toEqual(before);
    expect(electron.message).not.toHaveBeenCalled(); expect(electron.open).not.toHaveBeenCalled();
  });
  it("rejects foreign frames for gallery, location, media import and chat-owned full editor before dispatch", async () => {
    const foreign = { ...event, sender: { id: 999 } }, submission = randomUUID();
    const methods = [IPC.aiConversationMedia, IPC.aiConversationMessages, IPC.aiChatMediaReference, IPC.aiChatGenerationReuse, IPC.aiChatGenerationReuseState];
    const reference = vi.spyOn(ai, "referenceChatMedia");
    for (const channel of methods) await expect(electron.handlers.get(channel)!(foreign, id, submission, "result", [])).rejects.toThrow("无权");
    expect(reference).not.toHaveBeenCalled(); expect(electron.message).not.toHaveBeenCalled();
  });
  it("validates index filters, location identity and ID-only media references before the host service", async () => {
    const submission = randomUUID(), reference = vi.spyOn(ai, "referenceChatMedia").mockResolvedValue(null);
    for (const extra of [{ url: "https://evil.invalid/file.png" }, { path: db.db.name }, { projectId: randomUUID() }, { cloudAnalysis: true }]) await expect(electron.handlers.get(IPC.aiConversationMedia)!(event, id, extra)).rejects.toThrow();
    await expect(electron.handlers.get(IPC.aiConversationMessages)!(event, id, { messageId: submission, direction: "around", confirm: true })).rejects.toThrow();
    await expect(electron.handlers.get(IPC.aiChatMediaReference)!(event, id, submission, "result", ["https://evil.invalid"])).rejects.toThrow();
    await electron.handlers.get(IPC.aiChatMediaReference)!(event, id, submission, "result", []);
    expect(reference).toHaveBeenCalledExactlyOnceWith(id, submission, "result", [], expect.any(Function));
  });
  it("uses a separate cancel-default native confirmation for AI copying, without touching the composer", async () => {
    ai.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    const request = { requestId: randomUUID(), action: "copy", selection: await selected() }, before = ai.store.getConversation(id);
    electron.message.mockResolvedValueOnce({ response: 0 });
    expect((await ai.projectMediaTools!.request(id, request)).status).toBe("cancelled"); expect(electron.open).not.toHaveBeenCalled();
    electron.message.mockResolvedValueOnce({ response: 1 });
    const receipt = await ai.projectMediaTools!.request(id, { ...request, requestId: randomUUID() }); expect(receipt.status).toBe("completed");
    expect(electron.message.mock.calls[1][1]).toMatchObject({ title: "确认引用项目原件", defaultId: 0, cancelId: 0, buttons: ["取消", "仅复制本次原件"] });
    expect(electron.message.mock.calls[1][1].detail).toContain(content); expect(electron.message.mock.calls[1][1].detail).toContain("不提交生成");
    expect(ai.store.getConversation(id)).toEqual(before);
  });
  it.each(["remote", "closed", "disposed"] as const)("rejects AI copy when the native host becomes %s during confirmation", async changed => {
    ai.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    const request = { requestId: randomUUID(), action: "copy", selection: await selected() };
    electron.message.mockImplementationOnce(async () => {
      if (changed === "remote") event.senderFrame.url = "https://blueaivideo.com/home";
      if (changed === "closed") windowGone = true;
      if (changed === "disposed") release();
      return { response: 1 };
    });
    await expect(ai.projectMediaTools!.request(id, request)).rejects.toThrow(); expect(fs.readdirSync(content)).toEqual(["参考.png"]);
  });
  it("admits retry only from the trusted main frame with server-resolved message IDs", async () => {
    const retry = vi.spyOn(ai, "retryReply").mockResolvedValue(), messageId = "b85bb31a-1383-47a8-900b-1fce7d0c45e6";
    const invoke = (sender: any, message: unknown) => electron.handlers.get(IPC.aiReplyRetry)!(sender, id, message);
    await invoke(event, messageId); expect(retry).toHaveBeenCalledExactlyOnceWith(id, messageId);
    await expect(invoke({ ...event, sender: { id: 999 } }, messageId)).rejects.toThrow("无权");
    await expect(invoke(event, { messageId, approved: true })).rejects.toThrow(); await expect(invoke(event, "")).rejects.toThrow();
    expect(retry).toHaveBeenCalledTimes(1); expect(electron.open).not.toHaveBeenCalled(); expect(electron.message).not.toHaveBeenCalled();
  });
  it("copies only a server-resolved selection after the native workspace destination chooser", async () => {
    const result = await copy(await selected()); expect(result.draftAttachments).toHaveLength(1);
    expect(fs.readFileSync(result.draftAttachments[0].path, "utf8")).toBe("only-local-media");
    expect(electron.open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ defaultPath: content, properties: ["openDirectory"] }));
    expect(electron.message).not.toHaveBeenCalled(); expect(result.workspace).toMatchObject({ cloudAnalysis: false, platformUpload: false });
  });
  it.each(["sender", "subframe", "remote"] as const)("rejects %s before listing or a native picker", async kind => {
    const input = await selected(), sender = { ...event };
    if (kind === "sender") sender.sender = { id: 999 };
    if (kind === "subframe") sender.senderFrame = { ...event.senderFrame };
    if (kind === "remote") { event.senderFrame.url = "https://blueaivideo.com/home"; }
    await expect(list(sender)).rejects.toThrow("无权"); await expect(copy(input, sender)).rejects.toThrow("无权"); expect(electron.open).not.toHaveBeenCalled();
  });
  it("does not accept renderer-provided paths, URLs, project IDs or permission grants", async () => {
    const input = await selected();
    for (const patch of [{ path: db.db.name }, { outputUrl: "https://fixture.invalid/private" }, { projectId: "another" }, { cloudAnalysis: true }]) await expect(copy([{ ...input[0], ...patch }])).rejects.toThrow();
    expect(electron.open).not.toHaveBeenCalled(); expect(ai.store.getConversation(id).draftAttachments).toBeUndefined();
  });
  it("revalidates a window closed during the native chooser and treats cancellation as no operation", async () => {
    const input = await selected(); electron.open.mockResolvedValueOnce({ canceled: true, filePaths: [] }); expect(await copy(input)).toBeNull();
    electron.open.mockImplementationOnce(async () => { windowGone = true; return { canceled: false, filePaths: [content] }; });
    await expect(copy(input)).rejects.toThrow("已关闭"); expect(ai.store.getConversation(id).draftAttachments).toBeUndefined(); expect(fs.readdirSync(content)).toEqual(["参考.png"]);
  });
  it("validates download/cancel IPC and never accepts renderer URLs, grants or foreign frames", async () => {
    const download = vi.spyOn(ai, "downloadProjectResult").mockImplementation(async (_id, _selection, choose, assertWindow) => { assertWindow(); await choose(content); return null; });
    const cancel = vi.spyOn(ai, "cancelProjectMedia").mockImplementation(() => {}), item = { id: "result-id", token: "b".repeat(64) };
    const invoke = (sender: any, selection: unknown) => electron.handlers.get(IPC.aiProjectResultDownload)!(sender, id, selection);
    await invoke(event, item); expect(download).toHaveBeenCalledWith(id, item, expect.any(Function), expect.any(Function));
    expect(electron.open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ title: "下载心影原件到工作区并引用（不发送模型、不生成）", properties: ["openDirectory"] }));
    for (const patch of [{ url: "https://blueaivideo.com/private" }, { path: db.db.name }, { projectId: "other" }, { approved: true }]) await expect(invoke(event, { ...item, ...patch })).rejects.toThrow();
    const foreign = { ...event, sender: { id: 999 } }; await expect(invoke(foreign, item)).rejects.toThrow("无权");
    await electron.handlers.get(IPC.aiProjectMediaCancel)!(event, id); await expect(electron.handlers.get(IPC.aiProjectMediaCancel)!(foreign, id)).rejects.toThrow("无权");
    expect(download).toHaveBeenCalledOnce(); expect(cancel).toHaveBeenCalledExactlyOnceWith(id); expect(electron.message).not.toHaveBeenCalled();
  });
});
