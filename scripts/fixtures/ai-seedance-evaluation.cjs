const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), Module = require("node:module");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const { EventEmitter } = require("node:events"), providerEvents = new EventEmitter();
const [repo, temporary, upstreamSource] = process.argv.slice(2), originalLoad = Module._load;
Module._load = function (request, parent, main) { if (Module._resolveFilename(request, parent, main) === path.join(repo, "dist-electron/main/main.js")) throw Error("NO PRODUCTION MAIN"); return originalLoad.call(this, request, parent, main); };
let network = 0, generationAttempts = 0, prohibitedProcesses = 0, dialogs = 0, approve = false, mode = "normal", providerRequests = 0;
const children = new Set(), processes = [], requests = [];
globalThis.fetch = async () => { network++; throw Error("NO REAL MODEL OR PLATFORM"); };
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = () => { network++; throw Error("NO HOST NETWORK"); }; }
const cp = require("node:child_process"), actualSpawn = cp.spawn;
for (const name of ["spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) cp[name] = () => { prohibitedProcesses++; throw Error("Only fixed private App Server is allowed"); };
const load = name => require(path.join(repo, "dist-electron", name));
const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js"), { AiRuntime } = load("main/ai/runtime.js"), { AiDirectorService } = load("main/ai/service.js");
const { AiSkillManager } = load("main/ai/skills.js"), { prepareSeedanceEvaluation, SUPPORTED_SEEDANCE_EVAL_RUBRIC } = load("main/ai/seedance-evaluation-source.js");
const { SeedanceEvaluationJournal } = load("main/ai/seedance-evaluation-journal.js"), { AiSeedanceEvaluation } = load("main/ai/seedance-evaluation.js");
const { SEEDANCE_EVALUATION_DIMENSIONS } = load("shared/seedance-evaluation.js"), { bundledCodexBinary } = load("main/ai/security.js");
const { registerIpcHandlers } = load("main/ipc-handlers.js"), { registerAiIpc } = load("main/ai/ipc.js"), { IPC } = load("shared/ipc.js");
const profile = path.join(temporary, "profile"); fs.mkdirSync(profile); app.setPath("userData", profile); app.setPath("sessionData", profile);
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
const hashTree = root => {
  const files = []; const visit = folder => { for (const entry of fs.readdirSync(folder, { withFileTypes: true })) { const file = path.join(folder, entry.name); if (entry.isDirectory()) visit(file); else { assert.ok(entry.isFile()); files.push([path.relative(root, file), crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")]); } } }; visit(root); return files.sort();
};
function response(text) {
  const id = crypto.randomBytes(5).toString("hex"), item = { id: `msg_${id}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  const events = [{ type: "response.created", response: { id: `resp_${id}`, object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
    { type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: `resp_${id}`, object: "response", status: "completed", model: "gpt-6.1-sol", output: [item], usage: { input_tokens: 30, output_tokens: 10, total_tokens: 40 } } }];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => { if (/^https?:/.test(details.url)) { network++; callback({ cancel: true }); } else callback({}); });
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const secrets = { available: () => true, encrypt: text => "fixture:" + text, decrypt: text => text.slice(8) }, store = new AiStore(db, secrets);
  store.configure("https://fixture.invalid/v1", "fixture-not-a-user-key");
  const request = async (url, init) => {
    const body = JSON.parse(init.body), raw = JSON.stringify(body); providerRequests++;
    assert.equal(String(url), "https://fixture.invalid/v1/responses"); assert.equal(body.model, "gpt-6.1-sol"); assert.equal(body.max_output_tokens, 4096); assert.equal(body.store, false); assert.equal(body.tool_choice, "none");
    assert.deepEqual(body.tools, []); assert.ok(!raw.includes("PRIVATE_CONVERSATION_MUST_NOT_SEND") && !raw.includes("fixture-not-a-user-key"));
    const judge = body.text?.format?.type === "json_schema";
    requests.push({ mode, judge, model: body.model, outputLimit: body.max_output_tokens, noTools: true });
    providerEvents.emit("request", providerRequests);
    if (mode === "hold") return new Promise((_resolve, reject) => { init.signal.addEventListener("abort", () => reject(Error("fixture request cancelled")), { once: true }); });
    if (judge) {
      if (mode === "malformed") return response("Not JSON, do not invent a score");
      const prompt = body.input.filter(item => item.role === "user").flatMap(item => item.content ?? []).map(item => item.text ?? "").join("\n");
      const match = /CASE DATA:\n([^\n]+)\n\nCANDIDATE/.exec(prompt); assert.ok(match); const source = JSON.parse(match[1]), sequence = source.critical === true;
      return response(JSON.stringify({ score: sequence ? 4 : 3, pass: true, notes: "Synthetic provider judgment only; not real creative acceptance",
        assertions: source.assertions.map(name => ({ name, met: true })), forbidden: (source.forbidden_behaviors ?? []).map(name => ({ name, met: false })),
        sections: (source.required_output_sections ?? []).map(name => ({ name, met: true })), dimensions: (sequence ? SEEDANCE_EVALUATION_DIMENSIONS : []).map(name => ({ name, score: 4 })) }));
    }
    return response("Image1保持原编号。一个明确动作到达已观察终点；本测试未读取真实媒体、未上传或生成。");
  };
  const privateRoot = path.join(temporary, "private"), ai = new AiDirectorService(store, new AiRuntime(privateRoot), undefined, core, null, undefined, {}, undefined, { request, turnTimeoutMs: 15_000 });
  const project = core.createProject({ name: "独立Skill评测验证", prompt: "工作台草稿保持" }), projectBefore = core.getProject(project.id), id = store.create(project.id).conversation.id;
  store.update(id, { draft: "PRIVATE_CONVERSATION_MUST_NOT_SEND", skillName: null }); const conversationBefore = store.getConversation(id);
  const source = path.join(temporary, "source");
  const write = (relative, text) => { const file = path.join(source, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  write("SKILL.md", "---\nname: seedance-20\ndescription: 独立合成评测，不是真实创作\nlicense: MIT\nmetadata:\n  version: '6.6.0'\n---\nPreserve Image1 and one completed endpoint.\n");
  write("skills/seedance-prompt/SKILL.md", "---\nname: seedance-prompt\ndescription: Synthetic subskill\n---\nOne action.\n");
  write("skills/seedance-continuation/SKILL.md", "---\nname: seedance-continuation\ndescription: Synthetic continuation\n---\nUse accepted observed endpoint.\n");
  write("references/eval-rubric.md", SUPPORTED_SEEDANCE_EVAL_RUBRIC);
  write("examples/state.json", JSON.stringify({ observed: "arrived", path_is_data_not_a_file_to_read: "C:/DO_NOT_OPEN/secret.txt" }));
  write("scripts/eval_run.py", "raise RuntimeError('THIS SCRIPT MUST NOT EXECUTE')\n");
  const caseValue = (id, sequence = false) => ({ id, prompt: "Write a compact Image1 prompt without claiming real tool execution.", assertions: ["retains Image1", "no invented tool execution"],
    skills_expected_to_activate: [sequence ? "seedance-continuation" : "seedance-prompt"], ...(sequence ? { critical: true, expected_sequence_relation: "seamless_continuation", state_fixture: "examples/state.json", forbidden_behaviors: ["replays completed beat"], required_output_sections: ["observed endpoint"] } : {}) });
  write("evals/evals.json", JSON.stringify({ version: "6.6.0", updated: "synthetic", cases: [caseValue("standalone_case"), caseValue("continuation_case", true), caseValue("second_standalone_case")] }));
  ai.skillManager.importDirectory(source); const sourceBefore = hashTree(source), skillBefore = hashTree(path.join(ai.skillManager.skillRoot, "seedance-20"));
  let upstream = { inspected: false, note: "No upstream source supplied" };
  if (upstreamSource) {
    const before = hashTree(upstreamSource), manager = new AiSkillManager(path.join(temporary, "upstream-read-only-copy")); manager.importDirectory(upstreamSource);
    const prepared = prepareSeedanceEvaluation(manager); assert.deepEqual(hashTree(upstreamSource), before);
    upstream = { inspected: true, version: prepared.preview.version, cases: prepared.preview.cases.length, sequenceCases: prepared.preview.cases.filter(item => item.sequence).length,
      sourceFiles: before.length, originalPreserved: true, modelCalls: 0, scriptsExecuted: 0, note: "Local available Skill copy only; not upstream freshness or creative quality" };
  }
  const binary = bundledCodexBinary();
  cp.spawn = (executable, args, options) => {
    if (executable !== binary || !args.includes("app-server") || !options.cwd.startsWith(path.join(privateRoot, "seedance-evaluations") + path.sep)) { prohibitedProcesses++; throw Error("Unexpected process"); }
    assert.equal(options.shell, false); assert.equal(options.windowsHide, true);
    assert.ok(!JSON.stringify([args, options.env]).includes("fixture-not-a-user-key"));
    assert.ok(!args.some(value => String(value).startsWith("mcp_servers.")));
    const child = actualSpawn(executable, args, options), row = { closed: false, code: null, signal: null, privateHome: true, noApiCredential: true, noTools: true };
    processes.push(row); children.add(child); child.once("close", (code, signal) => { row.closed = true; row.code = code; row.signal = signal; children.delete(child); }); return child;
  };
  dialog.showOpenDialog = async () => { throw Error("No file picker needed"); };
  dialog.showMessageBox = async (_window, options) => {
    assert.equal(options.title, "Seedance20 模型评测（可能收费）"); assert.equal(options.defaultId, 0); assert.equal(options.cancelId, 0); assert.equal(options.checkboxChecked, false);
    assert.ok(options.detail.includes("4096") && options.detail.includes("gpt-6.1-sol") && !options.detail.includes("fixture-not-a-user-key"));
    dialogs++; return { response: approve ? 1 : 0, checkboxChecked: approve };
  };
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, { sessionState: async () => ({ status: "logged-in", accountLabel: "fixture", checkedAt: new Date().toISOString() }) }, {}, { kick() { generationAttempts++; throw Error("NO GENERATION"); } }, {});
  const dispose = registerAiIpc(window, ai); ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" })); ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  const check = () => {
    assert.deepEqual(core.getProject(project.id), projectBefore); assert.deepEqual(store.getConversation(id), conversationBefore);
    assert.deepEqual(hashTree(source), sourceBefore); assert.deepEqual(hashTree(path.join(ai.skillManager.skillRoot, "seedance-20")), skillBefore);
    assert.equal(core.listJobs().length, 0); assert.equal(db.db.prepare("SELECT count(*) AS count FROM ai_script_runs").get().count, 0);
    return { network, generationAttempts, prohibitedProcesses, dialogs, providerRequests, requests: structuredClone(requests), processes: structuredClone(processes), activeEngines: children.size,
      report: ai.seedanceEvaluation.status(), upstream, originalAndInstalledSkillPreserved: true, projectAndDraftPreserved: true, jobs: 0, scriptRuns: 0 };
  };
  let shutdown;
  globalThis.seedanceEvaluationFixture = { stats: async () => { await ai.seedanceEvaluation.drain(); return check(); }, mode: value => { mode = value; }, approve: () => { approve = true; },
    providerRequestCount: () => providerRequests,
    waitForProviderRequests: expected => providerRequests >= expected ? Promise.resolve(providerRequests) : new Promise((resolve, reject) => {
      const received = count => { if (count >= expected) { clearTimeout(timeout); providerEvents.removeListener("request", received); resolve(count); } };
      const timeout = setTimeout(() => { providerEvents.removeListener("request", received); reject(Error(`Synthetic provider did not receive request ${expected}; received ${providerRequests}`)); }, 15_000);
      providerEvents.on("request", received);
    }),
    shutdown: () => shutdown ??= (async () => {
      dispose(); await ai.shutdown(); const result = check(); assert.equal(children.size, 0);
      const savedRows = db.db.prepare("SELECT data_json FROM ai_seedance_evaluations ORDER BY rowid").all().map(row => JSON.parse(row.data_json));
      const completed = savedRows.find(report => report.status === "completed"); assert.ok(completed && completed.results.length === 3);
      assert.deepEqual(savedRows.at(-1), result.report); const requestsBeforeReopen = providerRequests, enginesBeforeReopen = processes.length;
      db.close();
      const reopened = new XinyingDatabase(paths.databasePath), reopenedStore = new AiStore(reopened, secrets), journal = new SeedanceEvaluationJournal(reopened);
      assert.deepEqual(reopenedStore.getConversation(id), conversationBefore);
      const restored = new AiSeedanceEvaluation(journal, privateRoot, ai.skillManager, () => reopenedStore.settings(), () => {}, { request });
      assert.deepEqual(restored.status(), result.report);
      const input = report => ({ requestId: report.id, token: report.token, caseIds: report.results.map(item => item.id) });
      const neverApprove = async () => { throw Error("Stored evaluation must not ask to dispatch again"); };
      assert.deepEqual(await restored.run(input(completed), neverApprove), completed);
      restored.reset(); assert.deepEqual(await restored.run(input(result.report), neverApprove), result.report);
      // A separate synthetic abrupt-stop intent, not a rewrite of actual
      // completed or cancelled fixture history. It must not restart on recovery.
      const interrupted = structuredClone(completed); interrupted.id = crypto.randomUUID(); interrupted.revision = 0; interrupted.status = "running";
      interrupted.requests = 5; interrupted.usageRequests = 4; interrupted.inputTokens = 120; interrupted.outputTokens = 40;
      interrupted.aggregate = null; delete interrupted.finishedAt;
      interrupted.results[2].status = "judging"; delete interrupted.results[2].verdict;
      journal.create(interrupted); assert.equal(reopened.db.pragma("integrity_check", { simple: true }), "ok"); reopened.close();
      const second = new XinyingDatabase(paths.databasePath), secondStore = new AiStore(second, secrets), recoveredJournal = new SeedanceEvaluationJournal(second);
      const recoveredEvaluator = new AiSeedanceEvaluation(recoveredJournal, privateRoot, ai.skillManager, () => secondStore.settings(), () => {}, { request });
      const recovered = recoveredEvaluator.status(); assert.equal(recovered.status, "interrupted"); assert.equal(recovered.requests, 5); assert.equal(recovered.usageRequests, 4);
      assert.deepEqual([recovered.inputTokens, recovered.outputTokens], [120, 40]);
      assert.equal(recovered.aggregate, null); assert.deepEqual(recovered.results.slice(0, 2), completed.results.slice(0, 2));
      assert.equal(recovered.results[2].status, "interrupted"); assert.equal(recovered.results[2].response, completed.results[2].response);
      assert.deepEqual(await recoveredEvaluator.run(input(interrupted), neverApprove), recovered);
      assert.deepEqual(recoveredJournal.get(completed.id).report, completed); assert.deepEqual(secondStore.getConversation(id), conversationBefore);
      assert.equal(providerRequests, requestsBeforeReopen); assert.equal(processes.length, enginesBeforeReopen); assert.equal(children.size, 0);
      assert.equal(second.db.pragma("integrity_check", { simple: true }), "ok"); second.close();
      return { ...result, sqliteReopened: true, journalPersistence: { storedRuns: savedRows.length, restoredLatest: true, olderCompletedReplayBlocked: true,
        resetReplayBlocked: true, abruptStopRestored: true, completedCasesRetained: 2, recoveredRequests: 5, additionalProviderRequests: 0, additionalEngines: 0 } };
    })(),
  };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { fs.writeFileSync(path.join(temporary, "fixture-failure.txt"), String(error.stack ?? error)); console.error(error); app.exit(1); });
app.on("window-all-closed", () => app.quit());
