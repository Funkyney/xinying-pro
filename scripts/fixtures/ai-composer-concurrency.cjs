const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module"), { randomUUID } = require("node:crypto");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary, mode] = process.argv.slice(2), originalLoad = Module._load;
assert.ok(mode === undefined || mode === "send" || mode === "clipboard", "Unknown isolated fixture mode");
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, generationAttempts = 0, mutations = 0, targetChanges = 0, sessionQueries = 0, sendAttempts = 0, sendReceipts = 0, sendFailures = 0, rpcTurns = 0, retryAttempts = 0, retryReceipts = 0, retryFailures = 0, statusReads = 0;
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
fs.mkdirSync(path.join(temporary, "profile")); app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "profile"));
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => { if (/^https?:/.test(details.url)) { network++; done({ cancel: true }); } else done({}); });
  const paths = createAppPaths(path.join(temporary, "data")), content = path.join(temporary, "content"), stamp = new Date().toISOString();
  const db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  // Send mode never launches an engine or opens a network connection. Its
  // synthetic key and in-memory RPC exist only in this fresh temporary profile.
  const store = new AiStore(db, mode === "send" ? { available: () => true, encrypt: value => value, decrypt: value => value } : { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } });
  const runtime = new AiRuntime(path.join(paths.dataDir, "ai-director")); runtime.launch = () => { subprocesses++; throw Error("No model engine"); };
  const held = new Map(), flushes = new Map(), readProbes = [], originalHandle = ipcMain.handle.bind(ipcMain);
  let readDelta = null;
  let rpc, toolServer;
  if (mode === "send") {
    store.configure("https://fixture.invalid/v1", "fixture-not-a-real-key"); runtime.available = () => true;
    runtime.launch = () => {
      rpc = new (class extends require("node:events").EventEmitter {
        constructor() { super(); this.closed = false; this.exited = new Promise(resolve => { this.finishExit = resolve; }); }
        async request(method) {
          if (method === "model/list") return { data: [{ id: load("shared/ai-contracts.js").AI_MODEL, supportedReasoningEfforts: ["medium", "high"].map(reasoningEffort => ({ reasoningEffort })) }] };
          if (method === "thread/start") return { thread: { id: "thread-fixture" } };
          if (method === "turn/start") {
            const id = `turn-${++rpcTurns}`, waiting = held.get("turn");
            if (waiting && !waiting.active) { waiting.active = true; await waiting.promise; }
            return { turn: { id } };
          }
          return {};
        }
        notify() {} respond() {} rejectRequest() {}
        close() { if (this.closed) return; this.closed = true; this.emit("closed"); this.emit("processClosed"); this.finishExit(); }
        waitForExit() { return this.exited; }
        event(method, params) { this.emit("notification", { method, params: { threadId: "thread-fixture", ...params } }); }
      })(); return rpc;
    };
  }
  const ai = new AiDirectorService(store, runtime, mode === "send" ? (_url, _key, server) => { toolServer = server; return { start: async () => ({ baseUrl: "http://127.0.0.1:1/v1", token: "fixture" }), close() {} }; } : undefined, core, null);
  if (mode === "send") {
    ai.configureGenerationExecution(core, { timeoutMs: 1500, ensureAppReady: async () => { generationAttempts++; throw Error("No generation readiness"); } });
    const request = ai.generationSubmissions.request.bind(ai.generationSubmissions);
    ai.generationSubmissions.request = (...args) => { generationAttempts++; return request(...args); };
  }
  const targetProject = mode === undefined ? core.createProject({ name: "本机目标回执测试", prompt: "此工作台原稿不能被聊天项目选择改写", platformWorkspaceId: "fixture-space", platformProjectId: "fixture-catalog",
    platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-remote&sessionId=fixture-session" }) : null;
  // Compare hydrated records on both sides: createProject omits the optional
  // historySource:null that a normal database read supplies.
  const targetWorkbench = targetProject ? core.getProject(targetProject.id) : null;
  const first = store.create().conversation.id, second = store.create().conversation.id;
  store.update(first, { title: "第一段导演创作", draft: "第一段初稿", skillName: "" });
  store.update(second, { title: "第二段导演创作", draft: "第二段初稿", skillName: "" });
  if (mode === "send") for (let index = 0; index < 60; index++) store.saveMessage({ id: randomUUID(), conversationId: first, role: "user", text: `已保存的历史 ${index}`, status: "completed", createdAt: stamp });
  ai.workspace.grant(first, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
  dialog.showMessageBox = async () => { generationAttempts++; throw Error("No native mutation or paid approval expected"); };
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(content, "script.txt")] });
  const classify = (channel, args) => channel === IPC.aiFileRead ? "file-read" : channel === IPC.aiFileSearchPage ? "file-search" : channel === IPC.aiFiles ? "directory-read" : channel === IPC.aiFileAudit ? "file-audit" : channel === IPC.aiConversation ? "read" : channel === IPC.aiReplyRetry ? "retry" : channel === IPC.aiConversationUpdate ? ("skillName" in args[1] ? "skill" : "draft" in args[1] ? "draft" : "title") : channel === IPC.aiAttachmentsPick ? "attachment" : channel === IPC.aiGenerationProjectSelect ? "target" : channel === IPC.aiGenerationTarget ? "target-read" : null;
  ipcMain.handle = (channel, listener) => originalHandle(channel, async (event, ...args) => {
    if (channel === IPC.aiStatus) statusReads++;
    const kind = classify(channel, args), waiting = held.get(kind);
    const match = waiting && !waiting.active && args[0] === waiting.id ? waiting : null;
    if (match) { match.active = true; if (match.before) await match.promise; }
    if (channel === IPC.aiSend) sendAttempts++;
    if (channel === IPC.aiReplyRetry) retryAttempts++;
    if (channel === IPC.aiGenerationProjectSelect) targetChanges++;
    if (channel === IPC.aiGenerationConversations) sessionQueries++;
    let probe;
    if (channel === IPC.aiConversation && readDelta?.id === args[0] && args[1] === undefined) {
      assert.equal(mode, "send"); const { text } = readDelta; readDelta = null;
      const persisted = store.get(args[0]).messages.at(-1).text;
      rpc.event("item/agentMessage/delta", { turnId: `turn-${rpcTurns}`, delta: text });
      assert.equal(store.get(args[0]).messages.at(-1).text, persisted, "The delta must still be inside the production persistence throttle");
      probe = { persisted, text };
    }
    let result;
    try { result = await listener(event, ...args); if (channel === IPC.aiSend) sendReceipts++; if (channel === IPC.aiReplyRetry) retryReceipts++; }
    catch (error) { if (channel === IPC.aiSend) sendFailures++; if (channel === IPC.aiReplyRetry) retryFailures++; throw error; }
    if (probe) readProbes.push({ ...probe, snapshot: result.messages.at(-1).text, eventSequence: result.eventSequence });
    if (["skill", "draft", "title", "attachment", "target"].includes(kind)) mutations++;
    if (match && !match.before) await match.promise;
    return result;
  });
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, {},
    { kick() { generationAttempts++; throw Error("No generation"); } }, {});
  const disposeAi = registerAiIpc(window, ai);
  // Clipboard verifier supplies only synthetic local paths; never touch the
  // developer's system clipboard or start the native helper in this host.
  let clipboardFiles = [], clipboardReads = 0;
  if (mode === "clipboard") load("main/ai/clipboard-files.js").readClipboardFiles = async () => { clipboardReads++; return [...clipboardFiles]; };
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  ipcMain.on(IPC.appQuitReply, (event, reply) => { assert.equal(event.sender.id, window.webContents.id); flushes.set(reply.id, reply); });
  const allMessages = id => db.db.prepare("SELECT data_json FROM ai_messages WHERE conversation_id = ? ORDER BY rowid").all(id).map(row => JSON.parse(row.data_json));
  const stats = () => ({ first: store.getConversation(first), second: store.getConversation(second), mutations, targetChanges, sessionQueries, network, subprocesses, generationAttempts, jobs: core.listJobs().length,
    ...(mode === "send" ? { sendAttempts, sendReceipts, sendFailures, retryAttempts, retryReceipts, retryFailures, rpcTurns, statusReads, readProbes, messages: allMessages(first) } : {}),
    holding: [...held].filter(([, value]) => value.active).map(([kind]) => kind), runtime: { electron: process.versions.electron, node: process.versions.node } });
  globalThis.fixture = {
    clipboard: files => { assert.equal(mode, "clipboard"); if (files) clipboardFiles = files; return { reads: clipboardReads }; },
    initial: () => ({ first, second, file: path.join(content, "script.txt"), targetProject: targetProject?.id }), stats,
    hold: (kind, id, before = false) => {
      assert.ok(!held.has(kind)); let resolve, reject;
      const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); void promise.catch(() => undefined);
      held.set(kind, { id, before, promise, resolve, reject, active: false });
    },
    release: (kind, error) => { const value = held.get(kind); assert.ok(value?.active); held.delete(kind); error ? value.reject(Error(error)) : value.resolve(); },
    delta: (text, turn = rpcTurns) => { assert.equal(mode, "send"); rpc.event("item/agentMessage/delta", { turnId: `turn-${turn}`, delta: text }); },
    deltaAtRead: (id, text) => { assert.equal(mode, "send"); assert.equal(readDelta, null); readDelta = { id, text }; },
    complete: (turn = rpcTurns) => { assert.equal(mode, "send"); rpc.event("turn/completed", { turn: { id: `turn-${turn}`, status: "completed" } }); },
    fail: () => { assert.equal(mode, "send"); rpc.event("turn/completed", { turn: { id: `turn-${rpcTurns}`, status: "failed", error: { message: "隔离测试中的模拟中断，不是真实API故障" } } }); },
    closeEngine: () => { assert.equal(mode, "send"); assert.ok(rpc); rpc.close(); },
    tool: async (name, args) => {
      assert.equal(mode, "send");
      const response = await toolServer.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
      const envelope = await response.json();
      assert.ok(envelope.result, `Expected registered tool result for ${name}: ${JSON.stringify(envelope.error)}`);
      return envelope.result;
    },
    startFlush: () => { const id = randomUUID(); window.webContents.send(IPC.appQuitRequest, { id, action: "flush" }); return id; },
    flushResult: id => flushes.get(id) ?? null,
    cancelFlush: id => window.webContents.send(IPC.appQuitRequest, { id, action: "cancel" }),
    shutdown: async () => {
      for (const value of held.values()) value.resolve(); held.clear();
      disposeAi(); await ai.shutdown(); const before = stats(); db.close();
      const reopened = new XinyingDatabase(paths.databasePath);
      try {
        const next = new AiStore(reopened, { available: () => false });
        if (targetProject) assert.deepEqual(new XinyingService(reopened, paths).getProject(targetProject.id), targetWorkbench, "The persisted workbench must not change");
        return { before, first: next.getConversation(first), second: next.getConversation(second), workbenchUnchanged: true, ...(mode === "send" ? { messages: reopened.db.prepare("SELECT data_json FROM ai_messages WHERE conversation_id = ? ORDER BY rowid").all(first).map(row => JSON.parse(row.data_json)) } : {}) };
      } finally { reopened.close(); }
    },
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
