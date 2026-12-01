const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, dialog, ipcMain, session, net } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, main) {
  if (Module._resolveFilename(request, parent, main) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, main);
};
let network = 0, shutdown;
const deny = () => { network++; throw Error("No external service in result fixture"); };
globalThis.fetch = deny; net.fetch = deny; net.request = deny;
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = deny; }
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = () => { throw Error("No model/runtime subprocess"); };
app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "profile"));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/.test(details.url) }));
  const load = file => require(path.join(repo, "dist-electron", `${file}.js`));
  const { createAppPaths } = load("core/paths"), { XinyingDatabase } = load("core/database"), { XinyingService } = load("core/service");
  const { AiStore } = load("main/ai/store"), { AiRuntime } = load("main/ai/runtime"), { AiDirectorService } = load("main/ai/service");
  const { PlaywrightXinyingAdapter } = load("main/playwright-adapter"), { JobWorker } = load("main/job-worker");
  const { registerIpcHandlers } = load("main/ipc-handlers"), { registerAiIpc } = load("main/ai/ipc"), { IPC } = load("shared/ipc");
  const paths = createAppPaths(path.join(temporary, "pro-data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const stamp = new Date().toISOString(), target = "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session";
  core.syncPlatformCatalog({ workspaces: [{ id: "space", name: "隔离空间", kind: "personal", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    projects: [{ id: "catalog", workspaceId: "space", name: "本批结果同步", shortId: "fixture", remoteId: "fixture-project", homeUrl: target, available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    currentWorkspaceId: "space", currentProjectId: "catalog", customerOptions: [], creationTypeOptions: [], syncedAt: stamp });
  const project = core.createProject({ name: "本批结果同步", prompt: "原工作台草稿", platformWorkspaceId: "space", platformProjectId: "catalog", platformUrl: target, mode: "text-to-video" });
  const old = core.submitGeneration(project.id); core.updateJob(old.id, { status: "running", platformTaskId: "chat:fixture-project:fixture-session:99", platformExecutionId: "900" });
  const store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x });
  const ai = new AiDirectorService(store, new AiRuntime(path.join(temporary, "private-ai")), undefined, core);
  const id = store.create(project.id).conversation.id;
  ai.generationPlans.save(id, { prompt: "同一会话中的三条合成任务，不请求模型。", count: 3, materials: [], settings: { mode: "text-to-video" } }, 0);
  let dispatches = 0, queries = 0, foreground = 0, background = 0;
  const forbidden = () => { throw Error("No legacy browser navigation, input, upload or download"); };
  const page = { url: () => target, goto: forbidden, locator: forbidden, evaluate: forbidden };
  const adapter = Object.assign(Object.create(PlaywrightXinyingAdapter.prototype), {
    page: async () => page, requireAuthenticatedPage: () => {},
    sessionState: async () => ({ status: "logged-in", accountLabel: "合成验收", checkedAt: stamp }), listPlatformConversations: async () => [],
    submitGeneration: async job => { dispatches++; return { status: "running", platformTaskId: `chat:fixture-project:fixture-session:${dispatches - 1}`, platformExecutionId: String(100 + dispatches), message: "合成回执，没有心影调用" }; },
    inspectRunningJob: forbidden, inspectGenerationJobs: forbidden, downloadResult: forbidden,
    authenticatedGet: async (_page, requested) => {
      queries++; assert.equal(requested, "/api/generation_history?project_id=fixture-project&avp_session_id=fixture-session");
      const grouped_records = [101, 102, 103, 900].map((task, index) => ({ event_id: 500 + index, task_status: "SUCCESS", task_create_params: {
        text: "同一会话中的三条合成任务，不请求模型。", model_name: "Seedance 2.5 全能参考", aspect: "16:9", duration: 5, resolution: "720p" },
      img2video_result: { base_task_id: task, result: { videos: [{ cdn_url: `https://media.example/original-${task}.mp4`, post_cdn_url: `https://media.example/poster-${task}.jpg` }] } } }));
      return { code: 0, data: { project_id: "fixture-project", avp_session_id: "fixture-session", grouped_records, has_more: false } };
    },
  });
  const worker = new JobWorker(core, adapter, async action => { foreground++; return action(); }, async action => { background++; return action(); }, null, null,
    job => ai.generationSubmissions.assertJobAllowed(job));
  ai.configureGenerationExecution(core, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 10000, sleep: async () => worker.processQueue() });
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  dialog.showMessageBox = async (_window, options) => {
    assert.equal(options.title, "确认心影生成（可能扣费）"); assert.equal(options.defaultId, 0); assert.equal(options.cancelId, 0); return { response: 1 };
  };
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, adapter, {}, worker, {});
  registerAiIpc(window, ai); ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "隔离验收" }));
  const stats = () => ({ dispatches, queries, foreground, background, network, submission: ai.generationSubmissions.latest(id),
    old: core.getJob(old.id), project: core.getProject(project.id), results: core.listResults(project.id), allJobs: core.listJobsByKind("generation") });
  globalThis.webResultFixture = { stats, shutdown: () => shutdown ??= (async () => {
    await ai.shutdown(); await worker.drain(); const before = stats();
    assert.equal(db.db.pragma("integrity_check", { simple: true }), "ok"); db.close();
    const reopened = new XinyingDatabase(paths.databasePath);
    try {
      const service = new XinyingService(reopened, paths);
      assert.deepEqual(service.listJobsByKind("generation").map(item => [item.id, item.status]), before.allJobs.map(item => [item.id, item.status]));
      assert.equal(service.listResults(project.id).length, 3);
    } finally { reopened.close(); }
    return { sqliteReopened: true, network, productionMainStarted: false, realServiceCalls: 0 };
  })() };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { console.error(error); app.exit(1); });
app.on("window-all-closed", () => app.quit());
