import path from "node:path";
import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent, type Protocol } from "electron";
import { HOME_COVER_IPC, HOME_COVER_SCHEME, type HomeCoverState, type HomeCoverTarget } from "../shared/home-cover";
import { isTrustedAiFrame } from "./ai/permissions";
import type { HomeCoverService } from "./home-cover-service";
import type { AppActivityGate } from "./app-activity";

/** Call once after Electron ready. Privileged scheme registration stays in main
 * before ready; this registrar has no arbitrary-path or remote URL fallback. */
export function registerHomeCoverProtocol(protocol: Pick<Protocol, "handle" | "unhandle">, service: HomeCoverService): () => void {
  protocol.handle(HOME_COVER_SCHEME, request => service.response(request));
  return () => { protocol.unhandle(HOME_COVER_SCHEME); };
}

/** Main-window-only settings. The renderer never chooses a filesystem path. */
export function registerHomeCoverIpc(window: BrowserWindow, service: HomeCoverService, options: {
  entryPath?: string; devUrl?: string; pick?: typeof dialog.showOpenDialog; activity?: Pick<AppActivityGate, "run">;
} = {}): () => void {
  let disposed = false, selecting = false;
  const entryPath = options.entryPath ?? path.join(__dirname, "../../dist/index.html");
  const trusted = (event: IpcMainInvokeEvent) => {
    if (disposed || window.isDestroyed() || window.webContents.isDestroyed() || !isTrustedAiFrame({
      senderId: event.sender.id, expectedSenderId: window.webContents.id, frameIsMain: event.senderFrame === window.webContents.mainFrame,
      url: event.senderFrame?.url ?? "", entryPath, devUrl: options.devUrl,
    })) throw Error("仅允许心影Pro主窗口更改首页封面");
  };
  const publish = (state: HomeCoverState) => {
    if (!disposed && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(HOME_COVER_IPC.changed, state);
    return state;
  };
  const channels: string[] = [];
  const handle = (channel: string, action: (event: IpcMainInvokeEvent, ...args: any[]) => unknown) => {
    ipcMain.removeHandler(channel); ipcMain.handle(channel, (event, ...args) => {
      trusted(event); const execute = () => { trusted(event); return action(event, ...args); };
      return options.activity ? options.activity.run(execute) : execute();
    }); channels.push(channel);
  };
  handle(HOME_COVER_IPC.get, (_event, ...args: unknown[]) => { if (args.length) throw Error("读取封面不接受额外参数"); return service.get(); });
  handle(HOME_COVER_IPC.import, async (event, input: { theme: HomeCoverTarget }, ...extra: unknown[]) => {
    if (!input || Object.keys(input).join() !== "theme" || !["light", "dark", "both"].includes(input.theme) || extra.length) throw Error("请选择封面应用的主题，不接受页面文件路径");
    if (selecting) throw Error("封面选择器已打开，请先完成当前选择");
    selecting = true; const frame = event.senderFrame;
    try {
      const before = await service.get(); trusted(event);
      const selected = await (options.pick ?? dialog.showOpenDialog)(window, { title: "选择本地首页封面", properties: ["openFile"], filters: [
        { name: "图片或视频封面", extensions: ["jpg", "jpeg", "png", "webp", "mp4", "webm"] },
      ] });
      trusted(event); if (event.senderFrame !== frame || window.webContents.mainFrame !== frame) throw Error("窗口已变化，封面导入已停止");
      if (selected.canceled) return null;
      if (selected.filePaths.length !== 1) throw Error("一次请选择一个封面文件");
      return publish(await service.importFile(selected.filePaths[0], input.theme, before.revision));
    } finally { selecting = false; }
  });
  handle(HOME_COVER_IPC.update, async (_event, input, ...extra: unknown[]) => { if (extra.length) throw Error("封面更新不接受额外参数"); return publish(await service.update(input)); });
  handle(HOME_COVER_IPC.reset, async (_event, input, ...extra: unknown[]) => { if (extra.length) throw Error("恢复默认不接受额外参数"); return publish(await service.reset(input)); });
  const visible = () => { if (!disposed && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(HOME_COVER_IPC.visibility, window.isVisible() && !window.isMinimized()); };
  window.on("minimize", visible); window.on("restore", visible); window.on("hide", visible); window.on("show", visible);
  return () => {
    disposed = true; for (const channel of channels) ipcMain.removeHandler(channel);
    window.removeListener("minimize", visible); window.removeListener("restore", visible); window.removeListener("hide", visible); window.removeListener("show", visible);
  };
}
