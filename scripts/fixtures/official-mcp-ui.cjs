const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, ipcMain, session, net, shell } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, main) {
  if (Module._resolveFilename(request, parent, main) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return originalLoad.call(this, request, parent, main);
};
let network = 0, subprocesses = 0, externalBrowsers = 0, initialized = false, shutdown;
const deniedNetwork = () => { network++; throw Error("No real network in official MCP fixture"); };
globalThis.fetch = async () => deniedNetwork(); net.fetch = async () => deniedNetwork(); net.request = deniedNetwork;
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = deniedNetwork; }
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = () => { subprocesses++; throw Error("No runtime or engine processes"); };
shell.openExternal = async () => { externalBrowsers++; throw Error("No real OAuth browser"); };
const profile = path.join(temporary, "profile"); fs.mkdirSync(profile); app.setPath("userData", profile); app.setPath("sessionData", profile);
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => { if (/^https?:/.test(details.url)) { network++; callback({ cancel: true }); } else callback({}); });
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
  const load = name => require(path.join(repo, "dist-electron", name + ".js"));
  globalThis.officialFixtureHost = { load, initialize: async () => {
    assert.equal(initialized, false); initialized = true;
    const { createAppPaths } = load("core/paths"), { XinyingDatabase } = load("core/database"), { XinyingService } = load("core/service");
    const { OfficialOAuth } = load("main/official-mcp/oauth"), { officialCredentialStore } = load("main/official-mcp/credential-store"), { OfficialMcpService } = load("main/official-mcp/service");
    const { PlaywrightXinyingAdapter } = load("main/playwright-adapter"), { JobWorker } = load("main/job-worker"), { registerIpcHandlers } = load("main/ipc-handlers");
    const { AiStore } = load("main/ai/store"), { AiRuntime } = load("main/ai/runtime"), { AiDirectorService } = load("main/ai/service"), { registerAiIpc } = load("main/ai/ipc"), { IPC } = load("shared/ipc");
    const paths = createAppPaths(temporary), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths), stamp = new Date().toISOString();
    core.syncPlatformCatalog({ workspaces: [{ id: "fixture-team", name: "验收团队", kind: "team", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
      projects: [{ id: "fixture-catalog", workspaceId: "fixture-team", name: "隔离项目", shortId: "fixture", remoteId: "fixture-project", homeUrl: "https://blueaivideo.com/home?projectId=fixture-project", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
      currentWorkspaceId: "fixture-team", currentProjectId: "fixture-catalog", customerOptions: [], creationTypeOptions: [], syncedAt: stamp });
    const oauth = new OfficialOAuth(officialCredentialStore(db), () => shell.openExternal("https://fixture.invalid")), official = new OfficialMcpService(core, oauth);
    const ai = new AiDirectorService(new AiStore(db, { available: () => false, encrypt() { throw Error("No API key"); }, decrypt() { throw Error("No API key"); } }), new AiRuntime(path.join(temporary, "private-ai")), undefined, core, null);
    const adapter = Object.create(PlaywrightXinyingAdapter.prototype);
    adapter.sessionState = async () => ({ status: "logged-in", accountLabel: "synthetic fixture only", checkedAt: stamp });
    // Submission uses the actual worker and service. Background result polling
    // is deliberately absent in this host; explicit refresh is tested below.
    const worker = new JobWorker(core, adapter, operation => operation(), async () => undefined, null,
      { submitIfSupported: job => official.submitIfSupported(job), inspect: job => official.inspect(job) });
    const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
    registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: operation => operation(), isVisible: () => false, setBounds: () => {}, hide: () => {}, cancelLogin: () => {} }, adapter,
      { status: async () => ({ state: "not-installed", installed: false, conflict: false, skillPath: "isolated" }) }, worker,
      { status: () => ({ configured: false, source: "none", maskedKey: null, secureStorageAvailable: false }) }, official);
    const disposeAi = registerAiIpc(window, ai);
    ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
    ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
    worker.start();
    globalThis.officialFixtureHost.shutdown = () => shutdown ??= (async () => {
      worker.stop(); await worker.drain(); disposeAi(); await ai.shutdown(); await core.shutdownResultEdits();
      assert.deepEqual([network, subprocesses, externalBrowsers], [0, 0, 0]);
      assert.equal(db.db.pragma("integrity_check", { simple: true }), "ok");
      const jobs = core.listJobs().map(job => ({ id: job.id, status: job.status, platformTaskId: job.platformTaskId }));
      const historySnapshot = core.listJobs().map(job => ({ id: job.id, prompt: job.promptSnapshot, parameters: job.parameters,
        events: core.listJobEvents(job.id).filter(event => event.code === "OFFICIAL_DOCUMENTED_HISTORY_FIELD") }));
      db.close();
      const reopened = new XinyingDatabase(paths.databasePath);
      try {
        const reopenedCore = new XinyingService(reopened, paths);
        assert.equal(reopened.db.pragma("integrity_check", { simple: true }), "ok");
        assert.deepEqual(reopenedCore.listJobs().map(job => ({ id: job.id, status: job.status, platformTaskId: job.platformTaskId })), jobs);
        assert.deepEqual(reopenedCore.listJobs().map(job => ({ id: job.id, prompt: job.promptSnapshot, parameters: job.parameters,
          events: reopenedCore.listJobEvents(job.id).filter(event => event.code === "OFFICIAL_DOCUMENTED_HISTORY_FIELD") })), historySnapshot);
      }
      finally { reopened.close(); }
      return { network, subprocesses, externalBrowsers, jobs, sqliteReopened: true, immutableRequestAndHistoryProvenanceReopened: true,
        productionMainStarted: false, runtimeIsFixture: true, oauthIsFixture: true, backgroundResultSyncInFixture: false };
    })();
    await window.loadFile(path.join(repo, "dist/index.html"));
    window.showInactive(); // Owned fixture only; keep screenshots visually active without stealing focus.
  } };
  void window.loadURL("about:blank");
}).catch(error => { console.error(error); app.exit(1); });
app.on("window-all-closed", () => app.quit());
