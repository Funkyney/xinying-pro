import path from "node:path";
import { dialog, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import type { AppActivityGate } from "../app-activity";
import { revealAppWindow } from "../app-window-visibility";
import { isTrustedAiFrame } from "../ai/permissions";
import type { OfficialMcpService } from "./service";

/** Installation remains an explicit native confirmation. A hidden/minimized
 * parent must be revealed, duplicate requests cannot stack prompts, and an
 * unconfirmed modal cannot deadlock quit's local-IPC drain. Does not accept
 * model/renderer-provided approval flags, URLs, binaries or install paths. */
export function createOfficialRuntimeInstallHandler(window: BrowserWindow, official: Pick<OfficialMcpService, "status" | "installRuntime">, activity?: AppActivityGate) {
  let pending = false;
  return async (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    const trusted = () => !window.isDestroyed() && !window.webContents.isDestroyed() && isTrustedAiFrame({
      senderId: event.sender.id, expectedSenderId: window.webContents.id,
      frameIsMain: event.senderFrame === window.webContents.mainFrame, url: event.senderFrame?.url ?? "",
      entryPath: path.join(__dirname, "../../../dist/index.html"), devUrl: process.env.VITE_DEV_SERVER_URL,
    });
    if (!trusted()) throw Error("此页面无权安装官方上传组件");
    if (args.length) throw Error("安装组件不接受额外参数或程序化批准");
    if (activity?.frozen) throw Error("心影Pro正在退出，未开始安装官方组件");
    if (pending) throw Error("已有官方组件安装确认或安装操作，请等待结束");
    pending = true;
    const controller = new AbortController(), abort = () => controller.abort();
    const navigation = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) abort(); };
    const releaseFreeze = activity?.onFreeze(abort);
    window.webContents.on("did-start-navigation", navigation);
    window.webContents.on("destroyed", abort); window.webContents.on("render-process-gone", abort);
    try {
      if (!revealAppWindow(window)) throw Error("安装窗口已关闭，未开始安装官方组件");
      let response: number;
      try {
        ({ response } = await dialog.showMessageBox(window, { type: "question", title: "安装官方上传组件",
          buttons: ["取消", "安装"], defaultId: 0, cancelId: 0, signal: controller.signal,
          message: "安装官方上传组件？", detail: "需要网络，无需另外安装 Node.js 或 npm。将从官方制品地址下载固定版本 Runtime Core 到心影Pro自己的数据目录，核对大小、SHA-256和临时授权上传能力；不覆盖共享 IdeasWork 组件，不修改 PATH，不读取 CLI 或 Codex 登录态。" }));
      } catch (error) { if (!controller.signal.aborted) throw error; return official.status(); }
      if (controller.signal.aborted || response !== 1) return official.status();
      if (!trusted() || activity?.frozen) throw Error("原安装页面或退出状态已变化，未开始安装官方组件");
      // Once explicitly accepted, the bounded verified installer owns its
      // files; quit must await its actual drain, not pretend it was cancelled.
      const result = await official.installRuntime();
      if (!trusted()) throw Error("原安装页面已变化，请重新查看组件状态；不会重复安装");
      return result;
    } finally {
      releaseFreeze?.(); window.webContents.off("did-start-navigation", navigation);
      window.webContents.off("destroyed", abort); window.webContents.off("render-process-gone", abort);
      pending = false;
    }
  };
}
