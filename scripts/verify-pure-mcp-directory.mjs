import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";

// Actual renderer/preload/IPC/service/SQLite. External OAuth/MCP only are
// synthetic; the existing fixture host rejects network and subprocesses.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.env.XINYING_SMOKE_EXECUTABLE) throw Error("Never launch an installed app from this verifier");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-pure-directory-ui-"));
const paths = createAppPaths(temporary), database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths);
const context = { context_ref: "fixture-workspace.fixture-original", project_id: "fixture-project", avp_session_id: "fixture-original", project_name: "隔离项目", mode: "capability" };
const project = core.createProject({ name: "纯 MCP 会话验收", prompt: "保留此提示词和素材顺序。", modelName: "Seedance 2.5 全能参考", networkEnabled: false,
  platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team", platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=fixture-original" });
database.close();
let app, terminal;
const errors = [];
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  const processHandle = app.process(); terminal = new Promise(resolve => processHandle.once("close", (code, signal) => resolve({ code, signal })));
  await app.firstWindow();
  await app.evaluate((_, fixture) => {
    const host = globalThis.officialFixtureHost;
    const { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialMcpTransport } = host.load("main/official-mcp/transport");
    const { OfficialRuntime } = host.load("main/official-mcp/runtime");
    const { PlaywrightXinyingAdapter } = host.load("main/playwright-adapter");
    const state = globalThis.directoryFixture = { reads: 0, newSessions: 0, webCalls: 0, uploads: 0, paidCreates: 0, context: fixture.context };
    OfficialOAuth.prototype.connect = async function () { this.store.write({ clientId: "directory-fixture-client", accessToken: "fake-isolated-token", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES }); };
    OfficialRuntime.prototype.available = async () => false;
    OfficialRuntime.prototype.upload = async () => { state.uploads++; throw Error("No upload in directory UI acceptance"); };
    OfficialMcpTransport.prototype.callTool = async (name, args = {}) => {
      if (name === "get_current_context") return { active_context: args.context_ref === fixture.context.context_ref ? fixture.context : state.context };
      if (name === "browse_contexts") {
        state.reads++;
        return { items: [{ context_ref: "fixture-workspace", project_id: "fixture-project", project_name: "隔离项目", group_id: "fixture-group", group_name: "验收组织", team_id: "fixture-team", team_name: "验收团队", space_type: "TEAM" }], total: 1, page: args.page, page_size: args.page_size, has_more: false };
      }
      if (name === "switch_context") {
        if (args.new_session !== true) throw Error("Fixture only permits the explicit new-session action"); state.newSessions++;
        state.context = { ...fixture.context, context_ref: "fixture-workspace.fixture-new", avp_session_id: "fixture-new" };
        return { active_context: state.context };
      }
      if (name === "blue_query_api_docs" && args.api_code === "t2v_session_task_query") return { data: {
        api_code: args.api_code, operation: "query", request_schema: { type: "object", properties: { project_id: { type: "string" }, avp_session_id: { type: "string" } }, required: ["project_id", "avp_session_id"] },
        response_schema: { type: "object", properties: { code: { type: "integer" }, data: { type: "object" } }, required: ["code", "data"] },
      } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_query") return { code: 0, data: { project_id: fixture.context.project_id, avp_session_id: args.body.avp_session_id, grouped_records: [], has_more_before: false } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") state.paidCreates++;
      throw Error(`Unexpected official operation ${name}/${args.api_code}`);
    };
    for (const name of ["syncPlatformCatalog", "listPlatformConversations", "openPlatformProject", "createPlatformProject", "conversationHistory", "generationCapabilities", "syncPlatformPortraits", "deletePlatformPortraits"]) {
      PlaywrightXinyingAdapter.prototype[name] = async () => { state.webCalls++; throw Error(`Web automation forbidden: ${name}`); };
    }
    return host.initialize();
  }, { context });
  let page;
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(10000); page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => window.xinying.officialMcp.connect());
  const session = await page.evaluate(() => window.xinying.session.status());
  assert.equal(session.source, "official-mcp"); assert.equal(session.status, "logged-in"); assert.ok(session.reason.includes("不是实时联网检测"));
  await page.locator(".platform-context-button").click();
  await page.getByRole("button", { name: "同步心影", exact: true }).click();
  await page.getByText("空间与项目目录已同步", { exact: true }).waitFor();
  const catalog = await page.evaluate(() => window.xinying.platformProjects.catalog());
  assert.equal(catalog.officialDirectory.complete, true); assert.equal(catalog.projects[0].id, "fixture-catalog");
  await page.getByRole("button", { name: "管理已绑定对话", exact: true }).click();
  await page.locator("dialog .project-conversation-item").waitFor();
  await page.getByRole("button", { name: "新建会话", exact: true }).click();
  await page.locator('.project-conversation-item.selected[title$="fixture-new"]').waitFor();
  let current = await page.evaluate(id => window.xinying.projects.list().then(rows => rows.find(row => row.id === id)), project.id);
  assert.equal(new URL(current.platformUrl).searchParams.get("sessionId"), "fixture-new"); assert.equal(current.prompt, project.prompt);
  await page.reload(); await page.getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.locator('.project-conversation-item.selected[title$="fixture-new"]').waitFor();
  await page.locator('.project-conversation-item[title$="fixture-original"]').click();
  await page.locator('.project-conversation-item.selected[title$="fixture-original"]').waitFor();
  current = await page.evaluate(id => window.xinying.projects.list().then(rows => rows.find(row => row.id === id)), project.id);
  assert.equal(current.platformUrl, project.platformUrl); assert.equal(current.prompt, project.prompt);
  const screenshot = path.join(repo, "test-results", "pure-mcp-directory-ui.png"); await page.screenshot({ path: screenshot });
  const state = await app.evaluate(() => globalThis.directoryFixture);
  assert.equal(state.reads, 1); assert.equal(state.newSessions, 1); assert.equal(state.webCalls, 0); assert.equal(state.uploads, 0); assert.equal(state.paidCreates, 0);
  assert.deepEqual(errors, []);
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  assert.deepEqual(shutdown.jobs, []); await app.close(); await terminal; app = undefined;
  const reopened = new XinyingDatabase(paths.databasePath);
  try {
    assert.equal(reopened.db.prepare("SELECT COUNT(*) AS count FROM settings WHERE key LIKE 'official_conversation_v1:%'").get().count, 2);
    assert.equal(new XinyingService(reopened, paths).getProject(project.id).prompt, project.prompt);
  } finally { reopened.close(); }
  const report = { ok: true, sourceOnly: true, actualRendererPreloadIpcServiceAndSqlite: true, oauthAndMcpAreSynthetic: true,
    officialDirectoryReads: state.reads, newSessions: state.newSessions, originalConversationReselected: true, promptPreserved: true, contextsSurviveSqliteReopen: 2, primaryConnectionUsesOfficialLocalAuthorization: true,
    webCalls: state.webCalls, uploads: state.uploads, paidCreates: state.paidCreates, realNetwork: shutdown.network, subprocesses: shutdown.subprocesses,
    temporary, screenshot };
  fs.writeFileSync(path.join(repo, "test-results", "pure-mcp-directory-ui.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); await terminal; }
}
