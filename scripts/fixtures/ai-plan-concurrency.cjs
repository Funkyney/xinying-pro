const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, generationAttempts = 0;
globalThis.fetch = async () => { network++; throw Error("No external requests"); };
for (const name of ["node:http", "node:https"]) {
  const api = require(name); api.request = api.get = () => { network++; throw Error("No external requests"); };
}
const processes = require("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  processes[name] = () => { subprocesses++; throw Error("No subprocesses in this fixture"); };
}
const load = file => require(path.join(repo, "dist-electron", file));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
fs.mkdirSync(path.join(temporary, "profile")); app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "profile"));
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({}); });
  const paths = createAppPaths(path.join(temporary, "data")), content = path.join(temporary, "content"), stamp = new Date().toISOString();
  const db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  core.syncPlatformCatalog({ workspaces: [{ id: "space", name: "隔离测试空间", kind: "personal", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    projects: [{ id: "catalog", workspaceId: "space", name: "方案并发测试", shortId: "fixture", remoteId: "remote-project", homeUrl: "https://blueaivideo.com/home?projectId=remote-project", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    currentWorkspaceId: "space", currentProjectId: "catalog", customerOptions: [], creationTypeOptions: [], syncedAt: stamp });
  const project = core.createProject({ name: "方案并发测试", prompt: "工作台原草稿，不能被选图或保存方案改动", modelName: "Seedance 2.5 全能参考(海外版)", platformWorkspaceId: "space", platformProjectId: "catalog",
    mode: "reference-to-video", aspectRatio: "9:16", duration: 6, resolution: "480p", videoFormat: "mp4", draftMode: true,
    audioEnabled: false, networkEnabled: false, autoPortraitAudit: false, promptOptimizer: true, smartBalance: false,
    platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=official-session" });
  const store = new AiStore(db, { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } });
  const runtime = new AiRuntime(path.join(paths.dataDir, "ai-director")); runtime.launch = () => { subprocesses++; throw Error("No model engine"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null), id = store.create(project.id).conversation.id;
  store.update(id, { title: "导演方案 · 并发与草稿保留" });
  ai.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
  const originalSave = ai.generationPlans.save.bind(ai.generationPlans);
  const input = (prompt, names = ["second.png", "first.png"]) => ({ prompt, count: 3, materials: names.map(name => ({ kind: "file", path: path.join(content, name), containsPerson: false })) });
  const initialPrompt = "  @图1 产品\r\n@图2 场景，保留原文与素材顺序。\n";
  originalSave(id, input(initialPrompt), 0);
  let picker, heldSave, delaySave = false, choices = 0, saves = 0, savedReceipt;
  dialog.showOpenDialog = async (_window, options) => {
    assert.equal(options.title, "选择生成参考素材（仍受当前工作区权限限制）"); assert.equal(picker, undefined); choices++;
    return new Promise(resolve => { picker = resolve; });
  };
  dialog.showMessageBox = async () => { generationAttempts++; throw Error("No native mutation or paid approval expected"); };
  ai.generationPlans.save = (...args) => {
    const next = originalSave(...args); saves++;
    if (!delaySave) return next;
    delaySave = false; savedReceipt = next;
    return new Promise(resolve => { heldSave = () => resolve(next); });
  };
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: stamp }) }, {},
    { kick() { generationAttempts++; throw Error("No generation"); } }, {});
  const disposeAi = registerAiIpc(window, ai);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  globalThis.fixture = {
    initial: () => ({ id, initialPrompt, plan: store.generationPlan(id), workbench: core.getProject(project.id), recoveryKey: `xinying:ai-plan-draft:v1:${id}` }),
    driftWorkbench: () => core.updateProject(project.id, { prompt: "别处修改的工作台草稿，方案保存不能覆盖", modelName: "Seedance 2.5 全能参考",
      aspectRatio: "16:9", duration: 7, resolution: "1080p", videoFormat: "mov", draftMode: false,
      audioEnabled: true, networkEnabled: true, autoPortraitAudit: true, promptOptimizer: false, smartBalance: true }),
    choose: names => { assert.ok(picker); const finish = picker; picker = undefined; finish({ canceled: names === null, filePaths: (names ?? []).map(name => path.join(content, name)) }); },
    push: (prompt, names) => { const next = originalSave(id, input(prompt, names), store.generationPlan(id).revision); ai.emit("event", { type: "generation-plan", conversationId: id, plan: next }); return next; },
    holdSave: () => { assert.equal(heldSave, undefined); delaySave = true; },
    releaseSave: () => { assert.ok(heldSave); const finish = heldSave; heldSave = undefined; finish(); return savedReceipt; },
    stats: () => ({ choices, saves, picking: Boolean(picker), saving: Boolean(heldSave), plan: store.generationPlan(id), jobs: core.listJobs().length,
      workbench: core.getProject(project.id), references: core.listReferences(project.id).length, network, subprocesses, generationAttempts,
      grant: store.getConversation(id).workspace, runtime: { electron: process.versions.electron, node: process.versions.node } }),
    shutdown: async () => {
      if (picker) { picker({ canceled: true, filePaths: [] }); picker = undefined; }
      heldSave?.(); heldSave = undefined;
      disposeAi(); await ai.shutdown(); db.close();
      const reopened = new XinyingDatabase(paths.databasePath);
      try { return new AiStore(reopened, { available: () => false }).generationPlan(id); } finally { reopened.close(); }
    },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
