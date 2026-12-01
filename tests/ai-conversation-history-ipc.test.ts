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

let database: XinyingDatabase, ai: AiDirectorService, dispose: () => void, event: any, frame: { url: string };
beforeEach(() => {
  database = new XinyingDatabase(":memory:");
  ai = new AiDirectorService(new AiStore(database, { available: () => false, encrypt: x => x, decrypt: x => x }), new AiRuntime("unused-isolated-runtime"), undefined, undefined, null);
  const id = ai.store.create().conversation.id; ai.store.update(id, { title: "历史宣传片", draft: "本机私有草稿" });
  frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; event = { sender: { id: 72 }, senderFrame: frame };
  dispose = registerAiIpc({ isDestroyed: () => false, webContents: { id: 72, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow, ai);
});
afterEach(async () => { dispose(); await ai.shutdown(); database.close(); vi.restoreAllMocks(); });
const call = (input?: unknown) => electron.handlers.get(IPC.aiConversationHistory)!(event, input);

describe("trusted local conversation history IPC", () => {
  it("returns only bounded metadata and requires no API or filesystem permission", async () => {
    const result = await call({ query: "宣传片" });
    expect(result).toEqual({ items: [expect.objectContaining({ title: "历史宣传片" })], nextCursor: null });
    expect(JSON.stringify(result)).not.toMatch(/draft|workspace|engineThreadId|本机私有/); expect((await call()).items).toHaveLength(1);
  });
  it.each(["window", "subframe", "remote"])("rejects an untrusted %s before the store is queried", async origin => {
    const history = vi.spyOn(ai.store, "history");
    if (origin === "window") event.sender.id++; if (origin === "subframe") event.senderFrame = { ...frame }; if (origin === "remote") frame.url = "https://blueaivideo.com/home";
    await expect(call({ query: "宣传片" })).rejects.toThrow("无权"); expect(history).not.toHaveBeenCalled();
  });
  it("rejects unknown fields, paths, oversized queries and malformed cursors before store entry", async () => {
    const history = vi.spyOn(ai.store, "history");
    for (const input of [null, [], { path: "C:\\private" }, { limit: 5000 }, { query: "x".repeat(201) }, { cursor: "raw-sql" }, { cursor: { id: "bad", query: "", updatedAt: "yesterday" } }]) await expect(call(input)).rejects.toThrow();
    expect(history).not.toHaveBeenCalled();
  });
});
