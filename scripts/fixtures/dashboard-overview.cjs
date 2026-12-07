const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
assert.equal(path.dirname(fs.realpathSync(temporary)), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-dashboard-overview-/);
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, bindings = 0;
globalThis.fetch = async () => { network++; throw Error("External network forbidden"); };
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = () => { network++; throw Error("External network forbidden"); }; }
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = () => { subprocesses++; throw Error("Subprocess forbidden"); };
for (const name of ["profile", "session", "logs"]) fs.mkdirSync(path.join(temporary, name));
app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "session")); app.setAppLogsPath(path.join(temporary, "logs"));
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
const load = file => require(path.join(repo, "dist-electron", file));
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({}); });
  const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js"), { registerIpcHandlers } = load("main/ipc-handlers.js"), { IPC } = load("shared/ipc.js");
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths), stamp = new Date().toISOString();
  const titles = ["夏日篮球 · 产品广告", "JIN · 歌曲演唱", "城市微光 · 品牌短片", "林间光影 · 人物写真", "海岸公路 · 旅行影像", "午夜排练 · MV", "咖啡日常 · 生活记录", "橙色浪花 · 视觉实验"];
  const catalog = { workspaces: [{ id: "space", name: "隔离创作空间", kind: "personal", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    projects: Array.from({ length: 20 }, (_, i) => ({ id: `catalog-${i}`, workspaceId: "space", name: titles[i % titles.length] + (i >= 8 ? ` ${i + 1}` : ""), shortId: `fixture-${i}`, remoteId: `remote-${i}`, homeUrl: `https://blueaivideo.com/home?projectId=remote-${i}`, available: true, isCurrent: i === 0, sortOrder: i, lastSeenAt: stamp })),
    currentWorkspaceId: "space", currentProjectId: "catalog-0", customerOptions: [], creationTypeOptions: [], syncedAt: stamp };
  core.syncPlatformCatalog(catalog);
  for (let i = 18; i >= 0; i--) core.createProject({ name: catalog.projects[i].name, prompt: `第 ${i + 1} 个本机草稿，不得因浏览改动`, platformWorkspaceId: "space", platformProjectId: `catalog-${i}`, platformUrl: `https://blueaivideo.com/agentlab?projectId=remote-${i}&sessionId=session-${i}`, aspectRatio: i % 2 ? "9:16" : "16:9" });
  const before = JSON.stringify(core.listProjects()), boundTarget = { projectId: "remote-0", sessionId: "session-0" };
  const official = { clientSessionState: () => ({ source: "official-mcp", status: "logged-in", url: "", checkedAt: stamp }),
    knownConversations: async () => [], boundConversation: () => null,
    openPlatformConversation() { bindings++; throw Error("Binding forbidden in layout test"); } };
  const window = new BrowserWindow({ width: 1440, height: 960, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle }, {}, { kick() { throw Error("Generation forbidden"); } }, {}, official);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle" }));
  globalThis.fixture = {
    stats: () => ({ network, subprocesses, bindings, jobs: core.listJobs().length, unchanged: JSON.stringify(core.listProjects()) === before, boundTarget }),
    shutdown: () => { const integrity = db.db.pragma("integrity_check", { simple: true }); db.close(); return integrity; },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
