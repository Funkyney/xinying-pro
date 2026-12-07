const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, dialog, ipcMain, session, net, shell, protocol } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
protocol.registerSchemesAsPrivileged([{ scheme: "xinying-media", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
Module._load = function (request, parent, main) {
  if (Module._resolveFilename(request, parent, main) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, main);
};
let network = 0, creates = 0, dialogs = 0, response = 0, qualityReads = 0, shutdown;
const deny = () => { network++; throw Error("No external services in draft-upgrade UI fixture"); };
globalThis.fetch = net.fetch = net.request = shell.openExternal = deny;
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = deny; }
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = deny;
const profile = path.join(temporary, "profile"); fs.mkdirSync(profile); app.setPath("userData", profile); app.setPath("sessionData", profile);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/.test(details.url) }));
  // A fixture-owned exact local original only. Production protocol/profile is
  // never started, and thumbnail or arbitrary filesystem URLs are not served.
  const originalImage = path.join(repo, "build/icon.png");
  protocol.handle("xinying-media", request => {
    const url = new URL(request.url);
    if (url.hostname !== "asset" || url.searchParams.get("path") !== originalImage) return new Response(null, { status: 404 });
    return new Response(fs.readFileSync(originalImage), { headers: { "Content-Type": "image/png" } });
  });
  const load = name => require(path.join(repo, "dist-electron", `${name}.js`));
  const { XinyingDatabase } = load("core/database"), { XinyingService } = load("core/service"), { createAppPaths } = load("core/paths");
  const { OfficialMcpService } = load("main/official-mcp/service"), { JobWorker } = load("main/job-worker"), { registerIpcHandlers } = load("main/ipc-handlers");
  const { AiStore } = load("main/ai/store"), { AiRuntime } = load("main/ai/runtime"), { AiDirectorService } = load("main/ai/service"), { registerAiIpc } = load("main/ai/ipc"), { IPC } = load("shared/ipc");
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const context = { context_ref: "fixture-context", project_id: "fixture-project", avp_session_id: "fixture-session", mode: "capability", project_name: "样片升级验收" };
  db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), new Date().toISOString());
  const project = core.createProject({ name: "样片升级验收", prompt: "保留工作台草稿", mode: "text-to-video", draftMode: true, resolution: "480p", platformProjectId: "fixture-project", platformWorkspaceId: "fixture-team",
    platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session" });
  const source = core.submitGeneration(project.id);
  core.recordJobExecutionState(source.id, { executionEngine: "official-mcp", officialReceipt: { taskId: 100, projectId: context.project_id, sessionId: context.avp_session_id } });
  core.updateJob(source.id, { status: "completed", platformTaskId: "official:100", outputUrl: "https://media.bluemediacdn.com/draft.mp4", completedAt: "2026-12-03T01:00:00Z" });
  core.syncPlatformResults(project.id, [
    ["older-offset", "2026-12-04T10:00:00+08:00", 101, "server"], ["newer-utc", "2026-12-04T03:00:00Z", 102, "server"],
    ["unknown-nine", "2099-01-01T00:00:00Z", 9, "first-seen"], ["unknown-hundred", "2020-01-01T00:00:00Z", 100, "first-seen"],
  ].map(([id, createdAt, materialId, timestampSource]) => ({ id, createdAt, officialMaterial: { materialId, remoteProjectId: context.project_id, timestampSource },
    projectId: project.id, platformProjectId: project.platformProjectId, platformTaskId: `material:fixture-project:${materialId}`, jobId: null, source: "project", mediaKind: "image",
    name: id, prompt: id, outputUrl: null, outputPath: path.join(repo, "build/icon.png"), previewUrl: null, available: true, marked: false, lastSeenAt: new Date().toISOString() })), "project", { exactOriginalUrls: true });
  if (process.argv[4] === "quality") {
    // Other members' official-list originals: no local jobs or pre-computed
    // quality. Exercise the production parser -> SQLite -> IPC -> renderer path.
    const { readOfficialMaterialLibrary } = load("main/official-mcp/material-library");
    const raw = [
      ["quality-draft", 854, 480], ["quality-720", 1280, 720], ["quality-1080", 1080, 1920],
      ["quality-4k", 2160, 3840], ["quality-480", 854, 480], ["quality-unknown", null, null],
    ].map(([id, Width, Height], index) => ({ material_id: 2000 - index, material_type: "ai_video", material_name: id,
      cdn_url: `https://media.bluemediacdn.com/${id}_720p.mp4`, post_cdn_url: null,
      source_info: Width ? { SourceInfo: { FileType: "video", NormalizedFileType: "video", Width, Height, VideoStreamMeta: { Width, Height } } } : null,
      show_updated_time: new Date(Date.UTC(2026, 11, 4, 10 - index)).toISOString(), tag_list: id === "quality-1080" ? ["liked"] : [],
      task_create_parmas: { prompt: id, ...(index === 0 ? { is_draft: true, resolution: "4k" } : {}) },
    }));
    const rows = await readOfficialMaterialLibrary({ project, context, source: "project", previous: [], assertCurrent() {},
      document: { api_code: "material_list", operation: "query", request_schema: { type: "object", required: ["project_id"] },
        response_schema: { properties: { data: { properties: { items: { items: { properties: { material_id: {} } } }, page_info: { properties: { total_count: {} } }, has_more_after: {} } } } } },
      query: async body => {
        qualityReads++; assert.equal(body.project_id, context.project_id); assert.equal(body.filter_avp_session_id, undefined);
        const items = body.material_type === "video" ? raw : [];
        return { code: 0, data: { items, has_more_after: false, page_info: { total_count: items.length, total_page: items.length ? 1 : 0, count: items.length, page_index: 1 } } };
      } });
    core.syncPlatformResults(project.id, rows, "project", { exactOriginalUrls: true, authoritative: false });
    core.markResults([rows.find(row => row.prompt === "quality-4k").id], true);
  }
  const original = core.getProject(project.id), calls = [];
  const echo = resolution => ({ is_final_from_draft: true, resolution, seedance_draft_task_id: "fixture-draft-engine" });
  const properties = { model_variant: { type: "string" }, project_id: { type: "string" }, avp_session_id: { type: "string" }, is_final_from_draft: { type: "boolean" }, original_task_id: { type: "integer" }, resolution: { type: "string" } };
  const official = new OfficialMcpService(core, { connecting: false, store: { read: () => ({ clientId: "fixture-client" }), available: () => true } },
    { available: async () => false, upload: deny, install: deny }, { reset() {}, callTool: async (name, args) => {
      calls.push({ name, api: args.api_code });
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { type: "object", properties: args.api_code === "t2v_session_task_create" ? properties : args.api_code === "model_list" ? { select_tag_list: {} } : { project_id: {}, task_ids: {} } } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [{ code: "fixture-seedance", model_name: "Seedance 2.5 全能参考", model_variant: "fixture-seedance:reference2video", agent_schema: { params: { is_draft: { supported: true }, resolution: { options: ["1080p", "4k"] } } } }] } };
      if (name === "blue_exec_api" && args.api_code === "task_detail") return args.body.task_ids[0] === 100
        ? { data: [{ task_id: 100, status: "SUCCESS", is_draft: true, current_draft_valid: true, input_params: { is_draft: true, inner_task_type: "reference2video", aspect: "9:16" }, result: { id: "fixture-draft-engine", model: "fixture-seedance", duration: 4 } }] }
        : { data: [{ task_id: 200, status: "SUCCESS", input_params: echo("4k"), artifacts: [{ state: "ready", media_type: "video", width: 2160, height: 3840, url: "https://media.bluemediacdn.com/upgraded.mp4" }] }] };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        creates++; assert.deepEqual(Object.keys(args.body).sort(), Object.keys(properties).sort()); assert.equal(args.body.original_task_id, 100);
        assert.equal(args.body.resolution, "4k"); return { data: { id: null, data: { project_id: context.project_id, base_task_id: 200, task_data: { input_params: echo("4k") } } } };
      }
      throw Error(`Unexpected tool ${name}:${args.api_code}`);
    } });
  const worker = new JobWorker(core, official);
  const ai = new AiDirectorService(new AiStore(db, { available: () => false, encrypt: deny, decrypt: deny }), new AiRuntime(path.join(temporary, "ai")), undefined, core);
  const window = new BrowserWindow({ show: false, width: 1440, height: 1000, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  dialog.showMessageBox = async (_window, options) => { assert.equal(options.title, "确认样片升级（可能扣费）"); assert.equal(options.defaultId, 0); assert.equal(options.cancelId, 0); dialogs++; return { response }; };
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle, isVisible: () => false, setBounds() {}, hide() {}, cancelLogin() {} }, {}, worker, {}, official);
  const dispose = registerAiIpc(window, ai);
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle", message: "" }));
  globalThis.draftFixture = { approve: () => { response = 1; }, stats: () => ({ creates, dialogs, network, qualityReads, jobs: core.listJobs(), results: core.listResults(project.id), calls }),
    start: async () => { await worker.processQueue(); return core.listJobs().find(job => job.id !== source.id); },
    // Synthetic stored-progress fixture only; no claim that MCP currently
    // exposes a percentage, and no change to production task parsing.
    progress: value => { const task = core.listJobs().find(job => job.id !== source.id); assert.ok(task && task.status === "running"); return core.updateJob(task.id, { progress: value }); },
    run: async () => { await worker.processQueue(); const task = core.listJobs().find(job => job.id !== source.id); assert.ok(task); await worker.refreshGenerationReceipts([task.id]); return core.getJob(task.id); },
    shutdown: () => shutdown ??= (async () => {
      worker.stop(); await worker.drain(); dispose(); await ai.shutdown(); await core.shutdownResultEdits();
      assert.deepEqual(core.getProject(project.id), original); assert.equal(core.getJob(source.id).status, "completed"); assert.equal(network, 0);
      const jobs = core.listJobs().map(job => [job.id, job.status]);
      const qualities = core.listResults(project.id).map(row => [row.id, row.officialMaterial?.videoQuality ?? null]);
      db.close(); const reopened = new XinyingDatabase(paths.databasePath);
      try {
        assert.equal(reopened.db.pragma("integrity_check", { simple: true }), "ok");
        const restored = new XinyingService(reopened, paths);
        assert.deepEqual(restored.listJobs().map(job => [job.id, job.status]), jobs);
        assert.deepEqual(restored.listResults(project.id).map(row => [row.id, row.officialMaterial?.videoQuality ?? null]), qualities);
      } finally { reopened.close(); }
      return { originalWorkbenchUnchanged: true, originalDraftPreserved: true, sqliteReopened: true, network, creates, dialogs, productionMainStarted: false };
    })() };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { console.error(error); app.exit(1); });
app.on("window-all-closed", () => app.quit());
