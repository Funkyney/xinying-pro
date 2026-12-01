import path from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { IPC } from "../src/shared/ipc";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: vi.fn() }, shell: {}, ipcMain: {
  removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, handler: any) => electron.handlers.set(name, handler),
} }));
import { registerAiIpc } from "../src/main/ai/ipc";
let database: XinyingDatabase, ai: AiDirectorService, dispose: () => void, event: any, frame: { url: string }, id: string;
beforeEach(() => {
  database = new XinyingDatabase(":memory:");
  ai = new AiDirectorService(new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value }), new AiRuntime("unused-isolated-runtime"), undefined, undefined, null);
  id = ai.store.create().conversation.id;
  frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; event = { sender: { id: 72 }, senderFrame: frame };
  dispose = registerAiIpc({ isDestroyed: () => false, webContents: { id: 72, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow, ai);
});
afterEach(async () => { dispose(); await ai.shutdown(); database.close(); vi.restoreAllMocks(); });
const call = (input: unknown, candidateId = id) => electron.handlers.get(IPC.aiContentSearchPage)!(event, candidateId, input);
describe("trusted scoped content search IPC", () => {
  it("passes validated scope and cursor without accepting cloud access from renderer input", async () => {
    const search = vi.spyOn(ai.workspace, "searchContentPage").mockResolvedValue({ path: "fixture", query: "素材", matches: [], scannedFiles: 0, skippedFiles: 0, scannedEntries: 1, totalScannedEntries: 1, totalScannedFiles: 0, totalSkippedFiles: 0, skippedDirectories: 0, scannedBytes: 0, totalScannedBytes: 0, scannedLines: 0, totalScannedLines: 0, nextCursor: null, truncated: false });
    const input = { query: "素材", path: "参考", cursor: "12345678-1234-1234-1234-123456789abc:1" };
    expect((await call(input)).query).toBe("素材"); expect(search).toHaveBeenCalledExactlyOnceWith(id, input);
  });
  it.each(["window", "subframe", "remote"])("rejects untrusted %s before filesystem access", async origin => {
    const search = vi.spyOn(ai.workspace, "searchContentPage");
    if (origin === "window") event.sender.id++; if (origin === "subframe") event.senderFrame = { ...frame }; if (origin === "remote") frame.url = "https://blueaivideo.com/home";
    await expect(call({ query: "素材" })).rejects.toThrow("无权"); expect(search).not.toHaveBeenCalled();
  });
  it.each([null, [], { query: "" }, { query: " " }, { query: "x".repeat(121) }, { query: "x", cursor: "raw-path" }, { query: "x", cloud: true }, { query: "x", limit: 50_000 }, { query: "x", path: "x".repeat(2049) }])("rejects malformed or widened input %j before filesystem access", async input => {
    const search = vi.spyOn(ai.workspace, "searchContentPage"); await expect(call(input)).rejects.toThrow(); expect(search).not.toHaveBeenCalled();
  });
  it("rejects invalid conversation identities and disposed main-frame handlers", async () => {
    const search = vi.spyOn(ai.workspace, "searchContentPage"); await expect(call({ query: "x" }, "forged-id")).rejects.toThrow(); expect(search).not.toHaveBeenCalled();
    const handler = electron.handlers.get(IPC.aiContentSearchPage)!; dispose(); await expect(handler(event, id, { query: "x" })).rejects.toThrow("关闭");
  });
});
