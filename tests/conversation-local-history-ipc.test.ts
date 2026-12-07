import path from "node:path";
import { pathToFileURL } from "node:url";
import { EventEmitter } from "node:events";
import { beforeEach, expect, it, vi } from "vitest";
import { IPC } from "../src/shared/ipc";
const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => any>() }));
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, shell: {}, dialog: {}, ipcMain: {
  removeHandler: (channel: string) => electron.handlers.delete(channel), handle: (channel: string, callback: any) => electron.handlers.set(channel, callback),
} }));
import { registerIpcHandlers } from "../src/main/ipc-handlers";

let frame: { url: string }, contents: any, window: any, event: any, read: ReturnType<typeof vi.fn>;
const invoke = () => electron.handlers.get(IPC.platformProjectsLocalHistory)!(event, "local", "exact-session");
beforeEach(() => {
  electron.handlers.clear();
  frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
  contents = Object.assign(new EventEmitter(), { id: 45, mainFrame: frame, isDestroyed: () => false });
  window = { isDestroyed: () => false, webContents: contents }; event = { sender: { id: 45 }, senderFrame: frame };
  read = vi.fn().mockReturnValue({ sessionId: "exact-session", entries: [], hasMore: false, beforeEventId: null });
  registerIpcHandlers(window, {} as any, {} as any, {} as any, {} as any, {} as any, { localConversationHistory: read } as any);
});
it("passes only exact project/session to the independent local reader", () => {
  expect(invoke()).toMatchObject({ sessionId: "exact-session", entries: [] });
  expect(read).toHaveBeenCalledExactlyOnceWith("local", "exact-session");
});
it.each(["foreign", "subframe", "remote", "closed"])("rejects %s origins before local evidence is read", reason => {
  if (reason === "foreign") event.sender.id++;
  if (reason === "subframe") event.senderFrame = { ...frame };
  if (reason === "remote") frame.url = "https://blueaivideo.com/home";
  if (reason === "closed") window.isDestroyed = () => true;
  expect(invoke).toThrow("无权"); expect(read).not.toHaveBeenCalled();
});
