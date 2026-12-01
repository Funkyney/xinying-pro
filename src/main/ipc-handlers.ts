import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { IPC } from "../shared/ipc";
import type { DirectorRunRequest, PlatformPortraitDeleteProgress, PlatformProjectCreateInput, PlatformResult, PlatformResultSource, PlatformViewBounds, PortraitMetadataInput, ProjectInput, ReferenceRole, ResultReuseInput, SessionState } from "../shared/contracts";
import { projectDownloadName } from "../shared/download-naming";
import type { XinyingService } from "../core/service";
import type { PlatformViewManager } from "./platform-view";
import type { PlaywrightXinyingAdapter } from "./playwright-adapter";
import type { CodexExtensionManager } from "./codex-extension";
import type { JobWorker } from "./job-worker";
import type { TypeSafeService } from "./typesafe-service";
import type { OfficialMcpService } from "./official-mcp/service";
import { createOfficialContextRecoveryHandler } from "./official-mcp/recovery-ipc";
import { createOfficialContextAdoptionHandler } from "./official-mcp/adoption-ipc";
import { loadDirectorManifest } from "../core/director-manifest";
import { runDirectorManifest } from "../cli/director-run";
import { isTrustedAiFrame } from "./ai/permissions";
import type { ProjectUpdateGuard } from "../shared/contracts";
import type { AppActivityGate } from "./app-activity";
import { PORTRAIT_FILE_EXTENSIONS, REFERENCE_FILE_EXTENSIONS, REFERENCE_IMAGE_EXTENSIONS } from "../shared/reference-formats";

const videoShortcutBridges = new WeakSet<Electron.WebContents>();

export function registerIpcHandlers(
  window: BrowserWindow,
  service: XinyingService,
  platform: PlatformViewManager,
  adapter: PlaywrightXinyingAdapter,
  codexExtension: CodexExtensionManager,
  worker: JobWorker,
  typeSafe: TypeSafeService,
  officialMcp?: OfficialMcpService,
  activity?: AppActivityGate,
): void {
  // Native Chromium video controls swallow digit keydown events. Forward only
  // candidates; the renderer owns focus/text-field checks and DOM deduplication.
  if (!videoShortcutBridges.has(window.webContents)) {
    videoShortcutBridges.add(window.webContents);
    window.webContents.on("before-input-event", (_event, input) => {
      if (input.type === "keyDown" && !input.isAutoRepeat && !input.isComposing
        && !input.control && !input.alt && !input.meta && !input.shift
        && (input.key === "1" || input.key === "2")) {
        window.webContents.send(IPC.resultsVideoShortcut, input.key);
      }
    });
  }
  const handle = (channel: string, listener: (...args: any[]) => unknown) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (...args) => activity ? activity.run(() => listener(...args)) : listener(...args));
  };
  const trustedMainFrame = (event: Electron.IpcMainInvokeEvent) => !window.isDestroyed() && !window.webContents.isDestroyed() && isTrustedAiFrame({
    senderId: event.sender.id, expectedSenderId: window.webContents.id, frameIsMain: event.senderFrame === window.webContents.mainFrame,
    url: event.senderFrame?.url ?? "", entryPath: path.join(__dirname, "../../dist/index.html"), devUrl: process.env.VITE_DEV_SERVER_URL,
  });

  let cachedSession: SessionState | null = null;
  let cachedSessionExpiresAt = 0;
  const readSessionState = async (force = false): Promise<SessionState> => {
    if (!force && cachedSession && Date.now() < cachedSessionExpiresAt) return cachedSession;
    cachedSession = await adapter.sessionState();
    cachedSessionExpiresAt = Date.now() + 12_000;
    return cachedSession;
  };
  const invalidateSessionState = () => {
    cachedSession = null;
    cachedSessionExpiresAt = 0;
  };
  const availableDownloadPath = (candidate: string): string => {
    if (!fs.existsSync(candidate)) return candidate;
    const extension = path.extname(candidate);
    const base = candidate.slice(0, -extension.length);
    for (let index = 2; index < 10_000; index += 1) {
      const next = `${base}-${index}${extension}`;
      if (!fs.existsSync(next)) return next;
    }
    return `${base}-${Date.now()}${extension}`;
  };
  const syncPlatformPortraitsForProject = async (projectId: string) => {
    const targetProject = service.getProject(projectId);
    if (!targetProject.platformUrl) throw new Error("请先选择并进入一个心影项目，再同步该空间的虚拟人像库");
    const portraits = await platform.withAutomationViewport(
      () => adapter.syncPlatformPortraits(targetProject.platformUrl, targetProject.modelName, targetProject.platformWorkspaceId),
      "正在同步当前空间虚拟人像",
    );
    return service.syncPlatformPortraits(portraits, targetProject.platformWorkspaceId, false);
  };

  handle(IPC.dashboard, async (_event, options?: { includeLibraries?: boolean }) => {
    const includeLibraries = options?.includeLibraries !== false;
    return {
      projects: service.listProjects(),
      jobs: service.listJobSummaries(),
      portraits: service.listPortraits(),
      platformPortraits: includeLibraries ? service.listPlatformPortraits() : [],
      platformPortraitCount: service.countAvailablePlatformPortraits(),
      sharedMedia: includeLibraries ? service.listSharedMedia() : [],
      results: includeLibraries ? service.listResults() : [],
      platformCatalog: service.getPlatformCatalog(),
      platformAutomation: platform.getAutomationState(),
      session: await readSessionState(),
    };
  });
  handle(IPC.projectsList, () => service.listProjects());
  handle(IPC.inspectWebComposer, (event: Electron.IpcMainInvokeEvent, projectId: string, expectedPlatformUrl: string) => {
    if (!trustedMainFrame(event)) throw new Error("此页面无权检查本地生成编辑器");
    if (typeof projectId !== "string" || !projectId || projectId.length > 100 || typeof expectedPlatformUrl !== "string" || !expectedPlatformUrl || expectedPlatformUrl.length > 2000) {
      throw new Error("请先选择已有项目和会话；未操作网页");
    }
    const current = () => {
      const project = service.getProject(projectId);
      if (project.platformUrl !== expectedPlatformUrl) throw new Error("工作台会话已变化，未检查其他会话");
      return project;
    };
    current();
    return platform.withAutomationViewport(async () => {
      try { return await adapter.inspectWebComposer(current()); }
      finally { current(); } // Delayed success and refusal both belong only to the unchanged target.
    }, "正在检查当前网页会话编辑器（不上传、不生成）");
  });
  handle(IPC.generationCapabilities, () => platform.withAutomationViewport(
    () => adapter.generationCapabilities(), "正在读取心影生成选项",
  ));
  handle(IPC.projectsCreate, (_event, input: ProjectInput) => service.createProject(input));
  handle(IPC.projectsUpdate, (_event, id: string, input: Partial<ProjectInput>, guard?: ProjectUpdateGuard) => service.updateProject(id, input, guard));
  handle(IPC.projectsStudioHandoffs, (event: Electron.IpcMainInvokeEvent, id: string, afterSequence: number) => {
    if (!isTrustedAiFrame({ senderId: event.sender.id, expectedSenderId: window.webContents.id,
      frameIsMain: event.senderFrame === window.webContents.mainFrame, url: event.senderFrame?.url ?? "",
      entryPath: path.join(__dirname, "../../dist/index.html"), devUrl: process.env.VITE_DEV_SERVER_URL })) throw new Error("此页面无权读取本地工作台交接记录");
    return service.studioHandoffs(id, afterSequence);
  });
  handle(IPC.projectsRemove, (_event, id: string) => service.removeProject(id));
  handle(IPC.platformProjectsCatalog, () => service.getPlatformCatalog());
  handle(IPC.platformProjectsSync, async () => {
    const catalog = await platform.withAutomationViewport(
      () => adapter.syncPlatformCatalog(service.getPlatformCatalog()),
      "正在同步心影空间与项目",
    );
    return service.syncPlatformCatalog(catalog);
  });
  handle(IPC.platformProjectsConversations, async (_event, projectId: string) => {
    const selected = service.getPlatformCatalog().projects.find((project) => project.id === projectId);
    return platform.withAutomationViewport(
      () => adapter.listPlatformConversations(service.getPlatformCatalog(), projectId),
      `正在读取项目${selected?.name ? `「${selected.name}」` : ""}的对话记录`,
    );
  });
  handle(IPC.platformProjectsOpen, async (_event, projectId: string, conversationId?: string, localProjectId?: string) => {
    const official = officialMcp?.useBoundConversation(projectId, conversationId, localProjectId);
    if (official) return official;
    const selected = service.getPlatformCatalog().projects.find((project) => project.id === projectId);
    const binding = await platform.withAutomationViewport(
      () => adapter.openPlatformProject(service.getPlatformCatalog(), projectId, conversationId),
      `正在进入项目${selected?.name ? `「${selected.name}」` : ""}${conversationId ? "的所选对话" : "并新建对话"}`,
    );
    return service.bindPlatformProject(binding);
  });
  handle(IPC.platformProjectsHistory, async (_event, projectId: string, sessionId: string, beforeEventId?: string) => {
    const project = service.getProject(projectId);
    return platform.withAutomationViewport(
      () => adapter.conversationHistory(project, sessionId, beforeEventId), "正在读取当前对话的生成记录",
    );
  });
  handle(IPC.platformProjectsCreate, async (_event, input: PlatformProjectCreateInput) => {
    const binding = await platform.withAutomationViewport(() => adapter.createPlatformProject(service.getPlatformCatalog(), input), `正在创建项目「${input.name.trim()}」`);
    return service.bindPlatformProject(binding);
  });

  handle(IPC.referencesList, (_event, projectId: string) => service.listReferences(projectId));
  handle(IPC.referencesPickAdd, async (_event, projectId: string, single = false) => {
    const result = await dialog.showOpenDialog(window, {
      title: "选择参考图片、视频或音频",
      properties: single ? ["openFile"] : ["openFile", "multiSelections"],
      filters: [{ name: "心影参考素材", extensions: [...REFERENCE_FILE_EXTENSIONS] }],
    });
    return result.canceled ? service.listReferences(projectId) : service.addReferences(projectId, result.filePaths);
  });
  handle(IPC.referencesPickHistory, async (_event, projectId: string, single = false) => {
    const result = await dialog.showOpenDialog(window, {
      title: single ? "替换历史参考素材" : "添加历史参考素材",
      properties: single ? ["openFile"] : ["openFile", "multiSelections"],
      filters: [{ name: "心影参考素材", extensions: [...REFERENCE_FILE_EXTENSIONS] }],
    });
    return result.canceled ? null : service.selectHistoryReferences(projectId, result.filePaths);
  });
  handle(IPC.referencesBatchReplace, async (_event, projectId: string) => {
    const current = service.listReferences(projectId);
    const count = current.length;
    const result = await dialog.showOpenDialog(window, {
      title: `选择 ${count} 个替换素材（随后确认编号映射）`,
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "心影参考素材", extensions: [...REFERENCE_FILE_EXTENSIONS] }],
    });
    if (result.canceled) return current;
    if (result.filePaths.length !== count) return service.batchReplaceReferences(projectId, result.filePaths);
    const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
    const orderedPaths = [...result.filePaths].sort((left, right) => collator.compare(path.basename(left), path.basename(right)));
    const mapping = current.map((asset, index) => `${index + 1}.  ${asset.name}  ←  ${path.basename(orderedPaths[index])}`).join("\n");
    const confirmation = await dialog.showMessageBox(window, {
      type: "question",
      title: "确认批量替换映射",
      message: "所选文件已按文件名自然顺序排列",
      detail: `${mapping}\n\n确认后保留卡片位置和用途标记；媒体类型改变时会按心影规则重新计算 @图/@视频/@音频编号。`,
      buttons: ["确认替换", "取消"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    return confirmation.response === 0 ? service.batchReplaceReferences(projectId, orderedPaths) : current;
  });
  handle(IPC.referencesReorder, (_event, projectId: string, orderedIds: string[]) => service.reorderReferences(projectId, orderedIds));
  handle(IPC.referencesRole, (_event, id: string, role: ReferenceRole) => service.updateReferenceRole(id, role));
  handle(IPC.referencesReplace, async (_event, id: string) => {
    const result = await dialog.showOpenDialog(window, {
      title: "替换参考素材",
      properties: ["openFile"],
      filters: [{ name: "心影参考素材", extensions: [...REFERENCE_FILE_EXTENSIONS] }],
    });
    return result.canceled ? service.database.mapReference(service.database.rows.reference(id)!) : service.replaceReference(id, result.filePaths[0]);
  });
  handle(IPC.referencesRemove, (_event, id: string) => service.removeReference(id));

  handle(IPC.sharedMediaList, () => service.listSharedMedia());
  handle(IPC.sharedMediaPickAdd, async () => {
    const result = await dialog.showOpenDialog(window, {
      title: "上传到共享素材库",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "图片、视频或音频", extensions: [...REFERENCE_FILE_EXTENSIONS] }],
    });
    return result.canceled ? service.listSharedMedia() : service.addSharedMedia(result.filePaths);
  });
  handle(IPC.sharedMediaAddToProject, (_event, projectId: string, id: string) => service.addSharedMediaToProject(projectId, id));
  handle(IPC.sharedMediaRemoveFromProject, (_event, projectId: string, id: string) => service.removeSharedMediaFromProject(projectId, id));
  handle(IPC.sharedMediaRemove, (_event, id: string) => service.removeSharedMedia(id));

  handle(IPC.portraitsList, () => service.listPortraits());
  handle(IPC.portraitsPickAdd, async (_event, consentConfirmed: boolean) => {
    const result = await dialog.showOpenDialog(window, {
      title: "选择虚拟人像素材",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "心影虚拟人像图片或视频", extensions: [...PORTRAIT_FILE_EXTENSIONS] }],
    });
    return result.canceled ? service.listPortraits() : service.addPortraits(result.filePaths, consentConfirmed);
  });
  handle(IPC.portraitsUpdate, (_event, id: string, input: PortraitMetadataInput) => service.updatePortraitMetadata(id, input));
  handle(IPC.portraitsSubmit, (_event, id: string, projectId?: string) => service.submitPortraitReview(id, projectId));
  handle(IPC.portraitsAuthorizeReference, (_event, referenceId: string, projectId: string, consentConfirmed: boolean) => service.authorizeReference(referenceId, projectId, consentConfirmed));
  handle(IPC.portraitsRemove, (_event, id: string) => service.removePortrait(id));
  handle(IPC.portraitsPlatformList, (_event, projectId?: string) => {
    if (!projectId) return service.listPlatformPortraits();
    const project = service.getProject(projectId);
    return project.platformWorkspaceId ? service.listPlatformPortraits(project.platformWorkspaceId) : [];
  });
  handle(IPC.portraitsSync, async (_event, projectId?: string) => {
    const targetProject = projectId ? service.getProject(projectId) : service.listProjects().find((project) => project.platformUrl);
    if (!targetProject?.platformUrl) throw new Error("请先选择并进入一个心影项目，再同步该空间的虚拟人像库");
    return syncPlatformPortraitsForProject(targetProject.id);
  });
  handle(IPC.portraitsPlatformDelete, async (_event, projectId: string, ids: string[]) => {
    const targetProject = service.getProject(projectId);
    if (!targetProject.platformUrl || !targetProject.platformWorkspaceId) {
      throw new Error("请先选择一个已绑定心影空间与项目的本地项目");
    }
    const portraits = service.validatePlatformPortraitDeletion(ids, targetProject.platformWorkspaceId);
    const requestedIds = portraits.map((portrait) => portrait.id);
    let latestProgress: PlatformPortraitDeleteProgress | null = null;
    const notifyProgress = (progress: PlatformPortraitDeleteProgress) => {
      latestProgress = progress;
      if (!window.isDestroyed()) window.webContents.send(IPC.portraitsPlatformDeleteProgress, progress);
      if (progress.status !== "queued") platform.reportAutomationProgress(progress.message, progress.current, progress.total);
    };
    notifyProgress({
      status: "queued",
      requestedIds,
      deletedIds: [],
      currentId: null,
      currentName: null,
      current: 0,
      total: portraits.length,
      message: `已排队，准备删除 ${portraits.length} 个虚拟人像`,
    });
    let result;
    try {
      result = await platform.withAutomationViewport(() => adapter.deletePlatformPortraits(
        targetProject.platformUrl,
        targetProject.modelName,
        portraits,
        (progress) => {
          if (progress.status === "deleted" && progress.currentId) {
            service.markPlatformPortraitsDeleted([progress.currentId], targetProject.platformWorkspaceId);
          }
          notifyProgress(progress);
        },
      ), `正在删除 ${portraits.length} 个虚拟人像`);
    } catch (error) {
      const previous = latestProgress as PlatformPortraitDeleteProgress | null;
      const message = error instanceof Error ? error.message : String(error);
      notifyProgress({
        status: "failed",
        requestedIds,
        deletedIds: previous?.deletedIds ?? [],
        currentId: previous?.currentId ?? null,
        currentName: previous?.currentName ?? null,
        current: previous?.current ?? 0,
        total: portraits.length,
        message: `删除任务未完成：${message}`,
      });
      throw error;
    }
    service.markPlatformPortraitsDeleted(result.deletedIds, targetProject.platformWorkspaceId);
    if (result.failed) {
      const deletedCount = result.deletedIds.length - result.alreadyAbsentIds.length;
      const cleaned = result.alreadyAbsentIds.length;
      throw new Error(`已处理 ${result.deletedIds.length} 项（本次删除 ${deletedCount} 项，清理过期记录 ${cleaned} 项）；处理“${result.failed.displayName}”时停止：${result.failed.message}`);
    }
    const deletedCount = result.deletedIds.length - result.alreadyAbsentIds.length;
    const cleaned = result.alreadyAbsentIds.length;
    notifyProgress({
      status: "completed",
      requestedIds,
      deletedIds: result.deletedIds,
      currentId: null,
      currentName: null,
      current: result.deletedIds.length,
      total: portraits.length,
      message: cleaned
        ? `已处理 ${result.deletedIds.length} / ${portraits.length} 项：本次删除 ${deletedCount} 项，自动清理过期记录 ${cleaned} 项`
        : `已删除 ${result.deletedIds.length} / ${portraits.length} 个虚拟人像`,
    });
    return result;
  });

  handle(IPC.jobsList, () => service.listJobs());
  handle(IPC.jobsPreview, (_event, projectId: string) => service.previewSubmission(projectId));
  handle(IPC.jobsSubmit, (_event, projectId: string, count = 1) =>
    count === 1 ? service.submitGeneration(projectId) : service.submitGenerationBatch(projectId, count));
  handle(IPC.jobsStatus, (_event, id: string) => service.getJob(id));
  handle(IPC.jobsEvents, (_event, id: string) => service.listJobEvents(id));
  handle(IPC.jobsResume, (_event, id: string) => service.resumeJob(id));
  handle(IPC.jobsCancel, (_event, id: string) => service.cancelJob(id));
  handle(IPC.jobsRefresh, (_event, ids?: string[]) => worker.refreshGenerationJobs(ids));
  handle(IPC.jobsRefreshReceipts, (event: Electron.IpcMainInvokeEvent, ids: string[]) => {
    if (!trustedMainFrame(event)) throw new Error("此页面无权同步本地批次结果");
    return worker.refreshGenerationReceipts(ids);
  });
  handle(IPC.jobsRemove, (_event, id: string) => service.removeJob(id));
  handle(IPC.jobsRemoveMany, (_event, ids: string[]) => service.removeJobs(ids));
  handle(IPC.jobsDownload, async (_event, id: string) => {
    const job = service.getJob(id);
    const projectName = job.projectId ? service.getProject(job.projectId).name : "心影生成";
    const defaultName = projectDownloadName(projectName, ".mp4", { createdAt: job.completedAt ?? job.createdAt });
    const result = await dialog.showSaveDialog(window, {
      title: "保存生成结果",
      defaultPath: path.join(app.getPath("downloads"), defaultName),
      filters: [{ name: "视频", extensions: ["mp4", "mov", "webm"] }],
    });
    if (result.canceled || !result.filePath) return job;
    if (!job.outputPath) {
      try {
        const captured = await platform.withAutomationViewport(() => adapter.downloadVisibleResult(job), "正在从心影下载视频");
        service.updateJob(id, { outputPath: captured });
      } catch (error) {
        if (!job.outputUrl) throw error;
      }
    }
    return service.downloadJob(id, result.filePath);
  });

  handle(IPC.resultsList, (_event, projectId?: string) => service.listResults(projectId));
  handle(IPC.resultsSync, async (_event, projectId: string, source: PlatformResultSource = "personal") => {
    const project = service.getProject(projectId);
    const remote = await platform.withAutomationViewport(
      () => source === "project" ? adapter.syncProjectMaterials(project) : adapter.syncProjectResults(project),
      source === "project" ? `正在同步「${project.name}」项目素材库` : `正在同步「${project.name}」我的生成`,
    );
    return service.syncPlatformResults(projectId, remote, source);
  });
  handle(IPC.resultsMark, (_event, ids: string[], marked: boolean) => service.markResults(ids, marked));
  handle(IPC.resultsSetClipMarker, (_event, id: string, timeMs: number, enabled: boolean) => service.setClipMarker(id, timeMs, enabled));
  const pendingResultReuse = new Set<string>();
  const trustedResultFrame = trustedMainFrame;
  handle(IPC.resultsReuseState, (event: Electron.IpcMainInvokeEvent, id: string, requestId: string) => {
    if (!trustedResultFrame(event)) throw new Error("此页面无权核对图片编辑请求");
    return { batch: service.resultReuseBatch(id, requestId), pending: pendingResultReuse.has(id) };
  });
  handle(IPC.resultsEditReferences, (event: Electron.IpcMainInvokeEvent, id: string, requestId: string) => {
    if (!trustedResultFrame(event)) throw new Error("此页面无权读取图片编辑素材");
    return service.listResultEditReferences(id, requestId);
  });
  handle(IPC.resultsImportEditReferences, async (event: Electron.IpcMainInvokeEvent, id: string, requestId: string, replace = false) => {
    if (!trustedResultFrame(event)) throw new Error("此页面无权导入图片编辑素材");
    if (typeof replace !== "boolean" || pendingResultReuse.has(id)) throw new Error("此图片正在处理，请等待原操作完成");
    service.listResultEditReferences(id, requestId);
    pendingResultReuse.add(id);
    try {
      const selected = await dialog.showOpenDialog(window, { title: replace ? "替换参考图（保留当前位置）" : "添加重新编辑参考图",
        properties: replace ? ["openFile"] : ["openFile", "multiSelections"], filters: [{ name: "参考图片", extensions: [...REFERENCE_IMAGE_EXTENSIONS] }] });
      if (!trustedResultFrame(event)) throw new Error("图片编辑窗口已失效，未导入");
      if (selected.canceled) return [];
      if (replace && selected.filePaths.length !== 1) throw new Error("替换时请选择一张参考图");
      return await service.importResultEditReferences(id, requestId, selected.filePaths, () => trustedResultFrame(event));
    } finally { pendingResultReuse.delete(id); }
  });
  handle(IPC.resultsDiscardEditReferences, (event: Electron.IpcMainInvokeEvent, id: string, requestId: string) => {
    if (!trustedResultFrame(event)) throw new Error("此页面无权清理图片编辑素材");
    if (pendingResultReuse.has(id)) throw new Error("此图片正在处理，暂不清理草稿素材");
    service.discardResultEditReferences(id, requestId);
  });
  handle(IPC.resultsReuse, async (event: Electron.IpcMainInvokeEvent, id: string, input: ResultReuseInput) => {
    const trusted = () => trustedResultFrame(event);
    if (!trusted()) throw new Error("此页面无权提交结果重新编辑");
    if (service.getResult(id).mediaKind !== "image") return service.submitResultReuse(id, input);
    if (pendingResultReuse.has(id)) throw new Error("这张图片正在确认重新编辑，请等待原操作完成");
    pendingResultReuse.add(id);
    try {
      const approvedInput = structuredClone(input), preview = service.previewImageResultReuse(id, approvedInput);
      const response = await dialog.showMessageBox(window, { type: "warning", title: "确认图片重新编辑（可能扣费）", message: "按以下方案创建新的图片生成任务？",
        detail: preview.detail, buttons: ["取消", "确认生成"], defaultId: 0, cancelId: 0, noLink: true });
      if (response.response !== 1) throw new Error("已取消图片重新编辑生成，未创建任务");
      if (!trusted()) throw new Error("确认窗口已失效，未创建图片任务");
      return service.submitResultReuse(id, approvedInput, preview.fingerprint);
    } finally { pendingResultReuse.delete(id); }
  });
  const ensureResultDownloadable = async (id: string) => {
    const result = service.getResult(id);
    if (result.jobId && !result.outputPath && !result.outputUrl) {
      const job = service.getJob(result.jobId);
      const captured = await platform.withAutomationViewport(() => adapter.downloadVisibleResult(job), "正在从心影下载视频");
      service.updateJob(job.id, { outputPath: captured });
    }
    return service.getResult(id);
  };
  const resultExtension = (result: PlatformResult): string => {
    for (const candidate of [result.outputPath, result.outputUrl, result.name]) {
      if (!candidate) continue;
      try {
        const pathname = /^https?:\/\//i.test(candidate) ? new URL(candidate).pathname : candidate;
        const extension = path.extname(pathname).toLowerCase();
        if ([".mp4", ".mov", ".webm", ".png", ".jpg", ".jpeg", ".webp"].includes(extension)) return extension;
      } catch {
        // Try the next available value.
      }
    }
    return result.mediaKind === "image" ? ".jpg" : ".mp4";
  };
  handle(IPC.resultsDownload, async (_event, id: string) => {
    const result = await ensureResultDownloadable(id);
    const extension = resultExtension(result);
    const projectName = service.getProject(result.projectId).name;
    const selected = await dialog.showSaveDialog(window, {
      title: `保存心影${result.mediaKind === "image" ? "图片" : "视频"}素材`,
      defaultPath: path.join(app.getPath("downloads"), projectDownloadName(projectName, extension, { createdAt: result.createdAt })),
      filters: [result.mediaKind === "image" ? { name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] } : { name: "视频", extensions: ["mp4", "mov", "webm"] }],
    });
    return selected.canceled || !selected.filePath ? result : service.exportResult(id, selected.filePath);
  });
  handle(IPC.resultsBatchDownload, async (_event, ids: string[]) => {
    const normalized = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (!normalized.length) throw new Error("请至少选择一个要下载的素材");
    const selected = await dialog.showOpenDialog(window, { title: `选择 ${normalized.length} 个素材的保存文件夹`, defaultPath: app.getPath("downloads"), properties: ["openDirectory", "createDirectory"] });
    if (selected.canceled || !selected.filePaths[0]) return normalized.map((id) => service.getResult(id));
    const destination = selected.filePaths[0];
    const downloaded = [];
    const projectSequences = new Map<string, number>();
    for (const id of normalized) {
      await ensureResultDownloadable(id);
      const result = service.getResult(id);
      const project = service.getProject(result.projectId);
      const sequence = (projectSequences.get(project.id) ?? 0) + 1;
      projectSequences.set(project.id, sequence);
      const filePath = availableDownloadPath(path.join(destination, projectDownloadName(project.name, resultExtension(result), { createdAt: result.createdAt, index: sequence })));
      downloaded.push(await service.exportResult(id, filePath));
    }
    return downloaded;
  });

  handle(IPC.sessionStatus, () => readSessionState(true));
  handle(IPC.sessionOpenLogin, () => {
    invalidateSessionState();
    return platform.openLogin();
  });
  handle(IPC.sessionOpenUrl, (_event, url: string) => {
    invalidateSessionState();
    return platform.openUrl(url);
  });
  handle(IPC.sessionShowPlatform, () => platform.openPlatform());
  handle(IPC.sessionReload, () => {
    invalidateSessionState();
    return platform.reload();
  });
  handle(IPC.platformVisible, (_event, visible: boolean) => {
    if (visible) platform.show();
    else {
      platform.cancelLogin();
      platform.hide();
    }
  });
  handle(IPC.platformVisibleState, () => platform.isVisible());
  handle(IPC.platformBounds, (_event, bounds: PlatformViewBounds) => platform.setBounds(bounds));
  handle(IPC.codexExtensionStatus, (event: Electron.IpcMainInvokeEvent) => {
    if (!trustedMainFrame(event)) throw new Error("此页面无权读取外部 Codex 扩展状态");
    return codexExtension.status();
  });
  handle(IPC.codexExtensionInstall, (event: Electron.IpcMainInvokeEvent, replaceExisting: unknown = false) => {
    if (!trustedMainFrame(event)) throw new Error("此页面无权修改外部 Codex 扩展");
    if (typeof replaceExisting !== "boolean") throw new Error("替换现有 Codex 扩展必须为布尔值");
    return codexExtension.install(replaceExisting);
  });
  handle(IPC.codexExtensionOpenFolder, async (event: Electron.IpcMainInvokeEvent) => {
    if (!trustedMainFrame(event)) throw new Error("此页面无权打开外部 Codex 扩展目录");
    const status = await codexExtension.status();
    if (!trustedMainFrame(event)) throw new Error("扩展窗口已失效，未打开目录");
    const target = status.installed || status.conflict ? status.skillPath : path.dirname(status.skillPath);
    await fs.promises.mkdir(target, { recursive: true });
    if (!trustedMainFrame(event)) throw new Error("扩展窗口已失效，未打开目录");
    const error = await shell.openPath(target);
    if (error) throw new Error(error);
    return target;
  });
  handle(IPC.typeSafeStatus, () => typeSafe.status());
  handle(IPC.typeSafeSave, (_event, apiKey: string) => typeSafe.save(apiKey));
  handle(IPC.typeSafeClear, () => typeSafe.clear());
  handle(IPC.typeSafeTest, () => typeSafe.test());
  if (officialMcp) {
    handle(IPC.officialMcpStatus, () => officialMcp.status());
    handle(IPC.officialMcpConnect, () => officialMcp.connect());
    handle(IPC.officialMcpDisconnect, () => officialMcp.disconnect());
    handle(IPC.officialMcpTest, (_event, projectId?: string) => officialMcp.test(projectId));
    handle(IPC.officialMcpCapabilities, async event => {
      if (!trustedMainFrame(event)) throw new Error("此页面无权读取官方能力目录");
      const result = await officialMcp.capabilities();
      if (!trustedMainFrame(event)) throw new Error("原设置页面已变化，未返回能力目录");
      return result;
    });
    handle(IPC.officialMcpInspectCapability, async (event, selectionId: string) => {
      if (!trustedMainFrame(event)) throw new Error("此页面无权检查官方接口声明");
      const result = await officialMcp.inspectCapability(selectionId);
      if (!trustedMainFrame(event)) throw new Error("原设置页面已变化，未返回接口声明");
      return result;
    });
    handle(IPC.officialMcpRestoreContext, createOfficialContextRecoveryHandler(window, officialMcp, activity));
    handle(IPC.officialMcpAdoptContext, createOfficialContextAdoptionHandler(window, officialMcp, activity));
    handle(IPC.officialMcpProjects, (_event, query?: string, page?: number) => officialMcp.projects(query, page));
    handle(IPC.officialMcpBoundConversation, (_event, projectId: string, localProjectId?: string) => officialMcp.boundConversation(projectId, localProjectId));
    handle(IPC.officialMcpConfigure, (_event, enabled: unknown) => {
      if (typeof enabled !== "boolean") throw new Error("官方通道开关必须为布尔值");
      return officialMcp.configure(enabled);
    });
    handle(IPC.officialMcpInstallRuntime, async () => {
      const { response } = await dialog.showMessageBox(window, { type: "question", buttons: ["取消", "安装"], defaultId: 0, cancelId: 0,
        message: "安装官方上传组件？", detail: "需要网络，无需另外安装 Node.js 或 npm。将从官方制品地址下载固定版本 Runtime Core 到心影Pro自己的数据目录，核对大小、SHA-256和临时授权上传能力；不覆盖共享 IdeasWork 组件，不修改 PATH，不读取 CLI 或 Codex 登录态。" });
      return response === 1 ? officialMcp.installRuntime() : officialMcp.status();
    });
    handle(IPC.officialMcpCreateConversation, async (_event, projectId: string) => {
      const project = service.getProject(projectId);
      const current = await officialMcp.status();
      const { response } = await dialog.showMessageBox(window, { type: "question", buttons: ["取消", "新建并绑定"], defaultId: 0, cancelId: 0,
        message: `在“${project.name}”新建官方 MCP 对话？`,
        detail: `当前官方工作区：${current.projectName || "尚未选择"}。将切换到所选项目并新建对话，替换本地项目的当前对话绑定；原对话和记录不会删除。其他项目不会改变。` });
      return response === 1 ? officialMcp.createConversation(projectId) : officialMcp.status();
    });
    handle(IPC.officialMcpCreateDirectoryConversation, async (_event, contextRef: string) => {
      const target = officialMcp.directorySelection(contextRef);
      const current = await officialMcp.status();
      const { response } = await dialog.showMessageBox(window, { type: "question", buttons: ["取消", "新建并绑定"], defaultId: 0, cancelId: 0,
        message: `在“${target.projectName}”新建官方 MCP 对话？`,
        detail: `从：${current.projectName || "尚未选择官方工作区"}。\n到：${[target.groupName, target.teamName, target.projectName].filter(Boolean).join(" / ")}。\n将切换到目标项目并新建对话；已在本地的项目保留提示词和素材，未添加的项目会添加到 Pro。原对话不删除。` });
      return response === 1 ? officialMcp.createDirectoryConversation(contextRef) : officialMcp.status();
    });
  }
  handle(IPC.automationDirectorRun, async (_event, input: DirectorRunRequest) => {
    if (!input?.confirm) throw new Error("自动授权与生成可能扣费，必须明确传入 confirm=true");
    const timeoutMs = input.timeoutMs ?? 45 * 60_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 4 * 60 * 60_000) {
      throw new Error("timeoutMs 必须在 1 毫秒到 4 小时之间");
    }
    const count = input.count;
    if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > 20)) {
      throw new Error("count 必须是 1 到 20 的整数");
    }
    const manifest = loadDirectorManifest(input.manifestPath);
    const explicitRequestId = input.requestId?.trim() || "";
    if (explicitRequestId.length > 200) throw new Error("requestId 不能超过 200 个字符");
    return runDirectorManifest(service, manifest, {
      count,
      requestId: explicitRequestId || undefined,
      timeoutMs,
      ensureAppReady: async () => ({ ready: true }),
      syncPortraits: syncPlatformPortraitsForProject,
      materialRoutingAdvisor: typeSafe.materialRoutingAdvisor(),
    });
  });
}
