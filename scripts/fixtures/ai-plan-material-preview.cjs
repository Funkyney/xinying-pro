const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), Module = require("node:module"), { createHash } = require("node:crypto");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), content = path.join(temporary, "content"), originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, rejectedProcesses = 0, generationAttempts = 0, previewCalls = 0, thumbnailCalls = 0, pendingPreviews = 0;
const mediaProcesses = [], exits = [], active = new Set(), hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
globalThis.fetch = async () => { network++; throw Error("External network forbidden"); };
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = () => { network++; throw Error("External network forbidden"); }; }
const processes = require("node:child_process"), spawn = processes.spawn;
for (const name of ["spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) processes[name] = () => { rejectedProcesses++; throw Error("Unapproved subprocess forbidden"); };
processes.spawn = (executable, args, options) => {
  const name = path.basename(executable), expected = path.join(repo, "vendor/media-tools/win32-x64", name);
  assert.ok(["ffmpeg.exe", "ffprobe.exe"].includes(name)); assert.equal(executable, expected);
  assert.equal(options.shell, false); assert.equal(options.windowsHide, true); assert.equal(options.cwd, path.dirname(expected));
  assert.ok(Object.keys(options.env).every(key => ["SystemRoot", "WINDIR", "TEMP", "TMP", "LANG", "LC_ALL"].includes(key)));
  assert.equal(args[args.indexOf("-protocol_whitelist") + 1], "file,pipe");
  const source = name === "ffprobe.exe" ? args.at(-1) : args[args.indexOf("-i") + 1];
  const sourceDir = path.dirname(source);
  assert.equal(path.dirname(sourceDir), os.tmpdir()); assert.ok(path.basename(sourceDir).startsWith("xinying-ai-media-"));
  assert.ok([hash(path.join(content, "动作.mp4")), hash(path.join(content, "声音.wav"))].includes(hash(source)));
  if (name === "ffmpeg.exe") {
    assert.equal(args[args.indexOf("-frames:v") + 1], "1");
    const destination = args.at(-1); assert.equal(path.basename(destination), "endpoint.jpg");
    assert.equal(path.dirname(path.dirname(destination)), os.tmpdir()); assert.ok(path.basename(path.dirname(destination)).startsWith("xinying-ai-endpoint-"));
  }
  const child = spawn(executable, args, options), record = { name, code: null, signal: null, closed: false }; mediaProcesses.push(record); active.add(child);
  exits.push(new Promise(resolve => child.once("close", (code, signal) => { Object.assign(record, { code, signal, closed: true }); active.delete(child); resolve(); })));
  return child;
};
const load = file => require(path.join(repo, "dist-electron", file));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
const profile = path.join(temporary, "profile"); fs.mkdirSync(profile); app.setPath("userData", profile); app.setPath("sessionData", profile);
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({}); });
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths), stamp = new Date().toISOString();
  const project = core.createProject({ name: "素材方案本机核对", prompt: "工作台原稿不得被预览改动", platformWorkspaceId: "space", platformProjectId: "catalog",
    platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" });
  const store = new AiStore(db, { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } });
  const runtime = new AiRuntime(path.join(paths.dataDir, "ai-director")); runtime.launch = () => { rejectedProcesses++; throw Error("Model engine forbidden"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null), id = store.create(project.id).conversation.id;
  store.update(id, { title: "导演方案 · 素材预览" }); ai.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
  const input = { prompt: "  @图1 产品\r\n@视频1 动作参考\r\n@音频1 节奏，不改顺序与原文。\n", count: 3,
    materials: ["参考.png", "动作.mp4", "声音.wav"].map(name => ({ kind: "file", path: path.join(content, name), containsPerson: false })) };
  ai.generationPlans.save(id, input, 0);
  let holdImage = false, heldImage;
  const originalImage = ai.workspace.viewImage.bind(ai.workspace); ai.workspace.viewImage = async (...args) => {
    if (holdImage) { holdImage = false; await new Promise(resolve => { heldImage = resolve; }); }
    return originalImage(...args);
  };
  const originalPreview = ai.generationPlans.previewMaterial.bind(ai.generationPlans); ai.generationPlans.previewMaterial = async (...args) => {
    if (args[1].thumbnail) thumbnailCalls++; else previewCalls++;
    pendingPreviews++; try { return await originalPreview(...args); } finally { pendingPreviews--; }
  };
  let picks = null;
  dialog.showMessageBox = async () => { generationAttempts++; throw Error("No permission, mutation or paid dialogs expected"); };
  dialog.showOpenDialog = async () => { assert.ok(picks, "Unexpected native picker"); const files = picks; picks = null; return { canceled: !files.length, filePaths: files }; };
  const window = new BrowserWindow({ width: 1200, height: 900, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, {}, { kick() { generationAttempts++; throw Error("No generation"); } }, {});
  const dispose = registerAiIpc(window, ai); ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  globalThis.fixture = {
    initial: () => ({ id, plan: store.generationPlan(id), workbench: core.getProject(project.id) }),
    pick: names => { assert.ok(names.every(name => name === path.basename(name) && fs.statSync(path.join(content, name)).isFile())); picks = names.map(name => path.join(content, name)); },
    holdImage: () => { assert.equal(heldImage, undefined); holdImage = true; },
    releaseImage: () => { assert.ok(heldImage); const finish = heldImage; heldImage = undefined; finish(); },
    push: () => { const next = ai.generationPlans.save(id, { ...input, prompt: "新方案：旧预览回执不能覆盖此版本。" }, store.generationPlan(id).revision); ai.emit("event", { type: "generation-plan", conversationId: id, plan: next }); return next; },
    stats: () => new Promise((resolve, reject) => setImmediate(() => { try { resolve({ previewCalls, thumbnailCalls, pendingPreviews, heldImage: Boolean(heldImage), network, rejectedProcesses, generationAttempts,
      mediaProcesses, activeProcesses: active.size, jobs: core.listJobs().length, workbench: core.getProject(project.id), references: core.listReferences(project.id).length,
      plan: store.generationPlan(id), grant: store.getConversation(id).workspace, runtime: { electron: process.versions.electron, node: process.versions.node } }); } catch (error) { reject(error); } })),
    shutdown: async () => {
      heldImage?.(); heldImage = undefined; dispose(); await ai.shutdown(); await Promise.all(exits); assert.equal(active.size, 0); db.close();
      const reopened = new XinyingDatabase(paths.databasePath);
      try { assert.equal(reopened.db.pragma("integrity_check", { simple: true }), "ok"); return new AiStore(reopened, { available: () => false }).generationPlan(id); } finally { reopened.close(); }
    },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
