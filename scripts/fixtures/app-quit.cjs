const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), load = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return load.call(this, request, parent, isMain);
};
let networkCalls = 0, engineStarts = 0;
globalThis.fetch = async () => { networkCalls++; throw Error("External network is forbidden"); };
for (const name of ["node:http", "node:https"]) { const network = require(name); network.request = network.get = () => { networkCalls++; throw Error("External network is forbidden"); }; }
const compiled = file => require(path.join(repo, "dist-electron", file));
const { createAppPaths } = compiled("core/paths.js"), { XinyingDatabase } = compiled("core/database.js"), { XinyingService } = compiled("core/service.js");
const { AiStore } = compiled("main/ai/store.js"), { AiRuntime } = compiled("main/ai/runtime.js"), { AiDirectorService } = compiled("main/ai/service.js");
const { registerIpcHandlers } = compiled("main/ipc-handlers.js"), { registerAiIpc } = compiled("main/ai/ipc.js");
const { AppActivityGate } = compiled("main/app-activity.js"), { RendererQuitBarrier } = compiled("main/renderer-quit.js"), { AppQuitCoordinator } = compiled("main/app-quit.js");
const { IPC } = compiled("shared/ipc.js");
const profile = path.join(temporary, "profile"); fs.mkdirSync(profile);
app.setPath("userData", profile); app.setPath("sessionData", profile); app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-renderer-backgrounding");
dialog.showMessageBox = async () => { throw Error("No native paid/file approval expected"); };

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { networkCalls++; done({ cancel: true }); } else done({}); });
  const paths = createAppPaths(path.join(temporary, "synthetic-data"));
  const db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const store = new AiStore(db, { available: () => false, encrypt: () => { throw Error("No credentials"); }, decrypt: () => { throw Error("No credentials"); } });
  const runtime = new AiRuntime(path.join(temporary, "private-engine")); runtime.launch = () => { engineStarts++; throw Error("No model calls expected"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null), activity = new AppActivityGate();
  const project = core.createProject({ name: "隔离退出验证", mode: "text-to-video" }), conversation = store.create().conversation;
  store.update(conversation.id, { title: "退出前草稿验证", draft: "initial synthetic draft" });
  const window = new BrowserWindow({ width: 1280, height: 900, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const barrier = new RendererQuitBarrier(() => window), stats = { flushFailures: 0, freezes: 0, finalized: 0, blockedNativeCloses: 0, paidTasks: 0 };
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: new Date().toISOString() }) }, {}, {}, {}, undefined, activity);
  const dispose = registerAiIpc(window, ai, activity); ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  let blockDraftWrites = false, releaseOperation;
  const updateConversation = store.update.bind(store), updateProject = core.updateProject.bind(core);
  store.update = (id, input) => { if (blockDraftWrites && input.draft !== undefined) throw Error("synthetic draft write blocked"); return updateConversation(id, input); };
  core.updateProject = (id, patch, guard) => patch.prompt === "synthetic held operation" ? new Promise(resolve => { releaseOperation = () => resolve(updateProject(id, patch, guard)); }) : updateProject(id, patch, guard);
  const coordinator = new AppQuitCoordinator({
    flush: async () => { if (!activity.frozen) await barrier.flush(); },
    prepare: () => { activity.freeze(); stats.freezes++; },
    drain: async () => { await Promise.all([ai.shutdown(), core.shutdownResultEdits(), activity.drain()]); activity.assertIdle(); },
    finalize: () => {
      stats.finalized++; assert.equal(activity.active, 0); assert.equal(core.listJobs().length, 0);
      const draft = store.getConversation(conversation.id).draft; assert.equal(draft, "退出前最后一个字：完整保留");
      dispose(); db.close();
      const reopened = new XinyingDatabase(paths.databasePath);
      try {
        assert.equal(JSON.parse(reopened.db.prepare("SELECT data_json FROM ai_conversations WHERE id = ?").get(conversation.id).data_json).draft, draft);
        assert.equal(reopened.db.prepare("SELECT prompt FROM projects WHERE id = ?").get(project.id).prompt, "synthetic held operation");
      } finally { reopened.close(); }
      assert.equal(stats.flushFailures, 1); assert.equal(stats.freezes, 1); assert.equal(stats.finalized, 1); assert.ok(stats.blockedNativeCloses >= 2);
      assert.equal(networkCalls, 0); assert.equal(engineStarts, 0);
      fs.writeFileSync(path.join(temporary, "completed.json"), JSON.stringify({ ...stats, networkCalls, engineStarts, draft, reopenedDraftVerified: true, pendingCoreOperationDrained: true, trustedFlushBeforeTeardown: true, runtime: { electron: process.versions.electron, node: process.versions.node, platform: process.platform, arch: process.arch } }));
    },
    quit: () => app.quit(),
    failed: () => { stats.flushFailures++; if (!activity.frozen) barrier.cancel(); },
  });
  app.on("before-quit", event => coordinator.beforeQuit(event));
  window.on("close", event => { if (coordinator.canClose) return; stats.blockedNativeCloses++; event.preventDefault(); app.quit(); });
  globalThis.fixture = { projectId: project.id, conversationId: conversation.id,
    state: () => ({ ...stats, frozen: activity.frozen, active: activity.active, waiting: coordinator.waiting, draft: store.getConversation(conversation.id).draft }),
    blockWrites: value => { blockDraftWrites = value; }, close: () => window.close(), release: () => { assert.ok(releaseOperation); releaseOperation(); },
    cleanup: async () => { app.removeAllListeners("before-quit"); releaseOperation?.(); dispose(); await ai.shutdown(); if (db.db.open) db.close(); window.destroy(); app.exit(1); },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
