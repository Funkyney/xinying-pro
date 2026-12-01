import path from "node:path";
import { pathToFileURL } from "node:url";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocked = vi.hoisted(() => ({ on: vi.fn(), removeListener: vi.fn() }));
vi.mock("electron", () => ({ ipcMain: mocked }));
import { registerRendererQuitRequest, RendererQuitBarrier } from "../src/main/renderer-quit";
import { IPC } from "../src/shared/ipc";
import { captureRendererRecovery } from "../src/shared/renderer-recovery";

describe("trusted renderer draft-flush handshake", () => {
  let events: EventEmitter, contents: any, window: any, barrier: RendererQuitBarrier;
  beforeEach(() => {
    vi.useFakeTimers(); events = new EventEmitter();
    mocked.on.mockImplementation((channel, listener) => events.on(channel, listener)); mocked.removeListener.mockImplementation((channel, listener) => events.removeListener(channel, listener));
    contents = Object.assign(new EventEmitter(), { id: 17, mainFrame: { url: pathToFileURL(path.resolve("dist/index.html")).toString() }, isDestroyed: () => false, isLoadingMainFrame: () => false, send: vi.fn() });
    window = { webContents: contents, isDestroyed: () => false, setTitle: vi.fn() }; barrier = new RendererQuitBarrier(() => window, 20);
  });
  afterEach(() => { barrier.cancel(); vi.useRealTimers(); vi.restoreAllMocks(); });
  const request = () => contents.send.mock.calls.find((call: any[]) => call[1].action === "flush")[1];
  function reply(value: unknown, event: any = { sender: contents, senderFrame: contents.mainFrame }) { events.emit(IPC.appQuitReply, event, value); }

  it("accepts only an exact positive reply from the trusted main frame, then removes listeners", async () => {
    const pending = barrier.flush(), id = request().id; let completed = false; void pending.then(() => { completed = true; });
    reply({ id, ok: true }, { sender: { id: 99 }, senderFrame: contents.mainFrame });
    reply({ id, ok: true }, { sender: contents, senderFrame: { url: "https://blueaivideo.com" } });
    reply({ id: "stale", ok: true }); reply({ id, ok: true, extra: "untrusted" }); await Promise.resolve(); expect(completed).toBe(false);
    reply({ id, ok: true }); await pending; expect(events.listenerCount(IPC.appQuitReply)).toBe(0); expect(contents.listenerCount("render-process-gone")).toBe(0);
  });

  it("rejects a negative reply and allows a deliberate retry only after cancellation", async () => {
    const pending = barrier.flush(), id = request().id; reply({ id, ok: false }); await expect(pending).rejects.toThrow(/草稿尚未保存/);
    barrier.cancel(); expect(contents.send).toHaveBeenLastCalledWith(IPC.appQuitRequest, { id, action: "cancel" });
    contents.send.mockClear(); const next = barrier.flush(); reply({ id: request().id, ok: true }); await next;
  });

  it("does not treat timeout or a late acknowledgment as a successful flush", async () => {
    const pending = barrier.flush(), id = request().id, rejected = expect(pending).rejects.toThrow(/超时/);
    await vi.advanceTimersByTimeAsync(20); await rejected; expect(events.listenerCount(IPC.appQuitReply)).toBe(0);
    reply({ id, ok: true }); barrier.cancel(); expect(window.setTitle).toHaveBeenLastCalledWith("心影Pro");
  });

  it("rejects renderer crashes and can cancel an in-flight request without leaving a timer", async () => {
    const pending = barrier.flush(); contents.emit("render-process-gone"); await expect(pending).rejects.toThrow(/界面进程已退出/); barrier.cancel();
    contents.send.mockClear(); const next = barrier.flush(); barrier.cancel(); await expect(next).rejects.toThrow(/取消本次/); expect(vi.getTimerCount()).toBe(0);
  });

  it("blocks an unready renderer but permits shutdown when no window was ever created", async () => {
    contents.isLoadingMainFrame = () => true; await expect(barrier.flush()).rejects.toThrow(/尚未准备好/); expect(contents.send).not.toHaveBeenCalled();
    window = null; await expect(barrier.flush()).resolves.toBeUndefined();
  });
  it("requires selected recovery data for backup only and clears it when the request is cancelled", async () => {
    const recovery = captureRendererRecovery({ length: 1, key: () => "xinying:studio-draft:v1:p", getItem: () => "unsaved exact draft" });
    expect(() => barrier.recoverySnapshot()).toThrow(/尚未核对/);
    const pending = barrier.flush(true), id = request().id; expect(request().captureRecovery).toBe(true);
    reply({ id, ok: true }); expect(() => barrier.recoverySnapshot()).toThrow(/尚未核对/);
    reply({ id, ok: true, recovery }); await pending;
    expect(barrier.recoverySnapshot()).toEqual(recovery); barrier.cancel(); expect(() => barrier.recoverySnapshot()).toThrow(/尚未核对/);
  });
  it("rejects a forged storage export instead of accepting a success flag", async () => {
    const pending = barrier.flush(true), id = request().id;
    const recovery = captureRendererRecovery({ length: 0, key: () => null, getItem: () => null });
    reply({ id, ok: true, recovery: { ...recovery, entries: [{ key: "xinying:portrait-compliance-v1", value: "confirmed" }] } });
    await expect(pending).rejects.toThrow(/界面恢复资料未通过/); expect(() => barrier.recoverySnapshot()).toThrow(/尚未核对/);
  });

  it("accepts a no-argument quit initiation only from its exact trusted main frame", () => {
    const quit = vi.fn(), stop = registerRendererQuitRequest(window, quit);
    try {
      const trusted = { sender: contents, senderFrame: contents.mainFrame };
      events.emit(IPC.appQuitInitiate, { sender: { id: 99 }, senderFrame: contents.mainFrame });
      events.emit(IPC.appQuitInitiate, { sender: contents, senderFrame: { url: contents.mainFrame.url } });
      const previous = contents.mainFrame.url;
      contents.mainFrame.url = "https://blueaivideo.com/home";
      events.emit(IPC.appQuitInitiate, trusted);
      contents.mainFrame.url = previous;
      events.emit(IPC.appQuitInitiate, trusted, { force: true });
      expect(quit).not.toHaveBeenCalled();
      events.emit(IPC.appQuitInitiate, trusted); expect(quit).toHaveBeenCalledOnce();
      stop(); events.emit(IPC.appQuitInitiate, trusted); expect(quit).toHaveBeenCalledOnce();
      expect(events.listenerCount(IPC.appQuitInitiate)).toBe(0);
    } finally { stop(); }
  });

  it("does not accept quit initiation for destroyed windows or contents", () => {
    const quit = vi.fn(), stop = registerRendererQuitRequest(window, quit);
    try {
      window.isDestroyed = () => true;
      events.emit(IPC.appQuitInitiate, { sender: contents, senderFrame: contents.mainFrame });
      window.isDestroyed = () => false; contents.isDestroyed = () => true;
      events.emit(IPC.appQuitInitiate, { sender: contents, senderFrame: contents.mainFrame });
      expect(quit).not.toHaveBeenCalled();
    } finally { stop(); }
  });
});
