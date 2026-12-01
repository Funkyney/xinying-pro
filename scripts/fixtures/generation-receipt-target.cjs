const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { createHash } = require("node:crypto");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, mutations = 0;
globalThis.fetch = async () => { network++; throw Error("No external requests"); };
for (const name of ["node:http", "node:https"]) {
  const api = require(name); api.request = api.get = () => { network++; throw Error("No external requests"); };
}
const processes = require("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  processes[name] = () => { subprocesses++; throw Error("No model/runtime subprocess"); };
}
const load = file => require(path.join(repo, "dist-electron", file));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const codec = { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } };
fs.mkdirSync(path.join(temporary, "profile")); app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "profile"));
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({});
  });
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const store = new AiStore(db, codec), runtime = new AiRuntime(path.join(paths.dataDir, "private-ai"));
  runtime.launch = () => { subprocesses++; throw Error("No engine"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null), cases = [];
  ai.configureGenerationExecution(core, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 1, sleep: async () => undefined });
  for (const engine of ["web", "official-mcp"]) {
    const project = core.createProject({ name: `历史回执 · ${engine}`, prompt: "原工作台，不得覆盖", mode: "text-to-video", duration: 6,
      platformWorkspaceId: "space", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=approved-project&sessionId=approved-session" });
    const id = store.create(project.id).conversation.id; store.update(id, { title: `历史回执 · ${engine}` });
    ai.generationPlans.save(id, { prompt: "隔离替身，只构造已提交历史，不允许任何实际生成", count: 2, materials: [], settings: { mode: "text-to-video" } }, 0);
    const submission = ai.generationSubmissions.start(id, 1, true); await ai.generationSubmissions.drain();
    core.listJobsByKind("generation").filter(job => job.projectId === project.id).forEach(job => {
      // General history is newest-first; it is not the immutable take order.
      // Assign the synthetic wrong destination to take 1 regardless of timing.
      const index = Number(job.parameters.takeNumber) - 1; assert.ok(index === 0 || index === 1);
      const sessionId = index === 0 ? `unexpected-${engine}` : "approved-session";
      core.recordJobExecutionState(job.id, { executionEngine: engine, ...(engine === "official-mcp"
        ? { officialReceipt: { taskId: 123 + index, eventId: 456 + index, projectId: "approved-project", sessionId } } : {}) });
      core.updateJob(job.id, { status: "completed", platformTaskId: engine === "web" ? `chat:approved-project:${sessionId}:${index}` : `official:${123 + index}` });
    });
    // Recreate the old persisted success; only the production read/refresh may
    // correct it. This is synthetic historical state, not a platform response.
    const old = store.submission(submission.id).submission;
    store.saveSubmission({ ...old, status: "submitted", stage: "finished", successBoundary: "heart-generating", error: null });
    cases.push({ engine, id, submissionId: submission.id, title: `历史回执 · ${engine}`,
      original: { jobs: digest(core.listJobsByKind("generation").filter(job => job.projectId === project.id)),
        plan: digest(store.submission(submission.id).plan), project: digest(core.getProject(project.id)) }, projectId: project.id });
  }
  dialog.showMessageBox = dialog.showOpenDialog = async () => { mutations++; throw Error("No dialogs/mutations allowed"); };
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const stamp = new Date().toISOString(), idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() },
    { sessionState: async () => ({ status: "logged-in", accountLabel: "synthetic", checkedAt: stamp }) }, {},
    { kick() { mutations++; throw Error("No generation worker"); } }, {});
  const disposeAi = registerAiIpc(window, ai);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  const inspect = () => cases.map(item => {
    const value = ai.generationSubmissions.latest(item.id);
    const hashes = { jobs: digest(core.listJobsByKind("generation").filter(job => job.projectId === item.projectId)),
      plan: digest(store.submission(item.submissionId).plan), project: digest(core.getProject(item.projectId)) };
    assert.deepEqual(hashes, item.original);
    return { engine: item.engine, status: value.status, successBoundary: value.successBoundary, continuationCount: value.continuationCount,
      target: value.target, checks: value.jobs.map(job => job.receiptTarget), originalsUnchanged: true };
  });
  globalThis.fixture = { cases: () => cases.map(({ engine, title }) => ({ engine, title })), stats: () => ({ cases: inspect(), network, subprocesses, mutations }),
    shutdown: async () => {
      const before = inspect(); disposeAi(); await ai.shutdown(); db.close();
      const reopened = new XinyingDatabase(paths.databasePath);
      try { const persisted = new AiStore(reopened, codec); for (const item of cases) {
        assert.equal(persisted.submission(item.submissionId).submission.status, "failed");
        assert.equal(persisted.submission(item.submissionId).submission.successBoundary, null);
      } } finally { reopened.close(); }
      return { cases: before, network, subprocesses, mutations, sqliteReopened: true };
    } };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
