// Compiled renderer + production preload/IPC, synthetic DB and MCP responses.
// No production main, live credentials, browser profiles or remote requests.
const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
assert.equal(path.dirname(fs.realpathSync(temporary)), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-conversation-feedback-/);
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0;
const attempts = [];
globalThis.fetch = async () => { network++; throw Error("Network forbidden"); };
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = () => { network++; throw Error("Network forbidden"); }; }
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = () => { subprocesses++; throw Error("Subprocess forbidden"); };
for (const name of ["profile", "session", "logs"]) fs.mkdirSync(path.join(temporary, name));
app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "session")); app.setAppLogsPath(path.join(temporary, "logs"));
app.disableHardwareAcceleration();
const load = file => require(path.join(repo, "dist-electron", file));
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({});
  });
  const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js"), { registerIpcHandlers } = load("main/ipc-handlers.js"), { IPC } = load("shared/ipc.js");
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths), stamp = new Date().toISOString();
  core.syncPlatformCatalog({ workspaces: [{ id: "space", name: "隔离空间", kind: "personal", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    projects: [{ id: "catalog", workspaceId: "space", name: "MCP 会话切换检查", remoteId: "remote", shortId: "fixture", homeUrl: "https://blueaivideo.com/home?projectId=remote", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    currentWorkspaceId: "space", currentProjectId: "catalog", customerOptions: [], creationTypeOptions: [], syncedAt: stamp });
  const project = core.createProject({ name: "MCP 会话切换检查", prompt: "保留提示词和素材顺序", platformWorkspaceId: "space", platformProjectId: "catalog",
    platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=current-session", aspectRatio: "16:9", duration: 12, resolution: "1080p" });
  const before = structuredClone(project), rows = ["current-session", "saved-session"].map((id, index) => ({ id, projectId: "catalog", title: index ? "已保存的 MCP 对话" : "当前 MCP 对话", updatedAt: stamp, source: "official-mcp", isCurrent: !index }));
  const official = { clientSessionState: () => ({ source: "official-mcp", status: "logged-in", url: "", checkedAt: stamp }),
    knownConversations: async () => rows, boundConversation: () => rows[0],
    localConversationHistory: async () => ({ sessionId: "current-session", entries: [], hasMore: false, beforeEventId: null }),
    conversationHistory: async () => ({ sessionId: "current-session", entries: [], hasMore: false, beforeEventId: null }),
    async openPlatformConversation(id, sessionId, localId) {
      attempts.push({ id, sessionId, localId });
      assert.equal(id, "catalog"); assert.equal(sessionId, "saved-session"); assert.equal(localId, project.id);
      throw Error("核对原官方会话失败：官方 MCP 拒绝了请求，具体原因未能安全识别；未推断登录过期、切换身份或自动重试");
    } };
  const window = new BrowserWindow({ width: 1440, height: 960, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle }, {}, { kick() { throw Error("Generation forbidden"); } }, {}, official);
  ipcMain.removeHandler(IPC.websiteHistoryConversations); ipcMain.handle(IPC.websiteHistoryConversations, () => ({ projectId: "catalog", items: [], complete: true, checkedAt: stamp, warning: "" }));
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle" }));
  globalThis.fixture = {
    stats: () => { const current = core.getProject(project.id); return { network, subprocesses, attempts, jobs: core.listJobs().length,
      promptPreserved: current.prompt === before.prompt, targetPreserved: current.platformUrl === before.platformUrl,
      materialsPreserved: JSON.stringify(current.materialOrder) === JSON.stringify(before.materialOrder) }; },
    shutdown: () => { const integrity = db.db.pragma("integrity_check", { simple: true }); db.close(); return integrity; } };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
