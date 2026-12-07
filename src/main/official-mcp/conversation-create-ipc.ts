import path from "node:path";
import { dialog, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import type { AppActivityGate } from "../app-activity";
import { revealAppWindow } from "../app-window-visibility";
import { isTrustedAiFrame } from "../ai/permissions";
import type { OfficialMcpService } from "./service";

/** Both native new-conversation entry points share one confirmation gate.
 * Renderer/model data cannot serve as native approval. A pending modal may
 * cancel on quit; an already accepted remote operation must actually drain. */
export function createOfficialConversationHandlers(window: BrowserWindow,
  official: Pick<OfficialMcpService, "prepareConversationCreation" | "status">, activity?: AppActivityGate) {
  let pending = false;
  const handler = (kind: "local" | "directory") => async (event: IpcMainInvokeEvent, selection: string, ...extra: unknown[]) => {
    const trusted = () => !window.isDestroyed() && !window.webContents.isDestroyed() && isTrustedAiFrame({
      senderId: event.sender.id, expectedSenderId: window.webContents.id,
      frameIsMain: event.senderFrame === window.webContents.mainFrame, url: event.senderFrame?.url ?? "",
      entryPath: path.join(__dirname, "../../../dist/index.html"), devUrl: process.env.VITE_DEV_SERVER_URL,
    });
    if (!trusted()) throw Error("此页面无权新建官方会话");
    if (typeof selection !== "string" || !selection || extra.length) throw Error("新建会话只接受一个有效项目选择，不接受程序化批准");
    if (activity?.frozen) throw Error("心影Pro正在退出，未新建官方会话");
    if (pending) throw Error("已有新建会话确认或操作，请等待结束");
    pending = true;
    const controller = new AbortController(), abort = () => controller.abort();
    const navigation = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) abort(); };
    const releaseFreeze = activity?.onFreeze(abort);
    window.webContents.on("did-start-navigation", navigation);
    window.webContents.on("destroyed", abort); window.webContents.on("render-process-gone", abort);
    try {
      const target = official.prepareConversationCreation(kind, selection);
      if (!revealAppWindow(window)) throw Error("新建会话窗口已关闭，未新建官方会话");
      let response: number;
      try {
        ({ response } = await dialog.showMessageBox(window, { type: "question", title: "新建官方 MCP 对话",
          buttons: ["取消", "新建并绑定"], defaultId: 0, cancelId: 0, signal: controller.signal,
          message: `在“${target.projectName}”新建官方 MCP 对话？`,
          detail: `从：${target.currentProjectName}。\n到：${target.targetLabel}。\n项目编号：${target.projectId}\n将切换到目标项目并新建对话；已有草稿保留提示词和素材，未添加的项目会添加到 Pro。原对话和记录不会删除。\n确认期间连接、绑定、草稿或素材变化时停止，不采用新的目标，不自动重试；本次不上传或生成。` }));
      } catch (error) { if (!controller.signal.aborted) throw error; return official.status(); }
      if (controller.signal.aborted || response !== 1) return official.status();
      if (!trusted() || activity?.frozen) throw Error("原新建会话页面或退出状态已变化，未新建官方会话");
      return await target.create();
    } finally {
      releaseFreeze?.(); window.webContents.off("did-start-navigation", navigation);
      window.webContents.off("destroyed", abort); window.webContents.off("render-process-gone", abort);
      pending = false;
    }
  };
  return { local: handler("local"), directory: handler("directory") };
}
