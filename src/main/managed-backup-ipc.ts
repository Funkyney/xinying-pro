import path from "node:path";
import { randomUUID } from "node:crypto";
import { app, dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { IPC } from "../shared/ipc";
import type { ManagedBackupState, ManagedBackupInspectionState } from "../shared/managed-backup";
import { isTrustedAiFrame } from "./ai/permissions";
import type { AppActivityGate } from "./app-activity";
import { ManagedBackupExitError, type AppQuitCoordinator } from "./app-quit";
import { runManagedBackupWorker } from "./managed-backup-runner";
import { parseRendererRecovery, type RendererRecoverySnapshot } from "../shared/renderer-recovery";
import { parseManagedInspectionReport, runManagedInspectionWorker } from "./managed-inspection-runner";

export { ManagedBackupExitError };

/** Human-only, native-selected destination. Deliberately outside the activity
 * gate: registering this request as ordinary work would deadlock its own drain.
 * No renderer path arguments, model tool, remote page or automatic schedule. */
export function registerManagedBackupIpc(window: BrowserWindow, source: string, activity: AppActivityGate, quit: AppQuitCoordinator,
  runBackup = runManagedBackupWorker, getRendererRecovery: () => RendererRecoverySnapshot = () => { throw Error("界面恢复资料尚未接通，未创建不完整备份"); },
  runInspection = runManagedInspectionWorker): () => void {
  let state: ManagedBackupState = { phase: "idle", message: "" }, busy = false, controller: AbortController | null = null;
  let inspection: ManagedBackupInspectionState = { phase: "idle", message: "" }, inspectionController: AbortController | null = null, disposed = false;
  const publish = (next: ManagedBackupState) => {
    state = next;
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(IPC.managedBackupChanged, { ...state });
  };
  const publishInspection = (next: ManagedBackupInspectionState) => {
    inspection = next;
    if (!disposed && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(IPC.managedBackupInspectionChanged, { ...next });
  };
  const trusted = (event: IpcMainInvokeEvent) => {
    if (window.isDestroyed() || !isTrustedAiFrame({ senderId: event.sender.id, expectedSenderId: window.webContents.id,
      frameIsMain: event.senderFrame === window.webContents.mainFrame, url: event.senderFrame?.url ?? "",
      entryPath: path.join(__dirname, "../../dist/index.html"), devUrl: process.env.VITE_DEV_SERVER_URL })) throw Error("只允许心影Pro主界面操作托管资料备份");
  };
  const handlers = new Map<string, (...args: any[]) => unknown>();
  const handle = (channel: string, action: (event: IpcMainInvokeEvent) => unknown) => {
    const listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => { trusted(event); if (args.length) throw Error("备份操作不接受页面指定路径或额外参数"); return action(event); };
    ipcMain.removeHandler(channel); ipcMain.handle(channel, listener); handlers.set(channel, listener);
  };
  handle(IPC.managedBackupState, () => ({ ...state }));
  handle(IPC.managedBackupInspectionState, () => ({ ...inspection }));
  handle(IPC.managedBackupInspectionCancel, () => { inspectionController?.abort(); });
  // Archive inspection is read-only and does NOT require freezing app work.
  // Only actual worker lifetime is counted in the exit drain. A late native
  // chooser response cannot start a worker after cancellation or navigation.
  handle(IPC.managedBackupInspect, async event => {
    if (busy || quit.waiting || activity.frozen || disposed) throw Error("已有退出、备份或核对操作正在进行");
    busy = true; const frame = event.senderFrame, active = new AbortController(); inspectionController = active;
    const current = () => { active.signal.throwIfAborted(); trusted(event);
      if (disposed || frame !== window.webContents.mainFrame || quit.waiting || activity.frozen) throw Error("界面或应用状态已变化，核对已停止"); };
    const stop = () => active.abort();
    const stopping = () => publishInspection({ ...inspection, phase: "stopping", report: undefined, message: "正在停止核对并等待读取句柄释放…" });
    active.signal.addEventListener("abort", stopping, { once: true });
    window.once("closed", stop); window.webContents.once("render-process-gone", stop);
    const navigated = (_event: unknown, _url: string, inPlace: boolean, main: boolean) => { if (main && !inPlace) stop(); };
    window.webContents.on("did-start-navigation", navigated);
    const offFreeze = activity.onFreeze(stop);
    publishInspection({ phase: "selecting", message: "请选择已有备份目录（内含 manifest.json 与 payload）。仅核对，不恢复。" });
    try {
      const selected = await dialog.showOpenDialog(window, { title: "选择已有心影Pro托管资料备份", properties: ["openDirectory"] });
      current(); if (selected.canceled || selected.filePaths.length !== 1) { publishInspection({ phase: "idle", message: "" }); return; }
      const directory = path.resolve(selected.filePaths[0]);
      publishInspection({ phase: "checking", directory, message: "正在逐项核对文件、应用数据库和备份范围…" });
      const report = await activity.run(async () => {
        current(); return runInspection(directory, { signal: active.signal, assertCurrent: current, progress: progress => {
          current(); publishInspection({ phase: "checking", directory, ...progress, message: "正在核对文件和应用数据库；计数不是整体百分比。" });
        } });
      });
      current(); publishInspection({ phase: "passed", directory, report: parseManagedInspectionReport(report, directory), message: "备份核对通过；不代表完整恢复或可以直接启用。" });
    } catch (error) {
      publishInspection({ phase: active.signal.aborted ? "cancelled" : "failed", directory: inspection.directory,
        message: active.signal.aborted ? "核对已停止，读取句柄已释放；未恢复或修改资料。" : error instanceof Error
          ? `核对未通过：${error.name === "ZodError" ? "备份清单或格式无效" : error.message.slice(0, 2048)}` : "核对未通过，未恢复或修改资料。" });
    } finally {
      offFreeze(); active.signal.removeEventListener("abort", stopping);
      window.removeListener("closed", stop); window.webContents.removeListener("render-process-gone", stop); window.webContents.removeListener("did-start-navigation", navigated);
      if (inspectionController === active) inspectionController = null; busy = false;
    }
  });
  handle(IPC.managedBackupCancel, () => {
    if (controller && busy && !["completed", "failed"].includes(state.phase)) {
      controller.abort(); publish({ ...state, phase: "stopping", message: "正在停止备份并等待文件句柄释放；未完成目录将保留。" });
    }
  });
  handle(IPC.managedBackupExit, () => {
    if (state.phase !== "failed" || quit.waiting) throw Error("备份仍在收尾，请稍后退出");
    app.quit();
  });
  handle(IPC.managedBackupDismiss, () => {
    if (state.phase !== "failed" || busy || quit.waiting || activity.frozen) throw Error("后台已暂停或尚未收尾，请退出后重开");
    publish({ phase: "idle", message: "" });
  });
  handle(IPC.managedBackupCreate, async event => {
    if (busy || quit.waiting || activity.frozen) throw Error("已有退出或备份操作正在进行");
    busy = true; const frame = event.senderFrame;
    const current = () => { trusted(event); if (frame !== window.webContents.mainFrame || quit.waiting || activity.frozen) throw Error("界面或应用状态已变化，未开始备份"); };
    let failure: unknown, summary: Awaited<ReturnType<typeof runBackup>> | undefined;
    try {
      const selected = await dialog.showOpenDialog(window, { title: "选择托管资料备份的保存位置", properties: ["openDirectory", "createDirectory"] });
      current(); if (selected.canceled || selected.filePaths.length !== 1) return;
      const destination = path.join(selected.filePaths[0], `Xinying-Pro-backup-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`);
      const approved = await dialog.showMessageBox(window, { type: "warning", title: "备份托管资料并退出", buttons: ["取消", "备份并退出"], defaultId: 0, cancelId: 0,
        message: "将先保存草稿、停止后台，再创建新备份并退出。",
        detail: `位置：${destination}\n\n包含数据库、托管素材、附件副本、Skill、部分引擎历史及选定的界面恢复草稿。备份未额外加密，可能含私人对话、路径和系统加密的凭据字段，请妥善保存，不要公开。\n\n不含外部素材目录、浏览器登录资料、记住的授权承诺及未识别的界面缓存；不能直接启动旧副本，不是完整App恢复。\n\n取消或失败后后台可能已暂停，需要退出重开；不会重提付费任务。备份期间可在进度提示中取消。` });
      current(); if (approved.response !== 1) return;
      controller = new AbortController(); const signal = controller.signal;
      const lostWindow = () => controller?.abort();
      window.once("closed", lostWindow); window.webContents.once("render-process-gone", lostWindow);
      const navigated = (_event: unknown, _url: string, _inPlace: boolean, isMainFrame: boolean) => { if (isMainFrame) lostWindow(); };
      window.webContents.on("did-start-navigation", navigated);
      publish({ phase: "saving", directory: destination, message: "正在保存草稿并停止后台；不会重新提交生成。" });
      try {
        const completed = await quit.backupAndQuit(async () => {
          try {
            signal.throwIfAborted(); activity.assertIdle();
            summary = await runBackup(source, destination, { signal, rendererRecovery: parseRendererRecovery(getRendererRecovery()), assertIdle: () => activity.assertIdle(), progress: progress => {
              publish({ ...progress, directory: destination, message: progress.phase === "scan" ? "正在盘点托管资料…" : progress.phase === "copy" ? "正在复制原件…" : "正在核对文件和数据库…" });
            } });
            publish({ phase: "completed", directory: summary.directory, token: summary.token, files: summary.files, bytes: summary.bytes, message: "托管资料核对完成，正在退出心影Pro。" });
          } catch (error) { failure = error; throw new ManagedBackupExitError("托管资料备份未完成"); }
        });
        if (!completed) publish({ phase: "failed", directory: destination, paused: activity.frozen,
          message: activity.frozen
            ? `${signal.aborted ? "备份已取消" : summary ? "托管资料已核对，但退出收尾尚未完成" : failure instanceof Error ? failure.message : "后台尚未安全结束，备份未完成"}。若已创建目录将原样保留，不会清理或自动重试。请退出后重新打开 APP 再试。`
            : "草稿尚未确认保存，未开始复制或停止后台。请返回设置处理未保存内容，再重新发起备份。" });
      } finally {
        window.removeListener("closed", lostWindow); window.webContents.removeListener("render-process-gone", lostWindow); window.webContents.removeListener("did-start-navigation", navigated);
      }
    } finally { busy = false; controller = null; }
  });
  return () => { disposed = true; controller?.abort(); inspectionController?.abort(); for (const channel of handlers.keys()) ipcMain.removeHandler(channel); };
}
