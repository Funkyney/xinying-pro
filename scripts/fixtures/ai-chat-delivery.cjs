// Isolated host: production renderer, preload, trusted IPC, parsers and SQLite;
// all external traffic, engine launches and actual paid submissions forbidden.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, dialog, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
const referenceMode = process.argv.includes("--chat-references");
const conversationMediaMode = process.argv.includes("--conversation-media");
const detailMode = process.argv.includes("--image-details"), detailRequests = [];
const editMode = process.argv.includes("--chat-reedit"), editDialogs = [];
const editDropMode = process.argv.includes("--chat-reedit-drop");
const imageEditMode = process.argv.includes("--chat-image-edit"), imageEditPreflights = [];
let imageEditBlocked = false;
if (editMode) require("electron").protocol.registerSchemesAsPrivileged([{ scheme: "xinying-media", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
let editPick = [], allowEdit = false;
const repeatMode = process.argv.includes("--plan-repeat");
const quickMode = process.argv.includes("--chat-quick") || repeatMode;
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, saves = 0, allowSave = false, confirmations = 0, allowGeneration = false;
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
const { JobWorker } = load("main/job-worker.js");
for (const name of ["profile", "session", "logs"]) fs.mkdirSync(path.join(temporary, name));
app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "session")); app.setAppLogsPath(path.join(temporary, "logs"));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const image = fs.readFileSync(path.join(temporary, "content", "reference.png"));
  await session.defaultSession.protocol.handle("https", request => {
    if (/^https:\/\/media\.bluemediacdn\.com\/fixture-[12]\.png$/.test(request.url)) { if (detailMode) detailRequests.push(request.url); return new Response(image, { headers: { "content-type": "image/png", "access-control-allow-origin": "*" } }); }
    if (detailMode && request.url === "https://media.bluemediacdn.com/fixture-thumb.png") { detailRequests.push(request.url); return new Response(fs.readFileSync(path.join(temporary, "content", "thumbnail.png")), { headers: { "content-type": "image/png" } }); }
    network++; return new Response("Forbidden", { status: 403 });
  });
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    if (/^http:/.test(details.url)) { network++; done({ cancel: true }); } else done({});
  });
  const paths = createAppPaths(path.join(temporary, "data")), content = path.join(temporary, "content");
  const db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  if (editMode) await session.defaultSession.protocol.handle("xinying-media", request => {
    const url = new URL(request.url), file = url.searchParams.get("path");
    if (url.hostname !== "asset" || !file) return new Response(null, { status: 400 });
    const registered = db.db.prepare(`SELECT file_path FROM reference_assets WHERE file_path = ?
      UNION ALL SELECT json_extract(data_json, '$.filePath') FROM result_reuse_imports
      WHERE json_extract(data_json, '$.filePath') = ? LIMIT 1`).get(file, file);
    assert.ok(registered, "Only registered fixture references may be rendered");
    const relative = path.relative(paths.dataDir, file);
    assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative), "Only isolated fixture data may be rendered");
    return new Response(fs.readFileSync(file), { headers: { "content-type": "image/png" } });
  });
  const project = core.createProject({ name: "聊天生图离线验收", platformWorkspaceId: "space", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=fixture-session" });
  const store = new AiStore(db, { available: () => false, encrypt() { throw Error("No keys"); }, decrypt() { throw Error("No keys"); } });
  const draftWrites = [];
  if (quickMode) { const update = store.update.bind(store); store.update = (id, value) => {
    if (Object.hasOwn(value, "draft")) draftWrites.push({ id, draft: value.draft, at: Date.now() });
    return update(id, value);
  }; }
  const runtime = new AiRuntime(path.join(paths.dataDir, "ai-director")); runtime.launch = () => { subprocesses++; throw Error("No engine"); };
  const ai = new AiDirectorService(store, runtime, undefined, core, null), id = store.create(project.id).conversation.id;
  store.update(id, { title: "附件分析与聊天生图", draft: "保留下一条消息，不被后台图片覆盖。" });
  ai.workspace.grant(id, { root: content, mode: referenceMode ? "workspace-write" : "read-only", cloudAnalysis: true, platformUpload: false });
  ai.configureGenerationExecution(core, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 1000, sleep: async () => {
    for (const [index, job] of core.listJobsByKind("generation").entries()) {
      if (repeatMode && !["queued", "submitting"].includes(job.status)) continue;
      core.recordJobExecutionState(job.id,
      { executionEngine: "official-mcp", officialReceipt: { taskId: index + 1, projectId: "remote", contextSessionId: "fixture-session", conversationScope: "pro-local" },
        ...(editMode ? { officialAttempt: { state: "accepted", actor: "fixture-actor", projectId: "remote", sessionId: "fixture-session" } } : {}) },
      { status: "running", platformTaskId: `official:${index + 1}` });
    }
  } });
  if (imageEditMode) ai.chatGenerations.configureImageEditPreflight(async job => {
    imageEditPreflights.push({ modelName: job.parameters.modelName, prompt: job.promptSnapshot, references: job.references.map(item => ({ id: item.id, sha256: item.sha256 })) });
    assert.equal(job.references.length, 1); assert.equal(job.parameters.autoPortraitAudit, true);
    if (imageEditBlocked) throw Error("离线夹具：官方图片模型不支持此参考图规格；未上传或生成");
  });
  const exports = [];
  core.exportResult = async (resultId, destination) => {
    const result = core.getResult(resultId); assert.match(result.outputUrl, /^https:\/\/media\.bluemediacdn\.com\/fixture-[12]\.png$/);
    fs.writeFileSync(destination, image, { flag: "wx" }); exports.push(resultId); return { ...result, outputPath: destination };
  };
  dialog.showMessageBox = async (_owner, options) => {
    if (editMode) {
      assert.equal(options.title, imageEditMode ? "确认改图（可能扣费）" : "确认图片重新编辑（可能扣费）"); editDialogs.push({ title: options.title, detail: options.detail }); confirmations++;
      return { response: allowEdit ? 1 : 0 };
    }
    if (!quickMode) throw Error("No paid/user confirmation expected in fixture");
    assert.equal(options.title, "确认心影生成（可能扣费）"); confirmations++;
    return { response: allowGeneration ? 1 : 0 };
  };
  if (editMode) dialog.showOpenDialog = async (_owner, options) => {
    assert.ok(["添加重新编辑参考素材", "替换参考素材（保留当前位置）"].includes(options.title));
    const files = editPick; editPick = []; return { canceled: !files.length, filePaths: files };
  };
  dialog.showSaveDialog = async () => { saves++; return allowSave ? { canceled: false, filePath: path.join(content, "download.png") } : { canceled: true }; };
  const window = new BrowserWindow({ width: 1440, height: 1000, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  const receiptQueries = [];
  const receiptWorker = new JobWorker(core, {
    submitIfSupported: async () => { throw Error("No CREATE in receipt query fixture"); },
    inspect: async () => { throw Error("No accepted-result query in this fixture"); },
    inspectRejectedReceipt: async jobId => {
      const job = core.getJob(jobId); assert.equal(job.parameters.officialAttempt.receiptRejected, true); receiptQueries.push(jobId);
      return core.recordJobExecutionState(jobId, { officialReceiptInspection: { taskId: 2286845, status: "SUCCESS", receiptStillRejected: true,
        checkedAt: new Date().toISOString(), optionMismatch: false, materialMismatch: false,
        mismatches: [{ field: "resolution", label: "分辨率", expected: "2K", returned: "null（未提供值）" }] } });
    },
  });
  registerIpcHandlers(window, core, { getAutomationState: () => idle, withAutomationViewport: action => action() }, {}, {
    kick() { throw Error("No platform generation"); }, refreshGenerationReceipts: ids => receiptWorker.refreshGenerationReceipts(ids),
  }, {});
  if (imageEditMode) { ipcMain.removeHandler(IPC.generationCapabilities); ipcMain.handle(IPC.generationCapabilities, () => ({ source: "official-mcp", mode: "image-generation", inspirations: {}, models: ["Seedream 5.5", "Nanobanana 2.1 稳定版"].map(name => ({ name, autoPortraitAudit: true })) })); }
  const dispose = registerAiIpc(window, ai);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture", message: "isolated" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  const stats = () => ({ id, conversation: store.getConversation(id), messages: store.get(id).messages, plan: store.generationPlan(id), results: core.listResults(project.id), jobs: core.listJobs().length, network, subprocesses, saves, confirmations, exports, draftWrites, receiptQueries, ...(detailMode ? { detailRequests } : {}), downloaded: fs.existsSync(path.join(content, "download.png")) });
  globalThis.fixture = {
    stats, allowSave: () => { allowSave = true; },
    setEditPick: names => { assert.ok(editMode); assert.ok(names.every(name => ["third.png", "fourth.png"].includes(name))); editPick = names.map(name => path.join(content, name)); },
    setEditApproval: value => { assert.ok(editMode); allowEdit = value; },
    setImageEditBlocked: value => { assert.ok(imageEditMode); imageEditBlocked = value; },
    imageEditState: () => { assert.ok(imageEditMode); return { preflights: imageEditPreflights, references: core.listJobsByKind("generation").map(job => ({ id: job.id, refs: job.references })), messages: store.get(id).messages, imports: db.db.prepare("SELECT data_json FROM result_reuse_imports").all().map(row => JSON.parse(row.data_json)) }; },
    finishImageEdit: () => {
      assert.ok(imageEditMode); const job = core.listJobsByKind("generation").find(job => job.parameters.reuseResultId); assert.ok(job);
      core.recordJobExecutionState(job.id, { officialAttempt: { state: "accepted", actor: "fixture-actor", projectId: "remote", sessionId: "fixture-session" },
        officialReceipt: { taskId: 100, projectId: "remote", contextSessionId: "fixture-session", conversationScope: "pro-local" },
        officialOutputs: [{ url: "https://media.bluemediacdn.com/fixture-2.png", mediaKind: "image" }] },
        { status: "completed", outputUrl: "https://media.bluemediacdn.com/fixture-2.png", platformTaskId: "official:100" });
    },
    editImports: () => { assert.ok(editDropMode); return db.db.prepare("SELECT data_json FROM result_reuse_imports ORDER BY created_at, id").all().map(row => JSON.parse(row.data_json)); },
    editState: () => { assert.ok(editMode); return { project: core.getProject(project.id), conversation: store.getConversation(id), plan: store.generationPlan(id), editDialogs,
      jobs: core.listJobsByKind("generation").map(job => ({ id: job.id, prompt: job.promptSnapshot, parameters: job.parameters, names: job.references.map(item => item.name), presentation: job.presentation })), network, subprocesses }; },
    setGenerationApproval: value => { assert.ok(repeatMode); allowGeneration = value; },
    seedRepeatPlan: async () => {
      assert.ok(repeatMode); store.ensureGenerationModels(id);
      const grant = store.getConversation(id).workspace;
      ai.workspace.grant(id, { ...grant, platformUpload: true });
      const plan = ai.generationPlans.save(id, { prompt: '  @图1 参考构图，@图2 参考色彩。\n保持原文与素材顺序。', count: 2,
        materials: ['second.png', 'reference.png'].map(name => ({ kind: 'file', path: path.join(content, name) })),
        settings: { mode: 'image-generation', modelName: 'Nanobanana 2.1 稳定版', resolution: '2K', smartBalance: false, networkEnabled: false } }, 0);
      ai.generationSubmissions.start(id, plan.revision, true); await ai.generationSubmissions.drain();
      ai.workspace.grant(id, grant);
    },
    repeatState: () => ({ plan: store.generationPlan(id), submission: ai.generationSubmissions.latest(id),
      jobs: core.listJobsByKind('generation').map(job => ({ id: job.id, prompt: job.promptSnapshot, parameters: job.parameters, names: job.references.map(item => item.name) })),
      workspace: store.getConversation(id).workspace, network, subprocesses, confirmations }),
    markRepeatUnknown: () => {
      assert.ok(repeatMode); const submission = ai.generationSubmissions.latest(id), job = core.getJob(submission.generationJobIds[0]);
      core.recordJobExecutionState(job.id, { officialReceipt: undefined, officialAttempt: { state: "sending", receiptRejected: true } },
        { status: "needs-human", platformTaskId: `official-pending:${job.id}`, errorCode: "OFFICIAL_SUBMISSION_UNKNOWN", errorMessage: "离线夹具：原回执待确认" });
      store.saveSubmission({ ...submission, status: "attention", successBoundary: null, error: "离线夹具：原回执待确认" });
    },
    allowGeneration: () => { assert.ok(quickMode); allowGeneration = true; },
    drain: () => ai.generationSubmissions.drain(),
    rejectReceipt: () => {
      const job = core.listJobsByKind("generation")[0]; assert.ok(job);
      core.recordJobExecutionState(job.id, { officialReceipt: undefined, officialAttempt: { state: "sending", receiptRejected: true,
        returnedIdEvidence: { taskId: 2286845 }, returnedIds: { taskId: 2286845 } } }, {
        status: "needs-human", platformTaskId: `official-pending:${job.id}`, platformExecutionId: null, errorCode: "OFFICIAL_SUBMISSION_UNKNOWN",
        errorMessage: "官方回显与原提交不一致：分辨率（resolution）；保留原提交与返回编号，未重新生成" });
    },
    prepare: async () => { const value = await ai.attachments.prepare(id, ai.attachments.forSend(id), new AbortController().signal); return { context: value.context, images: value.images.length }; },
    begin: async () => {
      const grant = store.getConversation(id).workspace;
      if (editMode) ai.workspace.grant(id, { ...grant, platformUpload: true });
      try {
        const plan = ai.generationPlans.save(id, { prompt: editMode ? "  @图1 参考构图，@图2 参考色彩。\n保留原提示词。" : "离线夹具：春日海边图片", count: 1,
          materials: editMode ? ["second.png", "reference.png"].map(name => ({ kind: "file", path: path.join(content, name) })) : [],
          settings: { mode: "image-generation", modelName: detailMode || editMode ? store.ensureGenerationModels(id).generationModels.imageModel : "GPT Image 2.5 Sunburst", resolution: "2K", smartBalance: false, networkEnabled: false } }, 0);
        ai.generationSubmissions.start(id, plan.revision, true); await ai.generationSubmissions.drain();
      } finally { if (editMode) ai.workspace.grant(id, grant); }
    },
    finish: () => { const job = core.listJobsByKind("generation")[0];
      const indexes = conversationMediaMode ? Array.from({ length: 54 }, (_, index) => index % 2 + 1) : [1, 2];
      core.recordJobExecutionState(job.id, { officialOutputs: indexes.map(index => ({ url: `https://media.bluemediacdn.com/fixture-${index}.png`, mediaKind: "image" })) });
      core.updateJob(job.id, { status: "completed", outputUrl: "https://media.bluemediacdn.com/fixture-1.png", completedAt: new Date().toISOString() });
      if (detailMode) for (const item of core.listResults(project.id)) db.db.prepare("UPDATE platform_results SET preview_url = ? WHERE id = ?").run("https://media.bluemediacdn.com/fixture-thumb.png", item.id);
      if (referenceMode || editDropMode || imageEditMode) for (const item of core.listResults(project.id)) {
        const index = item.outputUrl.includes("fixture-2.png") ? 2 : 1;
        const original = path.join(paths.outputsDir, `fixture-original-${index}.png`);
        if (!conversationMediaMode || !fs.existsSync(original)) fs.copyFileSync(path.join(content, index === 1 ? "reference.png" : "second.png"), original, fs.constants.COPYFILE_EXCL);
        db.db.prepare("UPDATE platform_results SET output_path = ? WHERE id = ?").run(original, item.id);
      }
    },
    planFromAttachments: () => {
      const attachments = ai.attachments.forSend(id);
      return ai.generationPlans.save(id, { prompt: "参考图一的内容，结合参考图二的色彩", count: 1,
        materials: attachments.map(item => ({ kind: "file", path: item.path, role: "other" })),
        settings: { mode: "image-generation", modelName: "GPT Image 2.5 Sunburst", resolution: "2K", smartBalance: false, networkEnabled: false } }, store.generationPlan(id).revision);
    },
    shutdown: async () => { dispose(); await ai.shutdown(); db.close(); const reopened = new XinyingDatabase(paths.databasePath);
      try { const read = new AiStore(reopened, { available: () => false }); return { conversation: read.getConversation(id), messages: read.get(id).messages }; } finally { reopened.close(); } },
  };
  if (conversationMediaMode) {
    globalThis.fixture.seedMediaHistory = () => {
      const { randomUUID } = require("node:crypto");
      for (let index = 0; index < 180; index++) store.saveMessage({ id: randomUUID(), conversationId: id, role: index % 2 ? "assistant" : "user", text: `历史上下文 ${index + 1}`, status: "completed", createdAt: new Date().toISOString() });
      const delivery = db.db.prepare("SELECT id FROM ai_messages WHERE conversation_id = ? AND json_type(data_json, '$.generationDelivery') = 'object' LIMIT 1").get(id);
      return { deliveryId: delivery.id, hiddenFromLatest: !store.get(id).messages.some(message => message.id === delivery.id) };
    };
    globalThis.fixture.finishFullEdit = () => {
      const jobs = core.listJobsByKind("generation").filter(job => job.parameters.reuseResultId);
      for (const [index, job] of jobs.entries()) core.recordJobExecutionState(job.id, {
        officialAttempt: { state: "accepted", actor: "fixture-actor", projectId: "remote", sessionId: "fixture-session" },
        officialReceipt: { taskId: 100 + index, projectId: "remote", contextSessionId: "fixture-session", conversationScope: "pro-local" },
        officialOutputs: [{ url: "https://media.bluemediacdn.com/fixture-2.png", mediaKind: "image" }],
      }, { status: "completed", outputUrl: "https://media.bluemediacdn.com/fixture-2.png", platformTaskId: `official:${100 + index}` });
    };
    // CDP evaluation must not re-enter an in-progress synchronous SQLite query.
    for (const name of ["stats", "editState", "begin", "finish", "seedMediaHistory", "finishFullEdit"]) {
      const operation = globalThis.fixture[name];
      globalThis.fixture[name] = () => new Promise((resolve, reject) => setImmediate(() => { Promise.resolve().then(operation).then(resolve, reject); }));
    }
  }
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
