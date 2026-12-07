import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";

// Production renderer/preload/IPC/service/HTTP decoder/library reader/SQLite.
// Only OAuth and fetch replies are synthetic, in a no-network owned host.
// Never attach to, restart or read any installed/interactive preview profile.
assert.equal(process.env.XINYING_SMOKE_EXECUTABLE, undefined);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-pure-library-ui-"));
const paths = createAppPaths(temporary), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
const context = { context_ref: "library-fixture", project_id: "fixture-project", avp_session_id: "fixture-session", project_name: "隔离项目", mode: "capability" };
const project = core.createProject({ name: "历史素材分页验收", platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team",
  platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session" });
db.close();
const document = { api_code: "material_list", operation: "query", request_schema: { type: "object", required: ["project_id"], additionalProperties: false,
  properties: { project_id: { const: context.project_id }, material_type: { enum: ["video", "image", "ai_video", "ai_image"] },
    page_index: { const: 1 }, page_size: { type: "integer", minimum: 10, maximum: 200 }, sortBy: { const: "material_id" }, sortOrder: { const: "desc" },
    after_material_id: { type: "integer" }, filter_avp_session_id: { type: "string" } } },
  response_schema: { properties: { data: { properties: { page_info: { properties: { total_count: { type: "integer" } } },
    items: { items: { properties: { material_id: { type: "integer" } } } }, has_more_after: { type: "boolean" } } } } } };
let app, closed;
const errors = [];
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  closed = new Promise(resolve => app.process().once("close", (code, signal) => resolve({ code, signal })));
  await app.firstWindow();
  await app.evaluate(({ dialog }, fixture) => {
    const host = globalThis.officialFixtureHost;
    const { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialRuntime } = host.load("main/official-mcp/runtime");
    const { PlaywrightXinyingAdapter } = host.load("main/playwright-adapter");
    const state = globalThis.libraryFixture = { queries: [], docs: 0, tooLarge: 0, creates: 0, uploads: 0, web: 0,
      failImage: false, unexpectedRequests: 0, release: null, ready: null };
    globalThis.officialFixtureMedia = new Set(["https://media.bluemediacdn.com/library-cover.png",
      ...[800, 799, 798].map(id => `https://media.bluemediacdn.com/original-${id}.png?signature=preserve`)]);
    OfficialOAuth.prototype.connect = async function () { this.store.write({ clientId: "library-fixture-client", accessToken: "synthetic-library-token", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES }); };
    OfficialRuntime.prototype.available = async () => false;
    OfficialRuntime.prototype.upload = async () => { state.uploads++; throw Error("Unexpected upload"); };
    for (const name of ["syncResults", "syncPlatformResults", "conversationHistory"]) if (typeof PlaywrightXinyingAdapter.prototype[name] === "function") {
      PlaywrightXinyingAdapter.prototype[name] = async () => { state.web++; throw Error("Website result/history reads are forbidden"); };
    }
    globalThis.fetch = async (url, init) => {
      if (String(url) !== "https://www.blueaivideo.com/mcp" || init.method !== "POST") { state.unexpectedRequests++; throw Error("Unexpected synthetic URL"); }
      const rpc = JSON.parse(init.body);
      const reply = value => Response.json({ jsonrpc: "2.0", id: rpc.id, result: { structuredContent: value } });
      if (rpc.method === "initialize") return Response.json({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-11-25" } });
      if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
      const { name, arguments: args } = rpc.params;
      if (name === "get_current_context") return reply({ active_context: fixture.context });
      if (name === "blue_list_apis") { await state.ready; return reply({ data: { apis: [{ api_code: "material_list" }] } }); }
      if (name === "blue_query_api_docs" && args.api_code === "material_list") { state.docs++; return reply({ data: fixture.document }); }
      if (name === "blue_exec_api" && args.api_code === "material_list") {
        const body = args.body; state.queries.push(body);
        if (args.context_ref !== fixture.context.context_ref || body.project_id !== fixture.context.project_id || body.page_index !== 1 || "filter_avp_session_id" in body) throw Error("Changed library scope");
        if (!state.tooLarge && body.material_type === "video" && body.page_size === 25) {
          state.tooLarge++; return reply({ privatePadding: "x".repeat(8 * 1024 * 1024) });
        }
        if (state.failImage && body.material_type === "image") return reply({ code: 0, data: { items: "broken" } });
        const isImage = body.material_type === "image", total = isImage ? 3 : 31;
        const all = Array.from({ length: total }, (_, i) => {
          const id = (isImage ? 800 : 1000) - i;
          return { material_id: id, material_type: body.material_type, material_name: `历史素材-${id}`,
            cdn_url: `https://media.bluemediacdn.com/original-${id}.${isImage ? "png" : "mov"}?signature=preserve`,
            post_cdn_url: "https://media.bluemediacdn.com/library-cover.png", tag_list: i === 0 ? ["liked"] : [],
            show_updated_time: "2026-08-12T04:00:00Z", task_create_parmas: null };
        });
        const remaining = all.filter(item => !body.after_material_id || item.material_id < body.after_material_id), items = remaining.slice(0, body.page_size);
        return reply({ code: 0, data: { project_id: fixture.context.project_id, items,
          page_info: { total_count: total, total_page: Math.ceil(total / body.page_size), count: items.length, page_index: 1 }, has_more_after: remaining.length > items.length } });
      }
      if (name === "blue_exec_api") state.creates++;
      throw Error("Unexpected synthetic MCP operation");
    };
    return host.initialize();
  }, { context, document });
  let page;
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(10_000); page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => window.xinying.officialMcp.connect());
  await page.getByRole("button", { name: "结果库", exact: true }).click();
  await page.getByRole("tab", { name: /项目素材库/ }).click();
  await page.getByText("项目素材库（全员）尚未同步或暂无这类素材", { exact: true }).waitFor();
  await app.evaluate(() => { globalThis.libraryFixture.ready = new Promise(resolve => { globalThis.libraryFixture.release = resolve; }); });
  const held = page.evaluate(() => window.xinying.officialMcp.capabilities());
  const sync = page.getByRole("button", { name: "同步项目素材库（全员）", exact: true });
  await sync.click();
  await page.getByRole("status").filter({ hasText: "最多等待 30 秒" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "正在同步…", exact: true }).isDisabled(), true);
  assert.equal(await app.evaluate(() => globalThis.libraryFixture.queries.length), 0);
  await app.evaluate(() => globalThis.libraryFixture.release()); await held;
  await page.locator(".result-card").nth(33).waitFor(); await sync.waitFor();
  assert.equal(await page.locator(".result-card").count(), 34);
  const rows = await page.evaluate(id => window.xinying.results.list(id), project.id);
  assert.equal(rows.length, 34); assert.ok(rows.every(item => item.createdAt === "2026-08-12T04:00:00.000Z"));
  assert.equal(rows.filter(item => item.platformMarked).length, 2);
  const state = await app.evaluate(() => ({ ...globalThis.libraryFixture, ready: undefined, release: undefined }));
  assert.deepEqual(state.queries.map(body => [body.material_type, body.after_material_id, body.page_size]), [
    ["video", undefined, 25], ["video", undefined, 12], ["video", 989, 12], ["video", 977, 12], ["image", undefined, 25],
  ]);
  const screenshot = path.join(repo, "test-results/pure-mcp-library-ui.png"); await page.screenshot({ path: screenshot });
  await app.evaluate(() => { globalThis.libraryFixture.failImage = true; });
  await sync.click(); await page.locator(".error-banner").filter({ hasText: "官方素材列表、分页或素材身份不完整" }).waitFor();
  assert.equal(await page.locator(".result-card").count(), 34);
  assert.equal(await sync.isEnabled(), true);
  assert.deepEqual(await page.evaluate(id => window.xinying.results.list(id), project.id), rows);
  assert.deepEqual(errors, []);
  const final = await app.evaluate(() => ({ ...globalThis.libraryFixture, ready: undefined, release: undefined }));
  assert.deepEqual([final.creates, final.uploads, final.web, final.unexpectedRequests], [0, 0, 0, 0]);
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  await app.close(); await closed; app = undefined;
  const reopened = new XinyingDatabase(paths.databasePath);
  try { assert.deepEqual(new XinyingService(reopened, paths).listResults(project.id), rows); }
  finally { reopened.close(); }
  const report = { ok: true, temporary, screenshot, actualRendererPreloadIpcServiceTransportParserAndSqlite: true, syntheticOAuthAndHttpOnly: true,
    historicalResults: rows.length, oversizedPageRecoveredAtSameCursor: true, queuedReadFeedback: true, partialReadFailureRetainsCompleteCache: true,
    exactOriginalUrlsAndRemoteFavoritesPersisted: true, sqliteReopened: true, realNetwork: shutdown.network, runtimeOrEngineProcesses: shutdown.subprocesses,
    uploads: final.uploads, paidCreates: final.creates, webpageLibraryReads: final.web, installedProfilesRead: false, appOwnOAuthVerified: false };
  fs.writeFileSync(path.join(repo, "test-results/pure-mcp-library-ui.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally { if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); await closed; } }
