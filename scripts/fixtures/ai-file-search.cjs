const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { createHash, randomUUID } = require("node:crypto"), { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary, searchKind = "name"] = process.argv.slice(2), originalLoad = Module._load;
assert.ok(["name", "content"].includes(searchKind));
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, confirmations = 0, held, holdQuery, reads = [];
globalThis.fetch = async () => { network++; throw Error("No external requests"); };
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = () => { network++; throw Error("No external requests"); }; }
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = () => { subprocesses++; throw Error("No subprocesses"); };
const load = file => require(path.join(repo, "dist-electron", file)), hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
const { AiToolServer } = load("main/ai/tool-server.js"), { AiSkillManager } = load("main/ai/skills.js");
for (const name of ["profile", "session", "logs"]) fs.mkdirSync(path.join(temporary, name));
app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "session")); app.setAppLogsPath(path.join(temporary, "logs"));
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({}); });
  const paths = createAppPaths(path.join(temporary, "data")), stamp = new Date().toISOString(), content = path.join(temporary, "content");
  const db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  core.syncPlatformCatalog({ workspaces: [{ id: "space", name: "隔离空间", kind: "personal", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    projects: [{ id: "catalog", workspaceId: "space", name: "素材检索验收", shortId: "fixture", remoteId: "remote-project", homeUrl: "https://blueaivideo.com/home?projectId=remote-project", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    currentWorkspaceId: "space", currentProjectId: "catalog", customerOptions: [], creationTypeOptions: [], syncedAt: stamp });
  const project = core.createProject({ name: "素材检索验收", prompt: "工作台原文不变", modelName: "Seedance 2.5 全能参考", mode: "reference-to-video", aspectRatio: "9:16", duration: 6, resolution: "720p", autoPortraitAudit: true,
    platformWorkspaceId: "space", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=fixture-session" });
  const codec = { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } }, store = new AiStore(db, codec);
  const runtime = new AiRuntime(path.join(paths.dataDir, "ai-director")); runtime.launch = () => { subprocesses++; throw Error("No engine"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null), id = store.create(project.id).conversation.id;
  store.update(id, { title: "宣传片素材检索", draft: "  保留的导演草稿\n搜索不得改变内容或素材顺序。  " });
  ai.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
  ai.generationPlans.save(id, { prompt: "已确认的生成方案，不得因搜索修改", count: 1, materials: [] }, 0);
  store.saveMessage({ id: randomUUID(), conversationId: id, role: "user", text: "本轮只找文件，不调用模型、不生成", status: "completed", createdAt: stamp });
  const original = store.get(id), workbench = core.getProject(project.id), toolId = store.create(project.id).conversation.id;
  ai.workspace.grant(toolId, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
  const tools = new AiToolServer(ai.workspace, new AiSkillManager(path.join(paths.dataDir, "fixture-skills")), () => ({ conversationId: toolId, turnToken: "synthetic-file-search" }));
  const searchMethod = searchKind === "content" ? "searchContentPage" : "searchPage", originalSearch = ai.workspace[searchMethod].bind(ai.workspace);
  ai.workspace[searchMethod] = async (...args) => {
    const result = await originalSearch(...args); reads.push({ id: args[0], input: args[1], cloud: args[2] ?? false, count: (result.files ?? result.matches).length, totalScannedEntries: result.totalScannedEntries, nextCursor: result.nextCursor });
    if (holdQuery !== undefined && args[1].query === holdQuery) { holdQuery = undefined; await new Promise(resolve => { held = () => { held = undefined; resolve(); }; }); }
    return result;
  };
  dialog.showMessageBox = async () => { confirmations++; throw Error("No confirmation expected"); };
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: stamp }) }, {}, { kick() { confirmations++; throw Error("No generation"); } }, {});
  const dispose = registerAiIpc(window, ai);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  const stats = () => ({ current: store.get(id), workbench: core.getProject(project.id), jobs: core.listJobs().length, network, subprocesses, confirmations, holding: Boolean(held), reads,
    runtime: { electron: process.versions.electron, node: process.versions.node }, databaseWrites: db.db.prepare("SELECT total_changes() AS count").get().count });
  globalThis.fixture = {
    initial: () => ({ id, toolId, content, original, workbench }), stats,
    hold: query => { assert.equal(held, undefined); holdQuery = query; }, release: () => { assert.ok(held); held(); },
    tool: async input => {
      const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: searchKind === "content" ? "search_content" : "search_files", arguments: input } }) }));
      return response.json();
    },
    shutdown: async () => {
      held?.(); tools.close(); dispose(); await ai.shutdown(); db.close();
      const reopened = new XinyingDatabase(paths.databasePath);
      try { const read = new AiStore(reopened, codec); return { current: read.get(id), workbench: new XinyingService(reopened, paths).getProject(project.id), integrity: reopened.db.pragma("integrity_check", { simple: true }) }; }
      finally { reopened.close(); }
    },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
