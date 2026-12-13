import { ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { mobileChannelAllowed } from "./policy";

export type RegisteredIpcHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
export type IpcEventSubscriber = (channel: string, payload: unknown[]) => void;

class XinyingIpcRegistry {
  private readonly handlers = new Map<string, RegisteredIpcHandler>();
  private readonly subscribers = new Set<IpcEventSubscriber>();
  private installed = false;
  private wrappedWebContents = new WeakSet<WebContents>();

  install(): void {
    if (this.installed) return;
    this.installed = true;
    const origHandle = ipcMain.handle.bind(ipcMain);
    const origRemove = ipcMain.removeHandler.bind(ipcMain);
    ipcMain.handle = ((channel: string, listener: RegisteredIpcHandler) => {
      this.handlers.set(channel, listener);
      return origHandle(channel, listener);
    }) as typeof ipcMain.handle;
    ipcMain.removeHandler = ((channel: string) => {
      this.handlers.delete(channel);
      return origRemove(channel);
    }) as typeof ipcMain.removeHandler;
  }

  attachWebContents(webContents: WebContents): void {
    if (this.wrappedWebContents.has(webContents)) return;
    this.wrappedWebContents.add(webContents);
    const origSend = webContents.send.bind(webContents);
    webContents.send = ((channel: string, ...args: unknown[]) => {
      for (const subscriber of this.subscribers) {
        try { subscriber(channel, args); } catch { /* ignore subscriber errors */ }
      }
      return origSend(channel, ...args);
    }) as typeof webContents.send;
  }

  subscribeEvents(subscriber: IpcEventSubscriber): () => void {
    this.subscribers.add(subscriber);
    return () => { this.subscribers.delete(subscriber); };
  }

  has(channel: string): boolean {
    return this.handlers.has(channel);
  }

  async invokeFromMobile(channel: string, args: unknown[], webContents: WebContents | null): Promise<unknown> {
    if (!mobileChannelAllowed(channel)) throw new Error("此操作仅允许在桌面端执行");
    const handler = this.handlers.get(channel);
    if (!handler) throw new Error(`未知的桌面通道：${channel}`);
    const fakeEvent = {
      sender: webContents ?? { id: -1 },
      senderFrame: webContents && !webContents.isDestroyed() ? webContents.mainFrame : { url: "" },
    } as unknown as IpcMainInvokeEvent;
    return await handler(fakeEvent, ...args);
  }
}

export const xinyingIpcRegistry = new XinyingIpcRegistry();

