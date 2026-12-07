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
import { createAttemptArchive } from "./lib/verifier-evidence.mjs";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";
import { copyPureMcpPreviewHost, pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";

// Isolated production renderer/preload/IPC/read service/registry/draft hook.
// Both website responses and OAuth/MCP are synthetic; no installed profile,
// real credentials, production main, web automation, uploads or paid CREATE.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.ok(process.argv.length === 2 || process.argv.length === 4 && process.argv[2] === "--package"); assert.equal(process.env.XINYING_SMOKE_EXECUTABLE, undefined);
const packaged = process.argv.length === 4 ? pureMcpPreviewLayout(process.argv[3], repo) : null;
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), packaged ? "xinying-preview-startup-" : "xinying-website-history-ui-"));
const archive = createAttemptArchive(repo, "website-history-ui", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
let copiedHost;
if (packaged) {
  assert.equal(process.platform, "win32"); copiedHost = copyPureMcpPreviewHost(packaged, temporary);
  fs.mkdirSync(copiedHost.fixtureApp, { recursive: true });
  fs.writeFileSync(path.join(copiedHost.fixtureApp, "package.json"), JSON.stringify({ name: "website-history-fixture", version: "1.0.0", main: "fixture.cjs" }), { flag: "wx" });
  fs.copyFileSync(path.join(repo, "scripts/fixtures/pure-mcp-packaged-business.cjs"), path.join(copiedHost.fixtureApp, "fixture.cjs"), fs.constants.COPYFILE_EXCL);
}
const paths = createAppPaths(temporary), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
const project = core.createProject({ name: "历史复用隔离验收", prompt: "原有本地草稿", modelName: "Seedance 2.5 全能参考", mode: "reference-to-video", duration: 5,
  platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team", platformUrl: "https://blueaivideo.com/agentlab?tab=generation&projectId=fixture-project&sessionId=fixture-session" });
db.close();
let app;
archive.attempt({ status: "running" });
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ ...(copiedHost ? { executablePath: copiedHost.executable } : {}), args: copiedHost
    ? [`--fixture-package=${packaged.archive}`, `--fixture-root=${temporary}`, `--fixture-source=${repo}`]
    : [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  await app.firstWindow();
  await app.evaluate(async ({ session, BrowserWindow }) => {
    const host = globalThis.officialFixtureHost;
    const { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialMcpTransport } = host.load("main/official-mcp/transport");
    const originalContext = { context_ref: "fixture-context", project_id: "fixture-project", avp_session_id: "fixture-session", mode: "capability" };
    globalThis.websiteHistoryFixture = { reads: [], mcp: [], uploads: 0, actualWebContentsBridge: false, failHistory: false, newSessions: 0, current: originalContext };
    const state = globalThis.websiteHistoryFixture;
    // Test the emitted page function in a real, hidden Electron WebContentsView.
    // This is a synthetic origin served inside a disposable profile, not login
    // reuse or a real website request. Only the fixed test document is served.
    const partition = session.fromPartition("persist:xinying-platform");
    await partition.protocol.handle("https", request => {
      if (request.url !== "https://blueaivideo.com/home") throw Error("Unexpected bridge test request");
      return new Response('<!doctype html><script>window.__={a:async function(key,params){if(key!=="user/getUserInfo")throw Error("Unexpected read");return {user_info:{user_uid:42,private:"never-return"}}}};</script>', { headers: { "Content-Type": "text/html" } });
    });
    const { PlatformViewManager } = host.load("main/platform-view");
    const view = new PlatformViewManager(BrowserWindow.getAllWindows()[0], { baseUrl: "https://blueaivideo.com/home", loginUrl: "https://blueaivideo.com/login", authenticatedUrlPatterns: [] });
    try {
      const result = await view.readWebsiteHistory({ kind: "account" });
      if (JSON.stringify(result) !== '{"uid":"42"}' || view.isVisible() || view.getAutomationState().phase !== "idle") throw Error("Invalid live WebContents bridge result");
      state.actualWebContentsBridge = true;
    } finally { view.destroy(); partition.protocol.unhandle("https"); }
    OfficialOAuth.prototype.connect = async function () { this.store.write({ clientId: "website-fixture-client", accessToken: "synthetic-only", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES }); };
    OfficialMcpTransport.prototype.callTool = async function (name, args = {}) {
      state.mcp.push({ name, apiCode: args.api_code });
      if (name === "get_current_context") return { active_context: args.context_ref === originalContext.context_ref ? originalContext : state.current, user: { uid: 42 } };
      if (name === "switch_context") {
        if (args.new_session !== true || args.context_ref !== originalContext.context_ref || args.mode !== "capability") throw Error("Unexpected fixture context mutation");
        state.newSessions++; state.current = { ...originalContext, context_ref: "fixture-context-new", avp_session_id: "fixture-new-session" };
        return { active_context: state.current };
      }
      if (name === "browse_contexts") return { items: [{ context_ref: "fixture-workspace", project_id: "fixture-project", project_name: "隔离项目", group_id: "fixture-group", group_name: "验收组织", team_id: "fixture-team", team_name: "验收团队", space_type: "TEAM" }], page: 1, page_size: 200, total: 1, has_more: false };
      if (name === "blue_query_api_docs" && args.api_code === "model_list") return { data: { api_code: "model_list", operation: "query", request_schema: { type: "object", properties: { select_tag_list: {} } } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [] } };
      if (name === "blue_query_api_docs" && args.api_code === "t2v_session_task_query") return { data: { api_code: "t2v_session_task_query", operation: "query", request_schema: { type: "object", required: ["project_id", "avp_session_id"], properties: { project_id: { type: "string" }, avp_session_id: { type: "string" } } } } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_query") throw Error("合成 MCP 历史拒绝");
      throw Error(`Unexpected MCP dispatch ${name}/${args.api_code}`);
    };
    const sessionRow = (id, title) => ({ avp_session_id: id, session_title: title, project_id: "fixture-project", updated_at: "2026-12-02T01:00:00Z" });
    globalThis.officialFixtureWebsiteRead = async query => {
      state.reads.push(query);
      if (query.kind === "account") return { uid: "42" };
      if (query.kind === "overview") return { projects: { groups: [], independent: [] }, runtime_groups: [], outside_sessions: { items: [sessionRow("website-old", "官网旧广告对话"), sessionRow("fixture-session", "官网当前原会话")], total: 2, has_more: false } };
      if (query.kind === "sessions") return { sessions: [sessionRow("website-old", "官网旧广告对话"), sessionRow("legacy-old", "更早的广告对话")], total: 2 };
      if (query.kind === "history" && state.failHistory) throw Error("合成官网历史不可读");
      if (query.kind === "history") return { project_id: "fixture-project", avp_session_id: query.sessionId, has_more_before: false, grouped_records: [{ event_id: 100, task_status: "SUCCESS",
        task_create_parmas: { prompt: "@图1 和 @图2，保留旧记录的构图关系。", model_name: "Seedance 2.5 全能参考", model_variant: "doubao-seedance-2-5-260628:reference2video", aspect: "9:16", duration: 5, resolution: "720p", generateAudio: true, output_format: "mp4", tools: [{ type: "web_search" }], background_color: null, promptInspiration_dict: {}, auto_portrait_audit: true, prompt_optimizer: false, is_draft: false, enhance_video_hd: false,
          image: [{ material_id: 501, material_name: "旧图第一张" }, { material_id: 502, material_name: "旧图第二张" }] },
        img2video_result: { base_task_id: 700, create_time: "2026-12-02T02:00:00Z", result: { videos: [] } } }] };
      throw Error(`Unexpected website read ${query.kind}`);
    };
    await host.initialize();
  });
  let page;
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(12_000); const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => window.xinying.officialMcp.connect());
  await page.getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.getByRole("textbox", { name: "导演提示词", exact: true }).fill("顶栏切换前尚未保存的草稿");
  const callsBeforePicker = await app.evaluate(() => globalThis.websiteHistoryFixture.mcp.length);
  await page.locator(".platform-context-button").click();
  const picker = page.getByRole("dialog", { name: "选择生成项目与对话", exact: true });
  await picker.locator(".project-conversation-item").filter({ hasText: "官网旧广告对话" }).waitFor();
  assert.equal(await app.evaluate(() => globalThis.websiteHistoryFixture.mcp.length), callsBeforePicker);
  await picker.locator(".project-conversation-item").filter({ hasText: "官网旧广告对话" }).click();
  const browser = page.locator(".website-history-browser"); await browser.getByText("3 个对话", { exact: true }).waitFor();
  await browser.locator(".conversation-history-entry").waitFor();
  assert.equal((await page.evaluate(() => window.xinying.officialMcp.status())).sessionId, "fixture-session");
  assert.equal(await browser.getByRole("button", { name: "在此会话继续创作", exact: true }).count(), 0);
  assert.equal(await browser.getByRole("button", { name: "重新编辑", exact: true }).isEnabled(), true);
  assert.match(await browser.locator(".website-history-continuation").innerText(), /历史来源：官网旧广告对话.*website-old[\s\S]*MCP 对话 fixture-session/);
  const pickerShot = path.join(archive.directory, "project-target-picker.png"); await page.screenshot({ path: pickerShot });
  const modalShot = path.join(archive.directory, "website-history-browser.png"); await page.screenshot({ path: modalShot });
  await browser.getByRole("button", { name: "重新编辑", exact: true }).click();
  await browser.waitFor({ state: "detached" });
  await picker.waitFor({ state: "detached" });
  const editor = page.locator(".history-material-editor"); await editor.locator(".history-edit-material").nth(1).waitFor();
  assert.equal(await page.getByRole("textbox", { name: "导演提示词", exact: true }).inputValue(), "@图1 和 @图2，保留旧记录的构图关系。");
  await editor.getByRole("button", { name: "后移 @图1", exact: true }).click();
  assert.deepEqual(await editor.locator("figcaption > span").allTextContents(), ["旧图第二张", "旧图第一张"]);
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  const preview = await page.evaluate(id => window.xinying.jobs.preview(id), project.id);
  assert.equal(preview.project.platformUrl, project.platformUrl); assert.equal(preview.project.historySource.sessionId, "website-old");
  assert.equal(preview.project.historySource.reuseTarget.sessionId, "fixture-session");
  assert.deepEqual(preview.project.historySource.materialOrder, ["history:image:1", "history:image:0"]);
  assert.equal(preview.project.aspectRatio, "9:16"); assert.equal(preview.project.autoPortraitAudit, true);
  assert.equal(preview.project.networkEnabled, true); assert.equal(preview.project.imageBackground, "default");
  // Re-selecting the same exact target must not discard the remote materials
  // being edited, either through the studio sidebar or the topbar picker.
  await page.locator('.project-conversations [role="group"][aria-label="MCP 生成目标"] .project-conversation-item').filter({ hasText: "官网当前原会话" }).click();
  await page.getByText("已切换，后续生成追加到这条对话", { exact: true }).waitFor();
  assert.deepEqual((await page.evaluate(id => window.xinying.jobs.preview(id), project.id)).project.historySource.materialOrder, ["history:image:1", "history:image:0"]);
  await page.locator(".platform-context-button").click();
  await picker.getByRole("group", { name: "MCP 生成目标", exact: true }).locator(".project-conversation-item").filter({ hasText: "官网当前原会话" }).click();
  await picker.waitFor({ state: "detached" });
  assert.deepEqual((await page.evaluate(id => window.xinying.jobs.preview(id), project.id)).project.historySource.materialOrder, ["history:image:1", "history:image:0"]);
  // Explicit user choice of a NEW MCP destination must keep the edited prompt,
  // provenance, original cloud IDs and the user's reordered material selection.
  const editedPrompt = "@图1 和 @图2，用户复用后修改的导演提示词。";
  await page.getByRole("textbox", { name: "导演提示词", exact: true }).fill(editedPrompt);
  await page.locator(".project-conversations").getByRole("button", { name: "新建会话", exact: true }).click();
  await waitForSnapshot(() => page.evaluate(id => window.xinying.jobs.preview(id), project.id),
    value => value.project.historySource?.reuseTarget?.sessionId === "fixture-new-session", { label: "new MCP destination saved" });
  await editor.getByText("MCP 对话 fixture-new-session", { exact: false }).waitFor();
  assert.equal(await page.getByRole("textbox", { name: "导演提示词", exact: true }).inputValue(), editedPrompt);
  const moved = (await page.evaluate(id => window.xinying.jobs.preview(id), project.id)).project;
  assert.equal(moved.historySource.sessionId, "website-old");
  assert.deepEqual(moved.historySource.materialOrder, ["history:image:1", "history:image:0"]);
  assert.deepEqual(moved.historySource.materials.map(item => item.officialMaterialId), [501, 502]);
  // A remembered, independently verified MCP target is separately selectable.
  await page.locator('.project-conversations [role="group"][aria-label="MCP 生成目标"] .project-conversation-item').filter({ hasText: "官网当前原会话" }).click();
  await waitForSnapshot(() => page.evaluate(id => window.xinying.jobs.preview(id), project.id),
    value => value.project.historySource?.reuseTarget?.sessionId === "fixture-session", { label: "selected MCP destination saved" });
  await editor.getByText("MCP 对话 fixture-session。", { exact: false }).waitFor();
  await page.locator('.project-conversations[aria-busy="false"]').waitFor();
  assert.equal(await page.getByRole("textbox", { name: "导演提示词", exact: true }).inputValue(), editedPrompt);
  assert.deepEqual((await page.evaluate(id => window.xinying.jobs.preview(id), project.id)).project.historySource.materialOrder, ["history:image:1", "history:image:0"]);
  const editorShot = path.join(archive.directory, "website-history-reused.png"); await page.screenshot({ path: editorShot });
  await page.reload(); await page.getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.locator(".history-material-editor .history-edit-material").nth(1).waitFor();
  assert.deepEqual(await page.locator(".history-material-editor figcaption > span").allTextContents(), ["旧图第二张", "旧图第一张"]);
  // Synthetic accepted receipt in this disposable database only. Exercise the
  // actual local service/preload/IPC while BOTH remote channels fail; never
  // create a real generation, alter a personal profile, or stub the local reader.
  const syntheticJobId = await app.evaluate(({ }, { temporary, projectId, actor }) => {
    const host = globalThis.officialFixtureHost;
    const { XinyingDatabase } = host.load("core/database"), { createAppPaths } = host.load("core/paths"), { XinyingService } = host.load("core/service");
    const db = new XinyingDatabase(createAppPaths(temporary).databasePath), core = new XinyingService(db, createAppPaths(temporary));
    try {
      const previous = core.getProject(projectId);
      core.updateProject(projectId, { ...previous, mode: "text-to-video", prompt: "远端失败仍可复用的本地已接受记录", historySource: null });
      const job = core.submitGeneration(projectId);
      core.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialReceipt: { taskId: 999, projectId: "fixture-project", contextSessionId: "fixture-session", conversationScope: "pro-local" },
        officialAttempt: { actor, state: "accepted", projectId: "fixture-project", sessionId: "fixture-session", body: { prompt: job.promptSnapshot } } }, { status: "completed" });
      core.updateProject(projectId, previous);
      globalThis.websiteHistoryFixture.failHistory = true;
      return job.id;
    } finally { db.close(); }
  }, { temporary, projectId: project.id, actor: createHash("sha256").update("website-fixture-client").digest("hex") });
  const historySection = page.locator(".conversation-history");
  if (await historySection.locator("button[aria-expanded]").getAttribute("aria-expanded") === "false") await historySection.locator("button[aria-expanded]").click();
  else await historySection.getByRole("button", { name: "刷新记录", exact: true }).click();
  const localCard = historySection.locator(".conversation-history-entry").filter({ hasText: "远端失败仍可复用的本地已接受记录" });
  await localCard.waitFor();
  await historySection.getByRole("alert").filter({ hasText: "MCP 历史：合成 MCP 历史拒绝" }).waitFor();
  assert.match(await historySection.getByRole("alert").innerText(), /官网历史：合成官网历史不可读/);
  assert.equal(await historySection.getByText("这个对话还没有生成记录。可以在下方开始创作。", { exact: true }).count(), 0);
  const resilientShot = path.join(archive.directory, "history-local-with-remote-failures.png"); await page.screenshot({ path: resilientShot });
  await localCard.getByRole("button", { name: "重新编辑", exact: true }).click();
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  const localReused = (await page.evaluate(id => window.xinying.jobs.preview(id), project.id)).project;
  assert.equal(localReused.prompt, "远端失败仍可复用的本地已接受记录");
  assert.equal(localReused.historySource.localJobId, syntheticJobId);
  assert.equal(localReused.platformUrl, project.platformUrl);
  // Reproduce the reported case: another catalog project, no local draft and
  // legacy switches absent. Only the explicit re-edit confirmation may write
  // a local draft; browsing must not switch/create any official context.
  await app.evaluate(({ }, temporary) => {
    const host = globalThis.officialFixtureHost;
    const { XinyingDatabase } = host.load("core/database"), { createAppPaths } = host.load("core/paths"), { XinyingService } = host.load("core/service");
    const db = new XinyingDatabase(createAppPaths(temporary).databasePath), core = new XinyingService(db, createAppPaths(temporary));
    try {
      const catalog = core.getPlatformCatalog();
      core.syncPlatformCatalog({ ...catalog, projects: [...catalog.projects, { ...catalog.projects[0], id: "other-catalog", remoteId: "other-project", name: "其他项目历史验收", homeUrl: "https://blueaivideo.com/home?projectId=other-project", isCurrent: false }] });
    } finally { db.close(); }
    globalThis.websiteHistoryFixture.failHistory = false;
    const originalRead = globalThis.officialFixtureWebsiteRead;
    globalThis.officialFixtureWebsiteRead = async query => {
      if (query.projectId !== "other-project") return originalRead(query);
      globalThis.websiteHistoryFixture.reads.push(query);
      const row = { avp_session_id: "other-website-old", session_title: "其他项目的旧会话", project_id: "other-project" };
      if (query.kind === "overview") return { projects: { groups: [], independent: [] }, outside_sessions: { items: [row], total: 1, has_more: false } };
      if (query.kind === "sessions") return { sessions: [row], total: 1 };
      if (query.kind === "history") {
        const data = await originalRead({ ...query, projectId: "fixture-project" });
        data.project_id = "other-project"; data.grouped_records[0].event_id = 101;
        for (const field of ["auto_portrait_audit", "is_draft", "enhance_video_hd"]) delete data.grouped_records[0].task_create_parmas[field];
        return data;
      }
      throw Error(`Unexpected other-project query ${query.kind}`);
    };
  }, temporary);
  await page.reload();
  const beforeOtherProject = await page.evaluate(async () => ({ projects: await window.xinying.projects.list(), target: await window.xinying.officialMcp.status() }));
  await page.locator(".platform-context-button").click();
  await picker.locator(".project-target-projects .project-conversation-item").filter({ hasText: "其他项目历史验收" }).click();
  await picker.locator(".project-conversation-item").filter({ hasText: "其他项目的旧会话" }).click();
  await browser.locator(".conversation-history-entry").waitFor();
  assert.equal(await browser.getByRole("button", { name: "重新编辑", exact: true }).isEnabled(), true);
  assert.deepEqual(await page.evaluate(() => window.xinying.projects.list()), beforeOtherProject.projects);
  await browser.getByRole("button", { name: "重新编辑", exact: true }).click();
  await browser.getByRole("alert", { name: "确认历史草稿设置" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.xinying.projects.list()), beforeOtherProject.projects);
  await browser.getByRole("button", { name: "确认并重新编辑", exact: true }).click();
  await picker.waitFor({ state: "detached" });
  await page.locator(".history-material-editor").getByText("待选择，请在左侧选择或新建", { exact: false }).waitFor();
  const staged = (await page.evaluate(() => window.xinying.projects.list())).find(p => p.platformProjectId === "other-catalog");
  assert.ok(staged); assert.equal(staged.historySource.needsTargetSelection, true);
  assert.equal(staged.historySource.sessionId, "other-website-old");
  assert.equal(new URL(staged.platformUrl).searchParams.has("sessionId"), false);
  assert.equal(staged.autoPortraitAudit, true); assert.equal(staged.smartBalance, false);
  await page.locator(".history-material-editor").getByRole("button", { name: "后移 @图1", exact: true }).click();
  await page.getByRole("textbox", { name: "导演提示词", exact: true }).fill("@图1 和 @图2，其他项目回填后继续编辑。");
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  const stagedPreview = await page.evaluate(id => window.xinying.jobs.preview(id), staged.id);
  assert.equal(stagedPreview.ready, false); assert.ok(stagedPreview.warnings.some(w => w.includes("请先在左侧选择或新建")));
  assert.deepEqual(stagedPreview.project.historySource.materialOrder, ["history:image:1", "history:image:0"]);
  const afterOtherProject = await page.evaluate(() => window.xinying.officialMcp.status());
  assert.equal(afterOtherProject.remoteProjectId, beforeOtherProject.target.remoteProjectId); assert.equal(afterOtherProject.sessionId, beforeOtherProject.target.sessionId);
  const stagedShot = path.join(archive.directory, "other-project-staged-history.png"); await page.screenshot({ path: stagedShot });
  await page.reload(); await page.getByRole("button", { name: "生成工作台", exact: true }).click();
  await page.locator(".history-material-editor .history-edit-material").nth(1).waitFor();
  assert.equal(await page.getByRole("textbox", { name: "导演提示词", exact: true }).inputValue(), stagedPreview.project.prompt);
  assert.deepEqual(await page.locator(".history-material-editor figcaption > span").allTextContents(), ["旧图第二张", "旧图第一张"]);
  const state = await app.evaluate(() => globalThis.websiteHistoryFixture);
  assert.equal(state.reads.filter(q => q.kind === "history" && q.eventId === "100").length, 1);
  assert.equal(state.mcp.filter(q => q.name === "switch_context").length, 1);
  // The workbench's explicit + action calls platformProjects.open; unlike the
  // settings dialog, it does not use the separate native confirmation handler.
  assert.equal(state.newSessions, 1);
  assert.equal(state.mcp.some(q => /initialize|runtime|upload/.test(q.name) || q.apiCode?.endsWith("create")), false);
  assert.equal(state.actualWebContentsBridge, true);
  assert.deepEqual(errors, []);
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  assert.equal(shutdown.jobs.length, 1); assert.equal(shutdown.jobs[0].id, syntheticJobId); assert.equal(shutdown.jobs[0].status, "completed");
  assert.equal(shutdown.network, 0); assert.equal(shutdown.subprocesses, 0);
  await app.close(); app = undefined;
  const report = { ok: true, productionRendererPreloadIpcDraftAndRegistry: true, websiteAndMcpResponsesSynthetic: true, liveWebsiteVerified: false,
    packageDirectory: packaged?.directory ?? null, actualPackagedBusinessModules: Boolean(packaged), productionMainStarted: false,
    actualHiddenWebContentsBridgeWithSyntheticOrigin: true,
    originalMcpSessionRestoredByExplicitSelection: true, exactEventFreshlyRead: true, cloudOrderSavedAndReloaded: true, originalParametersPreserved: true,
    separateHistoryAndMcpTarget: true, crossSessionReuseWithoutOldSessionBinding: true,
    witnessedNullOptionalBackgroundReeditEnabled: true, explicitNetworkAndAuditSettingsPreserved: true,
    explicitNewMcpSessionPreservesEditsAndOrder: true, savedMcpTargetSelectableWithExactVerification: true,
    topbarReeditSavedDraft: true,
    sameSelectedSessionKeepsReeditMaterials: true,
    actualLocalHistoryServiceUsed: true, localReceiptVisibleAndReeditableWithBothRemoteChannelsFailed: true, syntheticLocalReceiptCount: 1,
    crossProjectWithoutLocalDraftReeditEnabled: true, legacyMissingSwitchesExplicitlyReviewed: true,
    stagedCopyBlocksSubmitUntilExplicitTargetSelection: true, stagedEditsAndOrderSurviveReload: true,
    paidGenerations: 0, uploads: 0, realNetwork: 0, screenshots: [pickerShot, modalShot, editorShot, resilientShot, stagedShot] };
  archive.report(report); archive.attempt({ status: "passed" }); console.log(JSON.stringify(report));
} catch (error) { archive.attempt({ status: "failed", error: String(error.stack ?? error) }); throw error; }
finally { if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); } }
