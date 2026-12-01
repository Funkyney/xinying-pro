import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";
import { AiDirectorService } from "../src/main/ai/service";
import { AiAudioTranscription } from "../src/main/ai/audio-transcription";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { XinyingDatabase } from "../src/core/database";
import { IPC } from "../src/shared/ipc";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), showMessageBox: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: electron.showMessageBox }, shell: { trashItem: vi.fn() }, ipcMain: {
  removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, handler: any) => electron.handlers.set(name, handler),
} }));
import { registerAiIpc } from "../src/main/ai/ipc";

describe("trusted native paid-audio IPC", () => {
  let root: string, file: string, id: string, db: XinyingDatabase, ai: AiDirectorService, dispose: () => void, frame: { url: string }, event: any, destroyed: boolean;
  let fetcher: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-audio-ipc-")); const content = path.join(root, "content"); fs.mkdirSync(content); file = path.join(content, "audio.wav"); fs.writeFileSync(file, "fixture-only-audio");
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3")); const store = new AiStore(db, { available: () => true, encrypt: text => `fixture:${text}`, decrypt: text => text.slice(8) });
    store.configure("https://fixture.invalid/v1", "fixture-only-secret-key"); fetcher = vi.fn(async () => new Response(JSON.stringify({ text: "fixture transcript" })));
    ai = new AiDirectorService(store, new AiRuntime(path.join(root, "private"), () => path.join(root, "no-engine")), undefined, undefined, null,
      (settings, workspace, archive) => new AiAudioTranscription(settings, workspace, fetcher as typeof fetch, undefined, archive));
    vi.spyOn((ai.workspace as any).media, "withAudio").mockImplementation(async (_source: unknown, _range: unknown, action: any) => action({
      sourceDurationSeconds: 1, startSeconds: 0, endSeconds: 1, durationSeconds: 1, completeSource: true, audioSha256: "a".repeat(64),
      encoding: "pcm-s16le-wav", sampleRate: 16000, channels: 1, chunks: [{ index: 0, startSeconds: 0, endSeconds: 1, bytes: 44, sha256: "b".repeat(64) }],
      readChunk: async () => Buffer.alloc(44), warnings: [],
    }));
    id = store.create().conversation.id; ai.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; destroyed = false;
    const window = { isDestroyed: () => destroyed, webContents: { id: 77, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow;
    event = { sender: { id: 77 }, senderFrame: frame }; electron.showMessageBox.mockReset().mockResolvedValue({ response: 0 }); dispose = registerAiIpc(window, ai);
  });
  afterEach(async () => {
    dispose(); await ai.shutdown(); db.close(); vi.restoreAllMocks(); expect(path.dirname(root)).toBe(os.tmpdir()); expect(path.basename(root)).toMatch(/^xinying-audio-ipc-/);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  const call = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!(event, ...args);
  const enable = () => call(IPC.aiTranscriptionConfigure, true);
  const request = (extra = {}) => call(IPC.aiAudioTranscribe, id, { requestId: randomUUID(), path: file, ...extra });
  it("starts disabled and never calls provider until independent native approval, defaulting to cancel", async () => {
    expect(await call(IPC.aiTranscriptionStatus)).toMatchObject({ enabled: false, model: "gpt-transcribe" }); await enable();
    expect((await request()).status).toBe("cancelled"); expect(fetcher).not.toHaveBeenCalled();
    const options = electron.showMessageBox.mock.calls[0][1]; expect(options).toMatchObject({ defaultId: 0, cancelId: 0, title: "确认辅助音频转写（可能收费）" });
    expect(options.detail).toContain(file); expect(options.detail).toContain("不上传视频画面"); expect(options.detail).toContain("gpt-6.1-sol"); expect(options.detail).not.toContain("fixture-only-secret-key");
    electron.showMessageBox.mockResolvedValueOnce({ response: 1 }); expect((await request()).status).toBe("completed"); expect(fetcher).toHaveBeenCalledOnce();
  });
  it("labels historical attachment provenance in the actual native gate, without exposing its private storage path", async () => {
    await enable(); const prepare = (ai.workspace as any).media.withAudio;
    vi.spyOn((ai.attachments.archive as any).media, "withAudio").mockImplementation(prepare);
    ai.attachments.add(id, [file]); const messageId = randomUUID();
    const stage = await ai.attachments.archive.stage(id, messageId, ai.attachments.forSend(id), new AbortController().signal, () => {});
    stage.commit(() => ai.store.saveMessage({ id: messageId, conversationId: id, role: "user", text: "fixture historical audio", status: "completed", attachments: stage.attachments, createdAt: new Date().toISOString() }));
    fs.unlinkSync(file); const attachmentId = stage.attachments[0].id;
    const launch = () => call(IPC.aiAudioTranscribe, id, { requestId: randomUUID(), attachment: { messageId, attachmentId } });
    expect((await launch()).status).toBe("cancelled"); expect(fetcher).not.toHaveBeenCalled();
    const options = electron.showMessageBox.mock.calls[0][1];
    expect(options.detail).toContain("历史消息附件副本（不是当前同名文件）"); expect(options.detail).toContain(messageId); expect(options.detail).toContain(attachmentId);
    expect(options.detail).toContain(file); expect(options.detail).not.toContain("ai-chat-attachments"); expect(options.defaultId).toBe(0);
    electron.showMessageBox.mockResolvedValueOnce({ response: 1 }); expect((await launch()).status).toBe("completed"); expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each(["window", "subframe", "remote"])("rejects %s origin for configuration/upload/read/stop before prompting", async change => {
    if (change === "window") event.sender.id = 78;
    if (change === "subframe") event.senderFrame = { ...frame };
    if (change === "remote") frame.url = "https://blueaivideo.com/home";
    for (const channel of [IPC.aiTranscriptionStatus, IPC.aiTranscriptionConfigure, IPC.aiAudioTranscribe, IPC.aiAudioTranscriptions, IPC.aiAudioTranscription, IPC.aiAudioTranscriptionStop,
      IPC.aiAudioTranscriptionStorage, IPC.aiAudioTranscriptionStorageInspect, IPC.aiAudioTranscriptionStorageClear]) await expect(call(channel, id, {})).rejects.toThrow("无权");
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(["dispose", "destroy", "navigate", "revoke", "close"])("does not use native approval arriving after %s", async change => {
    await enable(); electron.showMessageBox.mockImplementationOnce(async () => {
      if (change === "dispose") dispose(); if (change === "destroy") destroyed = true;
      if (change === "navigate") frame.url = "https://blueaivideo.com/home";
      if (change === "revoke") ai.workspace.revoke(id); if (change === "close") ai.close(); return { response: 1 };
    });
    await expect(request()).rejects.toThrow(); expect(fetcher).not.toHaveBeenCalled();
  });
  it("does not accept renderer/model-supplied approval, a truthy setting, or a changed API while confirmation is live", async () => {
    for (const value of ["true", 1, {}]) await expect(call(IPC.aiTranscriptionConfigure, value)).rejects.toThrow();
    await enable(); await expect(request({ confirm: true })).rejects.toThrow(); await expect(request({ approved: true })).rejects.toThrow();
    electron.showMessageBox.mockImplementationOnce(async () => {
      expect(() => ai.configure({ baseUrl: "https://different.invalid/v1", apiKey: "fixture-key-not-allowed" })).toThrow("停止辅助");
      expect(() => ai.clearKey()).toThrow("停止辅助"); return { response: 0 };
    });
    expect((await request()).status).toBe("cancelled"); expect(fetcher).not.toHaveBeenCalled();
  });
  const preparedStorage = async () => {
    await enable(); electron.showMessageBox.mockResolvedValueOnce({ response: 1 }); const receipt = await request();
    electron.showMessageBox.mockClear().mockResolvedValue({ response: 0 });
    return call(IPC.aiAudioTranscriptionStorageInspect, receipt.requestId);
  };
  it("lists and inspects without approval/upload, then defaults redaction to cancel and requires fresh native approval", async () => {
    const snapshot = await preparedStorage(), before = ai.transcription.read(id, snapshot.entry.requestId);
    expect((await call(IPC.aiAudioTranscriptionStorage)).items[0]).toMatchObject({ requestId: before.requestId, canClear: true });
    expect(electron.showMessageBox).not.toHaveBeenCalled();
    const cancelled = await call(IPC.aiAudioTranscriptionStorageClear, before.requestId, snapshot.token, true);
    expect(cancelled.cleared).toBe(false); expect(ai.transcription.read(id, before.requestId)).toEqual(before);
    const options = electron.showMessageBox.mock.calls[0][1]; expect(options).toMatchObject({ title: "清理本机转写文字", defaultId: 0, cancelId: 0 });
    expect(options.detail).toContain("未知回执全部保留"); expect(options.detail).toContain("不是安全擦除"); expect(options.detail).not.toContain("fixture-only-secret-key");
    electron.showMessageBox.mockResolvedValueOnce({ response: 1 }); expect((await call(IPC.aiAudioTranscriptionStorageClear, before.requestId, snapshot.token, true)).cleared).toBe(true);
    expect(ai.transcription.read(id, before.requestId)).toMatchObject({ status: "completed", text: "", textClearedAt: expect.any(String) }); expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each(["dispose", "destroy", "navigate", "close"])("does not clear on native approval arriving after %s", async change => {
    const snapshot = await preparedStorage(), before = ai.transcription.read(id, snapshot.entry.requestId);
    electron.showMessageBox.mockImplementationOnce(async () => {
      if (change === "dispose") dispose(); if (change === "destroy") destroyed = true;
      if (change === "navigate") frame.url = "https://blueaivideo.com/home"; if (change === "close") ai.close(); return { response: 1 };
    });
    await expect(call(IPC.aiAudioTranscriptionStorageClear, before.requestId, snapshot.token, true)).rejects.toThrow();
    expect(ai.transcription.read(id, before.requestId)).toEqual(before); expect(fetcher).toHaveBeenCalledOnce();
  });
  it("rejects malformed inputs and stale inspection before displaying any clearing prompt", async () => {
    const snapshot = await preparedStorage();
    for (const confirm of [false, "true", undefined]) await expect(call(IPC.aiAudioTranscriptionStorageClear, snapshot.entry.requestId, snapshot.token, confirm)).rejects.toThrow();
    await expect(call(IPC.aiAudioTranscriptionStorageClear, file, snapshot.token, true)).rejects.toThrow();
    await expect(call(IPC.aiAudioTranscriptionStorageClear, snapshot.entry.requestId, "not-a-token", true)).rejects.toThrow();
    await expect(call(IPC.aiAudioTranscriptionStorage, -1)).rejects.toThrow();
    const row = db.db.prepare("SELECT data_json FROM ai_audio_transcriptions WHERE request_id = ?").get(snapshot.entry.requestId) as { data_json: string };
    const record = JSON.parse(row.data_json); record.receipt.segments[0].text = "changed after inspection";
    db.db.prepare("UPDATE ai_audio_transcriptions SET data_json = ? WHERE request_id = ?").run(JSON.stringify(record), snapshot.entry.requestId);
    await expect(call(IPC.aiAudioTranscriptionStorageClear, snapshot.entry.requestId, snapshot.token, true)).rejects.toThrow("已变化");
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(ai.transcription.read(id, snapshot.entry.requestId).text).toBe("changed after inspection");
  });
  it("waits on shutdown for the real native clearing callback without using its late approval", async () => {
    const snapshot = await preparedStorage(); let release!: () => void;
    electron.showMessageBox.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ response: 1 }); }));
    const pending = call(IPC.aiAudioTranscriptionStorageClear, snapshot.entry.requestId, snapshot.token, true), rejected = expect(pending).rejects.toThrow();
    let ended = false; const shutdown = ai.shutdown().then(() => { ended = true; }); await Promise.resolve(); expect(ended).toBe(false);
    expect(electron.showMessageBox.mock.calls[0][1].signal.aborted).toBe(true); release(); await rejected; await shutdown;
    expect(ai.transcription.read(id, snapshot.entry.requestId).text).toBe("fixture transcript");
  });
});
