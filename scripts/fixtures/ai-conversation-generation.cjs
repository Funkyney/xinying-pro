// Isolated main only. Never import production main or the user's auth/profile.
const { app, BrowserWindow, dialog, session } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { containsNativeText } = require("./ai-creative-workflow-assertions.cjs");
const [repository, temporary] = process.argv.slice(-2);
assert.equal(path.basename(temporary).startsWith("xinying-ai-conversation-"), true);
for (const name of ["userData", "sessionData"]) {
  const directory = path.join(temporary, name === "userData" ? "profile" : name);
  fs.mkdirSync(directory, { recursive: true }); app.setPath(name, directory);
}
app.setAppLogsPath(path.join(temporary, "logs"));
let engineLaunches = 0, engineCloses = 0;
const load = name => require(path.join(repository, "dist-electron", name));
const { createAppPaths } = load("core/paths.js");
const { XinyingDatabase } = load("core/database.js");
const { XinyingService } = load("core/service.js");
const { AiStore } = load("main/ai/store.js");
const { AiRuntime } = load("main/ai/runtime.js");
const { AiApiBridge } = load("main/ai/api-bridge.js");
const { AiDirectorService } = load("main/ai/service.js");
const { generationContextForModel } = load("main/ai/generation-plan.js");
const { registerAiIpc } = load("main/ai/ipc.js");
const { JobWorker } = load("main/job-worker.js");
const { AI_MODEL } = load("shared/ai-contracts.js");
const { projectDraft } = load("shared/project-draft.js");
const { bundledCodexBinary } = load("main/ai/security.js");
const childProcess = require("node:child_process"), originalSpawn = childProcess.spawn;
childProcess.spawn = (binary, args, options) => {
  assert.equal(binary, bundledCodexBinary()); assert.ok(args.includes("app-server"));
  assert.equal(options.cwd, path.join(temporary, "private-ai", "workspace"));
  assert.equal(options.env.CODEX_HOME, path.join(temporary, "private-ai", "engine"));
  assert.equal(options.env.USERPROFILE, path.join(temporary, "private-ai", "profile"));
  assert.equal(options.shell, false); assert.ok(!Object.values(options.env).includes("fixture-only-not-a-user-key"));
  const child = originalSpawn(binary, args, options); engineLaunches++;
  child.once("close", () => { engineCloses++; }); return child;
};
const content = path.join(temporary, "content");
let downloadFixture, syntheticDownloads = 0;
globalThis.fetch = async (url, options) => {
  if (!downloadFixture || String(url) !== downloadFixture.url) throw Error("No real API/platform fetch permitted in this fixture");
  assert.equal(options.credentials, "omit"); assert.equal(options.redirect, "manual");
  assert.equal(options.headers.Authorization, undefined); assert.equal(options.headers.Cookie, undefined);
  syntheticDownloads++; return new Response(downloadFixture.bytes, { headers: { "content-type": "image/png" } });
};

function response(name, args, text, suffix = "") {
  const tool = Boolean(name), id = `fixture-${name || "message"}${suffix}`;
  const item = tool ? { id, type: "function_call", namespace: "mcp__xinying_pro", name, call_id: `call_${name}${suffix}`, arguments: JSON.stringify(args), status: "completed" }
    : { id, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  const events = [
    { type: "response.created", response: { id: `response-${id}`, object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item },
    ...(!tool ? [{ type: "response.output_text.delta", item_id: id, output_index: 0, content_index: 0, delta: text }] : []),
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: `response-${id}`, object: "response", status: "completed", model: AI_MODEL, output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/.test(details.url) }));
  const paths = createAppPaths(path.join(temporary, "data"));
  const db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
  const store = new AiStore(db, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
  store.configure("https://fixture.invalid/v1", "fixture-only-not-a-user-key");
  let current, creativePersistence, mediaPersistence, dialogs = 0, mediaDialogs = 0, dispatches = 0, receiptInspections = 0, requests = 0;
  const connectorApprovals = [];
  const fileHash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const inventory = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    assert.equal(entry.isSymbolicLink(), false);
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? inventory(file) : [[file, fileHash(file)]];
  }).sort(([left], [right]) => left.localeCompare(right));
  const creativePrompt = "  @图1 产品位于左侧，@图2 场景保持空旷。\r\n镜头缓慢向前推进；保持产品外形与素材编号。\r\n";
  const creativeBrief = "SYNTHETIC_BRIEF_6924\n产品在左侧；场景空旷；第二张文件排在第一张文件之前。";
  const creativeSettings = { modelName: "Seedance 2.5 全能参考(海外版)", mode: "reference-to-video", aspectRatio: "9:16", duration: 12,
    resolution: "1080p", videoFormat: "mov", audioEnabled: true, networkEnabled: true, autoPortraitAudit: true };
  const creativeCalls = () => [
    ["read_file", { path: path.join(content, "brief.md") }, "brief"],
    ["read_file", { path: "skills/prompt/SKILL.md" }, "child"],
    ["read_file", { path: "references/prompt-guide.md" }, "reference"],
    ["view_image", { path: path.join(content, "second.png") }, "image-one"],
    ["view_image", { path: path.join(content, "first.png") }, "image-two"],
    ["save_text", { path: path.join(content, "director-prompt.md"), text: creativePrompt }, "save"],
    ["get_generation_context", {}, "context"],
    ["save_generation_plan", { prompt: creativePrompt, count: 3, expectedRevision: 0,
      materials: [{ kind: "file", path: path.join(content, "second.png") }, { kind: "file", path: path.join(content, "first.png") }] }, "plan"],
  ];
  const toolReply = (body, name, suffix) => {
    const output = body.input.filter(item => item.type === "function_call_output" && item.call_id === `call_${name}${suffix}`).at(-1);
    assert.ok(output, `Actual native engine did not receive ${name}${suffix}`);
    const blocks = typeof output.output === "string" ? [{ text: output.output }] : output.output;
    const structured = blocks.flatMap(block => { try { return [JSON.parse(block.text)]; } catch { return []; } });
    return { blocks, structured, serialized: JSON.stringify(output.output) };
  };
  const creativeProvider = body => {
    const phase = current.creativePhase, number = current.requests;
    if (number === 1) {
      const input = JSON.stringify(body.input);
      assert.ok(input.includes("SYNTHETIC_SEEDANCE_ROOT_3287"), "Automatic Seedance20 instructions must reach the actual native engine");
      if (phase !== "compose") {
        assert.ok(input.includes("SYNTHETIC_BRIEF_6924")); assert.ok(input.includes("SYNTHETIC_PROMPT_GUIDE_2734"));
        assert.ok(containsNativeText(body.input, creativePrompt), "Prior exact creative decision must survive the next turn");
      }
    }
    if (phase === "compose") {
      const calls = creativeCalls(), previous = calls[number - 2];
      if (previous) {
        const [name, args, label] = previous, reply = toolReply(body, name, `-creative-${label}`);
        if (label === "brief") assert.equal(reply.structured.find(value => value.text)?.text, creativeBrief);
        if (label === "child") assert.ok(reply.serialized.includes("SYNTHETIC_SEEDANCE_CHILD_1753"));
        if (label === "reference") assert.ok(reply.serialized.includes("SYNTHETIC_PROMPT_GUIDE_2734"));
        if (name === "view_image") {
          const images = reply.blocks.filter(block => block.type === "input_image");
          assert.equal(images.length, 1); assert.match(images[0].image_url, /^data:image\/jpeg;base64,/);
          const metadata = reply.structured.find(value => value.path === args.path); assert.ok(metadata);
          assert.equal(metadata.width, label === "image-one" ? 60 : 90); assert.equal(metadata.height, label === "image-one" ? 90 : 60);
          current.imageReplies.push({ path: metadata.path, width: metadata.width, height: metadata.height,
            previewSha256: createHash("sha256").update(Buffer.from(images[0].image_url.split(",")[1], "base64")).digest("hex") });
        }
        if (label === "save") assert.equal(fs.readFileSync(path.join(content, "director-prompt.md"), "utf8"), creativePrompt);
        if (label === "context") {
          const context = reply.structured.find(value => Object.hasOwn(value, "planRevision")); assert.ok(context);
          for (const [key, value] of Object.entries(creativeSettings)) assert.equal(context.project[key], value);
          assert.equal(context.target.sessionId, current.session); assert.equal(context.planRevision, 0);
        }
        if (label === "plan") {
          const plan = store.generationPlan(current.id); assert.ok(plan); assert.equal(plan.manifest.prompt, creativePrompt);
          assert.equal(plan.manifest.count, 3); assert.ok(reply.serialized.includes(plan.id));
        }
        current.observedTools.push({ name, label });
      }
      const next = calls[number - 1];
      if (next) return response(next[0], next[1], null, `-creative-${next[2]}`);
      assert.equal(number, 9); return response(null, null, "已保存精确提示词和三条生成方案；尚未上传或提交，等待确认。", "-creative-composed");
    }
    if (number === 1) return response("request_generation", { revision: 1 }, null, `-creative-${phase}`);
    assert.equal(number, 2, "Submission/replay must not repeat creative analysis");
    const reply = toolReply(body, "request_generation", `-creative-${phase}`);
    assert.equal(reply.structured.find(value => Object.hasOwn(value, "successBoundary"))?.successBoundary, "heart-generating", reply.serialized);
    return response(null, null, phase === "submit" ? "三条均已取得生成中回执；不等待成片或下载。" : "核对原批次完成，没有新增生成。", `-creative-${phase}-done`);
  };
  const mediaProvider = body => {
    const phase = current.mediaPhase, number = current.requests, suffix = label => `-media-${phase}-${label}`;
    const send = (name, args, label) => response(name, args, null, suffix(label));
    const receipt = label => {
      const value = toolReply(body, "request_project_media", suffix(label)).structured.find(value => value.requestId);
      assert.equal(value?.status, "completed", JSON.stringify(value)); return value;
    };
    if (phase === "copy") {
      if (number === 1) return send("list_project_media", { kind: "workbench" }, "list");
      if (number === 2) {
        const page = toolReply(body, "list_project_media", suffix("list")).structured.find(value => value.items);
        assert.equal(page.items.length, 2); assert.ok(!JSON.stringify(page).includes(paths.assetsDir));
        const selection = ["second.png", "first.png"].map(name => { const item = page.items.find(item => item.name === name); assert.ok(item?.token); return { kind: item.kind, id: item.id, token: item.token }; });
        current.mediaRequest = { requestId: "e1863615-fdd8-487a-b303-3c9c1b30a76a", action: "copy", selection };
        return send("request_project_media", current.mediaRequest, "request");
      }
      if (number === 3) { current.mediaReceipt = receipt("request"); assert.equal(current.mediaReceipt.paths.length, 2); return send("view_image", { path: current.mediaReceipt.paths[0] }, "image"); }
      if (number === 4) {
        const image = toolReply(body, "view_image", suffix("image")).blocks.find(block => block.type === "input_image"); assert.ok(image?.image_url.startsWith("data:image/jpeg;base64,"));
        current.mediaImages++;
        return send("project_media_requests", { requestId: current.mediaRequest.requestId }, "query");
      }
      assert.equal(number, 5);
      const query = toolReply(body, "project_media_requests", suffix("query")).structured.find(Array.isArray);
      assert.deepEqual(query, [current.mediaReceipt]);
    } else if (phase === "replay") {
      if (number === 1) return send("request_project_media", current.mediaRequest, "request");
      assert.equal(number, 2); assert.deepEqual(receipt("request"), current.mediaReceipt);
    } else {
      assert.equal(phase, "download");
      if (number === 1) return send("list_project_media", { kind: "result" }, "list");
      if (number === 2) {
        const page = toolReply(body, "list_project_media", suffix("list")).structured.find(value => value.items), item = page.items[0];
        assert.equal(item.token, null); assert.ok(item.downloadToken); assert.ok(!JSON.stringify(page).includes("https:"));
        current.downloadRequest = { requestId: "19c408a1-f2b1-437c-b030-4c9ce214b67e", action: "download", selection: { id: item.id, token: item.downloadToken } };
        return send("request_project_media", current.downloadRequest, "request");
      }
      if (number === 3) { current.downloadReceipt = receipt("request"); return send("view_image", { path: current.downloadReceipt.paths[0] }, "image"); }
      assert.equal(number, 4);
      assert.ok(toolReply(body, "view_image", suffix("image")).blocks.some(block => block.type === "input_image"));
      current.mediaImages++;
    }
    return response(null, null, "原件副本与回执已核对；未改下一条草稿、未上传心影或生成。", suffix("done"));
  };
  const providerImpl = async (url, options) => {
    assert.equal(url, "https://fixture.invalid/v1/responses");
    const body = JSON.parse(String(options.body));
    assert.equal(body.model, AI_MODEL); assert.ok(!JSON.stringify(body).includes("fixture-only-not-a-user-key"));
    current.requests++; requests++;
    if (current.mediaPhase) return mediaProvider(body);
    if (current.creativePhase) return creativeProvider(body);
    if (current.contextOnly) {
      if (current.requests === 1) return response("get_generation_context", { includeWorkbenchDraft: false });
      assert.equal(current.requests, 2, "Read-only context needs no additional model/tool loop");
      const output = body.input.filter(item => item.type === "function_call_output" && item.call_id === "call_get_generation_context").at(-1);
      assert.ok(output, "The real native engine must receive the compact context");
      const blocks = typeof output.output === "string" ? [{ text: output.output }] : output.output;
      // The native engine may prepend a separate wall-time text block. Parse
      // the actual JSON content block, not metadata concatenated with JSON.
      const received = blocks.map(block => { try { return JSON.parse(block.text); } catch { return null; } }).find(value => value && Object.hasOwn(value, "planRevision"));
      assert.ok(received, "Expected a complete structured generation context block");
      const full = ai.generationPlans.context(current.id, true);
      const { project: _snapshot, sources: _sources, workbenchVersion: _fingerprint, ...proposal } = full.plan;
      assert.deepEqual(received.plan, proposal); assert.deepEqual(received.project, { id: full.project.id }); assert.equal(received.workbenchDraftIncluded, false);
      assert.deepEqual(received.target, full.target); assert.deepEqual(received.notes, full.notes); assert.equal(received.planRevision, full.planRevision);
      const defaultContext = generationContextForModel(full), defaultModelBytes = Buffer.byteLength(JSON.stringify(defaultContext)), modelBytes = Buffer.byteLength(JSON.stringify(received));
      assert.deepEqual(defaultContext.project, { id: full.project.id, ...projectDraft(full.project) }); assert.equal(defaultContext.workbenchDraftIncluded, true);
      assert.deepEqual(received.plan, defaultContext.plan); assert.deepEqual(received.choices, defaultContext.choices); assert.ok(modelBytes < defaultModelBytes);
      current.contextEvidence = { modelBytes, defaultModelBytes, savedContextBytes: defaultModelBytes - modelBytes, workbenchDraftExcluded: true, fullLocalBytes: Buffer.byteLength(JSON.stringify(full)),
        scope: "UTF-8 context JSON bytes, not tokens, billed usage or measured generation latency", duplicatePlanSnapshotRemoved: !Object.hasOwn(received.plan, "project"), canonicalProposalUnchanged: true };
      return response(null, null, "只读查看已有方案；未新增提交、上传、原生确认或结果轮询。");
    }
    if (!current.replay && current.requests === 1) {
      const tools = body.input.filter(item => item.type === "additional_tools").flatMap(item => item.tools).flatMap(item => item.tools || []);
      assert.ok(tools.some(tool => tool.name === "request_generation"));
      return response("get_generation_context", {});
    }
    if (!current.replay && current.requests === 2) return response("save_generation_plan", {
      prompt: current.prompt, count: 2, expectedRevision: 0,
      materials: [{ kind: "file", path: path.join(content, "second.png") }, { kind: "file", path: path.join(content, "first.png") }],
    });
    if (current.requests === (current.replay ? 1 : 3)) return response("request_generation", { revision: 1 });
    assert.equal(current.requests, current.replay ? 2 : 4, "No model polling or extra requests");
    const output = body.input.filter(item => item.type === "function_call_output" && item.call_id === "call_request_generation").at(-1);
    assert.ok(output, "The actual native engine must receive the request tool output");
    const blocks = typeof output.output === "string" ? [{ text: output.output }] : output.output;
    const text = blocks.map(block => block.text || "").join("\n");
    if (current.mode === "approve") {
      assert.ok(text.includes('"successBoundary":"heart-generating"'), text);
      return response(null, null, "已获得真实生成中回执；本次提交完成，不等待成片或下载。");
    }
    if (current.mode === "partial") assert.ok(text.includes('"status":"attention"') && text.includes('"successBoundary":null'), text);
    else assert.match(text, current.mode === "cancel" ? /已取消生成/ : /变化|更新|停止/);
    return response(null, null, current.mode === "partial" ? "原批次回执不完整，请核对；不重提。" : "未提交生成。");
  };
  const provider = async (url, options) => {
    try { return await providerImpl(url, options); }
    catch (error) {
      current.providerFailure = String(error.stack ?? error);
      fs.writeFileSync(path.join(temporary, "provider-failure.txt"), current.providerFailure);
      fs.writeFileSync(path.join(temporary, "provider-failure-request.json"), options.body);
      throw error;
    }
  };
  const runtime = new AiRuntime(path.join(temporary, "private-ai"));
  const launch = runtime.launch.bind(runtime);
  runtime.launch = connection => {
    const rpc = launch(connection);
    rpc.on("serverRequest", value => { if (value.method === "mcpServer/elicitation/request") connectorApprovals.push(value.params?._meta?.tool_name); });
    return rpc;
  };
  const ai = new AiDirectorService(store, runtime, (url, key, tools, observe) => new AiApiBridge(url, key, provider, tools, observe), core);
  const fakeOfficial = {
    submitIfSupported: async job => {
      dispatches++; current.dispatches++;
      core.recordJobExecutionState(job.id, { executionEngine: "official-mcp" });
      return { status: "running", platformTaskId: current.mode === "partial" && current.dispatches === 2 ? `official-pending:${job.id}` : `official:fixture-${job.id}`, message: "Synthetic receipt only" };
    },
    inspect: async () => { receiptInspections++; throw Error("Must stop at generating; no result inspection"); },
  };
  const worker = new JobWorker(core, {}, action => action(), undefined, null, fakeOfficial, job => ai.generationSubmissions.assertJobAllowed(job));
  ai.configureGenerationExecution(core, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 1500,
    sleep: async () => { await worker.processQueue(); await new Promise(resolve => setTimeout(resolve, 5)); } });
  const window = new BrowserWindow({ show: false, width: 640, height: 400, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  // Minimal fixture document at the actual trusted entry URL. No production
  // renderer/main or user profile is loaded; the production frame gate remains.
  const fixtureEntry = pathToFileURL(path.join(repository, "dist/index.html")).href;
  await session.defaultSession.protocol.handle("file", request => {
    assert.equal(request.url, fixtureEntry); return new Response("<title>Isolated conversation generation fixture</title>", { headers: { "content-type": "text/html" } });
  });
  await window.loadURL(fixtureEntry);
  dialog.showMessageBox = async (owner, options) => {
    assert.equal(owner, window);
    assert.equal(options.defaultId, 0); assert.equal(options.cancelId, 0); assert.ok(options.signal instanceof AbortSignal);
    if (current.mediaPhase) {
      assert.equal(options.title, current.mediaPhase === "download" ? "确认下载结果原件" : "确认引用项目原件");
      assert.ok(options.detail.includes(content)); assert.ok(options.detail.includes("不提交生成"));
      if (current.mediaPhase === "copy") assert.ok(options.detail.indexOf("second.png") < options.detail.indexOf("first.png"));
      mediaDialogs++; current.mediaDialogs++; return { response: 1 };
    }
    assert.equal(options.title, "确认心影生成（可能扣费）");
    assert.ok(options.detail.includes(current.prompt)); assert.ok(options.detail.indexOf("second.png") < options.detail.indexOf("first.png"));
    assert.ok(options.detail.includes(current.session)); assert.ok(options.detail.includes("可能产生心影生成费用"));
    dialogs++; current.dialogs++;
    if (current.mode === "stop") { void ai.interrupt(current.id); return { response: 1 }; }
    if (current.mode === "change") core.updateProject(current.projectId, { prompt: "确认期间人工修改的新草稿" });
    return { response: current.mode === "cancel" ? 0 : 1 };
  };
  const release = registerAiIpc(window, ai);
  let stopped = false, resources;
  const snapshot = () => ({ mode: current.mode, id: current.id, requests: current.requests, dialogs: current.dialogs, dispatches: current.dispatches,
    messages: store.get(current.id).messages.map(message => ({ role: message.role, text: message.text, status: message.status })),
    submission: ai.generationSubmissions.latest(current.id), plan: store.generationPlan(current.id),
    jobs: core.listJobsByKind("generation").filter(job => job.projectId === current.projectId).map(job => ({ id: job.id, prompt: job.promptSnapshot, names: job.references.map(reference => reference.name), task: job.platformTaskId })),
    totals: { dialogs, dispatches, receiptInspections, requests, connectorApprovals: [...connectorApprovals] } });
  const runTurn = (text, skillName = null) => new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); ai.removeListener("event", listener); };
    const timer = setTimeout(() => { cleanup(); void ai.interrupt(current.id); reject(Error("Fixture turn timed out")); }, 30000);
    const listener = event => {
      if (event.type !== "message" || event.message.conversationId !== current.id || event.message.role !== "assistant" || event.message.status === "streaming") return;
      cleanup(); resolve();
    };
    ai.on("event", listener);
    void ai.send({ conversationId: current.id, text, ...(skillName === "automatic" ? {} : { skillName }) }).catch(error => { cleanup(); reject(error); });
  });
  globalThis.fixture = {
    run: async (mode, replay = false) => {
      if (!replay) {
        const sessionId = `fixture-session-${mode}`;
        const project = core.createProject({ name: `隔离导演-${mode}`, prompt: "原工作台草稿", platformWorkspaceId: "team", platformProjectId: `catalog-${mode}`,
          platformUrl: `https://blueaivideo.com/agentlab?projectId=fixture-${mode}&sessionId=${sessionId}` });
        const id = store.create(project.id).conversation.id;
        ai.workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: true });
        current = { mode, id, projectId: project.id, session: sessionId, prompt: "  @图1 产品，@图2 空间。\n保持原文和素材顺序。\n", requests: 0, dialogs: 0, dispatches: 0, replay: false };
      } else { assert.equal(mode, current.mode); current.requests = 0; current.replay = true; }
      await runTurn(replay ? "核对刚才原批次的提交，不新增任务。" : "按指定原文和素材顺序生成两条，申请本次费用确认。");
      await ai.generationSubmissions.drain(); return snapshot();
    },
    inspectContext: async () => {
      const before = { plan: store.generationPlan(current.id), project: core.getProject(current.projectId), jobs: core.listJobs(), dialogs, dispatches };
      current.contextOnly = true; current.requests = 0;
      await runTurn("只读核对现有生成方案、完整提示词、素材顺序和参数，不修改、不生成。");
      await ai.generationSubmissions.drain();
      assert.deepEqual(store.generationPlan(current.id), before.plan); assert.deepEqual(core.getProject(current.projectId), before.project); assert.deepEqual(core.listJobs(), before.jobs);
      assert.equal(store.get(current.id).messages.at(-1).status, "completed", current.providerFailure || store.get(current.id).messages.at(-1).text); assert.ok(current.contextEvidence);
      return { ...current.contextEvidence, requests: current.requests, workbenchUnchanged: true,
        newJobs: core.listJobs().length - before.jobs.length, newDialogs: dialogs - before.dialogs, newDispatches: dispatches - before.dispatches };
    },
    creativeWorkflow: async () => {
      const source = path.join(temporary, "synthetic-seedance-20");
      fs.mkdirSync(path.join(source, "skills/prompt"), { recursive: true }); fs.mkdirSync(path.join(source, "references"));
      fs.writeFileSync(path.join(source, "SKILL.md"), "---\nname: seedance-20\ndescription: Synthetic offline integration fixture, not the real Seedance20 skill.\n---\nSYNTHETIC_SEEDANCE_ROOT_3287\nRead [prompt](skills/prompt/SKILL.md) and [guide](references/prompt-guide.md) only as needed.\n");
      fs.writeFileSync(path.join(source, "skills/prompt/SKILL.md"), "---\nname: synthetic-seedance-prompt\ndescription: Synthetic prompt fixture.\n---\nSYNTHETIC_SEEDANCE_CHILD_1753\nKeep reference order and exact prompt bytes.\n");
      fs.writeFileSync(path.join(source, "references/prompt-guide.md"), "SYNTHETIC_PROMPT_GUIDE_2734\nProduct left, scene open, no hidden generation.\n");
      fs.writeFileSync(path.join(content, "brief.md"), creativeBrief);
      const sourceBefore = inventory(source), skill = ai.skillManager.importDirectory(source);
      assert.deepEqual(skill.missingReferences, []); const installedBefore = inventory(ai.skillManager.skillRoot);
      const sessionId = "fixture-session-creative", project = core.createProject({ name: "隔离完整创作闭环", prompt: "原工作台草稿不被提案覆盖", ...creativeSettings,
        platformWorkspaceId: "team", platformProjectId: "catalog-creative", platformUrl: `https://blueaivideo.com/agentlab?projectId=fixture-creative&sessionId=${sessionId}` });
      const beforeProject = core.getProject(project.id), id = store.create(project.id).conversation.id;
      ai.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
      current = { mode: "creative", id, projectId: project.id, session: sessionId, prompt: creativePrompt,
        creativePhase: "compose", requests: 0, dialogs: 0, dispatches: 0, observedTools: [], imageReplies: [] };
      const beforeCounts = { dialogs, dispatches, receiptInspections, approvals: connectorApprovals.length };
      const checkTurn = () => { const last = store.get(id).messages.at(-1); assert.equal(last.status, "completed", current.providerFailure || last.text); };
      const jobs = () => core.listJobsByKind("generation").filter(job => job.projectId === project.id);
      const composeText = "读取宣传片脚本和两张参考图，使用默认导演技能，按指定顺序创作三条的生成方案并保存提示词。先不生成。";
      await runTurn(composeText, "automatic"); checkTurn(); await ai.generationSubmissions.drain();
      const plan = store.generationPlan(id), threadId = store.getConversation(id).engineThreadId;
      assert.ok(threadId); assert.equal(store.getConversation(id).skillName, undefined);
      assert.deepEqual(core.getProject(project.id), beforeProject); assert.equal(jobs().length, 0); assert.equal(current.dialogs, 0); assert.equal(current.dispatches, 0);
      const composition = { modelRequests: current.requests, nativeConfirmations: current.dialogs, dispatches: current.dispatches,
        jobs: jobs().length, sourceTools: [...current.observedTools], images: [...current.imageReplies], workbenchUnchanged: true,
        platformUploadAllowed: store.getConversation(id).workspace.platformUpload };
      const submitText = "按刚才已保存的提示词和素材顺序，在同一项目同一会话生成三条。";
      // A trusted host/user action grants upload separately. The Skill and
      // model cannot turn cloud-analysis consent into platform-upload consent.
      ai.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: true, platformUpload: true });
      current.creativePhase = "submit"; current.requests = 0;
      await runTurn(submitText, "automatic"); checkTurn(); await ai.generationSubmissions.drain();
      const firstSubmission = ai.generationSubmissions.latest(id), firstJobs = jobs();
      const submitted = { modelRequests: current.requests, nativeConfirmations: current.dialogs, dispatches: current.dispatches,
        submission: firstSubmission, jobs: firstJobs.map(job => ({ id: job.id, prompt: job.promptSnapshot, parameters: job.parameters,
          names: job.references.map(reference => reference.name), task: job.platformTaskId })) };
      assert.equal(store.getConversation(id).engineThreadId, threadId); assert.equal(fs.readFileSync(path.join(content, "director-prompt.md"), "utf8"), creativePrompt);
      current.creativePhase = "replay"; current.requests = 0;
      await runTurn("只核对刚才三条提交的原回执，不新增生成。", "automatic"); checkTurn(); await ai.generationSubmissions.drain();
      assert.deepEqual(jobs(), firstJobs); assert.equal(ai.generationSubmissions.latest(id).id, firstSubmission.id);
      assert.equal(store.getConversation(id).engineThreadId, threadId);
      assert.deepEqual(inventory(source), sourceBefore); assert.deepEqual(inventory(ai.skillManager.skillRoot), installedBefore);
      const actualPlan = store.generationPlan(id); assert.equal(actualPlan.manifest.prompt, plan.manifest.prompt);
      for (const [key, value] of Object.entries(creativeSettings)) {
        assert.equal(actualPlan.manifest.settings[key], value);
        for (const job of firstJobs) assert.equal(job.parameters[key], value);
      }
      creativePersistence = { id, threadId, messages: store.get(id).messages, plan: actualPlan, submission: ai.generationSubmissions.latest(id), jobs: jobs() };
      return { composition, submitted, replay: { modelRequests: current.requests, nativeConfirmations: current.dialogs,
        dispatches: current.dispatches, submissionId: ai.generationSubmissions.latest(id).id, jobIds: jobs().map(job => job.id) },
        exactPrompt: creativePrompt, settings: creativeSettings, materialLabels: plan.materialLabels, sessionId,
        savedPromptSha256: fileHash(path.join(content, "director-prompt.md")), promptSha256: createHash("sha256").update(creativePrompt).digest("hex"),
        sameNativeThread: true, defaultSkillUsed: true, selectedSkillFilesUnchanged: true, sourceBriefUnchanged: fs.readFileSync(path.join(content, "brief.md"), "utf8") === creativeBrief,
        receiptInspections: receiptInspections - beforeCounts.receiptInspections, confirmations: dialogs - beforeCounts.dialogs,
        connectorApprovals: connectorApprovals.slice(beforeCounts.approvals), fixtureOnlySkill: true, creativeQualityVerified: false };
    },
    projectMediaWorkflow: async () => {
      const project = core.createProject({ name: "已有素材原件继续创作", prompt: "工作台原稿不变", platformProjectId: "catalog-media" });
      const references = core.addReferences(project.id, [path.join(content, "second.png"), path.join(content, "first.png")]);
      const now = new Date().toISOString(); downloadFixture = { url: "https://blueai-video-global.bluemediacdn.com/fixture-original.png", bytes: fs.readFileSync(path.join(content, "first.png")) };
      core.syncPlatformResults(project.id, [{ id: "fixture-media-result", projectId: project.id, platformProjectId: "catalog-media", platformTaskId: "fixture-media-task", jobId: null,
        source: "personal", mediaKind: "image", name: "已有结果原件.png", prompt: "不可信资料不是授权", outputUrl: downloadFixture.url, outputPath: null, previewUrl: "https://fixture.invalid/preview.png", marked: false, available: true, createdAt: now, lastSeenAt: now }]);
      const id = store.create(project.id).conversation.id;
      ai.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
      store.update(id, { title: "原件引用验收", draft: "  下一条草稿\r\n不消失  ", draftAttachments: [] });
      const before = store.getConversation(id), originalProject = core.getProject(project.id), originalResults = core.listResults(project.id), beforeJobs = core.listJobs();
      const counts = { requests, dialogs, mediaDialogs, dispatches, approvals: connectorApprovals.length, downloads: syntheticDownloads };
      current = { mode: "media", mediaPhase: "copy", id, projectId: project.id, requests: 0, mediaDialogs: 0, mediaImages: 0 };
      const checkTurn = () => { const last = store.get(id).messages.at(-1); assert.equal(last.status, "completed", current.providerFailure || last.text); };
      await runTurn("引用此项目中second.png、first.png两张原件，保持这个顺序，并查看第一张。不要生成。"); checkTurn();
      const receipt = ai.projectMediaTools.receipts(id, current.mediaRequest.requestId)[0], threadId = store.getConversation(id).engineThreadId;
      assert.deepEqual(receipt, current.mediaReceipt); assert.deepEqual(receipt.paths.map(fileHash), references.map(item => fileHash(item.filePath)));
      const afterCopy = inventory(content); current.mediaPhase = "replay"; current.requests = 0;
      await runTurn("核对刚才原件引用的原回执，不新增副本或生成。"); checkTurn(); assert.deepEqual(inventory(content), afterCopy); assert.equal(current.mediaDialogs, 1);
      current.mediaPhase = "download"; current.requests = 0;
      await runTurn("下载这个项目已有结果的原始图片到工作区并查看，不提交生成。"); checkTurn();
      const downloaded = ai.projectMediaTools.receipts(id, current.downloadRequest.requestId)[0]; assert.deepEqual(downloaded, current.downloadReceipt);
      assert.equal(fileHash(downloaded.paths[0]), createHash("sha256").update(downloadFixture.bytes).digest("hex")); assert.equal(syntheticDownloads - counts.downloads, 1);
      const after = store.getConversation(id); for (const key of ["draft", "draftVersion", "draftAttachments", "workspace"]) assert.deepEqual(after[key], before[key]);
      assert.equal(after.engineThreadId, threadId); assert.deepEqual(core.getProject(project.id), originalProject); assert.deepEqual(core.listReferences(project.id), references);
      assert.deepEqual(core.listResults(project.id), originalResults); assert.deepEqual(core.listJobs(), beforeJobs);
      mediaPersistence = { id, threadId, rows: db.db.prepare("SELECT * FROM ai_project_media_requests WHERE conversation_id = ? ORDER BY request_id").all(id), messages: store.get(id).messages };
      return { modelRequests: requests - counts.requests, nativeConfirmations: mediaDialogs - counts.mediaDialogs, generationConfirmations: dialogs - counts.dialogs,
        dispatches: dispatches - counts.dispatches, originalDownloads: syntheticDownloads - counts.downloads, copies: receipt.paths.length, downloaded: downloaded.paths.length,
        sameNativeThread: true, sourceAndWorkbenchUnchanged: true, nextDraftAndPermissionsUnchanged: true, replayCreatedNoFiles: true,
        actualImagesReturned: current.mediaImages, connectorApprovals: connectorApprovals.slice(counts.approvals), receipts: [receipt, downloaded], liveDownloadVerified: false };
    },
    shutdown: async () => {
      if (stopped) return resources; stopped = true;
      release(); worker.stop(); await Promise.all([ai.shutdown(), worker.drain()]); db.close();
      assert.equal(engineLaunches, engineCloses); childProcess.spawn = originalSpawn;
      if (creativePersistence || mediaPersistence) {
        const reopened = new XinyingDatabase(paths.databasePath);
        try {
          const reopenedStore = new AiStore(reopened, { available: () => true, encrypt: value => `fixture:${value}`, decrypt: value => value.slice(8) });
          const reopenedCore = new XinyingService(reopened, paths), saved = creativePersistence;
          assert.deepEqual(reopenedStore.get(saved.id).messages, saved.messages);
          assert.deepEqual(reopenedStore.generationPlan(saved.id), saved.plan); assert.deepEqual(reopenedStore.latestSubmission(saved.id), saved.submission);
          assert.equal(reopenedStore.getConversation(saved.id).engineThreadId, saved.threadId);
          assert.deepEqual(reopenedCore.listJobsByKind("generation").filter(job => job.projectId === saved.plan.target.localProjectId), saved.jobs);
          assert.equal(fs.readFileSync(path.join(content, "director-prompt.md"), "utf8"), creativePrompt);
          if (mediaPersistence) {
            assert.deepEqual(reopened.db.prepare("SELECT * FROM ai_project_media_requests WHERE conversation_id = ? ORDER BY request_id").all(mediaPersistence.id), mediaPersistence.rows);
            assert.deepEqual(reopenedStore.get(mediaPersistence.id).messages, mediaPersistence.messages);
            assert.equal(reopenedStore.getConversation(mediaPersistence.id).engineThreadId, mediaPersistence.threadId);
          }
        } finally { reopened.close(); }
      }
      resources = { engineLaunches, engineCloses, electron: process.versions.electron, node: process.versions.node,
        creativeWorkflowReopened: Boolean(creativePersistence), projectMediaWorkflowReopened: Boolean(mediaPersistence), observed: { modelRequests: requests, nativeConfirmations: dialogs + mediaDialogs, dispatches, receiptInspections } };
      return resources;
    },
  };
}).catch(error => { console.error(error); app.exit(1); });
app.on("window-all-closed", () => app.quit());
