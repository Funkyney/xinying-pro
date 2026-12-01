const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module"), crypto = require("node:crypto");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, generationAttempts = 0, pickers = 0, accept = false;
let syntheticDownload = null, downloadMode = "complete", downloadRequests = 0, downloadCancelled = 0, downloadReading = false;
const remoteUrl = "https://blueai-video-global.bluemediacdn.com/fixture-original.png";
globalThis.fetch = async (input, options) => {
  if (String(input) !== remoteUrl || !syntheticDownload) { network++; throw Error("No network requests"); }
  assert.equal(options.redirect, "manual"); assert.equal(options.credentials, "omit"); assert.equal(options.headers.Authorization, undefined); assert.equal(options.headers.Cookie, undefined);
  downloadRequests++; downloadReading = false;
  if (downloadMode === "stalled") return new Response(new ReadableStream({ pull() { downloadReading = true; }, cancel() { downloadCancelled++; } }, { highWaterMark: 0 }), { headers: { "content-type": "image/png" } });
  return new Response(syntheticDownload, { headers: { "content-type": "image/png", "content-length": String(syntheticDownload.length) } });
};
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = () => { network++; throw Error("No network requests"); }; }
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = () => { subprocesses++; throw Error("No subprocesses"); };
const load = file => require(path.join(repo, "dist-electron", file));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
const profile = path.join(temporary, "profile"); fs.mkdirSync(profile); app.setPath("userData", profile); app.setPath("sessionData", profile);
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => { if (/^https?:/.test(details.url)) { network++; callback({ cancel: true }); } else callback({}); });
  const paths = createAppPaths(path.join(temporary, "data")), content = path.join(temporary, "content"), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const store = new AiStore(db, { available: () => false, encrypt() { throw Error("No key"); }, decrypt() { throw Error("No key"); } });
  const ai = new AiDirectorService(store, new AiRuntime(path.join(temporary, "private-engine")), undefined, core, null);
  const project = core.createProject({ name: "成片延续 · 本机引用验收", prompt: "工作台原稿保持不变", platformProjectId: "fixture-catalog" });
  const reference = core.addReferences(project.id, [path.join(content, "产品参考.png")])[0];
  const outputPath = path.join(paths.outputsDir, "成片原图.png"); fs.copyFileSync(path.join(content, "产品参考.png"), outputPath);
  const stamp = new Date().toISOString();
  const result = { id: "fixture-result", projectId: project.id, platformProjectId: "fixture-catalog", platformTaskId: "fixture-task", jobId: null, source: "personal", mediaKind: "image", name: "成片原图.png", prompt: "原生成提示词不是授权", outputUrl: null, previewUrl: null, outputPath, marked: false, available: true, createdAt: stamp, lastSeenAt: stamp };
  core.syncPlatformResults(project.id, [result, { ...result, id: "fixture-not-downloaded", platformTaskId: "fixture-task-2", name: "未下载的成片.png", outputPath: null },
    { ...result, id: "fixture-remote-original", platformTaskId: "fixture-task-3", name: "远程成片原图.png", outputPath: null, outputUrl: remoteUrl }]);
  const originalResults = core.listResults(project.id); syntheticDownload = fs.readFileSync(outputPath);
  const originalProject = core.getProject(project.id), originalReferences = core.listReferences(project.id);
  const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"), originalHashes = [reference.filePath, outputPath].map(hash);
  const id = store.create(project.id).conversation.id; store.update(id, { title: "已有结果继续创作", draft: "尚未发送的导演草稿", skillName: null });
  ai.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
  dialog.showOpenDialog = async (_window, options) => {
    assert.ok(["复制原件到工作区并引用（不上传、不生成）", "下载心影原件到工作区并引用（不发送模型、不生成）"].includes(options.title)); pickers++;
    return { canceled: !accept, filePaths: accept ? [content] : [] };
  };
  dialog.showMessageBox = async () => { generationAttempts++; throw Error("No generation, script or permission dialog"); };
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: stamp }) }, {}, { kick() { generationAttempts++; throw Error("No generation"); } }, {});
  const dispose = registerAiIpc(window, ai); ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  globalThis.projectMediaFixture = {
    id, projectId: project.id, accept: () => { accept = true; }, reject: () => { accept = false; },
    stall: () => { downloadMode = "stalled"; }, complete: () => { downloadMode = "complete"; },
    downloadState: () => ({ downloadRequests, downloadCancelled, downloadReading }),
    stats: () => {
      assert.deepEqual(core.getProject(project.id), originalProject); assert.deepEqual(core.listReferences(project.id), originalReferences);
      assert.deepEqual([reference.filePath, outputPath].map(hash), originalHashes);
      assert.deepEqual(core.listResults(project.id), originalResults);
      const conversation = store.getConversation(id), copies = conversation.draftAttachments ?? [];
      return { network, subprocesses, generationAttempts, pickers, downloadRequests, downloadCancelled, resultsUnchanged: true, jobs: core.listJobs().length, conversation,
        copyHashes: copies.map(item => hash(item.path)), originalHashes, originalProjectUnchanged: true, referencesUnchanged: true,
        originalsUnchanged: true, copiesInWorkspace: copies.every(item => path.dirname(item.path) === content) };
    },
    shutdown: async () => {
      dispose(); await ai.shutdown(); const before = store.getConversation(id); db.close();
      const reopened = new XinyingDatabase(paths.databasePath), persisted = new AiStore(reopened, { available: () => false, encrypt: x => x, decrypt: x => x }).getConversation(id);
      assert.deepEqual(persisted, before); reopened.close(); return { sqliteReopened: true, attachments: before.draftAttachments.length };
    },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { console.error(error); app.exit(1); });
app.on("window-all-closed", () => app.quit());
