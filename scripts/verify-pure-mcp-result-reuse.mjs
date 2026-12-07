import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";

// Actual result editor / preload / IPC / immutable snapshots / queue / service.
// Only external OAuth, Runtime and MCP responses are synthetic. No production
// main, installed data, real network or subprocesses in the Electron host.
if (process.env.XINYING_SMOKE_EXECUTABLE) throw Error("Installed apps are forbidden");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-pure-result-ui-"));
const paths = createAppPaths(temporary), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
const context = { context_ref: "fixture-result", project_id: "fixture-project", avp_session_id: "fixture-session", mode: "capability", project_name: "隔离项目" };
const actor = createHash("sha256").update("result-fixture-client").digest("hex");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZVAAAAABJRU5ErkJggg==", "base64");
const file = (name, bytes) => { const target = path.join(temporary, name); fs.writeFileSync(target, bytes); return target; };
const a = file("第一张.png", png), b = file("第二张.png", Buffer.concat([png, Buffer.from("second")]));
const replacement = file("替换图片.png", Buffer.concat([png, Buffer.from("replacement")]));
const audio = file("节奏参考.wav", Buffer.from("RIFF0000WAVEfmt 0000data0000"));
const output = file("original.mp4", Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from("ftypmp42")])); // No playback claim.
const project = core.createProject({ name: "视频结果编辑隔离验收", prompt: "原始 @图片1 与 @图片2", modelName: "Seedance 2.5 全能参考", mode: "reference-to-video", duration: 5, resolution: "720p",
  networkEnabled: false, autoPortraitAudit: true, smartBalance: true, platformWorkspaceId: "fixture-team", platformProjectId: "fixture-catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session" });
core.addReferences(project.id, [a, b]);
const source = core.submitGeneration(project.id);
core.recordJobExecutionState(source.id, { executionEngine: "official-mcp" });
core.recordJobExecutionState(source.id, { officialReceipt: { taskId: 700, projectId: context.project_id, contextSessionId: context.avp_session_id, conversationScope: "pro-local" },
  officialAttempt: { state: "accepted", actor, projectId: context.project_id, sessionId: context.avp_session_id } },
  { status: "completed", platformTaskId: "official:700", outputPath: output });
const result = core.listResults(project.id)[0]; assert.ok(result); db.close();
let app, terminal; const errors = [];
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  terminal = new Promise(resolve => app.process().once("close", (code, signal) => resolve({ code, signal })));
  await app.firstWindow();
  await app.evaluate(({ dialog }, fixture) => {
    const host = globalThis.officialFixtureHost, { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialRuntime } = host.load("main/official-mcp/runtime"), { OfficialMcpTransport } = host.load("main/official-mcp/transport");
    const state = globalThis.resultReuseFixture = { imports: 0, confirmations: 0, creates: [], uploads: [], details: {} };
    OfficialOAuth.prototype.connect = async function () { this.store.write({ clientId: "result-fixture-client", accessToken: "isolated-token", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES }); };
    OfficialRuntime.prototype.available = async () => true;
    OfficialRuntime.prototype.upload = async (filePath) => { const id = 800 + state.uploads.length; state.uploads.push({ id }); state.details[id] = filePath.endsWith(".wav") ? "audio" : "image"; return id; };
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [state.imports++ === 0 ? fixture.replacement : fixture.audio] });
    dialog.showMessageBox = async (_window, options) => { if (!options.title.includes("视频重新编辑")) throw Error("Unexpected confirmation"); state.confirmations++; return { response: 1 }; };
    const properties = Object.fromEntries(["model_variant", "prompt", "aspect", "duration", "resolution", "generateAudio", "is_draft", "image", "video", "audio", "output_format", "enhance_video_hd", "auto_portrait_audit"].map(name => [name, {}]));
    const model = { model_name: "Seedance 2.5 全能参考", model_variant: "doubao-seedance-2-5-260628:reference2video", agent_schema: { input_slots: [{ slot: "prompt", required: true }, { slot: "image", max_count: 30 }, { slot: "audio", max_count: 10 }],
      params: { aspect: { options: ["16:9", "9:16"] }, duration: { options: [5] }, resolution: { options: ["720p"] }, generateAudio: { supported: true, default: true }, output_format: { supported: true, options: ["mp4", "mov"], default: "mp4" }, is_draft: { supported: true, default: false } } },
      function_list: [{ inner_task_type: "reference2video", inputConfig: { imageValidation: { formats: ["png"], maxSize: 30 }, audioValidation: { formats: ["wav"], maxSize: 15 } },
        outputConfig: { enhance_video_hd: { supported: true, default: true }, auto_portrait_audit: { supported: true, default: false }, prompt_optimizer: { supported: false, default: null }, toolList: [{ type: "web_search", supported: true, default: false }] } }] };
    OfficialMcpTransport.prototype.callTool = async (name, args = {}) => {
      if (name === "get_current_context") return { active_context: fixture.context };
      if (name === "create_runtime_lease") return { runtime_endpoint: "https://www.blueaivideo.com/runtime", runtime_lease: "isolated" };
      if (name === "blue_query_api_docs" && args.api_code === "material_detail") return { data: { api_code: "material_detail", operation: "query", request_schema: { type: "object", properties: { material_id: { type: "integer" } } },
        response_schema: { type: "object", properties: { data: { type: "object", properties: { material_id: { type: "integer" }, material_type: { type: "string" } } } } } } };
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { type: "object", properties: args.api_code === "model_list" ? { select_tag_list: {} } : args.api_code === "material_detail" ? { material_id: { type: "integer" } } : properties } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
      if (name === "blue_exec_api" && args.api_code === "material_detail") return { code: 0, data: { material_id: args.body.material_id, material_type: state.details[args.body.material_id] } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") { state.creates.push(args.body); return { data: { id: null, data: { base_task_id: 900 + state.creates.length, project_id: fixture.context.project_id } } }; }
      throw Error(`Unexpected ${name}/${args.api_code}`);
    };
    return host.initialize();
  }, { context, replacement, audio });
  let page;
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(10_000); page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => window.xinying.officialMcp.connect());
  const open = async () => {
    await page.getByRole("button", { name: "结果库", exact: true }).click(); await page.locator(".result-card").first().click();
    await page.getByRole("button", { name: "复用并编辑", exact: true }).click(); await page.getByRole("button", { name: "添加参考素材", exact: true }).waitFor();
  };
  await open(); let editor = page.getByLabel("视频重新编辑", { exact: true });
  await editor.getByRole("button", { name: "下移参考图 1", exact: true }).click();
  await editor.getByRole("button", { name: "替换参考图 2", exact: true }).click(); await editor.getByText("替换图片.png", { exact: true }).waitFor();
  await editor.getByRole("button", { name: "添加参考素材", exact: true }).click(); await editor.getByText("节奏参考.wav", { exact: true }).waitFor();
  await editor.getByRole("button", { name: "上移参考图 3", exact: true }).click(); await editor.getByRole("button", { name: "上移参考图 2", exact: true }).click();
  await editor.getByRole("button", { name: "移除参考图 2", exact: true }).click();
  const prompt = "@图片1 保持构图，@音频1 作为节奏参考。";
  await editor.getByLabel("重新编辑提示词", { exact: true }).fill(prompt); await editor.getByLabel("视频格式", { exact: true }).selectOption("mov");
  await editor.getByLabel("独立任务数", { exact: true }).fill("2");
  await page.reload(); await open(); editor = page.getByLabel("视频重新编辑", { exact: true });
  await editor.getByRole("button", { name: "提交生成 2 条", exact: true }).waitFor();
  await editor.getByText("节奏参考.wav", { exact: true }).waitFor();
  assert.deepEqual(await editor.locator(".image-edit-reference-name small").allTextContents(), ["节奏参考.wav", "替换图片.png"]);
  assert.equal(await editor.getByLabel("视频格式", { exact: true }).inputValue(), "mov");
  const input = await page.evaluate(id => JSON.parse(localStorage.getItem(`xinying:result-image-edit:v1:${id}`)).input, result.id);
  const screenshot = path.join(repo, "test-results/pure-mcp-result-reuse-ui.png"); await page.screenshot({ path: screenshot });
  await editor.getByRole("button", { name: "提交生成 2 条", exact: true }).click();
  await page.waitForFunction(() => !document.querySelector(".image-result-editor"));
  await waitForSnapshot(
    () => page.evaluate(id => window.xinying.jobs.list().then(jobs => jobs.filter(job => job.id !== id)), source.id),
    jobs => jobs.length === 2 && jobs.every(job => job.status === "running"),
    { label: "both official task receipts", timeoutMs: 10_000 },
  );
  const state = await app.evaluate(() => globalThis.resultReuseFixture);
  assert.equal(state.confirmations, 1); assert.equal(state.creates.length, 2); assert.equal(state.uploads.length, 2);
  assert.deepEqual(state.creates[0], state.creates[1]); assert.equal(state.creates[0].prompt, prompt); assert.equal(state.creates[0].output_format, "mov");
  assert.deepEqual(state.creates[0].audio, [{ material_id: 800 }]); assert.deepEqual(state.creates[0].image, [{ material_id: 801 }]);
  const batch = await page.evaluate(({ id, requestId }) => window.xinying.results.reuseState(id, requestId), { id: result.id, requestId: input.requestId });
  assert.equal(batch.batch.count, 2); assert.equal(batch.pending, false); assert.deepEqual(errors, []);
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown()); assert.equal(shutdown.jobs.length, 3);
  await app.close(); await terminal; app = undefined;
  const report = { ok: true, sourceOnly: true, actualRendererPreloadIpcWorkerServiceSqlite: true, oauthRuntimeAndMcpSynthetic: true, paidRealCreates: 0,
    reorderedReplacedAddedRemovedAndReloaded: true, mixedAudioAndImage: true, exactFrozenPromptAndFormat: true, confirmations: state.confirmations,
    syntheticCreates: state.creates.length, syntheticUploads: state.uploads.length, realNetwork: shutdown.network, subprocesses: shutdown.subprocesses, sqliteReopened: shutdown.sqliteReopened, temporary, screenshot };
  fs.writeFileSync(path.join(repo, "test-results/pure-mcp-result-reuse-ui.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); await terminal; }
}
