import path from "node:path";
import { dialog, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import type { OfficialMcpContextRecoveryResult } from "../../shared/contracts";
import type { AppActivityGate } from "../app-activity";
import { isTrustedAiFrame } from "../ai/permissions";
import type { OfficialMcpService } from "./service";

/** No model/remote page receives this confirmation capability. The only
 * target comes from the main process's saved original official binding. */
export function createOfficialContextRecoveryHandler(window: BrowserWindow, official: OfficialMcpService, activity?: AppActivityGate) {
  let pending = false;
  return async (event: IpcMainInvokeEvent, confirm: unknown): Promise<OfficialMcpContextRecoveryResult> => {
    const trusted = () => !window.isDestroyed() && !window.webContents.isDestroyed() && isTrustedAiFrame({
      senderId: event.sender.id, expectedSenderId: window.webContents.id,
      frameIsMain: event.senderFrame === window.webContents.mainFrame, url: event.senderFrame?.url ?? "",
      entryPath: path.join(__dirname, "../../../dist/index.html"), devUrl: process.env.VITE_DEV_SERVER_URL,
    });
    if (!trusted()) throw Error("此页面无权恢复官方对话");
    if (confirm !== true) throw Error("恢复原官方对话需要明确确认");
    if (activity?.frozen) throw Error("心影Pro正在退出，本次恢复未继续");
    if (pending) throw Error("已有原对话恢复确认或操作，请等待结束");
    pending = true;
    const controller = new AbortController(), abort = () => controller.abort();
    const navigation = (_event: unknown, _url: string, inPlace: boolean, mainFrame: boolean) => { if (mainFrame && !inPlace) abort(); };
    const releaseFreeze = activity?.onFreeze(abort);
    window.webContents.on("did-start-navigation", navigation);
    window.webContents.on("destroyed", abort); window.webContents.on("render-process-gone", abort);
    try {
      const target = official.prepareContextRecovery();
      const response = await dialog.showMessageBox(window, { type: "question", title: "恢复原官方 MCP 对话",
        message: `恢复“${target.projectName}”的原对话？`,
        detail: `从：官方未确认的活动上下文。\n到：上方已保存的原项目和原对话。\n项目：${target.projectName}\n项目编号：${target.projectId}\n原对话编号：${target.sessionId}\n\n仅请求重新激活这一条已保存的原官方对话，不请求新建，不使用默认项目。官方返回后将独立回读，项目、对话和通用能力模式都一致才确认恢复。\n不改工作台、提示词、素材、参数或生成方案，不上传、不提交生成、不使用模型 API。不会自动重试或重放旧任务。\n拒绝、回执未知或返回其他对话时保留本地原绑定；远端状态可能已变化，不能据此认定未执行。恢复成功也不代表接口权限或生成能力已通过。`,
        buttons: ["取消", "仅恢复原对话"], defaultId: 0, cancelId: 0, signal: controller.signal });
      if (controller.signal.aborted || response.response !== 1) return { ...await official.status(), contextRestored: false };
      if (!trusted() || activity?.frozen) throw Error("原设置页面或退出状态已变化，本次恢复未继续");
      return { ...await target.restore(), contextRestored: true };
    } finally {
      releaseFreeze?.(); window.webContents.off("did-start-navigation", navigation);
      window.webContents.off("destroyed", abort); window.webContents.off("render-process-gone", abort);
      pending = false;
    }
  };
}
