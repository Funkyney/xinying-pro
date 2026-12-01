const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { createHash, randomUUID } = require("node:crypto"), { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, confirmations = 0, held, holdQuery, reads = [];
globalThis.fetch = async () => { network++; throw Error("No external requests"); };
for (const name of ["node:http", "node:https"]) {
  const api = require(name); api.request = api.get = () => { network++; throw Error("No external requests"); };
}
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  require("node:child_process")[name] = () => { subprocesses++; throw Error("No subprocesses"); };
}
const load = file => require(path.join(repo, "dist-electron", file)), hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
for (const name of ["profile", "session", "logs"]) fs.mkdirSync(path.join(temporary, name));
app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "session")); app.setAppLogsPath(path.join(temporary, "logs"));
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({}); });
  const paths = createAppPaths(path.join(temporary, "data")), stamp = new Date().toISOString();
  const db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  core.syncPlatformCatalog({ workspaces: [{ id: "space", name: "隔离空间", kind: "personal", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    projects: [{ id: "catalog", workspaceId: "space", name: "隔离对话历史", shortId: "fixture", remoteId: "remote-project", homeUrl: "https://blueaivideo.com/home?projectId=remote-project", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    currentWorkspaceId: "space", currentProjectId: "catalog", customerOptions: [], creationTypeOptions: [], syncedAt: stamp });
  const project = core.createProject({ name: "隔离对话历史", prompt: "工作台原文不能被历史查询改动", modelName: "Seedance 2.5 全能参考", mode: "reference-to-video", aspectRatio: "9:16", duration: 6, resolution: "720p", autoPortraitAudit: true,
    platformWorkspaceId: "space", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=fixture-session" });
  const codec = { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } }, store = new AiStore(db, codec);
  const runtime = new AiRuntime(path.join(paths.dataDir, "ai-director")); runtime.launch = () => { subprocesses++; throw Error("No engine"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null), id = store.create(project.id).conversation.id;
  store.update(id, { title: "最早的宣传片 · 保留创作", draft: "  最早的导演草稿\n顺序和原文都要保留。  " });
  ai.workspace.grant(id, { root: path.join(temporary, "content"), mode: "read-only", cloudAnalysis: false, platformUpload: false });
  ai.generationPlans.save(id, { prompt: "已确认的生成方案，不得因搜索历史发生变化", count: 1, materials: [] }, 0);
  store.saveConversation({ ...store.getConversation(id), createdAt: "2026-11-26T00:00:00.000Z", updatedAt: "2026-11-26T00:00:00.000Z" });
  store.saveMessage({ id: randomUUID(), conversationId: id, role: "user", text: "最早的历史消息，不能被列表分页改写", status: "completed", createdAt: "2026-11-26T00:00:00.000Z" });
  const generationTarget = store.getConversation(id).generationTarget;
  for (let index = 0; index < 236; index++) {
    store.saveConversation({ id: randomUUID(), title: `宣传片 ${String(index + 1).padStart(3, "0")}`, projectId: project.id, engineThreadId: null, workspace: null,
      generationTarget, targetRevision: 0, draft: `私有草稿 ${index}：${"不应进入列表传输。".repeat(600)}`, createdAt: "2026-11-27T00:00:00.000Z", updatedAt: "2026-11-27T00:00:00.000Z" });
  }
  const rows = () => db.db.prepare("SELECT * FROM ai_conversations ORDER BY id").all();
  const unchanged = hash(rows().filter(row => row.id !== id)), original = store.get(id), workbench = core.getProject(project.id);
  const recent = store.history(), expectedIds = rows().map(row => ({ id: row.id, updatedAt: row.updated_at })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id)).map(row => row.id);
  assert.equal(expectedIds.at(-1), id); assert.equal(store.list().some(row => row.id === id), false);
  const originalHistory = store.history.bind(store), changes = () => db.db.prepare("SELECT total_changes() AS count").get().count;
  store.history = input => {
    const before = changes(), result = originalHistory(input); assert.equal(changes(), before);
    for (const item of result.items) assert.deepEqual(Object.keys(item).sort(), ["createdAt", "id", "projectId", "title", "updatedAt"]);
    reads.push({ query: input?.query ?? "", cursor: input?.cursor ?? null, count: result.items.length, bytes: Buffer.byteLength(JSON.stringify(result)) });
    if (holdQuery !== undefined && input?.query === holdQuery) {
      holdQuery = undefined; return new Promise(resolve => { held = () => { held = undefined; resolve(result); }; });
    }
    return result;
  };
  dialog.showMessageBox = async () => { confirmations++; throw Error("No confirmation expected"); };
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: stamp }) }, {}, { kick() { confirmations++; throw Error("No generation"); } }, {});
  const dispose = registerAiIpc(window, ai);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  const stats = () => ({ old: store.get(id), workbench: core.getProject(project.id), otherRowsUnchanged: hash(rows().filter(row => row.id !== id)) === unchanged,
    jobs: core.listJobs().length, network, subprocesses, confirmations, holding: Boolean(held), reads, runtime: { electron: process.versions.electron, node: process.versions.node } });
  globalThis.fixture = {
    initial: () => ({ id, original, workbench, expectedIds, recentBytes: Buffer.byteLength(JSON.stringify(recent)), legacyBytes: Buffer.byteLength(JSON.stringify(store.list())) }), stats,
    hold: query => { assert.equal(held, undefined); holdQuery = query; }, release: () => { assert.ok(held); held(); },
    shutdown: async () => {
      held?.(); dispose(); await ai.shutdown(); db.close();
      const reopened = new XinyingDatabase(paths.databasePath);
      try { const read = new AiStore(reopened, codec); return { old: read.get(id), ids: read.history().items.map(item => item.id), integrity: reopened.db.pragma("integrity_check", { simple: true }) }; }
      finally { reopened.close(); }
    },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
