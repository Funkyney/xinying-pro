import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";

// Actual compiled renderer/preload/IPC/service/SQLite; only external responses
// are synthetic. No installed profile, generation, uploads or real network.
if (process.env.XINYING_SMOKE_EXECUTABLE) throw Error("Installed apps are forbidden");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-project-reedit-"));
const context = { context_ref: "project-reedit-fixture", project_id: "fixture-project", avp_session_id: "fixture-session", mode: "capability" };
const urls = [42, 501, 502].map(id => `https://media.bluemediacdn.com/original-${id}.png?signature=preserve`);
const paths = createAppPaths(temporary), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
const original = core.createProject({ name: "全员结果隔离验收", prompt: "工作台原草稿不可覆盖", duration: 12,
  platformWorkspaceId: "fixture-team", platformProjectId: "fixture-catalog",
  platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session" });
core.syncPlatformResults(original.id, [{ id: "project-image", projectId: original.id, platformProjectId: "fixture-catalog", platformTaskId: "material:fixture-project:42",
  jobId: null, source: "project", mediaKind: "image", officialMaterial: { materialId: 42, remoteProjectId: "fixture-project" },
  name: "同事生成的图片", prompt: "", outputUrl: urls[0], previewUrl: urls[0], outputPath: null,
  marked: false, available: true, createdAt: "2026-12-07T00:00:00Z", lastSeenAt: "now" }], "project", { authoritative: false, exactOriginalUrls: true });
db.close();
let app;
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  await app.firstWindow();
  await app.evaluate(async ({ dialog }, { context, urls }) => {
    const host = globalThis.officialFixtureHost;
    const { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialRuntime } = host.load("main/official-mcp/runtime"), { OfficialMcpTransport } = host.load("main/official-mcp/transport");
    const state = globalThis.projectReeditFixture = { calls: [], confirmations: 0 };
    globalThis.officialFixtureMedia = new Set(urls);
    OfficialOAuth.prototype.connect = async function () { this.store.write({ clientId: "isolated-project-reedit", accessToken: "fixture-only", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES }); };
    OfficialRuntime.prototype.available = async () => true;
    OfficialRuntime.prototype.upload = async () => { throw Error("Re-edit must not upload"); };
    dialog.showMessageBox = async () => { state.confirmations++; throw Error("Re-edit must not submit"); };
    OfficialMcpTransport.prototype.callTool = async (name, args = {}) => {
      state.calls.push({ name, api: args.api_code, body: args.body });
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs") {
        const request_schema = { type: "object", properties: args.api_code === "material_list"
          ? Object.fromEntries(["project_id", "material_id", "around_material_id", "after_material_id", "material_type", "page_index", "page_size", "sortBy", "sortOrder"].map(key => [key, {}]))
          : args.api_code === "material_detail" ? { material_id: { type: "integer" } } : { select_tag_list: {} } };
        return { data: { api_code: args.api_code, operation: "query", request_schema,
          response_schema: { type: "object", properties: { data: { type: "object", properties: { material_id: { type: "integer" }, material_type: { type: "string" } } } } } } };
      }
      if (name === "blue_exec_api" && args.api_code === "material_list") {
        if (args.body.project_id !== context.project_id || args.body.around_material_id !== 42) throw Error("Wrong scoped material window");
        return { code: 0, data: { project_id: context.project_id,
          items: Array.from({ length: 10 }, (_, index) => ({ material_id: 45 - index, material_type: "ai_image", is_ai_generated: true })) } };
      }
      if (name === "blue_exec_api" && args.api_code === "material_detail") return { code: 0, data: {
        material_id: 42, material_type: "ai_image", material_name: "同事图片", cdn_url: urls[0], is_ai_generated: true,
        task_create_parmas: { model_name: "Seedream 5.0 Pro", model_variant: "seedream5:txt2img", prompt: "@图片1 的人物，@图片2 的场景。",
          aspect: "1:1", resolution: "2K", tools: [], auto_portrait_audit: true, prompt_optimizer: false, is_draft: false, enhance_video_hd: false,
          image: [{ material_id: 501, material_name: "原人物参考", cdn_url: urls[1] }, { material_id: 502, material_name: "原场景参考", cdn_url: urls[2] }] } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [] } };
      throw Error(`Forbidden platform operation ${name}/${args.api_code}`);
    };
    await host.initialize();
  }, { context, urls });
  let page;
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(10_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => window.xinying.officialMcp.connect());
  await page.getByRole("button", { name: "结果库", exact: true }).click();
  await page.getByRole("tab", { name: /项目素材库（全员）/ }).click();
  await page.locator(".result-card").first().click();
  await page.getByLabel("官方结果重新编辑").getByRole("button", { name: "重新编辑", exact: true }).click();
  await page.getByRole("heading", { name: "生成工作台", exact: true }).waitFor();
  await page.getByText("原人物参考", { exact: true }).first().waitFor();
  await page.getByText("原场景参考", { exact: true }).first().waitFor();
  const projects = await page.evaluate(() => window.xinying.projects.list());
  assert.equal(projects.length, 2);
  const copied = projects.find(project => project.id !== original.id);
  assert.equal(projects.find(project => project.id === original.id).prompt, original.prompt);
  assert.equal(copied.prompt, "@图片1 的人物，@图片2 的场景。");
  assert.equal(copied.modelName, "Seedream 5.0 Pro"); assert.equal(copied.aspectRatio, "1:1");
  assert.deepEqual(copied.historySource.materials.map(item => item.officialMaterialId), [501, 502]);
  assert.equal(copied.historySource.needsTargetSelection, true); assert.equal(new URL(copied.platformUrl).searchParams.has("sessionId"), false);
  await page.getByRole("button", { name: "后移 @图1", exact: true }).click();
  await page.getByLabel("导演提示词", { exact: true }).fill("修改后：@图片1 的场景，@图片2 的人物。");
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  await page.waitForFunction(id => window.xinying.projects.list().then(items => {
    const draft = items.find(item => item.id === id);
    return draft?.prompt.startsWith("修改后：") && JSON.stringify(draft.historySource.materialOrder) === JSON.stringify(["history:image:1", "history:image:0"]);
  }), copied.id);
  const edited = (await page.evaluate(() => window.xinying.projects.list())).find(item => item.id === copied.id);
  assert.deepEqual(edited.historySource.materialOrder, ["history:image:1", "history:image:0"]);
  assert.deepEqual(await page.evaluate(() => window.xinying.jobs.list()), []);
  const calls = await app.evaluate(() => globalThis.projectReeditFixture);
  assert.equal(calls.confirmations, 0);
  assert.ok(calls.calls.every(item => !["switch_context", "create_runtime_lease"].includes(item.name) && !/create|upload/.test(item.api ?? "")));
  assert.deepEqual(errors, []);
  const screenshot = path.join(repo, "test-results/project-result-reedit-ui.png"); await page.screenshot({ path: screenshot, animations: "disabled" });
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  await app.close(); app = undefined;
  const reopened = new XinyingDatabase(paths.databasePath);
  try { const stored = new XinyingService(reopened, paths).getProject(copied.id); assert.deepEqual(stored.historySource, edited.historySource); assert.equal(stored.prompt, edited.prompt); }
  finally { reopened.close(); }
  const report = { ok: true, actualCompiledRendererPreloadIpcSqlite: true, projectWideImageReedited: true, exactTargetAmongTenRows: true, originalDraftUnchanged: true,
    referencesAndParametersRestored: true, userEditedPromptAndReorderedReferences: true, destinationMustBeSelected: true, originalSnapshotSurvivesRestart: true,
    generatedJobs: 0, confirmations: calls.confirmations, realNetwork: shutdown.network, subprocesses: shutdown.subprocesses, screenshot, temporary };
  fs.writeFileSync(path.join(repo, "test-results/project-result-reedit-ui.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); }
}
