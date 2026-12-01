const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os"), Module = require("node:module");
const { createHash } = require("node:crypto"), { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir())); assert.match(path.basename(temporary), /^xinying-backup-inspection-native-/);
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, engineStarts = 0, backupStarts = 0;
const noNetwork = () => { network++; throw Error("No external requests"); }; globalThis.fetch = noNetwork;
for (const name of ["node:http", "node:https"]) { const api = require(name); api.get = api.request = noNetwork; }
const threads = require("node:worker_threads"), NativeWorker = threads.Worker, workers = [];
threads.Worker = class extends NativeWorker {
  constructor(entry, options) {
    super(entry, options); const record = { entry: path.basename(entry), exited: false, code: null }; workers.push(record);
    this.once("exit", code => { record.exited = true; record.code = code; });
  }
};
const load = file => require(path.join(repo, "dist-electron", file));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
const { AppActivityGate } = load("main/app-activity.js"), { AppQuitCoordinator } = load("main/app-quit.js"), { RendererQuitBarrier } = load("main/renderer-quit.js");
const { registerManagedBackupIpc } = load("main/managed-backup-ipc.js"), { createManagedDataBackup } = load("main/managed-data-backup.js");
const { runManagedInspectionWorker } = load("main/managed-inspection-runner.js"), { captureRendererRecovery } = load("shared/renderer-recovery.js");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function hashes(root) {
  const result = {}; const visit = relative => { for (const item of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const name = path.join(relative, item.name); if (item.isDirectory()) visit(name); else result[name] = hash(path.join(root, name));
  } }; visit(""); return result;
}
fs.mkdirSync(path.join(temporary, "profile")); app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "profile"));
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({}); });
  // Closed, independent synthetic backup source: no app runtime or writer.
  const source = path.join(temporary, "backup-source"), archive = path.join(temporary, "archive-v2"), oldArchive = path.join(temporary, "archive-v1"), corruptArchive = path.join(temporary, "archive-corrupt"); fs.mkdirSync(source);
  const sourceDb = new XinyingDatabase(path.join(source, "xinying.sqlite3")); sourceDb.db.exec("CREATE TABLE fixture_private(value TEXT); INSERT INTO fixture_private VALUES ('PRIVATE_SYNTHETIC_PROMPT_DO_NOT_RETURN')"); sourceDb.close();
  for (const [relative, text] of Object.entries({ "assets/reference.txt": "private reference", "ai-chat-attachments/one/attachment.txt": "private attachment", "ai-director/engine/skills/test/SKILL.md": "private skill", "ai-director/workspace/prompt.txt": "private prompt", "unknown-note.txt": "not included" })) {
    const target = path.join(source, relative); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, text);
  }
  const control = { signal: new AbortController().signal, assertIdle() {} }, rendererRecovery = captureRendererRecovery({ length: 0, key: () => null, getItem: () => null });
  await createManagedDataBackup(source, archive, { ...control, rendererRecovery }); await createManagedDataBackup(source, oldArchive, control); await createManagedDataBackup(source, corruptArchive, { ...control, rendererRecovery });
  fs.writeFileSync(path.join(corruptArchive, "payload/assets/reference.txt"), "corrupted");
  const retainedSource = path.join(temporary, "retained-source-offline"); fs.renameSync(source, retainedSource);
  const before = { archive: hashes(archive), oldArchive: hashes(oldArchive), corruptArchive: hashes(corruptArchive), retainedSource: hashes(retainedSource) };
  const paths = createAppPaths(path.join(temporary, "live-data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const codec = { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } };
  const store = new AiStore(db, codec), conversation = store.create().conversation; store.update(conversation.id, { draft: "LIVE_SAVED_DRAFT_MUST_REMAIN", title: "本地核对测试" });
  const runtime = new AiRuntime(path.join(paths.dataDir, "ai-director")); runtime.launch = () => { engineStarts++; throw Error("No engines"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null), activity = new AppActivityGate();
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  const barrier = new RendererQuitBarrier(() => window), stats = { choices: 0, confirmations: 0, inspectionRequests: 0, heldCancelled: 0, otherOperations: 0, freezeActive: null, freezeInspectionActive: null, finalized: 0, realCancellation: false };
  let selection = null, holdNext = false, holding = false, quitOnProgress = false, inspectionActive = 0;
  const trace = (event, detail = {}) => fs.appendFileSync(path.join(temporary, "inspection-trace.jsonl"), JSON.stringify({ time: new Date().toISOString(), event, inspectionActive, active: activity.active, ...detail }) + "\n");
  const nativeSend = window.webContents.send.bind(window.webContents);
  window.webContents.send = (channel, ...args) => { if (channel === IPC.managedBackupInspectionChanged) trace("publish", { phase: args[0].phase }); return nativeSend(channel, ...args); };
  dialog.showOpenDialog = async (_owner, options) => { assert.deepEqual(options.properties, ["openDirectory"]); stats.choices++; return { canceled: !selection, filePaths: selection ? [selection] : [] }; };
  dialog.showMessageBox = async () => { stats.confirmations++; throw Error("Read-only inspection must not request shutdown approval"); };
  const disposeAi = registerAiIpc(window, ai, activity);
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: new Date().toISOString() }) }, {}, {},
    { status: () => ({ configured: false, source: "none", maskedKey: null, secureStorageAvailable: false, model: "jev-latest" }) }, undefined, activity);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.officialMcpStatus, () => ({ connected: false, connecting: false, enabled: false, secureStorageAvailable: false, runtimeAvailable: false, busy: false, accountLabel: "", projectName: "", remoteProjectId: "", sessionId: "", lastRoute: "" }));
  const coordinator = new AppQuitCoordinator({
    flush: async () => { if (!activity.frozen) await barrier.flush(); }, prepare: () => activity.freeze(),
    drain: async () => { await Promise.all([ai.shutdown(), core.shutdownResultEdits(), activity.drain()]); activity.assertIdle(); assert.ok(workers.every(item => item.exited)); },
    finalize: () => {
      assert.equal(activity.active, 0); assert.equal(core.listJobs().length, 0); assert.equal(store.getConversation(conversation.id).draft, "LIVE_SAVED_DRAFT_MUST_REMAIN");
      assert.equal(db.db.pragma("integrity_check", { simple: true }), "ok"); stats.finalized++; disposeAi(); db.close();
      const reopened = new XinyingDatabase(paths.databasePath); try { assert.equal(new AiStore(reopened, codec).getConversation(conversation.id).draft, "LIVE_SAVED_DRAFT_MUST_REMAIN"); } finally { reopened.close(); }
    }, quit: () => {
      assert.equal(network, 0); assert.equal(engineStarts, 0); assert.equal(backupStarts, 0); assert.equal(stats.confirmations, 0); assert.ok(stats.freezeActive >= 1); assert.equal(stats.freezeInspectionActive, 1); assert.equal(inspectionActive, 0); assert.equal(stats.realCancellation, true);
      assert.ok(workers.length >= 5 && workers.every(item => item.exited && item.entry === "managed-inspection-worker.js" && item.code === 0));
      assert.deepEqual({ archive: hashes(archive), oldArchive: hashes(oldArchive), corruptArchive: hashes(corruptArchive), retainedSource: hashes(retainedSource) }, before);
      fs.writeFileSync(path.join(temporary, "completed.json"), JSON.stringify({ ...stats, workers, network, engineStarts, backupStarts, jobs: 0, originalUnavailable: !fs.existsSync(source), archivesUnchanged: true, sourceUnchanged: true, draftPreserved: true, databaseReopened: true, active: activity.active, runtime: { node: process.versions.node, electron: process.versions.electron } }, null, 2));
      app.quit();
    }, failed: error => { throw error; },
  });
  app.on("before-quit", event => coordinator.beforeQuit(event)); window.on("close", event => { if (!coordinator.canClose) { event.preventDefault(); app.quit(); } });
  registerManagedBackupIpc(window, paths.dataDir, activity, coordinator, async () => { backupStarts++; throw Error("No backup or restore in review fixture"); }, () => barrier.recoverySnapshot(), async (directory, check) => {
    stats.inspectionRequests++; inspectionActive++; const call = stats.inspectionRequests; trace("runner-start", { call });
    check.signal.addEventListener("abort", () => trace("runner-abort", { call }), { once: true });
    try {
      if (holdNext) {
        holdNext = false; holding = true;
        // Explicit synthetic PRE-READ hold for deterministic UI cancellation;
        // separately exercise an actual worker cancellation below and on quit.
        await new Promise((resolve, reject) => { const cancel = () => { holding = false; stats.heldCancelled++; reject(Error("Synthetic pre-read hold cancelled")); }; check.signal.addEventListener("abort", cancel, { once: true }); if (check.signal.aborted) cancel(); });
      }
      return await runManagedInspectionWorker(directory, { ...check, progress: progress => {
        check.progress(progress);
        if (quitOnProgress) { quitOnProgress = false; stats.freezeActive = activity.active; stats.freezeInspectionActive = inspectionActive; activity.freeze(); assert.equal(check.signal.aborted, true); app.quit(); }
      } });
    } finally { inspectionActive--; trace("runner-settled", { call }); }
  });
  globalThis.fixture = {
    select: name => { selection = name === "v2" ? archive : name === "v1" ? oldArchive : name === "corrupt" ? corruptArchive : null; },
    hold: () => { holdNext = true; }, stats: () => ({ ...stats, holding, frozen: activity.frozen, active: activity.active, inspectionActive, workers }),
    otherOperation: () => activity.run(() => { stats.otherOperations++; return core.listProjects().length; }),
    verifyRealCancellation: async () => {
      const controller = new AbortController(); let progress = 0;
      await assert.rejects(runManagedInspectionWorker(archive, { signal: controller.signal, assertCurrent() {}, progress: () => { progress++; controller.abort(); } }));
      assert.ok(progress > 0); assert.ok(workers.every(item => item.exited)); stats.realCancellation = true;
    },
    quitAtActualProgress: () => { selection = archive; quitOnProgress = true; },
    cleanup: async () => { app.removeAllListeners("before-quit"); activity.freeze(); disposeAi(); await ai.shutdown(); await activity.drain(); if (db.db.open) db.close(); window.destroy(); app.exit(1); },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
