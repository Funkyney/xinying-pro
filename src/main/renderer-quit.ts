import path from "node:path";
import { randomUUID } from "node:crypto";
import { ipcMain, type BrowserWindow, type IpcMainEvent } from "electron";
import { IPC } from "../shared/ipc";
import type { AppQuitReply } from "../shared/app-lifecycle";
import { isTrustedAiFrame } from "./ai/permissions";
import { parseRendererRecovery, type RendererRecoverySnapshot } from "../shared/renderer-recovery";

/** An app-local, payload-free exit request. Unlike renderer window.close(),
 * this enters app.before-quit without destroying the draft-owning renderer.
 * Do not register it as an in-flight activity: quit itself must drain activity. */
export function registerRendererQuitRequest(window: BrowserWindow, quit: () => void): () => void {
  let disposed = false;
  const contents = window.webContents;
  const listener = (event: IpcMainEvent, ...args: unknown[]) => {
    if (disposed || args.length || window.isDestroyed() || contents.isDestroyed()) return;
    if (!isTrustedAiFrame({ senderId: event.sender.id, expectedSenderId: contents.id,
      frameIsMain: event.senderFrame === contents.mainFrame, url: event.senderFrame?.url ?? "",
      entryPath: path.join(__dirname, "../../dist/index.html"), devUrl: process.env.VITE_DEV_SERVER_URL })) return;
    quit();
  };
  ipcMain.on(IPC.appQuitInitiate, listener);
  return () => { if (disposed) return; disposed = true; ipcMain.removeListener(IPC.appQuitInitiate, listener); };
}

/** A timeout or a late/malformed/untrusted reply is not proof that drafts are
 * saved. Keep the renderer alive, remove the old listener, and require retry. */
export class RendererQuitBarrier {
  private requestId: string | null = null;
  private owner: BrowserWindow | null = null;
  private abortPending: (() => void) | null = null;
  private recovery: RendererRecoverySnapshot | null = null;
  constructor(private readonly window: () => BrowserWindow | null, private readonly timeoutMs = 15_000) {}

  recoverySnapshot(): RendererRecoverySnapshot {
    if (!this.recovery || !this.requestId) throw Error("尚未核对本次界面恢复资料，未开始备份");
    return parseRendererRecovery(this.recovery);
  }

  async flush(captureRecovery = false): Promise<void> {
    const window = this.window();
    if (!window || window.isDestroyed()) return;
    if (this.requestId) throw Error("已有退出草稿核对正在进行");
    this.recovery = null;
    if (window.webContents.isDestroyed() || window.webContents.isLoadingMainFrame()) throw Error("主界面尚未准备好保存草稿，请稍后再次退出");
    const id = randomUUID(); this.requestId = id; this.owner = window;
    window.setTitle("心影Pro · 正在保存草稿并退出");
    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>, finished = false;
      const finish = (error?: Error) => {
        if (finished) return; finished = true; this.abortPending = null;
        clearTimeout(timer); ipcMain.removeListener(IPC.appQuitReply, reply); window.webContents.removeListener("render-process-gone", crashed);
        if (error) reject(error); else resolve();
      };
      this.abortPending = () => finish(Error("已取消本次退出草稿核对"));
      const crashed = () => finish(Error("界面进程已退出，未确认最后输入保存完成"));
      const reply = (event: IpcMainEvent, value: unknown) => {
        if (!isTrustedAiFrame({ senderId: event.sender.id, expectedSenderId: window.webContents.id,
          frameIsMain: event.senderFrame === window.webContents.mainFrame, url: event.senderFrame?.url ?? "",
          entryPath: path.join(__dirname, "../../dist/index.html"), devUrl: process.env.VITE_DEV_SERVER_URL })) return;
        if (!value || typeof value !== "object" || Array.isArray(value)) return;
        const input = value as AppQuitReply;
        const fields = Object.keys(input).sort().join(",");
        if (input.id !== id || typeof input.ok !== "boolean" || fields !== (input.ok && captureRecovery ? "id,ok,recovery" : "id,ok")) return;
        if (input.ok && captureRecovery) {
          try { this.recovery = parseRendererRecovery(input.recovery); }
          catch { finish(Error("界面恢复资料未通过核对，未开始备份；请保留并另存草稿")); return; }
        }
        finish(input.ok ? undefined : Error("草稿尚未保存完成，已保留窗口；请保存或另存当前输入后再退出"));
      };
      ipcMain.on(IPC.appQuitReply, reply); window.webContents.once("render-process-gone", crashed);
      timer = setTimeout(() => finish(Error("等待草稿保存超时，未强制退出")), this.timeoutMs);
      try { window.webContents.send(IPC.appQuitRequest, { id, action: "flush", ...(captureRecovery ? { captureRecovery: true } : {}) }); } catch { finish(Error("无法联系主界面保存草稿，未强制退出")); }
    });
  }

  cancel(): void {
    this.recovery = null;
    this.abortPending?.();
    const window = this.owner, id = this.requestId; this.requestId = null; this.owner = null;
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed() && id) {
      window.webContents.send(IPC.appQuitRequest, { id, action: "cancel" }); window.setTitle("心影Pro");
    }
  }
}
