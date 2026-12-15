import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, net, protocol, safeStorage, shell } from "electron";
import { pathToFileURL } from "node:url";
import { createAppPaths } from "../core/paths";
import { XinyingDatabase } from "../core/database";
import { XinyingService } from "../core/service";
import { loadSelectorPack } from "./selector-pack";
import { PlatformViewManager } from "./platform-view";
import { JobWorker } from "./job-worker";
import { TypeSafeService } from "./typesafe-service";
import { registerIpcHandlers } from "./ipc-handlers";
import { registerAppUpdater } from "./app-updater";
import { IPC } from "../shared/ipc";
import { reserveAutomationPort } from "../shared/automation-port";
import { CodexExtensionManager } from "./codex-extension";
import { DshExtensionManager } from "./dsh-extension";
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
import { configureLocalPreview, prepareLocalPreviewPort, recordLocalPreviewPort } from "../shared/local-preview-profile";
import { configureProductionProfile } from "../shared/production-profile";
import { prepareBundledSkills } from "./ai/bundled-skills";
import { xinyingIpcRegistry } from "./mobile-access/ipc-registry";
import { EmbeddedMobileAccessHost } from "./mobile-access/embedded-dsh-mobile";
import { isTrustedAiFrame } from "./ai/permissions";
import { HomeCoverService } from "./home-cover-service";
import { registerHomeCoverIpc, registerHomeCoverProtocol } from "./home-cover-ipc";
import { HOME_COVER_SCHEME } from "../shared/home-cover";

guardClosedOutputPipe(process.stdout);
guardClosedOutputPipe(process.stderr);
xinyingIpcRegistry.install();

const localPreview = (() => {
  try {
    const preview = configureLocalPreview(app, process.env);
    if (!preview) configureProductionProfile(app, process.env);
    return preview;
  }
  catch (error) {
    dialog.showErrorBox("心影Pro启动已停止", error instanceof Error ? error.message : "无法确认数据目录，未打开用户数据");
    process.exit(1);
  }
})();
app.setName(localPreview ? "xinying-pro-pure-mcp-local-preview" : "xinying-director");

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) app.quit();
if (localPreview && singleInstance) prepareLocalPreviewPort(localPreview);

const bootstrapPaths = createAppPaths();
let CDP_PORT = localPreview ? 0 : singleInstance
  ? reserveAutomationPort(bootstrapPaths.dataDir, process.env.XINYING_CDP_PORT, process.argv.includes("--updated"))
  : Number(process.env.XINYING_CDP_PORT ?? 9333);
app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
app.commandLine.appendSwitch("remote-debugging-port", String(CDP_PORT));

protocol.registerSchemesAsPrivileged([
  { scheme: "xinying-media", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  { scheme: HOME_COVER_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let mainWindow: BrowserWindow | null = null;
let platformManager: PlatformViewManager | null = null;
let worker: JobWorker | null = null;
let database: XinyingDatabase | null = null;
let mobileAccessHost: EmbeddedMobileAccessHost | null = null;
let officialOAuth: OfficialOAuth | null = null;
let drainOfficialRuntime: (() => Promise<void>) | null = null;
let aiDirector: AiDirectorService | null = null;
let coreService: XinyingService | null = null;
let removeAiIpc: (() => void) | null = null;
let removeQuitRequest: (() => void) | null = null;
let homeCover: HomeCoverService | null = null;
let removeHomeCoverIpc: (() => void) | null = null;
const appActivity = new AppActivityGate();
const rendererQuit = new RendererQuitBarrier(() => mainWindow);

function createWindow(): void {
  const paths = createAppPaths();
  database = new XinyingDatabase(paths.databasePath);
  const service = new XinyingService(database, paths);
  service.videoAuthorizations.enable();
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
  if (app.isPackaged) {
    try { prepareBundledSkills(aiDirector.skillManager, process.resourcesPath); }
    catch {
      // Invalid shipped resources must not replace existing Skills or stop Pro.
      dialog.showErrorBox("内置技能暂未准备好", "Seedance20 初始化未完成，现有技能和数据已保留。可在设置的技能库导入完整包，或重新安装正式版本。");
    }
  }
  officialOAuth = new OfficialOAuth(officialCredentialStore(database), (url) => shell.openExternal(url));
  const officialMcp = new OfficialMcpService(service, officialOAuth, undefined, undefined, job => aiDirector?.generationSubmissions?.assertJobAllowed(job));
  aiDirector.configureGenerationCapabilities(mode => officialMcp.generationCapabilities(mode));
  drainOfficialRuntime = () => officialMcp.drain();
  service.recoverInterruptedJobs();
  const selectors = loadSelectorPack();

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    autoHideMenuBar: true,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    titleBarOverlay: process.platform === "win32" ? { color: "#00000000", symbolColor: "#718197", height: 36 } : false,
    backgroundColor: "#090b10",
    title: localPreview ? "心影Pro · 纯 MCP 本地体验版" : "心影Pro",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  if (localPreview) mainWindow.on("page-title-updated", event => event.preventDefault());
  if (homeCover) removeHomeCoverIpc = registerHomeCoverIpc(mainWindow, homeCover, { devUrl: process.env.VITE_DEV_SERVER_URL, activity: appActivity });
  registerManagedBackupIpc(mainWindow, paths.dataDir, appActivity, quitCoordinator, undefined, () => rendererQuit.recoverySnapshot());
  removeQuitRequest = registerRendererQuitRequest(mainWindow, () => app.quit());

  platformManager = new PlatformViewManager(mainWindow, selectors, () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.sessionLoginCompleted);
  }, (state) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.platformAutomationChanged, state);
  });
  worker = new JobWorker(
    service,
    officialMcp,
    job => aiDirector?.generationSubmissions?.assertJobAllowed(job),
  );
  aiDirector.configureGenerationExecution(service, {
    ensureAppReady: async () => ({ ready: Boolean(worker && officialMcp) }), timeoutMs: 10 * 60_000,
    syncPortraits: async projectId => {
      return officialMcp.syncPortraits(projectId);
    },
  });
  aiDirector.chatGenerations!.configureImageEditPreflight(job => officialMcp.inspectImageEdit(job));
  aiDirector.generationSubmissions!.configureReceipts({
    describe: (jobId, selectionId) => officialMcp.receiptSelection(jobId, selectionId),
    candidates: (jobId, cursor, guard) => officialMcp.submissionCandidates(jobId, cursor, guard),
    bind: (jobId, selectionId, guard) => officialMcp.bindSubmissionReceipt(jobId, selectionId, guard),
  });
  aiDirector.generationTargets!.configure({
    directory: { projects: (query, page) => officialMcp.projects(query, page), selection: contextRef => officialMcp.directorySelection(contextRef), accountScope: () => officialMcp.directoryAccountScope() },
    cachedConversations: project => {
      try { return officialMcp.knownConversations(project.platformProjectId, project.id); } catch { return []; }
    },
    conversations: async project => officialMcp.knownConversations(project.platformProjectId, project.id),
    open: async (project, sessionId) => {
      const platformUrl = sessionId ? await officialMcp.resolveConversation(project.id, sessionId) : await officialMcp.resolveNewConversation(project.id);
      return projectGenerationTarget({ ...project, platformUrl });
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
    ...(localPreview ? { externalChangesDisabled: true, codexHome: path.join(localPreview.root, "external-codex-disabled") } : {}),
  });
  // The external Codex integration is optional and changes only after an
  // explicit action on its settings page. The built-in engine is independent.
  const dshExtension = new DshExtensionManager({
    appVersion: app.getVersion(), appExecutable: process.execPath, cliEntry, mcpEntry, bundledSkillPath,
    externalChangesDisabled: Boolean(localPreview),
  });
  xinyingIpcRegistry.attachWebContents(mainWindow.webContents);
  registerIpcHandlers(mainWindow, service, platformManager, codexExtension, worker, typeSafe, officialMcp, appActivity,
    action => aiDirector!.generationTargets!.sharedSelection(action), dshExtension);
  removeAiIpc = registerAiIpc(mainWindow, aiDirector, appActivity);
  if (!mobileAccessHost) {
    const vendorDir = app.isPackaged
      ? path.join(process.resourcesPath, "dsh-mobile")
      : path.join(app.getAppPath(), "vendor", "dsh-mobile");
    const distDir = path.join(__dirname, "../../dist");
    mobileAccessHost = new EmbeddedMobileAccessHost({
      dataDir: paths.dataDir,
      distDir,
      vendorDir,
      devServerUrl: process.env.VITE_DEV_SERVER_URL,
      getMainWindow: () => mainWindow,
      getDatabase: () => database,
      getAiDirector: () => aiDirector,
    });
    ipcMain.removeHandler(IPC.mobileAccessStatus);
    ipcMain.removeHandler(IPC.mobileAccessRequest);
    ipcMain.removeHandler(IPC.mobileAccessClientBundle);
    const requireMobileDesktopFrame = (event: Electron.IpcMainInvokeEvent) => {
      const win = mainWindow;
      if (!win || win.isDestroyed() || win.webContents.isDestroyed() || !isTrustedAiFrame({
        senderId: event.sender.id, expectedSenderId: win.webContents.id,
        frameIsMain: event.senderFrame === win.webContents.mainFrame,
        url: event.senderFrame?.url ?? "", entryPath: path.join(__dirname, "../../dist/index.html"), devUrl: process.env.VITE_DEV_SERVER_URL,
      })) throw new Error("手机访问设置仅允许在桌面主窗口修改");
    };
    ipcMain.handle(IPC.mobileAccessStatus, event => { requireMobileDesktopFrame(event); return ({
      ready: mobileAccessHost?.ready ?? false,
      origin: mobileAccessHost?.origin ?? "",
      error: mobileAccessHost?.error ?? null,
    }); });
    ipcMain.handle(IPC.mobileAccessRequest, (_event, apiPath: string, method?: string, bodyText?: string) => {
      requireMobileDesktopFrame(_event);
      if (!mobileAccessHost) return { status: 503, ok: false, body: JSON.stringify({ error: "not_initialized" }) };
      return mobileAccessHost.adminRequest(String(apiPath ?? ""), String(method ?? "GET"), typeof bodyText === "string" ? bodyText : undefined);
    });
    ipcMain.handle(IPC.mobileAccessClientBundle, event => {
      requireMobileDesktopFrame(event);
      if (!mobileAccessHost) throw new Error("内置手机访问引擎未初始化");
      return mobileAccessHost.clientBundle();
    });
    void mobileAccessHost.start();
  }
  // Begin before renderer status reads. No network wait in window startup;
  // the service owns progress, failure and its shutdown drain.
  if (app.isPackaged && !appActivity.frozen) void officialMcp.prepareRuntime().catch(() => undefined);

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
    if (!appActivity.frozen) {
      // Do not delay the renderer, OAuth or remote-only requests on network
      // setup. One bounded local attempt; settings displays progress/retry.
      worker?.start();
    }
  });
  // Preserve the renderer until its final draft writes are acknowledged. On
  // normal window close Electron would otherwise destroy it before before-quit.
  mainWindow.on("close", event => {
    if (quitCoordinator.canClose) return;
    event.preventDefault(); app.quit();
  });
  mainWindow.on("closed", () => {
    removeHomeCoverIpc?.(); removeHomeCoverIpc = null;
    removeQuitRequest?.(); removeQuitRequest = null;
    platformManager?.destroy();
    platformManager = null;
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  if (!singleInstance) return;
  if (localPreview) CDP_PORT = await recordLocalPreviewPort(localPreview);
  homeCover = new HomeCoverService(path.join(createAppPaths().dataDir, "home-cover"));
  registerHomeCoverProtocol(protocol, homeCover);
  protocol.handle("xinying-media", async (request) => {
    const url = new URL(request.url);
    if (url.hostname === "ai-preview") return aiDirector?.mediaPreviews.response(request) ?? new Response(null, { status: 404 });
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
  registerAppUpdater(() => mainWindow, install => quitCoordinator.installUpdate(install), { localPreview: Boolean(localPreview) });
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
    [{ owner: "mobile-access", run: () => mobileAccessHost?.shutdown() },
      { owner: "ai-engine", run: () => aiDirector?.shutdown() },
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
