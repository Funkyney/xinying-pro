const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, confirmations = 0, accepted = 0, held, holdNext = false;
globalThis.fetch = async () => { network++; throw Error("No external requests"); };
for (const name of ["node:http", "node:https"]) {
  const api = require(name); api.request = api.get = () => { network++; throw Error("No external requests"); };
}
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  require("node:child_process")[name] = () => { subprocesses++; throw Error("No subprocesses"); };
}
const load = file => require(path.join(repo, "dist-electron", file));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
for (const name of ["profile", "session", "logs"]) fs.mkdirSync(path.join(temporary, name));
app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "session")); app.setAppLogsPath(path.join(temporary, "logs"));
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({}); });
  const paths = createAppPaths(path.join(temporary, "data")), content = path.join(temporary, "content"), stamp = new Date().toISOString();
  const db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  core.syncPlatformCatalog({ workspaces: [{ id: "space", name: "隔离空间", kind: "personal", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    projects: [{ id: "catalog", workspaceId: "space", name: "隔离附件排序", shortId: "fixture", remoteId: "remote-project", homeUrl: "https://blueaivideo.com/home?projectId=remote-project", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    currentWorkspaceId: "space", currentProjectId: "catalog", customerOptions: [], creationTypeOptions: [], syncedAt: stamp });
  const project = core.createProject({ name: "隔离附件排序", prompt: "不能改动的工作台提示词", modelName: "Seedance 2.5 全能参考", mode: "reference-to-video", aspectRatio: "9:16", duration: 6, resolution: "720p", autoPortraitAudit: true,
    platformWorkspaceId: "space", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=fixture-session" });
  const store = new AiStore(db, { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } });
  const runtime = new AiRuntime(path.join(paths.dataDir, "ai-director")); runtime.launch = () => { subprocesses++; throw Error("No engine"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null), id = store.create(project.id).conversation.id;
  store.update(id, { title: "附件排序 · 本机验收", draft: "保留提示词与素材身份，不调用模型。" });
  ai.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
  const attachments = ai.attachments.add(id, ["first.png", "second.png", "script.txt", content]).draftAttachments;
  const originalReorder = ai.attachments.reorder.bind(ai.attachments);
  ai.attachments.reorder = (...args) => {
    const result = originalReorder(...args); accepted++;
    if (!holdNext) return result;
    holdNext = false; return new Promise(resolve => { held = () => { held = undefined; resolve(result); }; });
  };
  const plan = ai.generationPlans.save(id, { prompt: "已确认方案不能被消息附件排序改动", count: 2, materials: ["second.png", "first.png"].map(name => ({ kind: "file", path: path.join(content, name), containsPerson: false })) }, 0);
  store.saveMessage({ id: require("node:crypto").randomUUID(), conversationId: id, role: "user", text: "历史消息附件不可重新排序", status: "completed", createdAt: stamp, attachments });
  dialog.showMessageBox = async () => { confirmations++; throw Error("No paid or filesystem confirmation expected"); };
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: stamp }) }, {}, { kick() { confirmations++; throw Error("No generation"); } }, {});
  const dispose = registerAiIpc(window, ai);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  const stats = () => ({ conversation: store.getConversation(id), messages: store.get(id).messages, plan: store.generationPlan(id), project: core.getProject(project.id), jobs: core.listJobs().length, network, subprocesses, confirmations, accepted, holding: Boolean(held), runtime: { electron: process.versions.electron, node: process.versions.node } });
  globalThis.fixture = {
    initial: () => ({ id, attachments, plan, project: core.getProject(project.id) }), stats,
    holdNext: () => { assert.equal(held, undefined); holdNext = true; }, release: () => { assert.ok(held); held(); },
    drift: () => { const ids = ai.attachments.forSend(id).map(item => item.id); return originalReorder(id, { expectedIds: ids, attachmentIds: [...ids].reverse() }); },
    shutdown: async () => { held?.(); dispose(); await ai.shutdown(); db.close(); const reopened = new XinyingDatabase(paths.databasePath); try { const read = new AiStore(reopened, { available: () => false }); return { conversation: read.getConversation(id), plan: read.generationPlan(id), messages: read.get(id).messages }; } finally { reopened.close(); } },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
