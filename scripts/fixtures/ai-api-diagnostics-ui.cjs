const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, dialog, ipcMain, session, net, shell } = require("electron");
const [root, temporary] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(root, "dist-electron/main/main.js")) throw Error("NO PRODUCTION MAIN");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, prohibitedProcesses = 0, browsers = 0;
const children = new Set(), processes = [];
const denyNetwork = () => { network++; throw Error("NO REAL MODEL/CLOUD REQUEST"); };
globalThis.fetch = denyNetwork; net.fetch = net.request = denyNetwork;
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = denyNetwork; }
shell.openExternal = async () => { browsers++; throw Error("NO EXTERNAL BROWSER"); };
const cp = require("node:child_process"), actualSpawn = cp.spawn;
for (const name of ["spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) cp[name] = () => { prohibitedProcesses++; throw Error("Only private App Server is allowed"); };
const load = file => require(path.join(root, "dist-electron", file));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { bundledCodexBinary } = load("main/ai/security.js"), { registerAiIpc } = load("main/ai/ipc.js"), { registerIpcHandlers } = load("main/ipc-handlers.js"), { IPC } = load("shared/ipc.js");
const provider = require(path.join(root, "scripts/fixtures/ai-api-diagnostics.cjs"))();
const profile = path.join(temporary, "profile"); fs.mkdirSync(profile); app.setPath("userData", profile); app.setPath("sessionData", profile);
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => { if (/^https?:/.test(details.url)) { network++; callback({ cancel: true }); } else callback({}); });
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const secrets = { available: () => true, encrypt: value => "fixture:" + value, decrypt: value => value.slice(8) }, store = new AiStore(db, secrets);
  store.configure("https://fixture.invalid/v1", "fixture-not-a-user-key");
  const privateRoot = path.join(temporary, "private-ai"), binary = bundledCodexBinary();
  cp.spawn = (executable, args, options) => {
    if (executable !== binary || !args.includes("app-server") || !options.cwd.startsWith(path.join(privateRoot, "api-diagnostics") + path.sep)) { prohibitedProcesses++; throw Error("Unexpected process"); }
    assert.equal(options.shell, false); assert.equal(options.windowsHide, true);
    assert.ok(!JSON.stringify([args, options.env]).includes("fixture-not-a-user-key"));
    const child = actualSpawn(executable, args, options), row = { closed: false, code: null, signal: null, privateHome: true, noApiCredential: true };
    processes.push(row); children.add(child); child.once("close", (code, signal) => { Object.assign(row, { closed: true, code, signal }); children.delete(child); }); return child;
  };
  const ai = new AiDirectorService(store, new AiRuntime(privateRoot), undefined, core, null, undefined, { request: provider.request });
  const id = store.create().conversation.id; store.update(id, { title: "PRIVATE_USER_MATERIAL_DO_NOT_SEND", draft: "PRIVATE_USER_MATERIAL_DO_NOT_SEND" });
  const original = store.getConversation(id);
  let dialogs = 0, approve = false;
  dialog.showMessageBox = async (_window, options) => {
    assert.equal(options.title, "逐项验证 AI API（可能收费）"); assert.equal(options.defaultId, 0); assert.equal(options.cancelId, 0);
    assert.ok(options.detail.includes("最多5次") && !options.detail.includes("fixture-not-a-user-key"));
    dialogs++; return { response: approve ? 1 : 0 };
  };
  dialog.showOpenDialog = async () => { throw Error("NO FILE PICKER"); };
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(root, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null }, stamp = new Date().toISOString();
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: stamp }) }, {}, { kick() { throw Error("NO HEART GENERATION"); } }, {});
  const release = registerAiIpc(window, ai); ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  const stats = () => ({ provider: provider.stats(), dialogs, report: ai.apiDiagnostics.status(), jobs: core.listJobs().length, conversations: store.list().length,
    draft: store.getConversation(id).draft, network, prohibitedProcesses, browsers, activeEngines: children.size, processes: structuredClone(processes) });
  let shutdown;
  globalThis.fixture = { approve: () => { approve = true; }, mode: value => provider.mode(value), stats,
    shutdown: () => shutdown ??= (async () => {
      release(); await ai.shutdown(); const result = stats(); assert.equal(children.size, 0); assert.deepEqual(store.getConversation(id), original);
      assert.deepEqual([network, prohibitedProcesses, browsers, result.jobs], [0, 0, 0, 0]); db.close();
      const reopened = new XinyingDatabase(paths.databasePath); assert.equal(reopened.db.pragma("integrity_check", { simple: true }), "ok");
      assert.deepEqual(new AiStore(reopened, secrets).getConversation(id), original); reopened.close(); return { ...result, sqliteReopened: true };
    })(),
  };
  await window.loadFile(path.join(root, "dist/index.html"));
}).catch(error => { fs.writeFileSync(path.join(temporary, "fixture-failure.txt"), String(error.stack ?? error)); console.error(error); app.exit(1); });
app.on("window-all-closed", () => app.quit());
