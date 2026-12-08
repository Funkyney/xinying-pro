import path from "node:path";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import type { AppActivityGate } from "../app-activity";
import { isTrustedAiFrame } from "../ai/permissions";
import type { OfficialMcpService } from "./service";

/** Retry the same pinned application-owned setup as startup. No arbitrary
 * URLs, paths, binaries or approval flags; no login or business side effects.
 * The existing IPC activity + Runtime drain barriers own work until finished. */
export function createOfficialRuntimeInstallHandler(window: BrowserWindow, official: Pick<OfficialMcpService, "status" | "installRuntime">, activity?: AppActivityGate) {
  let pending: Promise<unknown> | null = null;
  return async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    const trusted = () => !window.isDestroyed() && !window.webContents.isDestroyed() && isTrustedAiFrame({
      senderId: event.sender.id, expectedSenderId: window.webContents.id,
      frameIsMain: event.senderFrame === window.webContents.mainFrame, url: event.senderFrame?.url ?? "",
      entryPath: path.join(__dirname, "../../../dist/index.html"), devUrl: process.env.VITE_DEV_SERVER_URL,
    });
    if (!trusted()) throw Error("此页面无权准备官方上传组件");
    if (args.length) throw Error("准备组件不接受额外参数或程序化批准");
    if (activity?.frozen) throw Error("心影Pro正在退出，未开始准备官方组件");
    if (!pending) pending = official.installRuntime().finally(() => { pending = null; });
    const result = await pending;
    if (!trusted()) throw Error("原安装页面已变化，请重新查看组件状态；不会重复安装");
    return result;
  };
}
