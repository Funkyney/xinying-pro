const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
assert.equal(path.dirname(fs.realpathSync(temporary)), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-job-identity-/);
Module._load = function(request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, bindings = 0, dispatches = 0;
const noNetwork = () => { network++; throw Error("External network forbidden"); };
globalThis.fetch = noNetwork;
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = noNetwork; }
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = () => { subprocesses++; throw Error("Subprocess forbidden"); };
for (const name of ["profile", "session", "logs"]) fs.mkdirSync(path.join(temporary, name));
app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "session")); app.setAppLogsPath(path.join(temporary, "logs"));
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
const load = file => require(path.join(repo, "dist-electron", file));
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({}); });
  const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js"), { registerIpcHandlers } = load("main/ipc-handlers.js"), { IPC } = load("shared/ipc.js");
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths), stamp = new Date().toISOString();
  const project = core.createProject({ name: "女团单人展示视频", prompt: "原始任务提示词，不因浏览或筛选改变", mode: "image-generation", modelName: "Nanobanana 2.1 稳定版", resolution: "2K",
    platformWorkspaceId: "space", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=original" });
  const tasks = {};
  const seed = (name, parameters, status = "completed") => {
    const task = core.submitGeneration(project.id);
    // Synthetic legacy snapshots only: no user database, remote account or worker.
    db.db.prepare("UPDATE jobs SET parameters_json = ?, status = ?, platform_execution_id = ?, progress = ? WHERE id = ?")
      .run(JSON.stringify(parameters), status, String(2286900 + Object.keys(tasks).length), status === "completed" ? 100 : 40, task.id);
    tasks[name] = task.id;
  };
  seed("aiImage", { mode: "image-generation", modelName: "Nanobanana 2.1 稳定版", directorRunKey: "ai-plan:11111111-1111-4111-8111-111111111111" }, "running");
  seed("workbenchImage", { mode: "image-generation", modelName: "Seedream 5.5", manualSubmissionRequestId: "legacy-manual", materialOrder: ["cloud:1", "cloud:2"] });
  seed("reuseImage", { mode: "image-generation", modelName: "Nanobanana 2.1 稳定版", reuseResultId: "original-result", materialOrder: ["reference:original"] });
  seed("reuseVideo", { mode: "reference-to-video", modelName: "Seedance 2.5 全能参考", conversationHistorySource: { secret: "PRIVATE_SNAPSHOT" } });
  seed("aiVideo", { mode: "text-to-video", modelName: "Seedance 2.5 全能参考", directorRunKey: "ai-plan:22222222-2222-4222-8222-222222222222" });
  seed("automationVideo", { mode: "first-last-frame", modelName: "Seedance 2.5 全能参考", directorRunKey: "external-automation" });
  seed("legacyUnknown", {});
  seed("upgrade", { mode: "reference-to-video", modelName: "Seedance 2.5 全能参考", draftUpgrade: { sourceTaskId: 71, secret: "PRIVATE_SNAPSHOT" } });
  const beforeJobs = JSON.stringify(core.listJobs()), beforeProjects = JSON.stringify(core.listProjects());
  const beforeChanges = db.db.prepare("SELECT total_changes() AS n").get().n;
  const official = { clientSessionState: () => ({ source: "official-mcp", status: "logged-in", url: "", checkedAt: stamp }), knownConversations: async () => [], boundConversation: () => null,
    openPlatformConversation() { bindings++; throw Error("Binding forbidden"); } };
  const window = new BrowserWindow({ width: 1440, height: 960, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle }, {}, { kick() { dispatches++; throw Error("Generation forbidden"); } }, {}, official);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle" }));
  globalThis.fixture = {
    tasks,
    stats: () => ({ network, subprocesses, bindings, dispatches, jobs: core.listJobs().length, recordsUnchanged: JSON.stringify(core.listJobs()) === beforeJobs && JSON.stringify(core.listProjects()) === beforeProjects,
      // Dashboard also refreshes its local result cache. Count those writes as
      // diagnostics, not as mutations of the original jobs/projects above.
      sqliteWriteCount: db.db.prepare("SELECT total_changes() AS n").get().n - beforeChanges }),
    shutdown: () => { const integrity = db.db.pragma("integrity_check", { simple: true }); db.close(); return integrity; },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
