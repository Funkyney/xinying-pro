import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { IPC } from "../shared/ipc";
import type { DirectorRunRequest, Job, PlatformPortraitDeleteProgress, PlatformProjectCreateInput, PlatformResult, PlatformResultSource, PlatformViewBounds, PortraitMetadataInput, ProjectInput, ReferenceRole, ResultReuseInput, SessionState } from "../shared/contracts";
import { AppError } from "../core/errors";
import { resultDownloadName, resultMediaExtension } from "../shared/download-naming";
import type { XinyingService } from "../core/service";
import type { PlatformViewManager } from "./platform-view";
import type { CodexExtensionManager } from "./codex-extension";
import type { DshExtensionManager } from "./dsh-extension";
import type { JobWorker } from "./job-worker";
import type { TypeSafeService } from "./typesafe-service";
import type { OfficialMcpService } from "./official-mcp/service";
import { createOfficialContextRecoveryHandler } from "./official-mcp/recovery-ipc";
import { createOfficialContextAdoptionHandler } from "./official-mcp/adoption-ipc";
import { createOfficialRuntimeInstallHandler } from "./official-mcp/runtime-install-ipc";
import { createOfficialConversationHandlers } from "./official-mcp/conversation-create-ipc";
import { loadDirectorManifest } from "../core/director-manifest";
import { runDirectorManifest } from "../cli/director-run";
import { requireGenerationRequestId } from "../core/generation-batch-requests";
import { isTrustedAiFrame } from "./ai/permissions";
import type { ManualGenerationRequest, ProjectUpdateGuard } from "../shared/contracts";
import type { AppActivityGate } from "./app-activity";
import { PORTRAIT_FILE_EXTENSIONS, REFERENCE_FILE_EXTENSIONS, REFERENCE_IMAGE_EXTENSIONS } from "../shared/reference-formats";
import { WebsiteHistoryService } from "./website-history-service";
import { AccountGenerationMonitor } from "./account-task-progress";
import { resultEditLocks } from "./result-edit-locks";

const videoShortcutBridges = new WeakSet<Electron.WebContents>();

export function registerIpcHandlers(
  window: BrowserWindow,
  service: XinyingService,
  platform: PlatformViewManager,
  codexExtension: CodexExtensionManager,
  worker: JobWorker,
  typeSafe: TypeSafeService,
  officialMcp?: OfficialMcpService,
  activity?: AppActivityGate,
  selectTarget: <T>(action: () => Promise<T>) => Promise<T> = action => action(),
  dshExtension?: DshExtensionManager,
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
  const websiteHistory = new WebsiteHistoryService(service, query => platform.readWebsiteHistory(query), officialMcp);
  const requireHistoryFrame = (event: Electron.IpcMainInvokeEvent) => {
    if (!trustedMainFrame(event)) throw new AppError("WEBSITE_HISTORY_FORBIDDEN", "此页面无权读取或复用官网历史");
  };
  handle(IPC.websiteHistoryStatus, (event: Electron.IpcMainInvokeEvent) => {
    requireHistoryFrame(event); return websiteHistory.status();
  });
  handle(IPC.websiteHistoryConversations, (event: Electron.IpcMainInvokeEvent, projectId: string, force?: boolean) => {
    requireHistoryFrame(event); return websiteHistory.conversations(projectId, force);
  });
  handle(IPC.websiteHistoryPage, (event: Electron.IpcMainInvokeEvent, projectId: string, sessionId: string, beforeEventId?: string) => {
    requireHistoryFrame(event); return websiteHistory.page(projectId, sessionId, beforeEventId);
  });
  handle(IPC.websiteHistoryReuse, (event: Electron.IpcMainInvokeEvent, projectId: string, sessionId: string, eventId: string, requireOriginalSession?: true) => {
    requireHistoryFrame(event); return websiteHistory.reuse(projectId, sessionId, eventId, requireOriginalSession);
  });
  handle(IPC.websiteHistoryCopy, (event: Electron.IpcMainInvokeEvent, projectId: string, sessionId: string, eventId: string, localProjectId?: string, acceptDefaults?: true) => {
    requireHistoryFrame(event); return websiteHistory.copy(projectId, sessionId, eventId, localProjectId, acceptDefaults);
  });
  const generationProgress = new AccountGenerationMonitor(
    request => platform.readAccountTaskPage(request),
    snapshot => {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.send(IPC.generationProgressChanged, snapshot);
      }
    },
  );
  handle(IPC.generationProgressStart, () => generationProgress.start());
  handle(IPC.generationProgressStop, () => { generationProgress.stop(); });
  if (typeof window.once === "function") window.once("closed", () => generationProgress.stop());

  const readSessionState = (): SessionState => officialMcp ? officialMcp.clientSessionState()
    : { source: "official-mcp", status: "unknown", url: "", reason: "官方 MCP 服务不可用；未查询网页登录态", checkedAt: new Date().toISOString() };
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
  // Official task identity must never fall through to website download UI,
  // even if its original URL has not arrived yet or an old client lost it.
  const isOfficialDownload = (job: Job) => job.parameters.executionEngine === "official-mcp"
    || Boolean(job.parameters.officialReceipt || job.parameters.officialAttempt)
    || /^(?:official:|official-pending:)/.test(job.platformTaskId ?? "");
  const requireOfficialOriginal = (job: Job) => {
    if (!job.outputPath && !job.outputUrl) throw new AppError(isOfficialDownload(job) ? "OFFICIAL_OUTPUT_UNAVAILABLE" : "OFFICIAL_LEGACY_OUTPUT_UNVERIFIED",
      "尚未保存可核实的原文件地址，请先通过官方结果库同步产物；未打开网页、使用预览或重新生成");
  };
  const syncPlatformPortraitsForProject = async (projectId: string) => {
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "同步人像库需要官方 MCP 连接，未改走网页");
    return officialMcp.syncPortraits(projectId);
  };

  handle(IPC.dashboard, async (_event, options?: { includeLibraries?: boolean }) => {
    const includeLibraries = options?.includeLibraries !== false;
    return {
      generationProjectId: service.currentGenerationProject()?.id ?? "",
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
  handle(IPC.inspectWebComposer, (event: Electron.IpcMainInvokeEvent) => {
    if (!trustedMainFrame(event)) throw new Error("此页面无权检查本地生成编辑器");
    // Old callers get an explicit retirement error, never a website probe.
    throw new AppError("OFFICIAL_MCP_ONLY", "本版本只通过官方 MCP 生成，不再检查或操作官网编辑器。请在设置中检查官方连接；未打开网页、上传或生成。");
  });
  handle(IPC.generationCapabilities, async (_event, mode) => {
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "读取模型选项需要官方 MCP 连接，未改走网页");
    return officialMcp.generationCapabilities(mode);
  });
  handle(IPC.generationModelsStatus, (event: Electron.IpcMainInvokeEvent, ...extra: unknown[]) => {
    if (!trustedMainFrame(event)) throw new AppError("GENERATION_MODELS_FORBIDDEN", "此页面无权读取本机生成模型目录");
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "官方 MCP 服务不可用；原模型和草稿保留");
    if (extra.length) throw new AppError("GENERATION_MODELS_INVALID", "模型目录状态不接受额外参数");
    return officialMcp.generationModelStatus();
  });
  handle(IPC.generationModelsRefresh, (event: Electron.IpcMainInvokeEvent, input?: { automatic?: boolean }, ...extra: unknown[]) => {
    if (!trustedMainFrame(event)) throw new AppError("GENERATION_MODELS_FORBIDDEN", "此页面无权更新本机生成模型目录");
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "官方 MCP 服务不可用；原模型和草稿保留");
    if (extra.length || input !== undefined && (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => key !== "automatic") || input.automatic !== undefined && typeof input.automatic !== "boolean")) throw new AppError("GENERATION_MODELS_INVALID", "模型目录检查参数无效");
    return officialMcp.refreshGenerationModels(input);
  });
  handle(IPC.generationModelsConfigure, (event: Electron.IpcMainInvokeEvent, input: { autoCheck: boolean }, ...extra: unknown[]) => {
    if (!trustedMainFrame(event)) throw new AppError("GENERATION_MODELS_FORBIDDEN", "此页面无权修改生成模型检查设置");
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "官方 MCP 服务不可用；原模型和草稿保留");
    if (extra.length || !input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).join() !== "autoCheck" || typeof input.autoCheck !== "boolean") throw new AppError("GENERATION_MODELS_INVALID", "模型自动检查设置无效");
    return officialMcp.configureGenerationModels(input);
  });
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
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "同步空间与项目需要官方 MCP 连接，未改走网页");
    return officialMcp.syncProjectCatalog();
  });
  handle(IPC.platformProjectsConversations, async (_event, projectId: string) => {
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "读取已核实会话需要官方 MCP 连接，未改走网页");
    return officialMcp.knownConversations(projectId);
  });
  handle(IPC.platformProjectsOpen, async (_event, projectId: string, conversationId?: string, localProjectId?: string) => {
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "选择或新建会话需要官方 MCP 连接，未改走网页");
    return selectTarget(async () => service.selectGenerationProject((await officialMcp.openPlatformConversation(projectId, conversationId, localProjectId)).id));
  });
  handle(IPC.platformProjectsSelect, async (_event, projectId: string, localProjectId?: string) => {
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "选择项目需要官方 MCP 连接，未改走网页");
    return selectTarget(() => officialMcp.selectPlatformProject(projectId, localProjectId));
  });
  handle(IPC.platformProjectsHistory, async (_event, projectId: string, sessionId: string, beforeEventId?: string) => {
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "读取生成记录需要官方 MCP 连接，未改走网页");
    return officialMcp.conversationHistory(projectId, sessionId, beforeEventId);
  });
  handle(IPC.platformProjectsLocalHistory, (event: Electron.IpcMainInvokeEvent, projectId: string, sessionId: string) => {
    if (!trustedMainFrame(event)) throw new AppError("OFFICIAL_HISTORY_FORBIDDEN", "此页面无权读取本地生成记录");
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "本地生成记录服务不可用");
    return officialMcp.localConversationHistory(projectId, sessionId);
  });
  handle(IPC.platformProjectsCreate, async (_event, input: PlatformProjectCreateInput) => {
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "创建项目需要官方 MCP 连接，未改走网页");
    return selectTarget(async () => service.selectGenerationProject((await officialMcp.createPlatformProject(input)).id));
  });

  handle(IPC.referencesList, (_event, projectId: string) => service.listReferences(projectId));
  handle(IPC.referencesPickAdd, async (_event, projectId: string, single = false) => {
    const result = await dialog.showOpenDialog(window, {
      title: "选择参考图片、视频或音频",
      properties: single ? ["openFile"] : ["openFile", "multiSelections"],
      filters: [{ name: "心影参考素材", extensions: [...REFERENCE_FILE_EXTENSIONS] }],
    });
    return result.canceled ? service.listReferences(projectId) : service.prepareMedia(result.filePaths, 4, () => service.addReferences(projectId, result.filePaths));
  });
  handle(IPC.referencesPickHistory, async (_event, projectId: string, single = false) => {
    const result = await dialog.showOpenDialog(window, {
      title: single ? "替换历史参考素材" : "添加历史参考素材",
      properties: single ? ["openFile"] : ["openFile", "multiSelections"],
      filters: [{ name: "心影参考素材", extensions: [...REFERENCE_FILE_EXTENSIONS] }],
    });
    return result.canceled ? null : service.prepareMedia(result.filePaths, 4, () => service.selectHistoryReferences(projectId, result.filePaths));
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
    return confirmation.response === 0 ? service.prepareMedia([...orderedPaths, ...current.map(item => item.filePath)], 4, () => service.batchReplaceReferences(projectId, orderedPaths)) : current;
  });
  handle(IPC.referencesReorder, (_event, projectId: string, orderedIds: string[]) => service.reorderReferences(projectId, orderedIds));
  handle(IPC.referencesRole, (_event, id: string, role: ReferenceRole) => service.updateReferenceRole(id, role));
  handle(IPC.referencesReplace, async (_event, id: string) => {
    const result = await dialog.showOpenDialog(window, {
      title: "替换参考素材",
      properties: ["openFile"],
      filters: [{ name: "心影参考素材", extensions: [...REFERENCE_FILE_EXTENSIONS] }],
    });
    return result.canceled ? service.database.mapReference(service.database.rows.reference(id)!) : service.prepareMedia(result.filePaths, 4, () => service.replaceReference(id, result.filePaths[0]));
  });
  handle(IPC.referencesRemove, (_event, id: string) => service.removeReference(id));

  handle(IPC.sharedMediaList, () => service.listSharedMedia());
  handle(IPC.sharedMediaPickAdd, async () => {
    const result = await dialog.showOpenDialog(window, {
      title: "上传到共享素材库",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "图片、视频或音频", extensions: [...REFERENCE_FILE_EXTENSIONS] }],
    });
    return result.canceled ? service.listSharedMedia() : service.prepareMedia(result.filePaths, 1, () => service.addSharedMedia(result.filePaths));
  });
  handle(IPC.sharedMediaAddToProject, (_event, projectId: string, id: string) => {
    const source = service.listSharedMedia().find(item => item.id === id);
    if (!source) throw new AppError("SHARED_MEDIA_NOT_FOUND", "共享素材已不存在");
    return service.prepareMedia([source.filePath], 3, () => service.addSharedMediaToProject(projectId, id));
  });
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
  handle(IPC.portraitsPublicPage, async (_event, projectId: string, input?: import("../shared/contracts").PublicPortraitPageInput) => {
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "浏览公共人像需要官方 MCP 连接，未改走网页");
    return officialMcp.publicPortraitPage(projectId, input);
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
      if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "删除人像需要官方 MCP 连接，未改走网页");
      result = await officialMcp.deletePortraits(projectId, requestedIds, notifyProgress);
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
  const assertManualSender = (event: Electron.IpcMainInvokeEvent) => {
    if (!trustedMainFrame(event)) throw new AppError("MANUAL_SUBMISSION_FORBIDDEN", "无权访问手动提交批次");
  };
  handle(IPC.jobsPreview, (event, projectId: string) => { assertManualSender(event); return service.previewManualSubmission(projectId); });
  handle(IPC.jobsSubmit, (event, projectId: string, count: number, request: ManualGenerationRequest) => {
    assertManualSender(event);
    const prior = service.manualSubmissionState(projectId, count, request);
    if (prior.state === "queued") return count === 1 ? prior.batch.jobs[0] : prior.batch;
    if (prior.state === "abandoned") throw new AppError("MANUAL_SUBMISSION_ABANDONED", "此次未入队请求已取消，未创建任务；请重新预览后确认新批次");
    return service.prepareMedia(service.listReferences(projectId).map(item => item.filePath), count, () => {
      assertManualSender(event); return service.submitManualGeneration(projectId, count, request);
    }).then(batch => count === 1 ? batch.jobs[0] : batch);
  });
  handle(IPC.jobsSubmission, (event, projectId: string, count: number, request: ManualGenerationRequest) => {
    assertManualSender(event); return service.manualSubmissionState(projectId, count, request);
  });
  handle(IPC.jobsAbandonSubmission, (event, projectId: string, count: number, request: ManualGenerationRequest) => {
    assertManualSender(event); return service.abandonManualSubmission(projectId, count, request);
  });
  handle(IPC.jobsStatus, (_event, id: string) => service.getJob(id));
  handle(IPC.jobsEvents, (_event, id: string) => service.listJobEvents(id));
  const jobDiagnostics = (event: Electron.IpcMainInvokeEvent, id: string) => {
    if (!trustedMainFrame(event)) throw new AppError("JOB_DIAGNOSTICS_FORBIDDEN", "此页面无权读取任务诊断");
    if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw new AppError("JOB_DIAGNOSTICS_INVALID", "本地任务编号无效");
    return service.jobDiagnostics(id);
  };
  handle(IPC.jobsDiagnostics, jobDiagnostics);
  handle(IPC.jobsExportDiagnostics, async (event: Electron.IpcMainInvokeEvent, id: string) => {
    const report = jobDiagnostics(event, id);
    const result = await dialog.showSaveDialog(window, { title: "导出脱敏任务诊断", defaultPath: path.join(app.getPath("downloads"),
      `Xinying-Pro-diagnostic-${id.slice(0, 8)}-${Date.now()}.json`), filters: [{ name: "脱敏诊断 JSON", extensions: ["json"] }] });
    if (result.canceled || !result.filePath) return { saved: false };
    // Native dialog selection is not a durable IPC grant after navigation.
    if (!trustedMainFrame(event)) throw new AppError("JOB_DIAGNOSTICS_FORBIDDEN", "页面已变化，未写入诊断文件");
    let descriptor: number | undefined;
    try {
      descriptor = fs.openSync(result.filePath, "wx", 0o600);
      fs.writeFileSync(descriptor, JSON.stringify(report, null, 2), "utf8");
    } catch (error) {
      throw new AppError("JOB_DIAGNOSTICS_SAVE_FAILED", (error as NodeJS.ErrnoException)?.code === "EEXIST"
        ? "目标文件已存在，请选择新的诊断文件名；未覆盖原文件" : "脱敏诊断未能写入，请选择可写的新位置；未读取或写入原始日志");
    } finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
    return { saved: true };
  });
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
    requireOfficialOriginal(job);
    const projectName = job.projectId ? service.getProject(job.projectId).name : "心影生成";
    const namingInput = {
      prompt: job.promptSnapshot || "",
      name: projectName,
      mediaKind: job.parameters?.mode === "image-generation" ? "image" as const : "video" as const,
      outputPath: job.outputPath ?? null,
      outputUrl: job.outputUrl ?? null,
      createdAt: job.completedAt ?? job.createdAt,
      parameters: job.parameters ?? {},
    };
    const extension = resultMediaExtension(namingInput);
    const result = await dialog.showSaveDialog(window, {
      title: "保存生成结果",
      defaultPath: availableDownloadPath(path.join(app.getPath("downloads"), resultDownloadName(namingInput, extension))),
      filters: [namingInput.mediaKind === "image" ? { name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] } : { name: "视频", extensions: ["mp4", "mov", "webm"] }],
    });
    if (result.canceled || !result.filePath) return { downloadStatus: "canceled" };
    return service.downloadJob(id, result.filePath);
  });

  handle(IPC.resultsList, (_event, projectId?: string) => service.listResults(projectId));
  handle(IPC.resultsLibrary, (_event, projectId: string) => service.listResultLibrary(projectId));
  handle(IPC.resultsProjectLibrary, (_event, catalogProjectId: string) => service.listOfficialProjectResults(catalogProjectId));
  const pendingDraftUpgrades = new Set<string>();
  handle(IPC.resultsUpgradeDraft, async (event: Electron.IpcMainInvokeEvent, input: import("../shared/draft-upgrade").DraftUpgradeInput) => {
    if (!trustedMainFrame(event)) throw new Error("此页面无权提交样片升级");
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "样片升级需要官方 MCP，未改走网页");
    const key = JSON.stringify(input);
    if (pendingDraftUpgrades.has(key)) throw new Error("原样片升级正在提交，请等待原操作");
    pendingDraftUpgrades.add(key);
    try {
      const preview = await officialMcp.prepareDraftUpgrade(input);
      if (!trustedMainFrame(event)) throw new Error("样片升级窗口已失效，未创建任务");
      if (preview.existingJob) return preview.existingJob;
      if (!trustedMainFrame(event)) throw new Error("样片升级窗口已失效，未创建任务");
      return officialMcp.enqueueDraftUpgrade(preview.selectionId!);
    } finally { pendingDraftUpgrades.delete(key); }
  });
  handle(IPC.resultsSync, async (_event, projectId: string, source: PlatformResultSource = "personal") => {
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "结果库同步需要官方 MCP 连接，未改走网页");
    return officialMcp.syncResults(projectId, source);
  });
  handle(IPC.resultsMark, (_event, ids: string[], marked: boolean) => service.markResults(ids, marked));
  handle(IPC.resultsPrepareHistoryEdit, async (event: Electron.IpcMainInvokeEvent, id: string) => {
    if (!trustedMainFrame(event)) throw new AppError("RESULT_HISTORY_FORBIDDEN", "此页面无权读取原生成信息");
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "请先连接官方 MCP，再读取原生成信息");
    const value = await officialMcp.prepareResultHistoryEdit(id);
    if (!trustedMainFrame(event)) throw new AppError("RESULT_HISTORY_FORBIDDEN", "编辑窗口已失效，未创建草稿");
    return value;
  });
  handle(IPC.resultsCopyHistoryEdit, (event: Electron.IpcMainInvokeEvent, selectionId: string, acceptDefaults?: true) => {
    if (!trustedMainFrame(event)) throw new AppError("RESULT_HISTORY_FORBIDDEN", "此页面无权重新编辑结果");
    if (!officialMcp) throw new AppError("OFFICIAL_MCP_REQUIRED", "请先连接官方 MCP，再重新编辑");
    return officialMcp.copyResultHistoryEdit(selectionId, acceptDefaults);
  });
  handle(IPC.resultsSetClipMarker, (_event, id: string, timeMs: number, enabled: boolean) => service.setClipMarker(id, timeMs, enabled));
  const pendingResultReuse = resultEditLocks(service);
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
      const mixed = service.getResult(id).mediaKind === "video";
      const selected = await dialog.showOpenDialog(window, { title: replace ? "替换参考素材（保留当前位置）" : "添加重新编辑参考素材",
        properties: replace ? ["openFile"] : ["openFile", "multiSelections"], filters: [{ name: mixed ? "参考素材" : "参考图片", extensions: [...(mixed ? REFERENCE_FILE_EXTENSIONS : REFERENCE_IMAGE_EXTENSIONS)] }] });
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
    const image = service.getResult(id).mediaKind === "image";
    if (pendingResultReuse.has(id)) throw new Error("此结果正在提交重新编辑，请等待原操作完成");
    pendingResultReuse.add(id);
    try {
      const approvedInput = structuredClone(input), preview = image ? service.previewImageResultReuse(id, approvedInput) : service.previewResultReuse(id, approvedInput);
      if (!trusted()) throw new Error("原提交窗口已失效，未创建任务");
      return await service.submitResultReuseAsync(id, approvedInput, preview.fingerprint, trusted);
    } finally { pendingResultReuse.delete(id); }
  });
  const ensureResultDownloadable = async (id: string) => {
    const result = service.getResult(id);
    if (result.jobId && !result.outputPath && !result.outputUrl) {
      const job = service.getJob(result.jobId);
      requireOfficialOriginal(job);
      return result; // Core resolves the exact saved job artifact; never a website preview.
    }
    if (!result.outputPath && !result.outputUrl) throw new AppError("OFFICIAL_OUTPUT_UNAVAILABLE", "结果尚无可下载的原文件，请先同步官方结果库；未打开网页或使用预览");
    return service.getResult(id);
  };
  const resultExtension = (result: PlatformResult): string => {
    for (const candidate of [result.outputPath, result.outputUrl, result.name]) {
      if (!candidate) continue;
      try {
        const pathname = /^https?:\/\//i.test(candidate) ? new URL(candidate).pathname : candidate;
        const extension = path.extname(pathname).toLowerCase();
        if ([".mp4", ".mov", ".webm", ".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(extension)) return extension;
      } catch {
        // Try the next available value.
      }
    }
    return result.mediaKind === "image" ? ".jpg" : ".mp4";
  };
  handle(IPC.resultsDownload, async (_event, id: string) => {
    const result = await ensureResultDownloadable(id);
    const extension = resultExtension(result);
    const selected = await dialog.showSaveDialog(window, {
      title: `保存心影${result.mediaKind === "image" ? "图片" : "视频"}素材`,
      defaultPath: availableDownloadPath(path.join(app.getPath("downloads"), resultDownloadName(result, extension))),
      filters: [result.mediaKind === "image" ? { name: "图片", extensions: ["png", "jpg", "jpeg", "webp"] } : { name: "视频", extensions: ["mp4", "mov", "webm"] }],
    });
    return selected.canceled || !selected.filePath ? { downloadStatus: "canceled" } : service.exportResult(id, selected.filePath);
  });
  handle(IPC.resultsBatchDownload, async (_event, ids: string[]) => {
    const normalized = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (!normalized.length) throw new Error("请至少选择一个要下载的素材");
    const remembered = service.batchDownloadDirectory();
    let defaultDirectory = app.getPath("downloads");
    try { if (remembered && fs.statSync(remembered).isDirectory()) defaultDirectory = remembered; } catch { /* The chosen folder may have moved; start from Downloads. */ }
    const selected = await dialog.showOpenDialog(window, { title: `选择 ${normalized.length} 个素材的保存文件夹`, defaultPath: defaultDirectory, properties: ["openDirectory", "createDirectory"] });
    if (selected.canceled || !selected.filePaths[0]) return { downloadStatus: "canceled" };
    const destination = selected.filePaths[0];
    try { service.rememberBatchDownloadDirectory(destination); } catch { /* A preference write must not block the export. */ }
    const downloaded = [];
    const downloadedAt = new Date().toISOString();
    for (const id of normalized) {
      try {
        const result = await ensureResultDownloadable(id);
        const filePath = availableDownloadPath(path.join(destination, resultDownloadName(result, resultExtension(result), downloadedAt)));
        downloaded.push(await service.exportResult(id, filePath));
      } catch (cause) {
        if (!downloaded.length) throw cause;
        return { downloadStatus: "partial", savedCount: downloaded.length, totalCount: normalized.length };
      }
    }
    return downloaded;
  });

  handle(IPC.sessionStatus, () => readSessionState());
  handle(IPC.sessionOpenLogin, () => {
    return platform.openLogin();
  });
  handle(IPC.sessionOpenUrl, (_event, url: string) => {
    return platform.openUrl(url);
  });
  handle(IPC.sessionShowPlatform, () => platform.openPlatform());
  handle(IPC.sessionReload, () => {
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
  if (dshExtension) {
    handle(IPC.dshExtensionStatus, (event: Electron.IpcMainInvokeEvent) => {
      if (!trustedMainFrame(event)) throw new Error("此页面无权读取外部扩展状态");
      return dshExtension.status();
    });
    handle(IPC.dshExtensionInstall, (event: Electron.IpcMainInvokeEvent) => {
      if (!trustedMainFrame(event)) throw new Error("此页面无权修改外部扩展");
      return dshExtension.install();
    });
    handle(IPC.dshExtensionMobileInstall, (event: Electron.IpcMainInvokeEvent) => {
      if (!trustedMainFrame(event)) throw new Error("此页面无权安装手机扩展");
      return dshExtension.installMobile();
    });
  }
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
    if (status.state === "disabled") throw new Error(status.message);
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
    handle(IPC.officialMcpToolCatalog, async event => {
      if (!trustedMainFrame(event)) throw new Error("此页面无权读取官方 MCP 工具目录");
      const result = await officialMcp.toolCatalog();
      if (!trustedMainFrame(event)) throw new Error("原设置页面已变化，未返回 MCP 工具目录");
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
    handle(IPC.officialMcpInstallRuntime, createOfficialRuntimeInstallHandler(window, officialMcp, activity));
    const conversationHandlers = createOfficialConversationHandlers(window, officialMcp, activity);
    handle(IPC.officialMcpCreateConversation, conversationHandlers.local);
    handle(IPC.officialMcpCreateDirectoryConversation, conversationHandlers.directory);
  }
  handle(IPC.automationDirectorRun, async (event, input: DirectorRunRequest) => {
    const requireOwner = () => { if (!trustedMainFrame(event)) throw new AppError("DIRECTOR_RUN_FORBIDDEN", "此页面无权执行本地导演生成"); };
    requireOwner();
    if (input?.confirm !== true) throw new Error("自动授权与生成可能扣费，必须明确传入 confirm=true");
    const explicitRequestId = requireGenerationRequestId(input.requestId);
    const timeoutMs = input.timeoutMs ?? 45 * 60_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 4 * 60 * 60_000) {
      throw new Error("timeoutMs 必须在 1 毫秒到 4 小时之间");
    }
    const count = input.count;
    if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > 20)) {
      throw new Error("count 必须是 1 到 20 的整数");
    }
    const manifest = loadDirectorManifest(input.manifestPath);
    return runDirectorManifest(service, manifest, {
      count,
      requestId: explicitRequestId,
      timeoutMs,
      beforeMutation: requireOwner,
      ensureAppReady: async () => ({ ready: true }),
      syncPortraits: syncPlatformPortraitsForProject,
      materialRoutingAdvisor: typeSafe.materialRoutingAdvisor(),
    });
  });
}
