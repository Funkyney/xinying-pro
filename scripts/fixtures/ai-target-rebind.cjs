// Isolated renderer/preload/IPC/SQLite fixture. No production main or profile.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2);
assert.ok(path.basename(temporary).startsWith("xinying-rebind-ui-"));
for (const name of ["userData", "sessionData"]) {
  const location = path.join(temporary, name); fs.mkdirSync(location); app.setPath(name, location);
}
app.setAppLogsPath(path.join(temporary, "logs")); app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
const load = file => require(path.join(repo, "dist-electron", file));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerAiIpc } = load("main/ai/ipc.js"), { registerIpcHandlers } = load("main/ipc-handlers.js"), { IPC } = load("shared/ipc.js");
let network = 0, subprocesses = 0, dialogs = 0, remoteSwitches = 0;
globalThis.fetch = async () => { network++; throw Error("No external API requests allowed"); };
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = () => { subprocesses++; throw Error("No subprocesses allowed"); };
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((request, callback) => {
    if (/^https?:/.test(request.url)) { network++; callback({ cancel: true }); } else callback({});
  });
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const store = new AiStore(db, { available: () => false });
  const original = core.createProject({ name: "原项目 A", mode: "text-to-video", prompt: "A 的工作台草稿", platformWorkspaceId: "space-a", platformProjectId: "catalog-a", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-a&sessionId=session-a" });
  const selected = core.createProject({ name: "新选的 MCP 项目 B", mode: "text-to-video", prompt: "B 的工作台草稿", platformWorkspaceId: "space-b", platformProjectId: "catalog-b", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-b&sessionId=session-b" });
  // The app chooses its newest local workbench on boot. Keep A's existing
  // Director chat open while B is selected, without any remote account switch.
  db.db.prepare("UPDATE projects SET updated_at='2099-01-01T00:00:00.000Z' WHERE id=?").run(selected.id);
  const id = store.create(original.id).conversation.id, sibling = store.create(original.id).conversation.id;
  store.update(id, { title: "继续使用原来的导演对话", draft: "保留输入框中的文字" });
  store.update(sibling, { title: "不可改绑的其他对话" });
  store.saveMessage({ id: require("node:crypto").randomUUID(), conversationId: id, role: "user", text: "之前的聊天历史必须保留", status: "completed", createdAt: new Date().toISOString() });
  const runtime = new AiRuntime(path.join(temporary, "private-ai")); runtime.launch = () => { throw Error("No model engine allowed"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null);
  store.ensureGenerationModels(id); store.ensureGenerationModels(sibling);
  ai.generationTargets.state(id); ai.generationTargets.state(sibling);
  ai.generationTargets.configure({ conversations: async () => [], open: async () => { remoteSwitches++; throw Error("No remote switch allowed"); } });
  ai.configureGenerationExecution(core, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 1500, sleep: async () => {
    // Synthetic executor receipts only. Never call an actual official gateway.
    for (const job of core.listJobsByKind("generation").filter(job => job.status === "queued")) core.updateJob(job.id, { status: "running", platformTaskId: `official:fixture-${job.id}` });
  } });
  const plan = ai.generationPlans.save(id, { prompt: "长提示词。\n".repeat(5000), count: 1, materials: [], settings: { mode: "text-to-video" } }, 0);
  core.syncPlatformCatalog({ workspaces: [original, selected].map((p, index) => ({ id: p.platformWorkspaceId, name: p.name + "空间", kind: "team", description: "", available: true, isCurrent: index === 0, sortOrder: index, lastSeenAt: "" })),
    projects: [original, selected].map((p, index) => ({ id: p.platformProjectId, workspaceId: p.platformWorkspaceId, name: p.name, shortId: p.platformProjectId, remoteId: new URL(p.platformUrl).searchParams.get("projectId"), homeUrl: p.platformUrl, available: true, isCurrent: index === 0, sortOrder: index, lastSeenAt: "" })),
    currentProjectId: original.platformProjectId, currentWorkspaceId: original.platformWorkspaceId, syncedAt: "", customerOptions: [], creationTypeOptions: [] });
  core.selectGenerationProject(original.id);
  const originalBefore = core.getProject(original.id), selectedBefore = core.getProject(selected.id);
  const siblingBefore = store.getConversation(sibling);
  dialog.showMessageBox = async () => { dialogs++; throw Error("No extra generation confirmation expected"); };
  const window = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  const official = {
    clientSessionState: () => ({ source: "official-mcp", status: "logged-in", url: "", checkedAt: "" }),
    status: async () => ({ connected: true }), boundConversation: () => null, knownConversations: () => [],
    selectPlatformProject: async (catalogId, localId) => {
      const p = core.listProjects().find(p => p.platformProjectId === catalogId && (!localId || p.id === localId));
      assert.ok(p); remoteSwitches++; return core.selectGenerationProject(p.id);
    },
  };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, {}, { kick() { throw Error("No actual worker allowed"); } }, {}, official, undefined,
    action => ai.generationTargets.sharedSelection(action));
  const dispose = registerAiIpc(window, ai);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  let closed = false;
  globalThis.fixture = {
    initial: () => ({ id, sibling, selected: selected.id, plan }),
    requestGeneration: () => ai.generationSubmissions.request(id, store.generationPlan(id).revision),
    stats: () => ({ conversation: store.getConversation(id), sibling: store.getConversation(sibling), siblingBefore, plan: store.generationPlan(id),
      messages: store.get(id).messages, original: core.getProject(original.id), originalBefore, selected: core.getProject(selected.id), selectedBefore,
      submission: ai.generationSubmissions.latest(id), jobs: core.listJobs(), current: core.currentGenerationProject()?.id, network, subprocesses, dialogs, remoteSwitches }),
    shutdown: async () => { if (closed) return; closed = true; dispose(); await ai.shutdown(); db.close(); },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
