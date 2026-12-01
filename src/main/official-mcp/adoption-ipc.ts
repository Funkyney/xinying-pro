import path from "node:path";
import { dialog, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import type { OfficialMcpContextAdoptionResult } from "../../shared/contracts";
import type { AppActivityGate } from "../app-activity";
import { isTrustedAiFrame } from "../ai/permissions";
import type { OfficialMcpService } from "./service";

/** Adopting a returned session is separate consent, never part of restoring
 * the original session. Renderer supplies identities, not an opaque ref. */
export function createOfficialContextAdoptionHandler(window: BrowserWindow, official: OfficialMcpService, activity?: AppActivityGate) {
  let pending = false;
  return async (event: IpcMainInvokeEvent, projectId: string, sessionId: string, confirm: unknown): Promise<OfficialMcpContextAdoptionResult> => {
    const trusted = () => !window.isDestroyed() && !window.webContents.isDestroyed() && isTrustedAiFrame({
      senderId: event.sender.id, expectedSenderId: window.webContents.id,
      frameIsMain: event.senderFrame === window.webContents.mainFrame, url: event.senderFrame?.url ?? "",
      entryPath: path.join(__dirname, "../../../dist/index.html"), devUrl: process.env.VITE_DEV_SERVER_URL,
    });
    if (!trusted()) throw Error("此页面无权采用官方会话");
    if (confirm !== true) throw Error("采用另一条官方会话需要明确确认");
    if (activity?.frozen) throw Error("心影Pro正在退出，本次核对未继续");
    if (pending) throw Error("已有会话采用确认或操作，请等待结束");
    pending = true;
    const controller = new AbortController(), abort = () => controller.abort();
    const navigation = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) abort(); };
    const releaseFreeze = activity?.onFreeze(abort);
    window.webContents.on("did-start-navigation", navigation);
    window.webContents.on("destroyed", abort); window.webContents.on("render-process-gone", abort);
    try {
      const target = official.prepareContextAdoption(projectId, sessionId);
      const response = await dialog.showMessageBox(window, { type: "question", title: "采用同项目官方会话",
        message: `核对并采用“${target.projectName}”的这条会话？`,
        detail: `项目编号：${target.projectId}\n从原会话：${target.previousSessionId}\n到已选择会话：${target.sessionId}\n\n仅进行两次官方只读核对，项目、指定会话和通用能力模式全部一致才更新 Pro 的官方绑定。不请求切换或新建远端会话。\n原工作台、AI 对话、提示词、素材、参数、生成方案和已有任务保持原样；不上传、不生成、不调用模型 API。之后提交仍按方案自己的目标单独核验。\n未确认、拒绝或回执未知时保留原绑定，不自动重试、不采用其他会话。`,
        buttons: ["取消", "核对并采用此会话"], defaultId: 0, cancelId: 0, signal: controller.signal });
      if (controller.signal.aborted || response.response !== 1) return { ...await official.status(), contextAdopted: false };
      if (!trusted() || activity?.frozen) throw Error("原设置页面或退出状态已变化，本次核对未继续");
      return { ...await target.adopt(), contextAdopted: true };
    } finally {
      releaseFreeze?.(); window.webContents.off("did-start-navigation", navigation);
      window.webContents.off("destroyed", abort); window.webContents.off("render-process-gone", abort);
      pending = false;
    }
  };
}
