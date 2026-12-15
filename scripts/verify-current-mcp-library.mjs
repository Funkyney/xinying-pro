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

// Only the independently owned official-mcp-ui host is launched. Production
// renderer/preload/IPC/service/transport/SQLite are real; OAuth and HTTP replies
// are synthetic. The host blocks network, external browsers and subprocesses.
// Run AFTER building the current source in the clean acceptance checkout.
assert.equal(process.env.XINYING_SMOKE_EXECUTABLE, undefined, "Never attach to an installed executable");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.ok(fs.readFileSync(path.join(repo, "dist-electron/main/official-mcp/service.js"), "utf8").includes("API_DEPENDENCY_UNMET"), "Build the current service before this isolated probe");
const output = path.join(repo, "artifacts/material-library-fix-20261216");
fs.mkdirSync(output, { recursive: true });
const temporary = fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-current-library-e2e-")));
const paths = createAppPaths(temporary), database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths);
const context = { context_ref: "library-fixture", project_id: "fixture-project", avp_session_id: "fixture-session", project_name: "隔离项目", mode: "capability" };
const project = core.createProject({ name: "新版 MCP 素材库隔离验收", platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team",
  platformUrl: `https://blueaivideo.com/agentlab?projectId=${context.project_id}&sessionId=${context.avp_session_id}` });
database.close();
const fixture = name => JSON.parse(fs.readFileSync(path.join(repo, "tests/fixtures", name), "utf8"));
const materialDocument = fixture("official-material-list-20261216.json"), sessionDocument = fixture("official-session-material-membership-20261216.json");
const screenshot = path.join(output, "current-mcp-library-local-only.png"), reportFile = path.join(output, "current-mcp-library-e2e.json");
const errors = [];
let app, closed, page, shutdown;
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP", "DISPLAY", "XAUTHORITY"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  closed = new Promise(resolve => app.process().once("close", (code, signal) => resolve({ code, signal })));
  await app.firstWindow();
  await app.evaluate(async (_electron, supplied) => {
    const host = globalThis.officialFixtureHost;
    const { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialRuntime } = host.load("main/official-mcp/runtime");
    const { PlaywrightXinyingAdapter } = host.load("main/playwright-adapter");
    const { validateOfficialRequest } = host.load("main/official-mcp/request-contract");
    const state = globalThis.currentLibraryFixture = { queries: [], documents: [], failImage: false, dependency: false, partial: false,
      uploads: 0, creates: 0, webpageReads: 0, unexpectedRequests: 0 };
    globalThis.officialFixtureMedia = new Set(["https://media.bluemediacdn.com/library-cover.png",
      ...[800, 799, 798].map(id => `https://media.bluemediacdn.com/original-${id}.png?signature=preserve`)]);
    // This owned fixture tests library behavior, NOT OS keyring integration.
    // Replace only this process's store factory before host.initialize creates
    // OAuth. Never call/read the production store or weaken safeStorage policy.
    // Identity-gated writes cannot accept real or arbitrary copied credentials.
    const fixtureCredential = Object.freeze({ clientId: "current-library-fixture-client", accessToken: "synthetic-no-network-token",
      expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES });
    let fixtureCredentialInMemory = null;
    const fixtureCredentialStore = {
      available: () => true,
      read: () => fixtureCredentialInMemory ? { ...fixtureCredentialInMemory } : null,
      write(value) {
        if (value !== fixtureCredential) throw Error("Only the owned synthetic credential may enter the memory fixture");
        fixtureCredentialInMemory = value;
      },
      clear() { fixtureCredentialInMemory = null; },
    };
    const credentialStoreModule = host.load("main/official-mcp/credential-store");
    credentialStoreModule.officialCredentialStore = () => fixtureCredentialStore;
    OfficialOAuth.prototype.connect = async function () {
      this.store.write(fixtureCredential);
    };
    OfficialRuntime.prototype.available = async () => false;
    OfficialRuntime.prototype.upload = async () => { state.uploads++; throw Error("Uploads forbidden in current-library fixture"); };
    for (const name of ["syncResults", "syncPlatformResults", "conversationHistory"]) if (typeof PlaywrightXinyingAdapter.prototype[name] === "function") {
      PlaywrightXinyingAdapter.prototype[name] = async () => { state.webpageReads++; throw Error("Website result/history reads forbidden"); };
    }
    globalThis.fetch = async (url, init) => {
      if (String(url) !== "https://www.blueaivideo.com/mcp" || init?.method !== "POST") { state.unexpectedRequests++; throw Error("Unexpected synthetic HTTP request"); }
      const rpc = JSON.parse(init.body);
      const reply = value => Response.json({ jsonrpc: "2.0", id: rpc.id, result: { structuredContent: value } });
      if (rpc.method === "initialize") return Response.json({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-11-25" } });
      if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
      if (rpc.method !== "tools/call") throw Error("Unexpected MCP method");
      const { name, arguments: args } = rpc.params;
      if (name === "get_current_context") return reply({ active_context: supplied.context });
      if (name === "blue_list_apis") return reply({ data: { apis: [{ api_code: "material_list" }, { api_code: "t2v_session_task_query" }] } });
      if (name === "blue_query_api_docs") {
        state.documents.push(args.api_code);
        const document = args.api_code === "material_list" ? supplied.materialDocument : args.api_code === "t2v_session_task_query" ? supplied.sessionDocument : null;
        if (!document) throw Error("Undeclared synthetic interface");
        return reply({ data: document });
      }
      if (name !== "blue_exec_api") throw Error("Unexpected official operation");
      const body = args.body; state.queries.push({ apiCode: args.api_code, body });
      if (args.context_ref !== supplied.context.context_ref || body.project_id !== supplied.context.project_id) throw Error("Fixture scope changed");
      if (args.api_code === "t2v_session_task_query") {
        if (validateOfficialRequest(supplied.sessionDocument.request_schema, body)) throw Error("Invalid session request");
        if (body.avp_session_id !== supplied.context.avp_session_id || body.only_show_success !== true) throw Error("Personal scope lost");
        if (state.dependency) return Response.json({ jsonrpc: "2.0", id: rpc.id, result: { isError: true,
          structuredContent: { error: { code: "API_DEPENDENCY_UNMET", message: "Synthetic exact dependency rejection" } } } });
        const record = (event, ids, image) => ({ event_id: event, task_status: "SUCCESS", badcase_feedback_status: { is_feedback: false },
          task_create_parmas: { project_id: supplied.context.project_id, avp_session_id: supplied.context.avp_session_id },
          [image ? "txt2img_result" : "img2video_result"]: { base_task_id: event + 100, base_task_status: "SUCCESS", material_ids: ids,
            prompt: `隔离生成 ${event}`, create_time: "2026-12-16T00:30:00Z", result: { [image ? "images" : "videos"]: [], attachments: [{ material_id: 798, material_type: "image" }] } } });
        return reply({ code: 0, status: "success", data: { project_id: supplied.context.project_id, avp_session_id: supplied.context.avp_session_id,
          grouped_records: [record(100, state.partial ? [800, 799, 797] : [800, 799], true), record(101, [1000], false)], has_more_before: false, has_more: false } });
      }
      if (args.api_code !== "material_list") { state.creates++; throw Error("Paid or other business operations forbidden"); }
      if (validateOfficialRequest(supplied.materialDocument.request_schema, body)) throw Error("Invalid current material request");
      if (state.failImage && body.material_type === "image") return reply({ code: 0, data: { total: 1, items: "malformed" } });
      const image = body.material_type === "image", total = image ? 3 : 26;
      if (!["image", "video"].includes(body.material_type)) throw Error("Unknown material media type");
      const all = Array.from({ length: total }, (_, index) => {
        const id = (image ? 800 : 1000) - index;
        return { material_id: id, material_type: body.material_type, project_id: supplied.context.project_id, material_name: `隔离素材-${id}`,
          cdn_url: `https://media.bluemediacdn.com/original-${id}.${image ? "png" : "mov"}?signature=preserve`,
          post_cdn_url: "https://media.bluemediacdn.com/library-cover.png", tag_list: index === 0 ? ["liked"] : [],
          ...(image ? {} : { width: 3840, height: 2160 }) };
      });
      const offset = (body.page - 1) * body.page_size;
      return reply({ code: 0, data: { total, page: body.page, page_size: body.page_size,
        has_more: offset + body.page_size < total, items: all.slice(offset, offset + body.page_size) } });
    };
    await host.initialize();
  }, { context, materialDocument, sessionDocument });
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page, "Owned production renderer/preload window required"); page.setDefaultTimeout(15_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => window.xinying.officialMcp.connect());
  await page.getByRole("button", { name: "结果库", exact: true }).click();
  await page.getByRole("tab", { name: /项目素材库|全员生成/ }).click();
  // Initial view mounting may own the read channel briefly. Observe its real
  // idle state instead of racing it or inserting a timing-dependent sleep.
  await waitForSnapshot(() => page.evaluate(() => window.xinying.officialMcp.status()), status => !status.busy,
    { label: "initial isolated read channel idle", timeoutMs: 15_000 });
  const projectSync = () => page.getByRole("button", { name: "同步项目素材库（全员）", exact: true });
  await projectSync().click();
  await page.waitForFunction(() => document.querySelectorAll(".result-card").length === 29);
  await projectSync().waitFor();
  assert.equal(await page.locator(".result-kind-video").count(), 26); assert.equal(await page.locator(".result-kind-image").count(), 3);
  const projectRows = await page.evaluate(id => window.xinying.results.list(id), project.id);
  assert.equal(projectRows.length, 29);
  assert.ok(projectRows.every(row => row.outputUrl === `https://media.bluemediacdn.com/original-${row.officialMaterial.materialId}.${row.mediaKind === "image" ? "png" : "mov"}?signature=preserve`));
  assert.ok(projectRows.every(row => row.officialMaterial.timestampSource === "first-seen"));
  const video = projectRows.find(row => row.mediaKind === "video");
  await page.evaluate(async selected => { await window.xinying.results.mark([selected], true); await window.xinying.results.setClipMarker(selected, 1200, true); }, video.id);
  const beforeFailure = await page.evaluate(id => window.xinying.results.list(id), project.id);
  await app.evaluate(() => { globalThis.currentLibraryFixture.failImage = true; });
  await projectSync().click();
  await page.locator(".error-banner").filter({ hasText: "本次素材同步未完成" }).waitFor();
  await projectSync().waitFor(); assert.equal(await page.locator(".result-card").count(), 29);
  assert.deepEqual(await page.evaluate(id => window.xinying.results.list(id), project.id), beforeFailure);
  await page.getByRole("button", { name: "关闭错误提示", exact: true }).click();
  await page.locator(".error-banner:visible").waitFor({ state: "hidden" });
  await app.evaluate(() => { globalThis.currentLibraryFixture.failImage = false; });
  await page.getByRole("tab", { name: /我的生成/ }).click();
  const personalSync = () => page.getByRole("button", { name: "同步我的生成", exact: true });
  await personalSync().click(); await page.waitForFunction(() => document.querySelectorAll(".result-card").length === 3); await personalSync().waitFor();
  const personal = (await page.evaluate(id => window.xinying.results.list(id), project.id)).filter(row => row.source === "personal");
  assert.deepEqual(personal.map(row => row.officialMaterial.materialId).sort((a, b) => a - b), [799, 800, 1000]);
  await app.evaluate(() => { globalThis.currentLibraryFixture.partial = true; });
  await personalSync().click(); await personalSync().waitFor();
  const partialNotice = page.locator(".result-library-sync small[role='status']").filter({ hasText: "另有 1 项未在项目素材库返回" });
  await partialNotice.waitFor();
  assert.equal((await page.evaluate(() => window.xinying.officialMcp.status())).resultLibrarySync.state, "partial");
  await app.evaluate(() => { globalThis.currentLibraryFixture.dependency = true; });
  const queryCount = await app.evaluate(() => globalThis.currentLibraryFixture.queries.length);
  await personalSync().click(); await personalSync().waitFor();
  const notice = page.locator(".result-library-sync small[role='status']").filter({ hasText: "官方当前会话不允许读取远端历史" });
  await notice.waitFor();
  const status = await page.evaluate(() => window.xinying.officialMcp.status());
  assert.equal(status.resultLibrarySync.state, "local-only"); assert.equal(await page.locator(".result-card").count(), 3);
  assert.equal(await page.locator(".error-banner:visible").count(), 0);
  const neutral = await notice.evaluate(node => ({ role: node.getAttribute("role"), color: getComputedStyle(node).color,
    inErrorContainer: Boolean(node.closest(".error-banner,.danger-text,[role='alert']")), text: node.textContent }));
  assert.equal(neutral.role, "status"); assert.equal(neutral.inErrorContainer, false);
  const final = await app.evaluate(() => globalThis.currentLibraryFixture);
  assert.deepEqual(final.queries.slice(queryCount).map(query => query.apiCode), ["t2v_session_task_query"]);
  assert.deepEqual([final.creates, final.uploads, final.webpageReads, final.unexpectedRequests], [0, 0, 0, 0]);
  assert.deepEqual(errors, []);
  await page.mouse.move(5, 5); await page.screenshot({ path: screenshot });
  const finalRows = await page.evaluate(id => window.xinying.results.list(id), project.id);
  shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  await app.close(); const exit = await closed; app = undefined;
  assert.deepEqual([shutdown.network, shutdown.subprocesses, shutdown.externalBrowsers], [0, 0, 0]);
  assert.deepEqual(shutdown.jobs, []);
  const reopened = new XinyingDatabase(paths.databasePath);
  try { assert.deepEqual(new XinyingService(reopened, paths).listResults(project.id), finalRows); }
  finally { reopened.close(); }
  const sha = file => createHash("sha256").update(fs.readFileSync(path.join(repo, file))).digest("hex");
  const report = { ok: true, temporary, screenshot, exit, actualRendererPreloadIpcServiceTransportAndSqlite: true,
    syntheticOAuthAndHttpOnly: true, syntheticCredentialsInProcessMemoryOnly: true, systemKeyringIntegrationTested: false,
    projectImageCards: 3, projectVideoCards: 26, numberedPagination: true, selectedConversationMaterials: 3,
    exactOriginalUrls: true, failedReadPreservedOldCacheAndMarks: true, multiOutputMembershipWithoutAttachments: true,
    partialFeedback: true, localOnlyNeutralFeedback: neutral, noWholeProjectFallbackForPersonal: true, sqliteReopened: true,
    paidCreates: final.creates, uploads: final.uploads, webpageLibraryReads: final.webpageReads, realNetwork: shutdown.network,
    subprocesses: shutdown.subprocesses, installedProfilesRead: false, productionMainStarted: false, appOwnOAuthVerified: false,
    inputHashes: Object.fromEntries(["tests/fixtures/official-material-list-20261216.json", "tests/fixtures/official-session-material-membership-20261216.json",
      "dist-electron/main/official-mcp/service.js", "dist-electron/main/official-mcp/material-library.js", "dist/index.html"].map(file => [file, sha(file)])) };
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, "current-mcp-library-failure.png") }).catch(() => {});
  fs.writeFileSync(path.join(output, "current-mcp-library-failure.json"), JSON.stringify({ ok: false, temporary, error: String(error?.stack ?? error), errors }, null, 2));
  throw error;
} finally {
  if (app) {
    await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {});
    await app.close().catch(() => {}); await closed;
  }
}
