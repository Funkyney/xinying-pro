const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary, variant] = process.argv.slice(2), content = path.join(temporary, "content"), originalLoad = Module._load;
assert.ok(variant === undefined || variant === "--aliases");
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, rejectedProcesses = 0, generationAttempts = 0, saves = 0;
globalThis.fetch = async () => { network++; throw Error("External network forbidden"); };
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = () => { network++; throw Error("External network forbidden"); }; }
const processes = require("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) processes[name] = () => { rejectedProcesses++; throw Error("Subprocess forbidden"); };
const load = file => require(path.join(repo, "dist-electron", file));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
const profile = path.join(temporary, "profile"); fs.mkdirSync(profile); app.setPath("userData", profile); app.setPath("sessionData", profile);
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({}); });
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths), stamp = new Date().toISOString();
  const project = core.createProject({ name: "引用编号确认 · 隔离验证", prompt: "工作台原稿不得因本地方案编辑而变化", platformWorkspaceId: "space", platformProjectId: "catalog",
    platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" });
  const store = new AiStore(db, { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } });
  const runtime = new AiRuntime(path.join(paths.dataDir, "ai-director")); runtime.launch = () => { rejectedProcesses++; throw Error("Model engine forbidden"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null), id = store.create(project.id).conversation.id;
  // This fixture verifies reference associations, not decoder execution. The
  // production tray now requests video thumbnails automatically; keep this
  // subprocess-free test explicit rather than weakening its process guard.
  ai.workspace.videoEndpoint = async (conversationId, file, _endpoint, cloud, signal) => {
    assert.equal(file, path.join(content, "动作.mp4"));
    return ai.workspace.viewImage(conversationId, path.join(content, "产品.png"), cloud, signal);
  };
  store.update(id, { title: "导演方案 · 引用编号核对" }); ai.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
  const input = { prompt: "\ufeff  @图1 产品外观\r\n\t@图2 场景构图；@图1保持造型。  \r\n@视频1 动作参考，@音频1 节奏。\r\n", count: 3, settings: { imageBackground: "default" },
    materials: ["产品.png", "场景.png", "动作.mp4", "声音.wav"].map(name => ({ kind: "file", path: path.join(content, name), containsPerson: false })) };
  if (variant === "--aliases") input.prompt = input.prompt.replaceAll("@图1", "@图片1").replaceAll("@图2", "@Image2");
  ai.generationPlans.save(id, input, 0);
  const originalSave = ai.generationPlans.save.bind(ai.generationPlans); ai.generationPlans.save = (...args) => { saves++; return originalSave(...args); };
  dialog.showMessageBox = dialog.showOpenDialog = async () => { generationAttempts++; throw Error("No permission, mutation or paid dialogs expected"); };
  const window = new BrowserWindow({ width: 1200, height: 900, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, {}, { kick() { generationAttempts++; throw Error("No generation"); } }, {});
  const dispose = registerAiIpc(window, ai); ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  globalThis.fixture = {
    initial: () => ({ id, plan: store.generationPlan(id), workbench: core.getProject(project.id) }),
    push: () => {
      const current = store.generationPlan(id), { count, materials, settings } = current.manifest;
      const next = ai.generationPlans.save(id, { count, materials, settings, prompt: "后台更新的新方案；不能被旧编号同步预览覆盖。" }, current.revision);
      ai.emit("event", { type: "generation-plan", conversationId: id, plan: next }); return next;
    },
    stats: () => ({ saves, network, rejectedProcesses, generationAttempts, jobs: core.listJobs().length, references: core.listReferences(project.id).length,
      plan: store.generationPlan(id), workbench: core.getProject(project.id), grant: store.getConversation(id).workspace, runtime: { electron: process.versions.electron, node: process.versions.node } }),
    shutdown: async () => {
      dispose(); await ai.shutdown(); db.close(); const reopened = new XinyingDatabase(paths.databasePath);
      try { assert.equal(reopened.db.pragma("integrity_check", { simple: true }), "ok"); return { plan: new AiStore(reopened, { available: () => false }).generationPlan(id), workbench: new XinyingService(reopened, paths).getProject(project.id) }; }
      finally { reopened.close(); }
    },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
