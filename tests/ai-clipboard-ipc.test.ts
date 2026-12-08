import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { IPC } from "../src/shared/ipc";
const host = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), read: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, clipboard: {}, dialog: {}, shell: {}, ipcMain: {
  removeHandler: (name: string) => host.handlers.delete(name), handle: (name: string, handler: any) => host.handlers.set(name, handler),
} }));
vi.mock("../src/main/ai/clipboard-files", () => ({ readClipboardFiles: host.read }));
import { registerAiIpc } from "../src/main/ai/ipc";
let db: XinyingDatabase, ai: AiDirectorService, dispose: () => void, event: any, frame: { url: string }, id: string, files: string[], temp: string;
beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-clipboard-ipc-"));
  files = ["first.txt", "second.md"].map(name => { const file = path.join(temp, name); fs.writeFileSync(file, name); return file; });
  db = new XinyingDatabase(path.join(temp, "fixture.sqlite3"));
  ai = new AiDirectorService(new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }), new AiRuntime(path.join(temp, "private")), undefined, undefined, null);
  id = ai.store.create().conversation.id; ai.workspace.grant(id, { root: temp, mode: "read-only", cloudAnalysis: false, platformUpload: false });
  frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; event = { sender: { id: 72 }, senderFrame: frame };
  dispose = registerAiIpc({ isDestroyed: () => false, webContents: { id: 72, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow, ai);
  host.read.mockReset().mockResolvedValue(files);
});
afterEach(async () => { dispose(); await ai.shutdown(); db.close(); vi.restoreAllMocks();
  if (path.dirname(temp) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-clipboard-ipc-")) throw Error("Unexpected fixture cleanup target");
  fs.rmSync(temp, { recursive: true, force: true });
});
const call = () => host.handlers.get(IPC.aiAttachmentsPaste)!(event, id);
describe("trusted file clipboard attachment IPC", () => {
  it("adds ordered attachments through existing validation without granting cloud or upload permission", async () => {
    const result = await call(); expect(result.draftAttachments.map((x: { path: string }) => x.path)).toEqual(files);
    expect(result.workspace).toMatchObject({ cloudAnalysis: false, platformUpload: false });
    expect((await call()).draftAttachments).toEqual(result.draftAttachments);
  });
  it.each(["sender", "subframe", "remote"])("rejects an untrusted %s before clipboard access", source => {
    if (source === "sender") event.sender.id++; if (source === "subframe") event.senderFrame = { ...frame }; if (source === "remote") frame.url = "https://example.com";
    return expect(call()).rejects.toThrow("无权").then(() => expect(host.read).not.toHaveBeenCalled());
  });
  it("returns null for plain text clipboard and does not touch the draft", async () => {
    host.read.mockResolvedValue([]); expect(await call()).toBeNull(); expect(ai.store.getConversation(id).draftAttachments ?? []).toHaveLength(0);
  });
  it("rejects a whole invalid batch without partially adding valid files", async () => {
    host.read.mockResolvedValue([files[0], path.join(temp, "missing.pdf")]); await expect(call()).rejects.toThrow(); expect(ai.store.getConversation(id).draftAttachments ?? []).toHaveLength(0);
    expect(fs.readFileSync(files[0], "utf8")).toBe("first.txt");
  });
  it.each(["permission", "draft", "navigation"])("rejects a late native receipt after %s changes", async change => {
    let finish!: (files: string[]) => void; host.read.mockReturnValue(new Promise<string[]>(resolve => { finish = resolve; }));
    const pending = call();
    if (change === "permission") ai.workspace.grant(id, { root: temp, mode: "read-write", cloudAnalysis: false, platformUpload: false });
    if (change === "draft") ai.attachments.add(id, [files[1]]);
    if (change === "navigation") frame.url = "https://example.com";
    finish(files); await expect(pending).rejects.toThrow(/变化|关闭/);
    expect((ai.store.getConversation(id).draftAttachments ?? []).map(x => x.path)).toEqual(change === "draft" ? [files[1]] : []);
  });
});
