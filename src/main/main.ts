import path from "node:path";
import { app, BrowserWindow, dialog, net, protocol, safeStorage, shell } from "electron";
import { pathToFileURL } from "node:url";
import { createAppPaths } from "../core/paths";
import { XinyingDatabase } from "../core/database";
import { XinyingService } from "../core/service";
import { loadSelectorPack } from "./selector-pack";
import { PlatformViewManager } from "./platform-view";
import { PlaywrightXinyingAdapter } from "./playwright-adapter";
import { recordWebSubmissionCheckpoint } from "./web-submission-recovery";
import { JobWorker } from "./job-worker";
import { TypeSafeService } from "./typesafe-service";
import { registerIpcHandlers } from "./ipc-handlers";
import { registerAppUpdater } from "./app-updater";
import { IPC } from "../shared/ipc";
import { reserveAutomationPort } from "../shared/automation-port";
import { CodexExtensionManager } from "./codex-extension";
import { guardClosedOutputPipe } from "./output-pipe";
import { localVideoResponse } from "./local-video-response";
import { OfficialOAuth } from "./official-mcp/oauth";
import { officialCredentialStore } from "./official-mcp/credential-store";
import { OfficialMcpService } from "./official-mcp/service";
import { AiDirectorService } from "./ai/service";
import { AiRuntime } from "./ai/runtime";
import { AiStore } from "./ai/store";
import { registerAiIpc } from "./ai/ipc";
import { AppQuitCoordinator } from "./app-quit";
import { AppActivityGate } from "./app-activity";
import { registerRendererQuitRequest, RendererQuitBarrier } from "./renderer-quit";
import { AppDrainError, drainAppResources } from "./app-drain";
import { ManagedBackupExitError, registerManagedBackupIpc } from "./managed-backup-ipc";
import { projectGenerationTarget } from "./ai/generation-target";
import { revealAppWindow } from "./app-window-visibility";

guardClosedOutputPipe(process.stdout);
guardClosedOutputPipe(process.stderr);

app.setName("xinying-director");

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();

const bootstrapPaths = createAppPaths();
const CDP_PORT = singleInstance
  ? reserveAutomationPort(bootstrapPaths.dataDir, process.env.XINYING_CDP_PORT, process.argv.includes("--updated"))
  : Number(process.env.XINYING_CDP_PORT ?? 9333);
app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
app.commandLine.appendSwitch("remote-debugging-port", String(CDP_PORT));

protocol.registerSchemesAsPrivileged([
  { scheme: "xinying-media", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let mainWindow: BrowserWindow | null = null;
let platformManager: PlatformViewManager | null = null;
let worker: JobWorker | null = null;
let database: XinyingDatabase | null = null;
let adapter: PlaywrightXinyingAdapter | null = null;
let officialOAuth: OfficialOAuth | null = null;
let drainOfficialRuntime: (() => Promise<void>) | null = null;
let aiDirector: AiDirectorService | null = null;
let coreService: XinyingService | null = null;
let removeAiIpc: (() => void) | null = null;
let removeQuitRequest: (() => void) | null = null;
const appActivity = new AppActivityGate();
const rendererQuit = new RendererQuitBarrier(() => mainWindow);

function createWindow(): void {
  const paths = createAppPaths();
  database = new XinyingDatabase(paths.databasePath);
  const service = new XinyingService(database, paths);
  coreService = service;
  aiDirector = new AiDirectorService(new AiStore(database, {
    available: () => {
      try { return safeStorage.isEncryptionAvailable() && (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text"); }
      catch { return false; }
    },
    encrypt: (text) => safeStorage.encryptString(text).toString("base64"),
    decrypt: (text) => safeStorage.decryptString(Buffer.from(text, "base64")),
  }), new AiRuntime(path.join(paths.dataDir, "ai-director")), undefined, service);
  const typeSafe = new TypeSafeService(database);
  officialOAuth = new OfficialOAuth(officialCredentialStore(database), (url) => shell.openExternal(url));
  const officialMcp = new OfficialMcpService(service, officialOAuth, undefined, undefined, job => aiDirector?.generationSubmissions?.assertJobAllowed(job));
  drainOfficialRuntime = () => officialMcp.drain();
  service.recoverInterruptedJobs();
  const selectors = loadSelectorPack();

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: "#090b10",
    title: "心影Pro",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  registerManagedBackupIpc(mainWindow, paths.dataDir, appActivity, quitCoordinator, undefined, () => rendererQuit.recoverySnapshot());
  removeQuitRequest = registerRendererQuitRequest(mainWindow, () => app.quit());

  platformManager = new PlatformViewManager(mainWindow, selectors, () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.sessionLoginCompleted);
  }, (state) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.platformAutomationChanged, state);
  });
  adapter = new PlaywrightXinyingAdapter(
    CDP_PORT,
    selectors,
    paths,
    (prefix, timeoutMs) => platformManager!.captureNextDownload(paths.outputsDir, prefix, timeoutMs),
    (prefix, reason) => platformManager!.cancelPendingDownload(prefix, reason),
    (jobId, platformTaskId, platformExecutionId) => recordWebSubmissionCheckpoint(service, jobId, platformTaskId, platformExecutionId),
    (portraitId, mediaKind) => {
      service.updatePlatformPortraitMediaKind(portraitId, mediaKind);
    },
    () => typeSafe.pageRecoveryAdvisor(),
    (jobId, stage, detail, current, total) => {
      if (service.getJob(jobId).status !== "submitting") return;
      service.updateJob(jobId, { automationStage: stage, progressLabel: detail });
      platformManager?.reportAutomationProgress(detail, current ?? null, total ?? null);
    },
    service,
  );
  worker = new JobWorker(
    service,
    adapter,
    (operation, label) => platformManager!.withAutomationViewport(operation, label),
    (operation) => platformManager!.withBackgroundAutomation(operation),
    typeSafe.recoveryAdvisor(),
    officialMcp,
    job => aiDirector?.generationSubmissions?.assertJobAllowed(job),
  );
  aiDirector.configureGenerationExecution(service, {
    ensureAppReady: async () => ({ ready: Boolean(worker && platformManager && adapter) }), timeoutMs: 10 * 60_000,
    syncPortraits: async projectId => {
      const project = service.getProject(projectId);
      const portraits = await platformManager!.withAutomationViewport(
        () => adapter!.syncPlatformPortraits(project.platformUrl, project.modelName, project.platformWorkspaceId), "正在同步当前空间虚拟人像");
      return service.syncPlatformPortraits(portraits, project.platformWorkspaceId, false);
    },
  });
  aiDirector.generationSubmissions!.configureReceipts({
    describe: (jobId, selectionId) => officialMcp.receiptSelection(jobId, selectionId),
    candidates: (jobId, cursor, guard) => officialMcp.submissionCandidates(jobId, cursor, guard),
    bind: (jobId, selectionId, guard) => officialMcp.bindSubmissionReceipt(jobId, selectionId, guard),
  });
  aiDirector.generationTargets!.configure({
    directory: { projects: (query, page) => officialMcp.projects(query, page), selection: contextRef => officialMcp.directorySelection(contextRef) },
    cachedConversations: project => {
      const bound = officialMcp.boundConversation(project.platformProjectId, project.id); return bound ? [bound] : [];
    },
    conversations: async project => {
      const official = officialMcp.boundConversation(project.platformProjectId, project.id);
      const items = await platformManager!.withAutomationViewport(
        () => adapter!.listPlatformConversations(service.getPlatformCatalog(), project.platformProjectId), "正在读取 AI 导演的心影会话");
      return official ? [official, ...items.filter(item => item.id !== official.id)] : items;
    },
    open: async (project, sessionId) => {
      const official = officialMcp.boundConversation(project.platformProjectId, project.id);
      if (sessionId && official?.id === sessionId) {
        const url = new URL(project.platformUrl); url.searchParams.set("sessionId", sessionId);
        return projectGenerationTarget({ ...project, platformUrl: url.toString() });
      }
      const status = await officialMcp.status();
      if (!sessionId && status.connected && status.enabled) {
        const platformUrl = await officialMcp.resolveNewConversation(project.id);
        return projectGenerationTarget({ ...project, platformUrl });
      }
      // No retry/fallback after an uncertain official creation. The branch
      // above either confirms its URL or throws; it never reaches this path.
      const binding = await platformManager!.withAutomationViewport(
        () => adapter!.openPlatformProject(service.getPlatformCatalog(), project.platformProjectId, sessionId), sessionId ? "正在选择心影会话" : "正在新建空白心影会话");
      return projectGenerationTarget({ ...project, platformUrl: binding.generationUrl, platformWorkspaceId: binding.workspace.id, platformProjectId: binding.project.id });
    },
  });
  const bundledSkillPath = app.isPackaged
    ? path.join(process.resourcesPath, "codex-skills", "xinying-pro-generate")
    : path.join(app.getAppPath(), "codex-skills", "xinying-pro-generate");
  const cliEntry = app.isPackaged
    ? path.join(process.resourcesPath, "app.asar", "dist-electron", "cli", "index.js")
    : path.join(app.getAppPath(), "dist-electron", "cli", "index.js");
  const mcpEntry = app.isPackaged
    ? path.join(process.resourcesPath, "app.asar", "dist-electron", "mcp", "server.mjs")
    : path.join(app.getAppPath(), "dist-electron", "mcp", "server.mjs");
  const codexExtension = new CodexExtensionManager({
    appVersion: app.getVersion(),
    appExecutable: process.execPath,
    cliEntry,
    mcpEntry,
    bundledSkillPath,
  });
  // The external Codex integration is optional and changes only after an
  // explicit action on its settings page. The built-in engine is independent.
  registerIpcHandlers(mainWindow, service, platformManager, adapter, codexExtension, worker, typeSafe, officialMcp, appActivity);
  removeAiIpc = registerAiIpc(mainWindow, aiDirector, appActivity);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const protocol = new URL(url).protocol;
      if (protocol === "https:" || protocol === "http:") {
        void import("electron").then(({ shell }) => shell.openExternal(url));
      }
    } catch {
      // Invalid and non-web schemes are denied below.
    }
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl && url.startsWith(devUrl)) return;
    if (!devUrl && url.startsWith("file:")) return;
    event.preventDefault();
  });

  const devServer = process.env.VITE_DEV_SERVER_URL;
  if (devServer) void mainWindow.loadURL(devServer);
  else void mainWindow.loadFile(path.join(__dirname, "../../dist/index.html"));

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
    if (!appActivity.frozen) worker?.start();
  });
  // Preserve the renderer until its final draft writes are acknowledged. On
  // normal window close Electron would otherwise destroy it before before-quit.
  mainWindow.on("close", event => {
    if (quitCoordinator.canClose) return;
    event.preventDefault(); app.quit();
  });
  mainWindow.on("closed", () => {
    removeQuitRequest?.(); removeQuitRequest = null;
    platformManager?.destroy();
    platformManager = null;
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  protocol.handle("xinying-media", async (request) => {
    const url = new URL(request.url);
    const filePath = url.searchParams.get("path");
    if (!filePath) return new Response("Missing path", { status: 400 });
    const permitted = database?.db.prepare(`
      SELECT file_path FROM reference_assets WHERE file_path = ?
      UNION ALL SELECT file_path FROM shared_media_assets WHERE file_path = ?
      UNION ALL SELECT file_path FROM portrait_assets WHERE file_path = ?
      UNION ALL SELECT output_path AS file_path FROM jobs WHERE output_path = ?
      UNION ALL SELECT output_path AS file_path FROM platform_results WHERE output_path = ?
      UNION ALL SELECT json_extract(value, '$.filePath') AS file_path
        FROM jobs, json_each(jobs.references_json)
        WHERE json_extract(value, '$.filePath') = ?
      UNION ALL SELECT json_extract(data_json, '$.filePath') AS file_path
        FROM result_reuse_imports WHERE json_extract(data_json, '$.filePath') = ?
      LIMIT 1
    `).get(filePath, filePath, filePath, filePath, filePath, filePath, filePath);
    if (!permitted) return new Response("Media path is not registered in the local project database", { status: 403 });
    const mediaTypes: Record<string, string> = { ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mp3": "audio/mpeg", ".wav": "audio/wav" };
    const type = mediaTypes[path.extname(filePath).toLowerCase()];
    if (type) {
      try { return await localVideoResponse(filePath, type, request); }
      catch { return new Response("Media unavailable", { status: 404 }); }
    }
    return net.fetch(pathToFileURL(filePath).toString());
  });
  registerAppUpdater(() => mainWindow, install => quitCoordinator.installUpdate(install));
  createWindow();
  app.on("activate", () => {
    if (revealAppWindow(mainWindow)) return;
    if (!quitCoordinator.waiting && !appActivity.frozen && BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((error: unknown) => {
  const message = error instanceof Error ? `${error.message}\n\n${error.stack ?? ""}` : String(error);
  dialog.showErrorBox("心影Pro启动失败", message);
  app.quit();
});

app.on("second-instance", () => {
  revealAppWindow(mainWindow);
});

const quitCoordinator = new AppQuitCoordinator({
  flush: async captureRecovery => { if (!appActivity.frozen) await rendererQuit.flush(captureRecovery); },
  prepare: () => {
    appActivity.freeze();
    officialOAuth?.cancel();
    worker?.stop();
  },
  drain: () => drainAppResources([
    [{ owner: "ai-engine", run: () => aiDirector?.shutdown() }, { owner: "browser", run: () => adapter?.close() },
      { owner: "task-queue", run: () => worker?.drain() }, { owner: "result-edits", run: () => coreService?.shutdownResultEdits() },
      { owner: "local-ipc", run: () => appActivity.drain() }],
    [{ owner: "official-upload", run: () => drainOfficialRuntime?.() }],
    [{ owner: "idle-check", run: () => appActivity.assertIdle() }],
  ]),
  finalize: () => { removeQuitRequest?.(); removeQuitRequest = null; removeAiIpc?.(); removeAiIpc = null; database?.close(); database = null; },
  quit: () => app.quit(),
  failed: error => {
    // Before prepare, restore interaction so the user can fix/save a draft.
    // Once resources began shutting down, keep new work paused. Never restart
    // paid queues as a side effect of an uncertain shutdown failure.
    if (!appActivity.frozen) rendererQuit.cancel();
    // Backup errors are reported by the non-inert progress surface, including
    // pre-freeze failures. Restore input above, but don't cover return/exit.
    if (error instanceof ManagedBackupExitError && mainWindow && !mainWindow.isDestroyed()) return;
    dialog.showErrorBox("暂未退出心影Pro", quitCoordinator.canClose
      ? "草稿与后台已安全收尾，但退出或安装交接未完成。请关闭并重新打开心影Pro后重试更新；不会重新打开数据库或重提生成。"
      : appActivity.frozen
        ? `后台资源尚未确认释放，新操作已暂停，程序未强退，数据仍保留。${error instanceof AppDrainError ? `${error.message}。` : ""}请稍候再次退出；不会自动恢复队列或重提生成。`
        : "尚未确认草稿保存完成，窗口和当前输入已保留。请先保存或另存未保存内容，再尝试退出。");
  },
});
app.on("before-quit", event => quitCoordinator.beforeQuit(event));

app.on("window-all-closed", () => app.quit());
