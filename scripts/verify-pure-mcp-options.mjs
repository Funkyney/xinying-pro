import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";
import * as asar from "@electron/asar";
import { copyPureMcpPreviewHost, pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";
import { createAttemptArchive, fileHashes, assertFileHashes, sha256 } from "./lib/verifier-evidence.mjs";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";

// Real renderer/preload/IPC/service/SQLite; captured official declarations,
// synthetic OAuth/MCP transport. No production main, installed data, external
// network, Runtime child or paid generation. Not App-own OAuth acceptance.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.XINYING_SMOKE_EXECUTABLE) throw Error("Never launch an installed executable");
assert.ok(process.argv.length === 2 || process.argv.length === 4 && process.argv[2] === "--package");
const packaged = process.argv.length === 4 ? pureMcpPreviewLayout(process.argv[3], repo) : null;
if (packaged) assert.equal(process.platform, "win32", "Packaged options host has no Mac execution claim");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), packaged ? "xinying-preview-startup-" : "xinying-options-ui-"));
const archive = createAttemptArchive(repo, "pure-mcp-options-ui", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
const sourceHashes = fileHashes(repo, ["scripts/verify-pure-mcp-options.mjs", "scripts/fixtures/official-mcp-ui.cjs",
  "scripts/fixtures/pure-mcp-packaged-business.cjs", "scripts/packaging/pure-mcp-preview-layout.mjs",
  "test-results/pure-mcp-advanced-models-20261202.json", "test-results/pure-mcp-advanced-create-doc-20261202.json"]);
const packageIdentity = packaged ? { executable: sha256(fs.readFileSync(packaged.executable)), asar: sha256(fs.readFileSync(packaged.archive)) } : null;
archive.attempt({ status: "preparing", sourceHashes, packageIdentity });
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
  fs.writeFileSync(path.join(copiedHost.fixtureApp, "package.json"), JSON.stringify({ name: "xinying-packaged-options-fixture", version: "1.0.0", main: "fixture.cjs" }), { flag: "wx" });
  fs.copyFileSync(path.join(repo, "scripts/fixtures/pure-mcp-packaged-business.cjs"), path.join(copiedHost.fixtureApp, "fixture.cjs"), fs.constants.COPYFILE_EXCL);
}
const paths = createAppPaths(temporary), database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths);
const context = { context_ref: "fixture-options.fixture-session", project_id: "fixture-project", avp_session_id: "fixture-session", project_name: "隔离项目", mode: "capability" };
const project = core.createProject({ name: "MCP 参数映射验收", prompt: "提示词原文保留，不提交。", modelName: "Seedance 2.5 全能参考", networkEnabled: true,
  smartBalance: false, autoPortraitAudit: true, duration: 5, resolution: "720p", platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team",
  platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=fixture-session" });
const baseline = core.getProject(project.id);
database.close();
const read = name => JSON.parse(fs.readFileSync(path.join(repo, "test-results", name), "utf8"));
const models = read("pure-mcp-advanced-models-20261202.json"), createDocument = read("pure-mcp-advanced-create-doc-20261202.json");
let app, closed, mcp, mcpClosed;
let requestId = 0, mcpError = "";
const pending = new Map();
const request = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++requestId, timer = setTimeout(() => { pending.delete(id); reject(Error(`MCP ${method} timed out`)); }, 15000);
  pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
  mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
});
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
  archive.attempt({ status: "running", sourceHashes, packageIdentity });
  app = await electron.launch({ ...(copiedHost ? { executablePath: copiedHost.executable } : {}),
    args: copiedHost ? [`--fixture-package=${packaged.archive}`, `--fixture-root=${temporary}`, `--fixture-source=${repo}`]
      : [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env, timeout: 20000 });
  closed = new Promise(resolve => app.process().once("close", resolve)); await app.firstWindow();
  await app.evaluate((_, fixtures) => {
    const host = globalThis.officialFixtureHost;
    const { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth"), { OfficialMcpTransport } = host.load("main/official-mcp/transport");
    const { OfficialRuntime } = host.load("main/official-mcp/runtime"), { PlaywrightXinyingAdapter } = host.load("main/playwright-adapter");
    const state = globalThis.optionsFixture = { modelReads: 0, documentReads: 0, categories: [], paidCreates: 0, uploads: 0, webCalls: 0, catalogReads: 0, catalogHeld: false };
    OfficialOAuth.prototype.connect = async function () { this.store.write({ clientId: "options-fixture-client", accessToken: "isolated-fake-token", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES }); };
    OfficialRuntime.prototype.available = async () => false;
    OfficialRuntime.prototype.upload = async () => { state.uploads++; throw Error("No upload in options inspection"); };
    OfficialMcpTransport.prototype.callTool = async (name, args = {}) => {
      if (name === "get_current_context") return { active_context: fixtures.context };
      if (name === "blue_list_apis") {
        state.catalogReads++; state.catalogHeld = true;
        await new Promise(resolve => { globalThis.releaseOptionsCatalog = resolve; });
        state.catalogHeld = false;
        return { data: { apis: [{ api_code: "model_list" }] } };
      }
      if (name === "blue_query_api_docs" && args.api_code === "model_list") return { data: { api_code: "model_list", operation: "query", request_schema: { type: "object", properties: { select_tag_list: { type: "array" } } } } };
      if (name === "blue_query_api_docs" && args.api_code === "t2v_session_task_create") { state.documentReads++; return { data: fixtures.createDocument }; }
      if (name === "blue_exec_api" && args.api_code === "model_list") { state.modelReads++; state.categories.push(args.body.select_tag_list); return { data: { models: fixtures.models } }; }
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") state.paidCreates++;
      throw Error("Unexpected operation in options fixture");
    };
    PlaywrightXinyingAdapter.prototype.generationCapabilities = async () => { state.webCalls++; throw Error("No website capabilities"); };
    return host.initialize();
  }, { context, models, createDocument });
  const page = (await Promise.all(app.windows().map(async candidate => await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false) ? candidate : null))).find(Boolean);
  assert.ok(page); page.setDefaultTimeout(10000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => window.xinying.officialMcp.connect());
  await page.getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.getByRole("tab", { name: "高级选项", exact: true }).click();
  await page.evaluate(() => {
    window.__optionsOwner = window.xinying.officialMcp.capabilities().then(() => ({ ok: true }), cause => ({ error: String(cause) }));
  });
  await waitForSnapshot(() => app.evaluate(() => globalThis.optionsFixture.catalogHeld), value => value === true,
    { label: "existing official read owns the channel" });
  await page.getByRole("button", { name: "同步官网选项", exact: true }).click();
  await page.getByRole("button", { name: "读取中…", exact: true }).waitFor();
  await page.evaluate(() => {
    window.__optionsJoined = window.xinying.generationCapabilities("reference-to-video")
      .then(value => ({ ok: true, mode: value.mode }), cause => ({ error: String(cause) }));
  });
  assert.equal((await app.evaluate(() => globalThis.optionsFixture)).modelReads, 0);
  assert.equal((await page.evaluate(() => window.xinying.officialMcp.status())).busy, true);
  assert.deepEqual(await page.locator('.advanced-generation-controls [role="alert"]').allTextContents(), []);
  await app.evaluate(() => globalThis.releaseOptionsCatalog());
  const queued = await page.evaluate(async () => ({ owner: await window.__optionsOwner, duplicate: await window.__optionsJoined }));
  assert.deepEqual(queued, { owner: { ok: true }, duplicate: { ok: true, mode: "reference-to-video" } });
  const mapping = page.locator('[aria-label="当前选项的 MCP 传递状态"]');
  await mapping.getByText("联网搜索（开启）：MCP 实测映射，提交后核对官方回显。", { exact: true }).waitFor();
  await mapping.getByText("智能均衡（关闭）：MCP 实测映射，提交后核对官方回显。", { exact: true }).waitFor();
  assert.equal(await page.locator('.switch-row:has(strong:text-is("联网搜索")) input').isChecked(), true);
  assert.equal(await page.locator('.switch-row:has(strong:text-is("智能均衡模式")) input').isChecked(), false);
  assert.equal(await page.locator('.switch-row:has(strong:text-is("自动图片人像审核")) input').isChecked(), true);
  const box = await mapping.boundingBox(), panel = await page.locator(".advanced-generation-controls").boundingBox();
  const heading = await page.getByRole("heading", { name: "官网高级配置", exact: true }).boundingBox();
  assert.ok(box && panel && heading && box.y > heading.y && Math.abs(box.width - panel.width) < 2, "Mapping notice must be a full-width footer, not displace the switch grid");
  const screenshot = path.join(archive.directory, "options.png"); await mapping.scrollIntoViewIfNeeded(); await page.screenshot({ path: screenshot });
  const after = await page.evaluate(id => window.xinying.projects.list().then(rows => rows.find(row => row.id === id)), project.id);
  assert.deepEqual(after, baseline); assert.deepEqual(await page.evaluate(() => window.xinying.jobs.list()), []);
  const first = await app.evaluate(() => globalThis.optionsFixture); assert.deepEqual(first, { modelReads: 1, documentReads: 1, categories: [["参考生视频"]], paidCreates: 0, uploads: 0, webCalls: 0, catalogReads: 1, catalogHeld: false });
  await page.getByRole("button", { name: "同步官网选项", exact: true }).click();
  await page.getByRole("button", { name: "同步官网选项", exact: true }).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.optionsFixture), first, "Repeat inspection must reuse cached directory/docs");
  assert.equal(await page.getByRole("button", { name: "检查网页编辑器", exact: true }).count(), 0, "Native workbench must not offer the retired website inspector");
  const retired = await page.evaluate(async ({ id, url }) => {
    try { await window.xinying.inspectWebComposer(id, url); return "unexpected success"; }
    catch (error) { return String(error); }
  }, { id: project.id, url: project.platformUrl });
  assert.match(retired, /本版本只通过官方 MCP 生成，不再检查或操作官网编辑器/);
  assert.deepEqual(await app.evaluate(() => globalThis.optionsFixture), first, "Old IPC must reject without touching browser or remote APIs");
  // Connect the actual external MCP/CLI only to this owned fixture endpoint.
  const marker = `Options-${randomUUID()}`; await page.evaluate(title => { document.title = title; }, marker);
  const port = Number(fs.readFileSync(path.join(temporary, "profile/DevToolsActivePort"), "utf8").split(/\r?\n/)[0]);
  assert.ok(Number.isSafeInteger(port) && port >= 1024 && port <= 65535);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
  assert.equal(targets.filter(target => target.title === marker && target.url === page.url()).length, 1);
  const clientEnv = { ...env, XINYING_DATA_DIR: temporary, XINYING_CDP_PORT: String(port) };
  mcp = spawn(process.execPath, [path.join(repo, "dist-electron/mcp/server.mjs")], { cwd: temporary, env: clientEnv, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  mcpClosed = new Promise(resolve => mcp.once("close", (code, signal) => { for (const value of pending.values()) value.reject(Error("MCP closed")); pending.clear(); resolve({ code, signal }); }));
  mcp.stderr.on("data", value => { mcpError = (mcpError + value).slice(-8192); });
  createInterface({ input: mcp.stdout }).on("line", line => { const value = JSON.parse(line), target = pending.get(value.id); if (!target) return; pending.delete(value.id); if (value.error) target.reject(Error(JSON.stringify(value.error))); else target.resolve(value.result); });
  await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "options-isolated-verifier", version: "1.0.0" } });
  mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const tool = (await request("tools/list")).tools.find(value => value.name === "generation_options"); assert.ok(tool); assert.equal(tool.annotations.readOnlyHint, true);
  assert.ok(tool.inputSchema.properties.mode);
  const result = await request("tools/call", { name: "generation_options", arguments: { mode: "image-generation" } });
  assert.notEqual(result.isError, true); const data = result.structuredContent ?? JSON.parse(result.content[0].text);
  assert.equal(data.ok, true); assert.equal(data.mode, "image-generation");
  mcp.kill("SIGTERM"); await mcpClosed; mcp = undefined;
  const cli = spawnSync(process.execPath, [path.join(repo, "dist-electron/cli/index.js"), "generation-options", "--mode", "first-last-frame"], { cwd: temporary, env: clientEnv, windowsHide: true, encoding: "utf8", timeout: 15000 });
  assert.equal(cli.status, 0, cli.stderr); const cliData = JSON.parse(cli.stdout); assert.equal(cliData.ok, true); assert.equal(cliData.data.mode, "first-last-frame");
  const invalidCli = spawnSync(process.execPath, [path.join(repo, "dist-electron/cli/index.js"), "generation-options", "--mode", "not-a-mode"], { cwd: temporary, env: clientEnv, windowsHide: true, encoding: "utf8", timeout: 15000 });
  assert.notEqual(invalidCli.status, 0); assert.equal(JSON.parse(invalidCli.stdout).ok, false);
  const final = await app.evaluate(() => globalThis.optionsFixture);
  assert.deepEqual(final, { modelReads: 3, documentReads: 1, categories: [["参考生视频"], ["图像生成"], ["首/尾帧生视频"]], paidCreates: 0, uploads: 0, webCalls: 0, catalogReads: 1, catalogHeld: false });
  await page.locator("button.connection-chip").click();
  const connection = page.locator('[aria-labelledby="official-mcp-heading"]');
  await connection.getByText("生成只通过官方 MCP 与官方 Runtime 执行，不再自动操作官网页面。保留现有工作台、Skill 和本地 MCP 入口。", { exact: true }).waitFor();
  assert.equal(await connection.getByRole("checkbox", { name: "启用官方 MCP", exact: true }).isChecked(), true);
  assert.equal((await connection.innerText()).includes("未开放的参数在提交前走网页"), false);
  assert.deepEqual(errors, []);
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  await app.close(); await closed; app = undefined;
  const reopened = new XinyingDatabase(paths.databasePath);
  try { assert.deepEqual(new XinyingService(reopened, paths).getProject(project.id), baseline); }
  finally { reopened.close(); }
  assertFileHashes(repo, sourceHashes);
  if (packaged) assert.deepEqual({ executable: sha256(fs.readFileSync(packaged.executable)), asar: sha256(fs.readFileSync(packaged.archive)) }, packageIdentity);
  const report = { ok: true, temporary, screenshot, sourceHashes, packageIdentity, packagedBinaryAndAsarLoaded: Boolean(packaged),
    actualRendererPreloadIpcServiceAndSqlite: true, capturedOfficialDeclarations: true, actualUiAndIpcSharedReadAfterBusyWait: true,
    syntheticTransportAndOAuth: true, existingSelectionsAndPromptUnchangedAfterSqliteReopen: true, duplicateInspectionUsesCache: true,
    actualExternalMcpModeSelection: true, actualCliModeSelectionAndValidation: true, pureMcpSettingsCopy: true, retiredWebsiteInspectionRejectedWithoutSideEffects: true,
    counters: final, realNetwork: shutdown.network, runtimeOrEngineProcesses: shutdown.subprocesses, productionMainStarted: false, installedProfilesRead: false, appOwnOAuthVerified: false };
  archive.report(report); archive.attempt({ status: "passed", sourceHashes, packageIdentity }); console.log(JSON.stringify({ ...report, evidenceDirectory: archive.directory }));
} catch (cause) {
  archive.attempt({ status: "failed", sourceHashes, packageIdentity, error: String(cause) }); throw cause;
} finally { if (mcp) { mcp.kill("SIGTERM"); await mcpClosed; } if (app) { await app.evaluate(() => globalThis.releaseOptionsCatalog?.()).catch(() => {}); await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); await closed; } }
