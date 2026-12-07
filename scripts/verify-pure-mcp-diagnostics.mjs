import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";

// Real renderer/preload/IPC/core/SQLite, native export, CLI subprocess, and
// local MCP stdio->owned loopback CDP->renderer->IPC. Production main, installed
// profiles, runtime processes, remote OAuth/MCP/network and paid calls forbidden.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.XINYING_SMOKE_EXECUTABLE) throw Error("Never launches an installed app");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-pure-diagnostics-"));
const paths = createAppPaths(temporary), database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths);
const project = core.createProject({ name: "隔离诊断项目", prompt: "PRIVATE_PROMPT_DO_NOT_EXPORT", mode: "text-to-video", modelName: "Seedance 2.5 全能参考",
  duration: 5, platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=fixture-session" });
const queued = core.submitGeneration(project.id);
core.recordJobExecutionState(queued.id, { executionEngine: "official-mcp", officialAttempt: { state: "sending", returnedIdEvidence: { taskId: 71 },
  projectId: "fixture-project", sessionId: "fixture-session", body: { prompt: "PRIVATE_PROMPT_DO_NOT_EXPORT" }, requestDigest: "a".repeat(64) } },
{ status: "needs-human", automationStage: "attention", errorCode: "OFFICIAL_SUBMISSION_UNKNOWN", errorMessage: "PRIVATE_RAW_ERROR_DO_NOT_EXPORT",
  requiresHumanReason: "隔离测试：原提交回执待核实", platformTaskId: `official-pending:${queued.id}` });
core.addJobEvent(queued.id, "info", "OFFICIAL_PHASE_TIMING", "PRIVATE_EVENT_DO_NOT_EXPORT", { phase: "generation-submit", elapsedMs: 1250, outcome: "interrupted", credential: "PRIVATE_CREDENTIAL_DO_NOT_EXPORT" });
const expected = core.jobDiagnostics(queued.id), original = core.getJob(queued.id), eventCount = core.listJobEvents(queued.id).length;
database.close();
const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1", XINYING_DATA_DIR: temporary };
for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
let app, mcp, appClosed, mcpClosed;
const pending = new Map(); let nextId = 1, stderr = "";
const equivalent = actual => { const { generatedAt: _actualTime, ...a } = actual, { generatedAt: _expectedTime, ...b } = expected; assert.deepEqual(a, b); };
const request = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++, timer = setTimeout(() => { pending.delete(id); reject(Error(`Isolated MCP ${method} timed out`)); }, 15_000);
  pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
  mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
});
try {
  // Let Playwright own its required --remote-debugging-port=0 startup switch.
  // Adding a second switch before the fixture entry prevents Electron startup
  // on Windows. Discover only this fresh profile's allocated port afterwards.
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env, timeout: 20_000 });
  appClosed = new Promise(resolve => app.process().once("close", resolve)); await app.firstWindow();
  const exportPath = path.join(temporary, "selected-diagnostic.json");
  await app.evaluate(({ dialog }, file) => {
    const host = globalThis.officialFixtureHost;
    globalThis.diagnosticRemoteCalls = 0;
    host.load("main/official-mcp/transport").OfficialMcpTransport.prototype.callTool = async () => { globalThis.diagnosticRemoteCalls++; throw Error("No remote MCP permitted"); };
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    return host.initialize();
  }, exportPath);
  let page;
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(10_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  equivalent(await page.evaluate(id => window.xinying.jobs.diagnostics(id), queued.id));
  const more = page.getByRole("button", { name: "更多", exact: true });
  if (!await page.getByRole("button", { name: "任务队列", exact: true }).isVisible()) await more.click();
  await page.getByRole("button", { name: "任务队列", exact: true }).click();
  await page.locator(`tr:has-text("${queued.id.slice(0, 8)}") button[title="查看任务详情与事件"]`).click();
  const panel = page.locator(".job-diagnostics-panel"); await panel.locator("summary").click();
  await panel.getByText("可能已提交，回执待核实", { exact: true }).waitFor();
  await panel.getByRole("button", { name: "导出脱敏诊断", exact: true }).click();
  await panel.getByText("脱敏诊断已导出", { exact: true }).waitFor();
  equivalent(JSON.parse(fs.readFileSync(exportPath, "utf8")));
  assert.equal((await page.locator(".snapshot-box").innerText()).includes("[object Object]"), false);
  const screenshot = path.join(repo, "test-results/pure-mcp-diagnostics-ui.png"); await page.screenshot({ path: screenshot });

  const cli = spawnSync(process.execPath, [path.join(repo, "dist-electron/cli/index.js"), "job", "diagnostics", queued.id], { cwd: temporary, env, windowsHide: true, encoding: "utf8", timeout: 15_000 });
  assert.equal(cli.status, 0, cli.stderr); const envelope = JSON.parse(cli.stdout); assert.equal(envelope.ok, true); equivalent(envelope.data);

  // Verify ownership of the private endpoint BEFORE allowing the MCP bridge to
  // connect. No fallback/default port or app autolaunch is available in env.
  const marker = `Isolated-diagnostics-${randomUUID()}`; await page.evaluate(value => { document.title = value; }, marker);
  const port = Number(fs.readFileSync(path.join(temporary, "profile", "DevToolsActivePort"), "utf8").split(/\r?\n/)[0]);
  assert.ok(Number.isSafeInteger(port) && port > 0 && port <= 65535);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
  assert.equal(targets.filter(target => target.title === marker && target.url === page.url()).length, 1);
  mcp = spawn(process.execPath, [path.join(repo, "dist-electron/mcp/server.mjs")], { cwd: temporary, env: { ...env, XINYING_CDP_PORT: String(port) }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  mcpClosed = new Promise(resolve => mcp.once("close", (code, signal) => { for (const value of pending.values()) value.reject(Error("Isolated MCP closed")); pending.clear(); resolve({ code, signal }); }));
  mcp.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8192); });
  createInterface({ input: mcp.stdout }).on("line", line => {
    const value = JSON.parse(line), target = pending.get(value.id); if (!target) return; pending.delete(value.id);
    if (value.error) target.reject(Error(JSON.stringify(value.error))); else target.resolve(value.result);
  });
  await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "isolated-diagnostics-verifier", version: "1.0.0" } });
  mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const tools = await request("tools/list"), tool = tools.tools.find(value => value.name === "job_diagnostics"); assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true); assert.equal(tool.annotations.openWorldHint, false);
  const result = await request("tools/call", { name: "job_diagnostics", arguments: { id: queued.id } });
  assert.notEqual(result.isError, true); const data = result.structuredContent ?? JSON.parse(result.content[0].text); assert.equal(data.ok, true); equivalent(data.report);
  for (const content of [JSON.stringify(data), cli.stdout, fs.readFileSync(exportPath, "utf8")]) assert.equal(content.includes("PRIVATE_"), false);
  mcp.kill("SIGTERM"); await mcpClosed; mcp = undefined;
  assert.deepEqual(errors, []); assert.equal(await app.evaluate(() => globalThis.diagnosticRemoteCalls), 0);
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  await app.close(); await appClosed; app = undefined;
  const reopened = new XinyingDatabase(paths.databasePath);
  try { const after = new XinyingService(reopened, paths); assert.deepEqual(after.getJob(queued.id), original); assert.equal(after.listJobEvents(queued.id).length, eventCount); }
  finally { reopened.close(); }
  const report = { ok: true, temporary, screenshot, actualRendererPreloadIpcAndCore: true, actualCliProcess: true, actualLocalMcpProtocolAndBridge: true,
    explicitOwnedLoopbackOnly: true, nativeExportMatchesSharedProjection: true, originalJobAndEventsUnchanged: true,
    productionMainStarted: false, installedProfilesRead: false, realPlatformNetwork: shutdown.network, remoteMcpCalls: 0,
    fixtureRuntimeOrEngineProcesses: shutdown.subprocesses, paidCreates: 0, appOwnOAuthVerified: false };
  fs.writeFileSync(path.join(repo, "test-results/pure-mcp-diagnostics-ui.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  if (mcp) { mcp.kill("SIGTERM"); await mcpClosed; }
  if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); await appClosed; }
}
