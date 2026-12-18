import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { IPC } from "../src/shared/ipc";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), dialog: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: electron.dialog }, shell: {}, ipcMain: {
  removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, handler: any) => electron.handlers.set(name, handler),
} }));
import { registerAiIpc } from "../src/main/ai/ipc";

let db: XinyingDatabase, ai: AiDirectorService, dispose: () => void, event: any, frame: { url: string }, id: string;
beforeEach(() => {
  db = new XinyingDatabase(":memory:"); ai = new AiDirectorService(new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }), new AiRuntime("unused-isolated-runtime"), undefined, undefined, null);
  id = ai.store.create().conversation.id; frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; event = { sender: { id: 72 }, senderFrame: frame };
  electron.dialog.mockReset().mockResolvedValue({ response: 1 });
  dispose = registerAiIpc({ isDestroyed: () => false, webContents: { id: 72, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow, ai);
});
afterEach(async () => { dispose(); await ai.shutdown(); db.close(); vi.restoreAllMocks(); });
const call = (enabled: unknown = true) => electron.handlers.get(IPC.aiFullAccess)!(event, id, enabled);
describe("trusted composer access IPC", () => {
  it("uses one disclosed native consent for analysis and reference upload, without performing an upload or model request", async () => {
    const result = await call(); expect(result).toMatchObject({ mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: true });
    expect(electron.dialog).toHaveBeenCalledOnce(); const content = electron.dialog.mock.calls[0][1];
    expect(content.detail).toContain("单独消耗 API 额度");
    expect(content.detail).toContain("删除、覆盖和执行脚本仍需单独确认");
    expect(content.detail).toContain("用户明确提出的心影生成请求将直接提交，可能计费，不再弹出二次费用确认");
    expect(content.detail).toContain("主动加入生成参考");
    expect(content.detail).toContain("点击生成前提前申请视频审核");
    expect(content.detail).toContain("普通聊天分析附件和目录浏览不会仅因此上传");
    expect(content.detail).toContain("提前送审不会提交生成");
    expect(content.signal).toBeInstanceOf(AbortSignal); expect(ai.transcription.status().enabled).toBe(false);
    expect(await call(false)).toBeNull(); expect(ai.store.getConversation(id).workspace).toBeNull(); expect(electron.dialog).toHaveBeenCalledOnce();
  });
  it.each(["remote", "subframe", "other-window"])("rejects %s without asking or changing anything", async origin => {
    if (origin === "remote") frame.url = "https://blueaivideo.com";
    if (origin === "subframe") event.senderFrame = { ...frame };
    if (origin === "other-window") event.sender.id++;
    await expect(call()).rejects.toThrow("无权"); expect(electron.dialog).not.toHaveBeenCalled(); expect(ai.store.getConversation(id).workspace).toBeNull();
  });
  it("validates a strict boolean, and cancellation never grants permission", async () => {
    for (const input of [null, "true", 1, {}, { enabled: true }]) await expect(call(input)).rejects.toThrow();
    expect(electron.dialog).not.toHaveBeenCalled(); electron.dialog.mockResolvedValue({ response: 0 });
    expect(await call()).toBeNull(); expect(ai.store.getConversation(id).workspace).toBeNull();
  });
  it("drops confirmation if its trusted frame navigates away", async () => {
    electron.dialog.mockImplementation(async () => { frame.url = "https://blueaivideo.com"; return { response: 1 }; });
    await expect(call()).rejects.toThrow("页面已关闭"); expect(ai.store.getConversation(id).workspace).toBeNull();
  });
  it("only reuses audio consent for the exact enabled conversation", async () => {
    let confirm!: (audio: any, signal: AbortSignal) => Promise<boolean>;
    dispose(); vi.spyOn(ai.transcription, "setConfirmation").mockImplementation(callback => { confirm = callback; return () => undefined; });
    dispose = registerAiIpc({ isDestroyed: () => false, webContents: { id: 72, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow, ai);
    await call(); electron.dialog.mockClear();
    const audio = { conversationId: id, path: "C:\\fixture\\song.wav", sourceSha256: "a".repeat(64), baseUrl: "https://fixture.invalid/v1", model: "gpt-transcribe", completeSource: true, startSeconds: 0, endSeconds: 28, durationSeconds: 28, chunks: 1, uploadBytes: 1024 };
    expect(await confirm(audio, new AbortController().signal)).toBe(true); expect(electron.dialog).not.toHaveBeenCalled();
    const other = ai.store.create().conversation.id;
    electron.dialog.mockResolvedValue({ response: 0 });
    expect(await confirm({ ...audio, conversationId: other }, new AbortController().signal)).toBe(false);
    expect(electron.dialog).toHaveBeenCalledOnce(); expect(electron.dialog.mock.calls[0][1].title).toContain("确认辅助音频");
    await call(false); expect(await confirm(audio, new AbortController().signal)).toBe(false); expect(electron.dialog).toHaveBeenCalledTimes(2);
  });
  it("wires the switch through sandboxed preload and not the agent tool server", () => {
    const preload = fs.readFileSync(path.resolve("src/main/preload.ts"), "utf8");
    expect(preload).toContain(`"${IPC.aiFullAccess}"`); expect(preload).toContain("setFullAccess: (id, enabled) => ipcRenderer.invoke(IPC.aiFullAccess, id, enabled)");
    expect(fs.readFileSync(path.resolve("src/main/ai/tool-server.ts"), "utf8")).not.toContain('registerTool("set_full_access"');
    const service = fs.readFileSync(path.resolve("src/main/ai/service.ts"), "utf8"); expect(service).toContain("aiWorkspacePrompt(this.store.getConversation(conversation.id).workspace)");
    expect(service).toContain('sandbox: "read-only"');
  });
});
