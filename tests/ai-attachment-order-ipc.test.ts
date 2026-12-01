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
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: vi.fn() }, shell: {}, ipcMain: {
  removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, handler: any) => electron.handlers.set(name, handler),
} }));
import { registerAiIpc } from "../src/main/ai/ipc";

let db: XinyingDatabase, ai: AiDirectorService, dispose: () => void, event: any, frame: { url: string }, id: string, ids: string[];
beforeEach(() => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-attachment-order-ipc-")), content = path.join(temporary, "content"); fs.mkdirSync(content);
  fs.writeFileSync(path.join(content, "script.txt"), "isolated attachment order");
  db = new XinyingDatabase(path.join(temporary, "fixture.sqlite3"));
  ai = new AiDirectorService(new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }), new AiRuntime(path.join(temporary, "private")), undefined, undefined, null);
  id = ai.store.create().conversation.id; ai.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
  ids = ai.attachments.add(id, ["script.txt", content]).draftAttachments!.map(item => item.id);
  frame = { url: pathToFileURL(path.resolve("dist/index.html")).href }; event = { sender: { id: 72 }, senderFrame: frame };
  dispose = registerAiIpc({ isDestroyed: () => false, webContents: { id: 72, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow, ai);
});
afterEach(async () => { dispose(); await ai.shutdown(); db.close(); vi.restoreAllMocks(); });
const call = (...args: unknown[]) => electron.handlers.get(IPC.aiAttachmentsReorder)!(event, ...args);
describe("trusted metadata-only attachment ordering", () => {
  it("persists an exact permutation without cloud or platform permission", async () => {
    const changed = await call(id, { expectedIds: ids, attachmentIds: [...ids].reverse() });
    expect(changed.draftAttachments.map((item: { id: string }) => item.id)).toEqual([...ids].reverse());
    expect(changed.workspace).toMatchObject({ cloudAnalysis: false, platformUpload: false });
  });
  it.each(["window", "subframe", "remote"])("rejects an untrusted %s before calling the service", async origin => {
    const reorder = vi.spyOn(ai.attachments, "reorder");
    if (origin === "window") event.sender.id++; if (origin === "subframe") event.senderFrame = { ...frame }; if (origin === "remote") frame.url = "https://blueaivideo.com/home";
    await expect(call(id, { expectedIds: ids, attachmentIds: [...ids].reverse() })).rejects.toThrow("无权"); expect(reorder).not.toHaveBeenCalled();
    expect(ai.attachments.forSend(id).map(item => item.id)).toEqual(ids);
  });
  it("rejects paths, metadata, malformed or excessive identifiers before service entry", async () => {
    const reorder = vi.spyOn(ai.attachments, "reorder");
    for (const value of [
      { expectedIds: ids, attachmentIds: [...ids].reverse(), path: "C:\\untrusted" },
      { expectedIds: ids, attachmentIds: [ids[0], { id: ids[1] }] },
      { expectedIds: ids, attachmentIds: ["script.txt", ids[1]] },
      { expectedIds: ids, attachmentIds: Array(51).fill(ids[0]) },
      { attachmentIds: ids }, null,
    ]) await expect(call(id, value)).rejects.toThrow();
    expect(reorder).not.toHaveBeenCalled(); expect(ai.attachments.forSend(id).map(item => item.id)).toEqual(ids);
  });
  it("rejects a stale original snapshot rather than overwriting an accepted reorder", async () => {
    await call(id, { expectedIds: ids, attachmentIds: [...ids].reverse() });
    await expect(call(id, { expectedIds: ids, attachmentIds: ids })).rejects.toThrow("附件草稿已变化");
    expect(ai.attachments.forSend(id).map(item => item.id)).toEqual([...ids].reverse());
  });
});
