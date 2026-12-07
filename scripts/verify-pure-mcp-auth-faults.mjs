import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import * as asar from "@electron/asar";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";
import { copyPureMcpPreviewHost, pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";
import { createAttemptArchive, fileHashes, assertFileHashes, sha256 } from "./lib/verifier-evidence.mjs";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";

// Real packaged renderer/preload/trusted IPC/worker/service/OAuth token checks,
// Streamable HTTP transport and SQLite. Only OAuth sign-in and HTTP replies are
// synthetic. No real credential files, remote calls, Runtime or user window.
assert.equal(process.platform, "win32");
assert.equal(process.env.XINYING_SMOKE_EXECUTABLE, undefined);
assert.equal(process.argv.length, 4); assert.equal(process.argv[2], "--package");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packaged = pureMcpPreviewLayout(process.argv[3], repo);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-preview-startup-"));
const archive = createAttemptArchive(repo, "pure-mcp-auth-faults", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
const sourceHashes = fileHashes(repo, ["scripts/verify-pure-mcp-auth-faults.mjs", "scripts/fixtures/official-mcp-ui.cjs",
  "scripts/fixtures/pure-mcp-packaged-business.cjs", "scripts/packaging/pure-mcp-preview-layout.mjs", "scripts/lib/wait-for-snapshot.mjs"]);
const packageIdentity = { executable: sha256(fs.readFileSync(packaged.executable)), asar: sha256(fs.readFileSync(packaged.archive)) };
archive.attempt({ status: "preparing", packageIdentity, sourceHashes });
const walk = folder => fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(folder, entry.name); assert.equal(entry.isSymbolicLink(), false);
  return entry.isDirectory() ? walk(file) : [file];
});
for (const root of ["dist", "dist-electron"]) for (const file of walk(path.join(repo, root))) {
  assert.equal(sha256(asar.extractFile(packaged.archive, path.relative(repo, file))), sha256(fs.readFileSync(file)), `Stale package file: ${file}`);
}
const copied = copyPureMcpPreviewHost(packaged, temporary);
assert.equal(sha256(fs.readFileSync(copied.executable)), packageIdentity.executable);
fs.mkdirSync(copied.fixtureApp, { recursive: true });
fs.writeFileSync(path.join(copied.fixtureApp, "package.json"), JSON.stringify({ name: "xinying-packaged-auth-fault-fixture", version: "1.0.0", main: "fixture.cjs" }), { flag: "wx" });
fs.copyFileSync(path.join(repo, "scripts/fixtures/pure-mcp-packaged-business.cjs"), path.join(copied.fixtureApp, "fixture.cjs"), fs.constants.COPYFILE_EXCL);
const paths = createAppPaths(temporary), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
const context = { context_ref: "fixture-auth-faults", project_id: "fixture-project", avp_session_id: "fixture-session", project_name: "隔离项目", mode: "capability" };
const project = core.createProject({ name: "授权与响应丢失隔离验收", prompt: "PRIVATE_PROMPT_NOT_FOR_DIAGNOSTICS", mode: "text-to-video",
  modelName: "Seedance 2.5 全能参考", duration: 5, resolution: "720p", aspectRatio: "16:9", audioEnabled: true,
  videoFormat: "mp4", smartBalance: true, networkEnabled: false, autoPortraitAudit: true, draftMode: false, promptOptimizer: false,
  platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team", platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session" });
db.close();
const model = { model_name: project.modelName, model_variant: "doubao-seedance-2-5-260628:reference2video",
  agent_schema: { input_slots: [{ slot: "prompt", required: true }, { slot: "image", max_count: 30 }, { slot: "video", max_count: 10 }, { slot: "audio", max_count: 10 }],
    params: { aspect: { options: ["16:9", "9:16"] }, resolution: { options: ["720p"] }, duration: { options: [5] }, generateAudio: { supported: true, default: true },
      output_format: { supported: true, options: ["mp4"], default: "mp4" }, is_draft: { supported: true } } },
  function_list: [{ inner_task_type: "reference2video", inputConfig: {}, outputConfig: { enhance_video_hd: { supported: true, default: true },
    auto_portrait_audit: { supported: true, default: false }, prompt_optimizer: { supported: false, default: null }, toolList: [{ type: "web_search", supported: true, default: false }] } }] };
const properties = Object.fromEntries(["project_id", "avp_session_id", "model_variant", "prompt", "aspect", "duration", "resolution", "generateAudio", "is_draft", "image", "video", "audio", "auto_portrait_audit"].map(key => [key, {}]));
let app, terminal, page;
const errors = [], observations = [];
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  archive.attempt({ status: "running", packageIdentity, sourceHashes });
  app = await electron.launch({ executablePath: copied.executable, args: [`--fixture-package=${packaged.archive}`, `--fixture-root=${temporary}`, `--fixture-source=${repo}`], cwd: temporary, env });
  terminal = new Promise(resolve => app.process().once("close", (code, signal) => resolve({ code, signal })));
  await app.firstWindow();
  await app.evaluate((_, fixture) => {
    const host = globalThis.officialFixtureHost;
    const { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialRuntime } = host.load("main/official-mcp/runtime");
    const { OfficialMcpTransport, OFFICIAL_MCP_URL } = host.load("main/official-mcp/transport");
    const { JobWorker } = host.load("main/job-worker");
    const state = globalThis.authFaultFixture = { scenario: "healthy", httpRequests: 0, creates: 0, uploads: 0, unexpected: 0, preflight401: 0, create401: 0, lostResponses: 0, modelReads: 0 };
    const originalStart = JobWorker.prototype.start;
    JobWorker.prototype.start = function () { globalThis.authFaultWorker = this; return originalStart.call(this); };
    const originalCall = OfficialMcpTransport.prototype.callTool, originalAccess = OfficialOAuth.prototype.accessToken;
    globalThis.authFaultAssertUnmodified = () => {
      if (OfficialMcpTransport.prototype.callTool !== originalCall || OfficialOAuth.prototype.accessToken !== originalAccess) throw Error("Production transport or token checking replaced");
    };
    const writeCredential = expired => {
      globalThis.authFaultOAuth.store.write({ clientId: "synthetic-auth-fault-client", accessToken: "synthetic-fixture-not-a-real-secret", expiresAt: expired ? 1 : Date.now() + 3600000, scope: OFFICIAL_SCOPES });
    };
    OfficialOAuth.prototype.connect = async function () { globalThis.authFaultOAuth = this; writeCredential(false); };
    globalThis.authFaultRestoreSyntheticToken = () => writeCredential(false);
    OfficialRuntime.prototype.available = async () => false;
    OfficialRuntime.prototype.upload = async () => { state.uploads++; throw Error("Runtime upload forbidden in text-only fault fixture"); };
    // In-process Response objects only. Never forward to the saved real fetch,
    // http(s), Electron net or an alternate client identity.
    globalThis.fetch = async (url, init) => {
      if (url !== OFFICIAL_MCP_URL || init.method !== "POST") { state.unexpected++; throw Error("Unexpected fixture endpoint"); }
      state.httpRequests++;
      const rpc = JSON.parse(init.body);
      const reply = result => new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }), { headers: { "content-type": "application/json" } });
      if (rpc.method === "initialize") return reply({ protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "synthetic-fault-server", version: "1" } });
      if (rpc.method === "notifications/initialized") return new Response(null, { status: 204 });
      if (rpc.method !== "tools/call") { state.unexpected++; throw Error("Unexpected fixture RPC"); }
      const { name, arguments: args } = rpc.params;
      if (args.context_ref !== undefined && args.context_ref !== fixture.context.context_ref) { state.unexpected++; throw Error("Unexpected context switch"); }
      if (name === "get_current_context") {
        if (state.scenario === "preflight-401") { state.preflight401++; return new Response("PRIVATE_HTTP_BODY_DO_NOT_EXPORT", { status: 401 }); }
        return reply({ structuredContent: { active_context: fixture.context } });
      }
      if (name === "blue_query_api_docs" && args.api_code === "model_list") return reply({ structuredContent: { data: { api_code: "model_list", operation: "query", request_schema: { type: "object", properties: { select_tag_list: { type: "array" } } } } } });
      if (name === "blue_query_api_docs" && args.api_code === "t2v_session_task_create") return reply({ structuredContent: { data: { api_code: args.api_code, operation: "create", request_schema: { type: "object", properties: fixture.properties } } } });
      if (name === "blue_exec_api" && args.api_code === "model_list") {
        state.modelReads++;
        if (state.scenario === "token-expires-before-create") writeCredential(true);
        return reply({ structuredContent: { data: { models: [fixture.model] } } });
      }
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        state.creates++;
        if (state.scenario === "create-401") { state.create401++; return new Response("PRIVATE_CREATE_ERROR_DO_NOT_EXPORT", { status: 401 }); }
        if (state.scenario === "lost-create-response") { state.lostResponses++; throw Error("PRIVATE_DROPPED_RESPONSE_DO_NOT_EXPORT"); }
      }
      state.unexpected++; throw Error("Unexpected fixture tool; no live request made");
    };
    return host.initialize();
  }, { context, model, properties });
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(10_000); page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => window.xinying.officialMcp.connect());
  const baseline = await page.evaluate(async () => ({ status: await window.xinying.officialMcp.status(), projects: await window.xinying.projects.list() }));
  const scenario = async name => app.evaluate((_, name) => { globalThis.authFaultFixture.scenario = name; }, name);
  const settle = async (id, status) => {
    const job = await waitForSnapshot(() => page.evaluate(id => window.xinying.jobs.status(id), id), value => value.status === status,
      { label: `isolated job ${status}`, timeoutMs: 15_000, intervalMs: 100 });
    await app.evaluate(() => globalThis.authFaultWorker.drain());
    return job;
  };
  const submit = async () => page.evaluate(async id => {
    const preview = await window.xinying.jobs.preview(id);
    if (!preview.ready) throw Error("Fixture draft is not ready");
    return window.xinying.jobs.submit(id, 1, { requestId: crypto.randomUUID(), snapshotDigest: preview.snapshotDigest });
  }, project.id);
  const diagnostics = id => page.evaluate(id => window.xinying.jobs.diagnostics(id), id);
  const screenshots = [];
  const inspectPanel = async (id, label, filename) => {
    if (!await page.getByRole("button", { name: "任务队列", exact: true }).isVisible()) await page.getByRole("button", { name: "更多", exact: true }).click();
    await page.getByRole("button", { name: "任务队列", exact: true }).click();
    await page.locator(`tr:has-text("${id.slice(0, 8)}") button[title="查看任务详情与事件"]`).click();
    const panel = page.locator(".job-diagnostics-panel"); await panel.locator("summary").click();
    await panel.getByText(label, { exact: true }).waitFor();
    assert.equal((await panel.innerText()).includes("PRIVATE_"), false);
    const screenshot = path.join(archive.directory, filename); await panel.screenshot({ path: screenshot }); screenshots.push(screenshot);
    await page.locator(".job-detail-modal").getByRole("button", { name: "关闭", exact: true }).click();
  };
  await scenario("preflight-401");
  const first = await submit();
  let job = await settle(first.id, "needs-login");
  assert.equal(job.errorCode, "OFFICIAL_AUTH_REQUIRED"); assert.equal(job.parameters.officialAttempt, undefined);
  let diagnostic = await diagnostics(first.id);
  assert.equal(diagnostic.submission.state, "not-submitted"); assert.equal(diagnostic.submission.mayHaveSubmitted, false);
  assert.equal(diagnostic.submission.nextAction, "restore-official-connection");
  assert.equal((await app.evaluate(() => globalThis.authFaultFixture)).creates, 0);
  await inspectPanel(first.id, "尚未提交", "preflight-unauthorized.png");
  observations.push({ scenario: "preflight-http-401", status: job.status, state: diagnostic.submission.state, creates: 0 });

  await scenario("token-expires-before-create");
  await page.evaluate(id => window.xinying.jobs.resume(id), first.id);
  job = await settle(first.id, "needs-login");
  assert.equal(job.errorCode, "OFFICIAL_AUTH_REQUIRED"); assert.equal(job.parameters.officialAttempt, null); assert.equal(job.platformTaskId, null);
  assert.equal((await page.evaluate(id => window.xinying.jobs.events(id), first.id)).some(event => event.code === "OFFICIAL_CREATE_NOT_DISPATCHED"), true);
  diagnostic = await diagnostics(first.id); assert.equal(diagnostic.submission.state, "not-submitted"); assert.equal(diagnostic.submission.mayHaveSubmitted, false);
  assert.equal((await app.evaluate(() => globalThis.authFaultFixture)).creates, 0);
  await inspectPanel(first.id, "尚未提交", "token-expired-not-dispatched.png");
  observations.push({ scenario: "token-expired-at-paid-boundary", status: job.status, state: diagnostic.submission.state, processLocalNotDispatchedProof: true, creates: 0 });

  await app.evaluate(() => globalThis.authFaultRestoreSyntheticToken()); await scenario("create-401");
  await page.evaluate(id => window.xinying.jobs.resume(id), first.id);
  job = await settle(first.id, "needs-login");
  assert.equal(job.errorCode, "OFFICIAL_AUTH_REQUIRED"); assert.equal(job.parameters.officialAttempt.state, "sending");
  diagnostic = await diagnostics(first.id); assert.equal(diagnostic.submission.state, "submission-unconfirmed"); assert.equal(diagnostic.submission.mayHaveSubmitted, true);
  assert.equal((await app.evaluate(() => globalThis.authFaultFixture)).creates, 1);
  await inspectPanel(first.id, "可能已提交，回执待核实", "create-unauthorized-unknown.png");
  const frozen401 = structuredClone(job.parameters.officialAttempt);
  await page.evaluate(id => window.xinying.jobs.resume(id), first.id);
  job = await settle(first.id, "needs-human"); assert.equal(job.errorCode, "OFFICIAL_SUBMISSION_UNKNOWN");
  assert.deepEqual(job.parameters.officialAttempt, frozen401);
  const countsBeforeRefresh = await app.evaluate(() => structuredClone(globalThis.authFaultFixture));
  await page.evaluate(id => window.xinying.jobs.refreshReceipts([id]), first.id);
  assert.deepEqual(await app.evaluate(() => structuredClone(globalThis.authFaultFixture)), countsBeforeRefresh);
  observations.push({ scenario: "create-http-401", requestCheckpointRetained: true, statusAfterResume: job.status, receiptOnlyRefreshDidNotDispatch: true, creates: 1 });

  await scenario("lost-create-response");
  const second = await submit();
  job = await settle(second.id, "needs-human"); assert.equal(job.errorCode, "OFFICIAL_MCP_TRANSPORT_INTERRUPTED");
  assert.equal(job.parameters.officialAttempt.state, "sending");
  diagnostic = await diagnostics(second.id); assert.equal(diagnostic.submission.state, "submission-unconfirmed"); assert.equal(diagnostic.submission.mayHaveSubmitted, true);
  const frozenLoss = structuredClone(job.parameters.officialAttempt);
  await page.evaluate(id => window.xinying.jobs.resume(id), second.id);
  job = await settle(second.id, "needs-human"); assert.equal(job.errorCode, "OFFICIAL_SUBMISSION_UNKNOWN"); assert.deepEqual(job.parameters.officialAttempt, frozenLoss);
  assert.equal((await app.evaluate(() => globalThis.authFaultFixture)).creates, 2);
  observations.push({ scenario: "create-response-lost", requestCheckpointRetained: true, explicitResumeDidNotReplay: true, state: diagnostic.submission.state, creates: 2 });

  await inspectPanel(second.id, "可能已提交，回执待核实", "submission-unknown.png");
  for (const id of [first.id, second.id]) {
    const logged = await page.evaluate(async id => {
      const job = await window.xinying.jobs.status(id);
      return { error: job.errorMessage, human: job.requiresHumanReason, events: await window.xinying.jobs.events(id) };
    }, id);
    for (const content of [JSON.stringify(await diagnostics(id)), JSON.stringify(logged)]) {
      assert.equal(content.includes("PRIVATE_"), false);
      assert.equal(content.includes("synthetic-fixture-not-a-real-secret"), false);
    }
  }
  const after = await page.evaluate(async () => ({ status: await window.xinying.officialMcp.status(), projects: await window.xinying.projects.list() }));
  assert.equal(after.status.remoteProjectId, baseline.status.remoteProjectId); assert.equal(after.status.sessionId, baseline.status.sessionId);
  assert.deepEqual(after.projects, baseline.projects); assert.equal(after.status.busy, false);
  await app.evaluate(() => globalThis.authFaultAssertUnmodified());
  const counters = await app.evaluate(() => structuredClone(globalThis.authFaultFixture));
  assert.deepEqual({ creates: counters.creates, uploads: counters.uploads, unexpected: counters.unexpected, preflight401: counters.preflight401, create401: counters.create401, lostResponses: counters.lostResponses },
    { creates: 2, uploads: 0, unexpected: 0, preflight401: 1, create401: 1, lostResponses: 1 });
  assert.deepEqual(errors, []);
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  await app.close(); const exit = await terminal; app = undefined; assert.deepEqual(exit, { code: 0, signal: null });
  assertFileHashes(repo, sourceHashes);
  assert.deepEqual({ executable: sha256(fs.readFileSync(packaged.executable)), asar: sha256(fs.readFileSync(packaged.archive)) }, packageIdentity);
  const report = { ok: true, packageDirectory: packaged.directory, packageIdentity, sourceHashes, observations, counters, screenshots,
    actualPackagedRendererPreloadIpcWorkerServiceOauthTransportSqlite: true, actualTokenExpiryAndDispatchProof: true,
    authSignInAndHttpRepliesAreSynthetic: true, runtimeUploads: counters.uploads, realNetwork: shutdown.network, subprocesses: shutdown.subprocesses,
    externalBrowsers: shutdown.externalBrowsers, sqliteReopened: shutdown.sqliteReopened, originalContextAndDraftsUnchanged: true,
    unknownRequestsNotReplayed: true, allFourDiagnosticPanelsVisibleAndPrivate: true, storedErrorsAndEventsDoNotLeakSyntheticSecrets: true, productionMainStarted: false,
    appOwnOAuthVerified: false, actualRemoteAuthRevocation: false, realPaidGeneration: false, userProfileRead: false, userWindowChanged: false, macVerified: false };
  const reportSha256 = archive.report(report); archive.attempt({ status: "passed", packageIdentity, sourceHashes, reportSha256 });
  console.log(JSON.stringify(report));
} catch (error) {
  archive.attempt({ status: "failed", packageIdentity, sourceHashes, error: String(error.stack ?? error) }); throw error;
} finally {
  if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); await terminal; }
}
