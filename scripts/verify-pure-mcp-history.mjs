import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";
import * as asar from "@electron/asar";
import { copyPureMcpPreviewHost, pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";
import { createAttemptArchive, fileHashes, assertFileHashes, sha256 } from "./lib/verifier-evidence.mjs";

// Production renderer + preload + IPC + official history reader + registry +
// core draft validation, in the existing isolated no-network Electron host.
// OAuth/MCP alone are synthetic. Never launch installed or production main.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.XINYING_SMOKE_EXECUTABLE) throw Error("This verifier never launches an installed app");
assert.ok(process.argv.length === 2 || process.argv.length === 4 && process.argv[2] === "--package");
const packaged = process.argv.length === 4 ? pureMcpPreviewLayout(process.argv[3], repo) : null;
if (packaged) assert.equal(process.platform, "win32", "Packaged business fixture has no Mac execution claim");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), packaged ? "xinying-preview-startup-" : "xinying-pure-history-ui-"));
const archive = createAttemptArchive(repo, "pure-mcp-history-ui", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
const sourceHashes = fileHashes(repo, ["scripts/verify-pure-mcp-history.mjs", "scripts/fixtures/official-mcp-ui.cjs",
  "scripts/fixtures/pure-mcp-packaged-business.cjs", "scripts/packaging/pure-mcp-preview-layout.mjs"]);
const packageIdentity = packaged ? { executable: sha256(fs.readFileSync(packaged.executable)), asar: sha256(fs.readFileSync(packaged.archive)) } : null;
archive.attempt({ status: "preparing", packageIdentity, sourceHashes });
let copiedHost;
if (packaged) {
  const walk = folder => fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(folder, entry.name); assert.equal(entry.isSymbolicLink(), false);
    return entry.isDirectory() ? walk(file) : [file];
  });
  for (const root of ["dist", "dist-electron"]) for (const file of walk(path.join(repo, root))) {
    assert.equal(sha256(asar.extractFile(packaged.archive, path.relative(repo, file))), sha256(fs.readFileSync(file)), `Stale package file: ${file}`);
  }
  copiedHost = copyPureMcpPreviewHost(packaged, temporary);
  assert.equal(sha256(fs.readFileSync(copiedHost.executable)), packageIdentity.executable);
  fs.mkdirSync(copiedHost.fixtureApp, { recursive: true });
  fs.writeFileSync(path.join(copiedHost.fixtureApp, "package.json"), JSON.stringify({ name: "xinying-packaged-business-fixture", version: "1.0.0", main: "fixture.cjs" }), { flag: "wx" });
  fs.copyFileSync(path.join(repo, "scripts/fixtures/pure-mcp-packaged-business.cjs"), path.join(copiedHost.fixtureApp, "fixture.cjs"), fs.constants.COPYFILE_EXCL);
}
const paths = createAppPaths(temporary), database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths);
const context = { context_ref: "fixture-history", project_id: "fixture-project", avp_session_id: "fixture-session", project_name: "隔离项目", mode: "capability" };
const actor = createHash("sha256").update("history-fixture-client").digest("hex");
const project = core.createProject({ name: "纯 MCP 历史验收", prompt: "固定机位。", modelName: "Seedance 2.5 全能参考", mode: "text-to-video", duration: 5, resolution: "720p", networkEnabled: false,
  platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team", platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=fixture-session" });
for (const [index, prompt] of ["本地任务甲", "本地任务乙"].entries()) {
  core.updateProject(project.id, { prompt });
  const queued = core.submitGeneration(project.id);
  core.recordJobExecutionState(queued.id, { executionEngine: "official-mcp",
    officialAttempt: { state: "accepted", actor, projectId: context.project_id, sessionId: context.avp_session_id, body: { prompt }, historyMaterials: [] },
    officialReceipt: { taskId: 900 + index, projectId: context.project_id, contextSessionId: context.avp_session_id, conversationScope: "pro-local" } });
  core.updateJob(queued.id, { status: "running", platformTaskId: `official:${900 + index}` });
}
const replacement = path.join(temporary, "替换参考.png");
fs.writeFileSync(replacement, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZVAAAAABJRU5ErkJggg==", "base64"));
database.close();
const historyDocument = { api_code: "t2v_session_task_query", operation: "query", request_schema: { type: "object", required: ["project_id", "avp_session_id"],
  properties: { project_id: { type: "string" }, avp_session_id: { type: "string" }, event_id: { type: "integer" } } },
  response_schema: { type: "object", required: ["code", "data"], properties: { code: { type: "integer" }, data: { type: "object", required: ["grouped_records", "has_more_before"],
    properties: { grouped_records: { type: "array", items: { type: "object", required: ["event_id"], properties: { event_id: { type: "integer" } } } }, has_more_before: { type: "boolean" } } } } } };
const detailDocument = { api_code: "task_detail", operation: "query", request_schema: { type: "object", required: ["project_id", "task_ids"],
  properties: { project_id: { type: "string" }, task_ids: { type: "array", items: { type: "integer" } } }, additionalProperties: false },
  response_schema: { type: "object", required: ["code", "data"], properties: { code: { type: "integer" }, data: { type: "array", items: { type: "object" } } } } };
const detailResponse = { code: 0, data: [{ task_id: 700, event_id: 100, project_id: context.project_id, avp_session_id: context.avp_session_id,
  input_params: { inner_task_type: "reference2video", generate_audio: true, output_format: "mp4" } }] };
const response = { code: 0, data: { project_id: context.project_id, avp_session_id: context.avp_session_id, has_more_before: false, grouped_records: [{ event_id: 100,
  task_status: "SUCCESS", task_create_parmas: { prompt: "@图1 与 @图2 保持构图关系。", model_name: "Seedance 2.5 全能参考", model_variant: "doubao-seedance-2-5-260628:reference2video",
    aspect: "16:9", resolution: "720p", duration: 5, auto_portrait_audit: true, prompt_optimizer: false, is_draft: false, enhance_video_hd: false, tools: [],
    image: [{ material_id: 501, material_name: "官网第一张" }, { material_id: 502, material_name: "官网第二张" }] },
  img2video_result: { base_task_id: 700, create_time: "2026-12-02T02:00:00Z", result: { videos: [] } } }] } };
let app, terminal;
const errors = [];
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  archive.attempt({ status: "running", packageIdentity, sourceHashes });
  app = await electron.launch({ ...(copiedHost ? { executablePath: copiedHost.executable } : {}),
    args: copiedHost ? [`--fixture-package=${packaged.archive}`, `--fixture-root=${temporary}`, `--fixture-source=${repo}`]
      : [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  const processHandle = app.process(); terminal = new Promise(resolve => processHandle.once("close", (code, signal) => resolve({ code, signal })));
  await app.firstWindow();
  await app.evaluate(({ dialog }, fixture) => {
    const host = globalThis.officialFixtureHost;
    const { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialMcpTransport } = host.load("main/official-mcp/transport");
    const { OfficialRuntime } = host.load("main/official-mcp/runtime");
    const { PlaywrightXinyingAdapter } = host.load("main/playwright-adapter");
    globalThis.historyFixture = { queries: 0, detailQueries: [], webHistory: 0, uploads: 0, creates: 0, conversations: 0, catalogReads: 0, catalogHeld: false };
    const state = globalThis.historyFixture;
    OfficialOAuth.prototype.connect = async function () { this.store.write({ clientId: "history-fixture-client", accessToken: "fake-isolated-token", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES }); };
    OfficialRuntime.prototype.available = async () => false;
    OfficialRuntime.prototype.upload = async () => { state.uploads++; throw Error("Unexpected upload in read/edit UI"); };
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture.replacement] });
    OfficialMcpTransport.prototype.callTool = async (name, args = {}) => {
      if (name === "get_current_context") return { active_context: fixture.context };
      if (name === "blue_list_apis") {
        state.catalogReads++; state.catalogHeld = true;
        await new Promise(resolve => { globalThis.releaseHistoryCatalog = resolve; });
        state.catalogHeld = false;
        return { data: { apis: [{ api_code: "t2v_session_task_query" }] } };
      }
      if (name === "blue_query_api_docs" && args.api_code === "t2v_session_task_query") return { data: fixture.document };
      if (name === "blue_query_api_docs" && args.api_code === "task_detail") return { data: fixture.detailDocument };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_query") { state.queries++; return fixture.response; }
      if (name === "blue_exec_api" && args.api_code === "task_detail") { state.detailQueries.push(args.body); return fixture.detailResponse; }
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") state.creates++;
      throw Error(`Unexpected official operation ${name}/${args.api_code}`);
    };
    PlaywrightXinyingAdapter.prototype.listPlatformConversations = async () => { state.conversations++; throw Error("Web conversation directory is forbidden"); };
    PlaywrightXinyingAdapter.prototype.conversationHistory = async () => { state.webHistory++; throw Error("Web history is forbidden"); };
    return host.initialize();
  }, { context, document: historyDocument, detailDocument, detailResponse, response, replacement });
  let page;
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(10_000); page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => window.xinying.officialMcp.connect());
  await page.evaluate(() => {
    window.__historyCatalog = "pending";
    void window.xinying.officialMcp.capabilities().then(() => { window.__historyCatalog = "completed"; })
      .catch(() => { window.__historyCatalog = "failed"; });
  });
  assert.equal(await app.evaluate(() => globalThis.historyFixture.catalogHeld), true);
  assert.equal(await page.evaluate(async () => (await window.xinying.officialMcp.status()).busy), true);
  await page.evaluate(() => { localStorage.setItem("xinying:studio-disclosure:v1:history", "open"); });
  await page.getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "正在读取所选对话…" }).waitFor();
  await page.evaluate(id => {
    window.__duplicateHistory = "pending";
    void window.xinying.platformProjects.history(id, "fixture-session").then(() => { window.__duplicateHistory = "completed"; })
      .catch(() => { window.__duplicateHistory = "failed"; });
  }, project.id);
  assert.equal(await page.locator(".project-conversation-error").count(), 0);
  assert.equal(await app.evaluate(() => globalThis.historyFixture.queries), 0);
  assert.equal(await page.evaluate(async () => (await window.xinying.officialMcp.status()).busy), true);
  await app.evaluate(() => { globalThis.releaseHistoryCatalog(); });
  await page.locator(".conversation-history-entry").nth(2).waitFor();
  await page.waitForFunction(() => window.__duplicateHistory === "completed" && window.__historyCatalog === "completed");
  assert.equal(await app.evaluate(() => globalThis.historyFixture.queries), 1, "UI and duplicate public IPC must share one remote history query");
  assert.equal(await page.locator(".conversation-history-entry").count(), 3);
  const remote = page.locator(".conversation-history-entry").filter({ hasText: "@图1 与 @图2 保持构图关系。" });
  await remote.getByRole("button", { name: "重新编辑", exact: true }).click();
  const editor = page.locator(".history-material-editor"); await editor.waitFor();
  assert.equal(await editor.locator(".history-edit-material").count(), 2);
  await editor.getByRole("button", { name: "替换 @图1", exact: true }).click();
  await editor.getByText("替换参考.png", { exact: true }).waitFor();
  await editor.getByRole("button", { name: "后移 @图1", exact: true }).click();
  const names = await editor.locator("figcaption > span").allTextContents();
  assert.deepEqual(names, ["官网第二张", "替换参考.png"]);
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  const preview = await page.evaluate(id => window.xinying.jobs.preview(id), project.id);
  assert.equal(preview.ready, true); assert.deepEqual(preview.orderedLabels.map(value => value.split(" · ").at(-1)), names);
  assert.equal(preview.references.length, 1); assert.equal(preview.project.historySource.materials[0].officialMaterialId, 501);
  assert.equal(preview.project.audioEnabled, true); assert.equal(preview.project.videoFormat, "mp4");
  assert.equal(preview.project.historySource.materialOrder.includes("history:image:0"), false);
  await editor.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  const screenshot = path.join(archive.directory, "pure-mcp-history-ui.png"); await page.screenshot({ path: screenshot });
  await page.reload(); await page.getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.locator(".history-material-editor .history-edit-material").nth(1).waitFor();
  assert.deepEqual(await page.locator(".history-material-editor figcaption > span").allTextContents(), names);
  const state = await app.evaluate(() => globalThis.historyFixture);
  assert.equal(state.webHistory, 0); assert.equal(state.conversations, 0); assert.equal(state.uploads, 0); assert.equal(state.creates, 0); assert.ok(state.queries >= 1);
  assert.equal(state.detailQueries.length, state.queries);
  for (const query of state.detailQueries) assert.deepEqual(query, { project_id: context.project_id, task_ids: [700] });
  assert.deepEqual(errors, []);
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  assert.equal(shutdown.jobs.length, 2);
  await app.close(); await terminal; app = undefined;
  assertFileHashes(repo, sourceHashes);
  if (packaged) assert.deepEqual({ executable: sha256(fs.readFileSync(packaged.executable)), asar: sha256(fs.readFileSync(packaged.archive)) }, packageIdentity);
  const report = { ok: true, temporary, screenshot, sourceOnly: !packaged, actualRendererIpcCoreAndHistoryReader: true, oauthAndMcpAreSynthetic: true,
    actualPackagedRendererPreloadAndBusinessModules: Boolean(packaged), copiedNativeHost: Boolean(copiedHost),
    productionMainStarted: false, userProfileRead: false, appOwnOAuthVerified: false, realPaidGeneration: false,
    packageDirectory: packaged?.directory ?? null, packageIdentity, sourceHashes,
    waitedForBusyOwnerWithoutError: true, duplicateUiAndPublicIpcCoalesced: true, catalogReads: state.catalogReads,
    localEventlessRecords: 2, cloudReplaceReorderAndReload: true, exactDetailSupplementAndReload: true, detailBatches: state.detailQueries.length,
    webpageHistoryCalls: state.webHistory, paidCreates: state.creates, uploads: state.uploads,
    webConversationDirectoryReads: state.conversations,
    realNetwork: shutdown.network, subprocesses: shutdown.subprocesses, sqliteReopened: shutdown.sqliteReopened };
  const reportSha256 = archive.report(report);
  archive.attempt({ status: "passed", packageIdentity, sourceHashes, reportSha256 });
  console.log(JSON.stringify(report));
} catch (error) {
  archive.attempt({ status: "failed", packageIdentity, sourceHashes, error: String(error.stack ?? error) });
  throw error;
} finally {
  if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); await terminal; }
}
