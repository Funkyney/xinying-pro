import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";
import { copyPureMcpPreviewHost, pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";
import { assertPreviewSwitchIdle } from "./lib/preview-switch-readiness.mjs";
import isolation from "./fixtures/pure-mcp-isolation-paths.cjs";

// Real, byte-matched package EXE + production ASAR main, preload, renderer and
// SQLite. Only a disposable bootstrap redirects appData and prohibits remote
// network, credentials, subprocesses and installed profile access. Not OAuth,
// actual generation or ordinary unwrapped double-click acceptance.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.ok([3, 4].includes(process.argv.length));
const acceptedRestart = process.argv.length === 4;
if (acceptedRestart) assert.equal(process.argv[3], "--accepted-restart");
const layout = pureMcpPreviewLayout(process.argv[2], repo);
const { directory, executable: originalExecutable, archive } = layout;
const digest = async file => { const hash = createHash("sha256"); for await (const bytes of fs.createReadStream(file)) hash.update(bytes); return hash.digest("hex"); };
const before = { executable: await digest(originalExecutable), asar: await digest(archive) };
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-preview-startup-"));
const { executable: ownExecutable, fixtureApp } = copyPureMcpPreviewHost(layout, temporary);
fs.mkdirSync(fixtureApp, { recursive: true });
fs.writeFileSync(path.join(fixtureApp, "package.json"), JSON.stringify({ name: "xinying-preview-startup-fixture", version: "1.0.0", xinyingLocalPreview: "pure-mcp-local-v1", main: "fixture.cjs" }));
fs.copyFileSync(path.join(repo, "scripts/fixtures/pure-mcp-preview-startup.cjs"), path.join(fixtureApp, "fixture.cjs"));
fs.copyFileSync(path.join(repo, "scripts/fixtures/pure-mcp-isolation-paths.cjs"), path.join(fixtureApp, "pure-mcp-isolation-paths.cjs"));
assert.equal(await digest(ownExecutable), before.executable);
const env = isolation.previewChildEnvironment(temporary);
const { dataDir } = isolation.previewFixturePaths(temporary);
const protectedHome = os.homedir(), protectedAppData = process.platform === "darwin" ? path.join(protectedHome, "Library/Application Support")
  : process.env.APPDATA || path.join(protectedHome, "AppData/Roaming");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let child, closed, browser, mcp, mcpClosed, stderr = "", report;
const children = new Set();
const spawnOwned = (exe, args, environment) => {
  const process = spawn(exe, args, { cwd: temporary, env: environment, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }); children.add(process);
  process.on("error", error => { stderr += error.message; });
  process.once("close", () => children.delete(process));
  process.stderr.on("data", data => { stderr = (stderr + data).slice(-16000); });
  return process;
};
async function waitUntil(check, label) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) { const value = await check(); if (value) return value; if (child?.exitCode !== null && child?.exitCode !== undefined) throw Error(`Fixture exited before ${label}: ${stderr}`); await delay(50); }
  throw Error(`Timed out waiting for ${label}: ${stderr}`);
}
async function cli(...args) {
  const cliProcess = spawnOwned(ownExecutable, [path.join(archive, "dist-electron/cli/index.js"), ...args], { ...env, ELECTRON_RUN_AS_NODE: "1" });
  let output = ""; cliProcess.stdout.on("data", value => { output += value; });
  const result = await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error("Packaged CLI timed out")), 15_000); cliProcess.once("close", code => { clearTimeout(timer); resolve(code); }); });
  assert.ok(result === 0 || result === 1, stderr);
  const envelope = JSON.parse(output); assert.equal(envelope.ok, result === 0, "Packaged CLI exit must agree with its JSON envelope"); return envelope;
}
async function launch(previousBrowserPath) {
  child = spawnOwned(ownExecutable, [`--fixture-package=${archive}`, `--fixture-root=${temporary}`,
    `--fixture-protected-home=${protectedHome}`, `--fixture-protected-app-data=${protectedAppData}`], env);
  closed = new Promise(resolve => child.once("close", (code, signal) => resolve({ code, signal })));
  const receiptPath = path.join(dataDir, "preview-browser.json");
  const receipt = await waitUntil(() => { try { const value = JSON.parse(fs.readFileSync(receiptPath, "utf8")); return value.browserPath !== previousBrowserPath ? value : null; } catch { return null; } }, "independent fresh browser receipt");
  assert.ok(Number.isSafeInteger(receipt.port) && receipt.port >= 1024 && receipt.port <= 65535); assert.match(receipt.browserPath, /^\/devtools\/browser\/[\w-]+$/);
  browser = await chromium.connectOverCDP(`ws://127.0.0.1:${receipt.port}${receipt.browserPath}`, { timeout: 5000, noDefaults: true });
  const url = pathToFileURL(path.join(archive, "dist/index.html")).href;
  const page = await waitUntil(() => browser.contexts().flatMap(value => value.pages()).find(value => value.url() === url), "packaged renderer");
  await page.waitForFunction(() => Boolean(window.xinying?.jobs), undefined, { timeout: 10000 });
  // The sandbox preload is available before the renderer bundle installs its
  // normal draft-save quit listener. A fast synthetic restart must wait for
  // the real UI to mount before requesting exit, not send a lost early event.
  await page.locator(".app-shell").waitFor({ state: "visible", timeout: 10000 });
  return { page, receipt };
}
async function quit(page) {
  await page.evaluate(() => window.xinying.lifecycle.requestQuit());
  let quitTimer;
  try { assert.deepEqual(await Promise.race([closed, new Promise((_resolve, reject) => { quitTimer = setTimeout(() => reject(Error("Native quit barrier did not finish")), 15000); })]), { code: 0, signal: null }); }
  finally { clearTimeout(quitTimer); }
  child = null; await browser.close().catch(() => {}); browser = null;
  const effects = JSON.parse(fs.readFileSync(path.join(temporary, "startup-effects.json"), "utf8"));
  assert.deepEqual(effects, { nodeNetwork: 0, blockedWebRequests: 0, subprocesses: 0, externalBrowser: 0, forbiddenProfileAccess: 0, browserAutomationLoads: 0, nativeErrors: [] });
  return effects;
}
try {
  const { page, receipt } = await launch();
  // document.title remains the product's existing HTML copy. The native
  // window, not the document, carries the explicit preview title.
  assert.equal(await page.title(), "心影Pro");
  const state = await page.evaluate(async () => ({ projects: await window.xinying.projects.list(), jobs: await window.xinying.jobs.list(),
    extension: await window.xinying.codexExtension.status(), official: await window.xinying.officialMcp.status(),
    ai: await window.xinying.ai.status(), update: await window.xinying.updates.state() }));
  assert.deepEqual(state.jobs, []); assert.equal(state.official.connected, false); assert.equal(state.update.status, "unsupported");
  assert.equal(state.ai.operationInProgress, false);
  assertPreviewSwitchIdle({ busy: state.official.busy, aiRunning: state.ai.running, aiOperationInProgress: state.ai.operationInProgress });
  assert.equal(state.extension.state, "disabled"); assert.equal(state.extension.codexHome, "");
  const protectedActions = await page.evaluate(async () => {
    const updates = await Promise.all([window.xinying.updates.check(), window.xinying.updates.download(), window.xinying.updates.install()]);
    const extension = await Promise.allSettled([window.xinying.codexExtension.install(true), window.xinying.codexExtension.openFolder()]);
    return { updates, extension };
  });
  assert.ok(protectedActions.updates.every(value => value.status === "unsupported")); assert.ok(protectedActions.extension.every(value => value.status === "rejected"));
  assert.equal(fs.existsSync(path.join(temporary, "poison-stable-data")), false);
  const cliResult = await cli("project", "list"); assert.equal(cliResult.ok, true); assert.deepEqual(cliResult.data, state.projects);
  const doctor = await cli("doctor"); assert.equal(doctor.ok, true); assert.equal(doctor.data.dataDir, dataDir); assert.equal(doctor.data.databaseHealth, "ok");
  // Exercise the packaged MCP's real entry and exact endpoint selection. No
  // fallback endpoint or inherited stable executable is available to it.
  mcp = spawnOwned(ownExecutable, [path.join(archive, "dist-electron/mcp/server.mjs")], { ...env, ELECTRON_RUN_AS_NODE: "1" });
  mcpClosed = new Promise(resolve => mcp.once("close", resolve)); let id = 0;
  const pending = new Map(); createInterface({ input: mcp.stdout }).on("line", line => { const data = JSON.parse(line), value = pending.get(data.id); if (value) { pending.delete(data.id); value(data); } });
  const request = (method, params) => new Promise((resolve, reject) => {
    const next = ++id, timer = setTimeout(() => { pending.delete(next); reject(Error(`MCP ${method} timed out`)); }, 15000);
    pending.set(next, result => { clearTimeout(timer); if (result.error) reject(Error(JSON.stringify(result.error))); else resolve(result.result); });
    mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: next, method, params }) + "\n");
  });
  await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "preview-startup-verifier", version: "1.0.0" } });
  mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const options = (await request("tools/list", {})).tools.find(tool => tool.name === "generation_options");
  assert.equal(options.annotations.readOnlyHint, true); assert.ok(options.inputSchema.properties.mode);
  const unconnectedOptions = await request("tools/call", { name: "generation_options", arguments: { mode: "image-generation" } });
  assert.equal(unconnectedOptions.isError, true, "No official authorization must stop before model discovery or remote requests");
  const status = await request("tools/call", { name: "status", arguments: {} }); assert.notEqual(status.isError, true);
  const result = status.structuredContent ?? JSON.parse(status.content[0].text); assert.equal(result.ok, true); assert.deepEqual(result.activeJobs, []);
  mcp.kill(); await mcpClosed; mcp = null;
  await page.screenshot({ path: path.join(repo, "test-results/pure-mcp-preview-startup.png") });
  const nativeState = await waitUntil(() => { try { const state = JSON.parse(fs.readFileSync(path.join(temporary, "runtime-state.json"), "utf8")); return state.windows.some(value => value.title === "心影Pro · 纯 MCP 本地体验版") ? state : null; } catch { return null; } }, "native preview title");
  assert.deepEqual(nativeState.effects.nativeErrors, []);
  const saved = await page.evaluate(() => window.xinying.projects.create({ name: "独立体验版重启草稿", prompt: "本地合成重启测试；无官方授权，不调用平台。", mode: "text-to-video",
    platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team", platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session" }));
  const localManual = await page.evaluate(async id => {
    const preview = await window.xinying.jobs.preview(id);
    if (!preview.ready || !/^[a-f0-9]{64}$/.test(preview.snapshotDigest)) throw Error("Packaged preview approval unavailable");
    const request = { requestId: crypto.randomUUID(), snapshotDigest: preview.snapshotDigest };
    const batch = await window.xinying.jobs.submit(id, 2, request), replay = await window.xinying.jobs.submit(id, 2, request);
    if (!("jobs" in batch) || !("jobs" in replay) || batch.batchId !== replay.batchId || !replay.deduplicated) throw Error("Packaged manual batch did not deduplicate");
    return { request, batchId: batch.batchId, jobIds: batch.jobs.map(job => job.id) };
  }, saved.id);
  // The actual packaged CLI queues a distinct synthetic director intent;
  // production renderer -> IPC retries may only observe that exact batch.
  const directorRequestId = randomUUID(), directorManifestPath = path.join(temporary, "director-manifest.json");
  fs.writeFileSync(directorManifestPath, JSON.stringify({ version: 1, projectId: saved.id, prompt: saved.prompt,
    count: 2, replaceMaterials: true, settings: { mode: "text-to-video" }, materials: [] }));
  const directorArgs = ["--manifest", directorManifestPath, "--request-id", directorRequestId, "--confirm"];
  const directorBatch = (await cli("director", "submit", ...directorArgs)).data.batch;
  assert.equal(directorBatch.count, 2); assert.equal(directorBatch.deduplicated, false);
  const pendingRequestId = randomUUID(), pendingManifestPath = path.join(temporary, "prequeue-manifest.json");
  const pendingManifest = { version: 1, projectId: saved.id, prompt: "@图1 未入队原方案", count: 1, replaceMaterials: true,
    settings: { mode: "reference-to-video", autoPortraitAudit: true }, materials: [{ kind: "file", path: path.join(temporary, "missing-reference.png") }] };
  const pendingArgs = ["--manifest", pendingManifestPath, "--request-id", pendingRequestId, "--confirm"];
  fs.writeFileSync(pendingManifestPath, JSON.stringify(pendingManifest));
  const pendingFailure = await cli("director", "submit", ...pendingArgs);
  assert.equal(pendingFailure.ok, false); assert.notEqual(pendingFailure.error.code, "DIRECTOR_RUN_KEY_CONFLICT");
  fs.writeFileSync(pendingManifestPath, JSON.stringify({ ...pendingManifest, prompt: "不能替换原方案" }));
  const pendingConflict = await cli("director", "submit", ...pendingArgs);
  assert.equal(pendingConflict.ok, false); assert.equal(pendingConflict.error.code, "DIRECTOR_RUN_KEY_CONFLICT");
  await page.evaluate(id => window.xinying.projects.update(id, { prompt: "后来草稿：重复原导演请求不能覆盖此文。" }), saved.id);
  const directorObservation = await page.evaluate(async input => {
    let error;
    try { await window.xinying.automation.directorRun({ ...input, timeoutMs: 1, confirm: true }); }
    catch (failure) { error = String(failure); }
    return { error, projects: await window.xinying.projects.list(), jobs: await window.xinying.jobs.list() };
  }, { manifestPath: directorManifestPath, requestId: directorRequestId });
  // Electron's remote Error serialization retains the message, not custom code.
  assert.match(directorObservation.error ?? "", /等待心影确认生成提交超时|至少一条生成任务未能确认提交/);
  const expectedProject = directorObservation.projects.find(value => value.id === saved.id);
  assert.equal(expectedProject.prompt, "后来草稿：重复原导演请求不能覆盖此文。");
  const allJobIds = [...localManual.jobIds, ...directorBatch.jobs.map(job => job.id)];
  assert.deepEqual(directorObservation.jobs.map(job => job.id).sort(), [...allJobIds].sort());
  const effects = [await quit(page)];
  const restarted = await launch(receipt.browserPath);
  const projects = await restarted.page.evaluate(() => window.xinying.projects.list());
  // The SQLite reader explicitly projects the optional empty history source
  // as null; the just-created in-memory object omits it.
  assert.deepEqual(projects.find(value => value.id === saved.id), expectedProject);
  assert.notEqual(restarted.receipt.browserPath, receipt.browserPath);
  assert.equal((await cli("doctor")).data.dataDir, dataDir);
  const restartedJobs = await restarted.page.evaluate(() => window.xinying.jobs.list());
  assert.deepEqual(restartedJobs.map(job => job.id).sort(), [...allJobIds].sort());
  assert.ok(restartedJobs.every(job => job.platformTaskId === null), "Unconnected local queue test must not have an official receipt");
  const localRecovered = await restarted.page.evaluate(({ id, request }) => window.xinying.jobs.submission(id, 2, request), { id: saved.id, request: localManual.request });
  assert.equal(localRecovered.state, "queued"); assert.equal(localRecovered.batch.batchId, localManual.batchId);
  const recoveredDirector = (await cli("director", "submit", ...directorArgs)).data;
  assert.equal(recoveredDirector.recovered, true); assert.equal(recoveredDirector.batch.batchId, directorBatch.batchId);
  assert.deepEqual(recoveredDirector.batch.jobs.map(job => job.id), directorBatch.jobs.map(job => job.id));
  const restartedConflict = await cli("director", "submit", ...pendingArgs);
  assert.equal(restartedConflict.ok, false); assert.equal(restartedConflict.error.code, "DIRECTOR_RUN_KEY_CONFLICT");
  fs.writeFileSync(pendingManifestPath, JSON.stringify(pendingManifest));
  const continuedPreparation = await cli("director", "submit", ...pendingArgs);
  assert.equal(continuedPreparation.ok, false); assert.equal(continuedPreparation.error.code, pendingFailure.error.code);
  assert.deepEqual((await restarted.page.evaluate(() => window.xinying.jobs.list())).map(job => job.id).sort(), [...allJobIds].sort());
  effects.push(await quit(restarted.page));
  let acceptedRestartRecovery = null;
  if (acceptedRestart) {
    const seeder = spawnOwned(ownExecutable, [path.join(repo, "scripts/fixtures/pure-mcp-accepted-restart.cjs"), archive, temporary], { ...env, ELECTRON_RUN_AS_NODE: "1" });
    let output = ""; seeder.stdout.on("data", value => { output += value; });
    assert.equal(await new Promise(resolve => seeder.once("close", resolve)), 0, stderr);
    const seed = JSON.parse(output); assert.equal(seed.fixtureOnly, true); assert.equal(seed.officialNetworkOrCreate, 0);
    fs.writeFileSync(path.join(temporary, "accepted-restart-fixture.json"), JSON.stringify(seed, null, 2), { flag: "wx" });
    const acceptedLaunch = await launch(restarted.receipt.browserPath);
    const inspect = page => page.evaluate(async ids => Promise.all(ids.map(async id => ({ job: await window.xinying.jobs.status(id), events: await window.xinying.jobs.events(id) }))), seed.jobs.map(value => value.before.id));
    const recovered = await inspect(acceptedLaunch.page);
    for (const [index, value] of seed.jobs.entries()) {
      const { job, events } = recovered[index]; assert.equal(job.id, value.before.id);
      assert.deepEqual(job.parameters, value.before.parameters); assert.equal(job.promptSnapshot, value.before.promptSnapshot);
      assert.deepEqual(job.references, value.before.references);
      const accepted = ["accepted-pending", "previously-paused"].includes(value.scenario);
      assert.equal(job.status, accepted ? "running" : value.scenario === "cancelled" ? "cancelled" : "needs-human");
      assert.equal(job.platformTaskId, accepted ? `official:${value.taskId}` : value.before.platformTaskId);
      assert.equal(job.platformExecutionId, accepted ? String(value.taskId) : null);
      assert.equal(events.filter(event => event.code === "OFFICIAL_ACCEPTED_RECEIPT_RECOVERED").length, accepted ? 1 : 0);
      assert.equal(events.some(event => event.code === "OFFICIAL_ROUTE_SELECTED"), false);
    }
    effects.push(await quit(acceptedLaunch.page));
    const repeated = await launch(acceptedLaunch.receipt.browserPath);
    assert.deepEqual(await inspect(repeated.page), recovered, "A second native restart must not mutate/requeue/reclaim the original synthetic receipts");
    effects.push(await quit(repeated.page));
    acceptedRestartRecovery = { fixtureOnly: true, actualPackagedCoreSeededWhileStopped: true, productionMainRestoredAcceptance: true,
      acceptedTasksRestored: 2, unknownSubmissionNotRetried: true, cancelledTaskNotRevived: true,
      secondNativeRestartUnchanged: true, originalPromptParametersAndReferencesPreserved: true, officialNetworkOrCreate: 0 };
  }
  assert.equal(fs.existsSync(path.join(dataDir, "xinying.sqlite3")), true);
  assert.equal(await digest(originalExecutable), before.executable); assert.equal(await digest(archive), before.asar);
  report = { ok: true, hostPlatform: process.platform, hostArch: process.arch, temporary, packageIdentity: before,
    realPackagedMainLoaded: true, copiedPackageExecutable: true, syntheticAppDataBootstrap: true,
    realRendererPreloadIpcSqlite: true, dynamicExactBrowserEndpoint: true, realPackagedCliAndMcp: true, packagedMcpModeSchemaAndAuthGuard: true,
    packagedAiIdleActivitySignal: true, protectedActionsBlocked: true,
    nativeQuitCompleted: true, productionBrowserAutomationImportEmbargo: true, restartPreservesDraftAndChangesBrowserIdentity: true, packagedManualQueueDeduplicated: true,
    packagedManualLedgerRecoveredReadOnlyAfterRestart: true, originalPackageUnchanged: true, effects,
    packagedDirectorCliAndTrustedIpcShareOriginalBatch: true, packagedDirectorRestartPreservesBatchAndLaterDraft: true,
    packagedPrequeueIdentitySurvivesFailureAndRestart: true, prequeueIdentityNeverMeansAccepted: true, acceptedRestartRecovery,
    installedProfilesRead: false, appOwnOAuthVerified: false, realPaidGeneration: false, ordinaryUnwrappedDoubleClickVerified: false };
  fs.writeFileSync(path.join(repo, "test-results/pure-mcp-preview-startup.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} catch (error) {
  for (const name of ["runtime-state.json", "bootstrap-error.txt", "startup-effects.json"]) {
    const file = path.join(temporary, name); if (fs.existsSync(file)) console.error(name, fs.readFileSync(file, "utf8"));
  }
  console.error("owned fixture stderr", stderr); throw error;
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const owned of children) owned.kill();
  if (mcp && mcpClosed) await mcpClosed;
  if (child && closed) await closed;
  // Evidence/profile retained in this named synthetic fixture for diagnosis.
}
