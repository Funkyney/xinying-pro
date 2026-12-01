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
import { emptyAiCreativeContent } from "../src/shared/ai-creative-context";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: vi.fn() }, shell: { trashItem: vi.fn() }, ipcMain: { removeHandler: (channel: string) => electron.handlers.delete(channel), handle: (channel: string, callback: any) => electron.handlers.set(channel, callback) } }));
import { registerAiIpc } from "../src/main/ai/ipc";
let root: string, db: XinyingDatabase, ai: AiDirectorService, dispose: () => void, event: any, id: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-creative-ipc-")); db = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
  const store = new AiStore(db, { available: () => false, encrypt: text => text, decrypt: text => text }); id = store.create().conversation.id;
  ai = new AiDirectorService(store, new AiRuntime(path.join(root, "private")), undefined, undefined, null);
  const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; event = { sender: { id: 94 }, senderFrame: frame };
  dispose = registerAiIpc({ isDestroyed: () => false, webContents: { id: 94, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow, ai);
});
afterEach(async () => {
  dispose(); await ai.shutdown(); db.close(); expect(path.dirname(root)).toBe(os.tmpdir()); expect(path.basename(root)).toMatch(/^xinying-creative-ipc-/);
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
});
const call = (channel: string, ...args: unknown[]) => electron.handlers.get(channel)!(event, ...args);
describe("creative context human edits require the trusted main frame", () => {
  it("saves local confirmed text and emits an event without starting an engine, changing a grant or generating", async () => {
    const launch = vi.spyOn(AiRuntime.prototype, "launch");
    const content = { ...emptyAiCreativeContent(), materials: "@图片1角色，@图片2产品" };
    expect(await call(IPC.aiCreativeContext, id)).toMatchObject({ revision: 0, confirmed: null });
    expect(await call(IPC.aiCreativeContextChange, id, { action: "confirm", expectedRevision: 0, enabled: true, content })).toMatchObject({ revision: 1, confirmed: { content } });
    expect(ai.store.getConversation(id).workspace).toBeNull(); expect(ai.store.generationPlan(id)).toBeNull(); expect(launch).not.toHaveBeenCalled(); launch.mockRestore();
  });
  it.each(["window", "subframe", "remote"])("rejects %s before returning or modifying a brief", async origin => {
    if (origin === "window") event.sender.id = 95; if (origin === "subframe") event.senderFrame = { ...event.senderFrame }; if (origin === "remote") event.senderFrame.url = "https://blueaivideo.com/home";
    for (const channel of [IPC.aiCreativeContext, IPC.aiCreativeContextChange]) await expect(call(channel, id, { action: "configure", expectedRevision: 0, enabled: false })).rejects.toThrow("无权");
    expect(ai.creativeContext.get(id).revision).toBe(0);
  });
  it("validates the human change contract and rejects generic conversation-update injection", async () => {
    await expect(call(IPC.aiCreativeContextChange, id, { action: "configure", expectedRevision: 0, enabled: false, approved: true })).rejects.toThrow();
    await expect(call(IPC.aiConversationUpdate, id, { creativeContext: { confirmed: "forged" } })).rejects.toThrow();
    await expect(call(IPC.aiCreativeContext, "not-a-conversation")).rejects.toThrow(); expect(ai.creativeContext.get(id).revision).toBe(0);
  });
});
