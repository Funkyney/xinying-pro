import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";

// Actual renderer/preload/IPC/official service/SQLite; synthetic OAuth and
// transport only. Never starts production main or the installed application.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.XINYING_SMOKE_EXECUTABLE) throw Error("Never launch installed app");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-pure-portraits-ui-"));
const paths = createAppPaths(temporary), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
const context = { context_ref: "fixture-portraits", project_id: "fixture-project", avp_session_id: "fixture-session", project_name: "隔离项目", mode: "capability" };
const project = core.createProject({ name: "纯 MCP 人像分页", platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team",
  platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=fixture-session", networkEnabled: false });
db.close();
let app, terminal;
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  terminal = new Promise(resolve => app.process().once("close", (code, signal) => resolve({ code, signal })));
  await app.firstWindow();
  await app.evaluate((_, { context }) => {
    const host = globalThis.officialFixtureHost, { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialMcpTransport } = host.load("main/official-mcp/transport"), { PlaywrightXinyingAdapter } = host.load("main/playwright-adapter");
    const state = globalThis.portraitFixture = { reads: [], webCalls: 0, paidCreates: 0 };
    OfficialOAuth.prototype.connect = async function () { this.store.write({ clientId: "portrait-fixture", accessToken: "fake-isolated-token", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES }); };
    const document = { api_code: "portrait_list", operation: "query", request_schema: { type: "object", required: ["project_id"], additionalProperties: false,
      properties: { project_id: { type: "string" }, owner_type: { type: "array", items: { enum: ["public", "team", "user"] } }, source: { type: "array" },
        keyword: { type: "string" }, after_portrait_id: { type: "string" } } },
      response_schema: { type: "object", properties: { code: { type: "integer" }, data: { type: "object", properties: { portraits: { type: "array" } } } } } };
    const names = { owned: "团队已授权角色", "public-one": "公共第一页", "public-two": "公共第二页", searched: "远端独有角色" };
    globalThis.officialFixtureMedia = new Set(Object.keys(names).map(id => `https://media.bluemediacdn.com/${id}.png`));
    const row = (id, owner) => ({ portrait_id: `portrait-${id}`, display_name: names[id], thumbnail_url: `https://media.bluemediacdn.com/${id}.png`,
      source_asset_id: `asset-${id}`, owner_type: owner, asset_type: "Image", material_type: "image", application_scope: "seedance", liveness_status: "active", source: "virtual" });
    OfficialMcpTransport.prototype.callTool = async (name, args = {}) => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs" && args.api_code === "portrait_list") return { data: document };
      if (name === "blue_exec_api" && args.api_code === "portrait_list") {
        state.reads.push(args.body);
        const publicOnly = args.body.owner_type?.[0] === "public", searched = Boolean(args.body.keyword);
        const rows = publicOnly ? [row(searched ? "searched" : args.body.after_portrait_id ? "public-two" : "public-one", "public")] : [row("owned", "team")];
        const total = publicOnly && !searched ? 12084 : 1;
        return { code: 0, data: { portraits: rows, page_info: { page_index: 1, page_size: 20, total_count: total, total_page: Math.ceil(total / 20), count: rows.length },
          has_more_before: Boolean(args.body.after_portrait_id), has_more_after: publicOnly && !searched } };
      }
      if (name === "blue_exec_api" && args.api_code.endsWith("create")) state.paidCreates++;
      throw Error(`Unexpected operation ${name}/${args.api_code}`);
    };
    for (const method of ["syncPlatformPortraits", "deletePlatformPortraits"]) PlaywrightXinyingAdapter.prototype[method] = async () => { state.webCalls++; throw Error("No website automation"); };
    return host.initialize();
  }, { context });
  let page;
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(10000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => window.xinying.officialMcp.connect());
  await page.getByRole("button", { name: "虚拟人像", exact: true }).click();
  await page.getByRole("button", { name: "同步当前空间", exact: true }).click();
  await page.getByText("团队已授权角色", { exact: true }).waitFor();
  await waitForSnapshot(() => page.locator(".platform-library .portrait-media img").evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0)), ready => ready,
    { label: "in-memory synthetic thumbnail decoding" });
  let state = await app.evaluate(() => globalThis.portraitFixture);
  assert.deepEqual(state.reads.map(body => body.owner_type), [["team", "user"]]);
  await page.getByRole("button", { name: "显示官方公共库", exact: true }).click();
  await page.getByText("公共第一页", { exact: true }).waitFor();
  await page.getByRole("button", { name: "加载更多公共角色", exact: true }).click();
  await page.getByText("公共第二页", { exact: true }).waitFor();
  await page.getByPlaceholder("搜索全部角色…").fill("远端独有");
  await page.getByText("远端独有角色", { exact: true }).waitFor();
  assert.equal(await page.getByText("公共第一页", { exact: true }).count(), 0);
  await page.getByRole("button", { name: "隐藏官方公共库", exact: true }).click();
  await waitForSnapshot(() => page.locator(".portrait-card").count(), count => count === 0, { label: "hidden public search results" });
  await page.getByPlaceholder("搜索全部角色…").fill("");
  await page.getByText("团队已授权角色", { exact: true }).waitFor();
  const saved = await page.evaluate(id => window.xinying.portraits.platformList(id), project.id);
  assert.equal(saved.length, 4); // Owned and all three fetched public rows remain cached.
  state = await app.evaluate(() => globalThis.portraitFixture);
  assert.equal(state.reads.length, 4); assert.equal(state.reads[2].after_portrait_id, "portrait-public-one");
  assert.deepEqual(errors, []); assert.equal(state.webCalls, 0); assert.equal(state.paidCreates, 0);
  const screenshot = path.join(repo, "test-results/pure-mcp-portraits-ui.png"); await page.screenshot({ path: screenshot });
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  await app.close(); await terminal; app = undefined;
  const report = { ok: true, actualRendererPreloadIpcServiceAndSqlite: true, oauthAndMcpAreSynthetic: true, officialReads: state.reads,
    noDefaultPublicFetch: true, publicCursorAndRemoteSearch: true, hidePreservesCache: true,
    webCalls: 0, paidCreates: 0, realNetworkAttempts: shutdown.network, syntheticMediaResponses: shutdown.syntheticMedia, subprocesses: shutdown.subprocesses, screenshot, temporary };
  fs.writeFileSync(path.join(repo, "test-results/pure-mcp-portraits-ui.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); await terminal; }
}
