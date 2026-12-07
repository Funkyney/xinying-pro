import path from "node:path";
import fs from "node:fs";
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
  it("organizes local groups through validated IPC without touching drafts or calling the model", async () => {
    const id = ai.store.list()[0].id, before = ai.store.get(id);
    await electron.handlers.get(IPC.aiConversationGroup)!(event, { action: "create", name: "企划" });
    const group = ai.store.conversationGroups()[0];
    await electron.handlers.get(IPC.aiConversationOrganize)!(event, id, { groupId: group.id, pinned: true, status: "done", color: "green" });
    expect((await call({ groupId: group.id })).items[0]).toMatchObject({ id, groupId: group.id, pinned: true, status: "done" });
    expect(ai.store.get(id)).toEqual(before);
    await expect(electron.handlers.get(IPC.aiConversationOrganize)!(event, id, { draft: "unexpected" })).rejects.toThrow();
    frame.url = "https://blueaivideo.com/home";
    await expect(electron.handlers.get(IPC.aiConversationGroup)!(event, { action: "create", name: "bad" })).rejects.toThrow("无权");
    expect(ai.store.conversationGroups()).toHaveLength(1);
    const preload = fs.readFileSync(path.resolve("src/main/preload.ts"), "utf8");
    expect(preload).toContain(`"${IPC.aiConversationOrganize}"`); expect(preload).toContain(`"${IPC.aiConversationGroup}"`);
  });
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
  it("wires bounded confirmed local removal and restoration through the sandbox preload", async () => {
    const id = ai.store.list()[0].id;
    await electron.handlers.get(IPC.aiConversationsRemove)!(event, { ids: [id], confirm: true });
    expect((await call()).items).toHaveLength(0); expect((await call({ deleted: true })).items).toHaveLength(1);
    await electron.handlers.get(IPC.aiConversationsRestore)!(event, { ids: [id], confirm: true });
    expect((await call()).items).toHaveLength(1);
    const preload = fs.readFileSync(path.resolve("src/main/preload.ts"), "utf8");
    expect(preload).toContain(`"${IPC.aiConversationsRemove}"`); expect(preload).toContain(`"${IPC.aiConversationsRestore}"`);
    expect(preload).toContain("removeConversations: input => ipcRenderer.invoke(IPC.aiConversationsRemove, input)");
    expect(preload).toContain("restoreConversations: input => ipcRenderer.invoke(IPC.aiConversationsRestore, input)");
  });
  it.each([IPC.aiConversationsRemove, IPC.aiConversationsRestore])("validates trusted management channel %s before entering the service", async channel => {
    const manage = vi.spyOn(ai, "manageConversations"), id = ai.store.list()[0].id;
    for (const input of [undefined, { ids: [id] }, { ids: [id], confirm: false }, { ids: [] , confirm: true }, { ids: [id, id], confirm: true }, { ids: [id], confirm: true, remote: true }]) await expect(electron.handlers.get(channel)!(event, input)).rejects.toThrow();
    event.senderFrame = { url: "https://blueaivideo.com" };
    await expect(electron.handlers.get(channel)!(event, { ids: [id], confirm: true })).rejects.toThrow("无权");
    expect(manage).not.toHaveBeenCalled();
  });
});
