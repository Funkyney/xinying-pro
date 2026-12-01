const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module"), { createHash } = require("node:crypto");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary, mode] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, engineStarts = 0;
globalThis.fetch = async () => { network++; throw Error("No external requests"); };
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = () => { network++; throw Error("No external requests"); }; }
const load = file => require(path.join(repo, "dist-electron", file));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
const { AppActivityGate } = load("main/app-activity.js"), { AppQuitCoordinator } = load("main/app-quit.js"), { RendererQuitBarrier } = load("main/renderer-quit.js");
const { registerManagedBackupIpc } = load("main/managed-backup-ipc.js"), { runManagedBackupWorker } = load("main/managed-backup-runner.js");
const { RENDERER_RECOVERY_FILE, parseRendererRecovery } = load("shared/renderer-recovery.js");
const recoverySeed = { "xinying:ai-plan-draft:v1:fixture": "待保存方案原文\r\n{partial json", "xinying:studio-handoff-pending:v1:fixture": "opaque original handoff request", "xinying:result-image-edit:v1:fixture": '{"attempted":true,"requestId":"original-do-not-replay"}' };
fs.mkdirSync(path.join(temporary, "profile")); app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "profile"));
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({}); });
  const paths = createAppPaths(path.join(temporary, "data")), parent = path.join(temporary, "backups"); fs.mkdirSync(parent);
  const original = path.join(paths.assetsDir, "synthetic-reference.txt"), bytes = "Synthetic original must remain byte-identical.\n"; fs.writeFileSync(original, bytes);
  const db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths), store = new AiStore(db, { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } });
  const conversation = store.create().conversation; store.update(conversation.id, { title: "备份窗口测试", draft: "应进入备份的已落库草稿" });
  const runtime = new AiRuntime(path.join(paths.dataDir, "ai-director")); runtime.launch = () => { engineStarts++; throw Error("No model launch"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null), activity = new AppActivityGate();
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const barrier = new RendererQuitBarrier(() => window), stats = { choices: 0, confirmations: 0, freezes: 0, copies: 0, finalized: 0, exits: 0, backupFailures: 0 };
  let approve = false, cancelChoose = true, releaseCopy, summary, copyControl, threadCancellationVerified = false, rejectFlushOnce = mode === "draft-failure";
  dialog.showOpenDialog = async () => { stats.choices++; return { canceled: cancelChoose, filePaths: cancelChoose ? [] : [parent] }; };
  dialog.showMessageBox = async (_window, input) => { assert.equal(input.defaultId, 0); assert.equal(input.cancelId, 0); assert.match(input.detail, /未额外加密/); stats.confirmations++; return { response: approve ? 1 : 0 }; };
  const disposeAi = registerAiIpc(window, ai, activity);
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: new Date().toISOString() }) }, {}, {}, {}, undefined, activity);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  const coordinator = new AppQuitCoordinator({
    // Only this extra scenario injects a pre-freeze flush failure. The separate
    // app-quit fixture verifies actual blocked renderer draft writes.
    flush: async captureRecovery => { if (rejectFlushOnce) { rejectFlushOnce = false; throw Error("Synthetic pre-freeze draft failure"); } if (!activity.frozen) await barrier.flush(captureRecovery); }, prepare: () => { activity.freeze(); stats.freezes++; },
    drain: async () => { await Promise.all([ai.shutdown(), core.shutdownResultEdits(), activity.drain()]); activity.assertIdle(); },
    finalize: () => { stats.finalized++; assert.equal(activity.active, 0); assert.equal(core.listJobs().length, 0); disposeAi(); db.close(); },
    quit: () => {
      stats.exits++; assert.equal(fs.readFileSync(original, "utf8"), bytes); assert.equal(network, 0); assert.equal(engineStarts, 0);
      if (mode !== "cancel") {
        assert.ok(summary); assert.equal(stats.copies, 1); const manifest = JSON.parse(fs.readFileSync(path.join(summary.directory, "manifest.json"), "utf8"));
        assert.equal(manifest.scope, "managed-state-not-complete-app");
        assert.equal(manifest.version, 2);
        const recovery = parseRendererRecovery(JSON.parse(fs.readFileSync(path.join(summary.directory, "payload", RENDERER_RECOVERY_FILE), "utf8")));
        for (const [key, value] of Object.entries(recoverySeed)) assert.equal(recovery.entries.find(entry => entry.key === key)?.value, value);
        assert.ok(recovery.excludedEntries >= 2); assert.equal(recovery.entries.some(entry => /compliance|api-key/.test(entry.key)), false);
        assert.equal(fs.readFileSync(path.join(summary.directory, "payload/assets/synthetic-reference.txt"), "utf8"), bytes);
        const Sqlite = require("better-sqlite3"), backup = new Sqlite(path.join(summary.directory, "payload/xinying.sqlite3"), { readonly: true });
        try { assert.equal(JSON.parse(backup.prepare("SELECT data_json FROM ai_conversations WHERE id = ?").get(conversation.id).data_json).draft, "应进入备份的已落库草稿"); } finally { backup.close(); }
      } else { assert.equal(stats.copies, 1); assert.equal(summary, undefined); assert.equal(stats.backupFailures, 1); }
      fs.writeFileSync(path.join(temporary, "completed.json"), JSON.stringify({ mode, ...stats, network, engineStarts, threadCancellationVerified, originalSha256: createHash("sha256").update(bytes).digest("hex"),
        originalUnchanged: true, summary, actualWorker: mode !== "cancel", rendererRecoveryVerified: mode !== "cancel", syntheticPreFreezeFailure: mode === "draft-failure", runtime: { electron: process.versions.electron, node: process.versions.node } }));
      app.quit();
    }, failed: () => { stats.backupFailures++; if (!activity.frozen) barrier.cancel(); },
  });
  app.on("before-quit", event => coordinator.beforeQuit(event)); window.on("close", event => { if (!coordinator.canClose) { event.preventDefault(); app.quit(); } });
  registerManagedBackupIpc(window, paths.dataDir, activity, coordinator, async (source, destination, control) => {
    stats.copies++; copyControl = control; control.assertIdle();
    // This synthetic pre-copy hold is for deterministic screenshots/cancel UI.
    // Success then runs the actual worker; cancellation here is not represented
    // as cancellation of an already copying thread.
    await new Promise((resolve, reject) => { releaseCopy = resolve; control.signal.addEventListener("abort", () => reject(Error("Synthetic pre-copy cancellation")), { once: true }); });
    summary = await runManagedBackupWorker(source, destination, control); return summary;
  }, () => barrier.recoverySnapshot());
  // Independently verify actual worker cancellation, not just the UI hold. The
  // source is synthetic and unchanged; no app work has started in this host.
  const cancelled = new AbortController();
  await assert.rejects(runManagedBackupWorker(paths.dataDir, path.join(parent, "cancelled-worker"), { signal: cancelled.signal, assertIdle() {}, progress: () => cancelled.abort() }));
  threadCancellationVerified = true;
  globalThis.fixture = { recoverySeed: () => recoverySeed, choose: value => { cancelChoose = !value; }, approve: value => { approve = value; }, release: () => releaseCopy(),
    stats: () => ({ ...stats, frozen: activity.frozen, active: activity.active, copying: Boolean(copyControl), threadCancellationVerified }),
    cleanup: async () => { app.removeAllListeners("before-quit"); releaseCopy?.(); disposeAi(); await ai.shutdown(); if (db.db.open) db.close(); window.destroy(); app.exit(1); } };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
