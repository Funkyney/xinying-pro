import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";

// Compiled renderer/preload/IPC/SQLite with disposable data and NO remote calls.
if (process.env.XINYING_SMOKE_EXECUTABLE) throw Error("Installed apps are forbidden");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-result-order-ui-"));
const platformUrl = "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session";
const paths = createAppPaths(temporary), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
const original = core.createProject({ name: "排序原项目", platformUrl, platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team" });
const draft = core.createProject({ name: "排序原项目 · 重新编辑", platformUrl, platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team", mode: "text-to-video", prompt: "最新重新编辑提示词" });
const media = id => `https://media.bluemediacdn.com/original-${id}.png?signature=preserve`;
const row = (id, timestampSource = "server", createdAt = "2026-12-01T00:00:00Z") => ({
  id: `fixture-material-${id}`, projectId: original.id, platformProjectId: "fixture-catalog", platformTaskId: `material:fixture-project:${id}`,
  jobId: null, source: "project", mediaKind: "image", officialMaterial: { materialId: id, remoteProjectId: "fixture-project", timestampSource },
  name: `素材 ${id}`, prompt: "", outputUrl: media(id), previewUrl: media(id), outputPath: null, marked: false, available: true,
  createdAt, lastSeenAt: "2099-01-01T00:00:00Z",
});
const imageDraft = core.createProject({ name: "图片编辑草稿", platformUrl, platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team",
  mode: "image-generation", modelName: "Seedream 5.0 Pro", prompt: "最新重新编辑提示词" });
const generation = core.submitGeneration(imageDraft.id);
core.recordJobExecutionState(generation.id, { executionEngine: "official-mcp" });
core.recordJobExecutionState(generation.id, { officialReceipt: { taskId: 99, projectId: "fixture-project", contextSessionId: "fixture-session", conversationScope: "pro-local" },
  officialOutputs: [{ url: media(501), mediaKind: "image" }] },
{ status: "completed", platformTaskId: "official:99", outputUrl: media(501), completedAt: "2026-12-07T08:24:29.527Z" });
const rows = Array.from({ length: 180 }, (_, index) => row(index + 1));
rows.push(row(500, "first-seen", "2099-01-01T00:00:00Z"), row(501, "first-seen", "2000-01-01T00:00:00Z"));
core.syncPlatformResults(original.id, rows.reverse(), "project", { authoritative: false, exactOriginalUrls: true });
// Personal results must not be trapped in the re-edit local project. Include
// pagination, exact duplicates, all conversations in the same official project,
// and a genuinely different official project as a negative.
const personalRows = Array.from({ length: 125 }, (_, index) => ({ ...row(1000 + index), source: "personal" }));
personalRows.push({ ...row(501), id: "personal-duplicate", source: "personal", officialMaterial: {
  materialId: 501, remoteProjectId: "fixture-project", sessionId: "fixture-session", timestampSource: "server" },
  createdAt: "2026-12-07T08:24:29.527Z" });
core.syncPlatformResults(original.id, personalRows, "personal", { exactOriginalUrls: true });
const latestVideoIds = [];
for (let index = 0; index < 5; index++) {
  const taskId = 200 + index, generated = core.submitGeneration(draft.id), outputUrl = media(600 + index);
  latestVideoIds.unshift(`job:${generated.id}`);
  core.recordJobExecutionState(generated.id, { executionEngine: "official-mcp" });
  core.recordJobExecutionState(generated.id, { officialAttempt: {
    state: "accepted", actor: "fixture", projectId: "fixture-project", sessionId: "fixture-session" },
    officialReceipt: { taskId, projectId: "fixture-project", contextSessionId: "fixture-session", conversationScope: "pro-local" },
    officialOutputs: [{ url: outputUrl, mediaKind: "video" }] },
    { status: "completed", platformTaskId: `official:${taskId}`, outputUrl, completedAt: `2026-12-07T08:3${index}:00Z` });
}
const other = core.createProject({ name: "其他对话", platformUrl: platformUrl.replace("fixture-session", "other-session"),
  platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team" });
core.syncPlatformResults(other.id, [{ ...row(9999), projectId: other.id, source: "personal" }], "personal", { exactOriginalUrls: true });
const foreign = core.createProject({ name: "别的项目 · 重新编辑", platformUrl: platformUrl.replace("fixture-project", "foreign-project"),
  platformProjectId: "foreign-catalog", platformWorkspaceId: "fixture-team" });
core.syncPlatformResults(foreign.id, [{ ...row(8888), projectId: foreign.id, platformProjectId: "foreign-catalog", source: "personal",
  platformTaskId: "material:foreign-project:8888", officialMaterial: { materialId: 8888, remoteProjectId: "foreign-project" } }], "personal", { exactOriginalUrls: true });
db.close();
let app;
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  await app.firstWindow();
  await app.evaluate(async (_electron, urls) => {
    globalThis.officialFixtureMedia = new Set(urls);
    await globalThis.officialFixtureHost.initialize([{ id: "foreign-catalog", workspaceId: "fixture-team", name: "别的官方项目", shortId: "foreign",
      remoteId: "foreign-project", remoteTeamId: "fixture-team", homeUrl: "https://blueaivideo.com/home?projectId=foreign-project",
      available: true, isCurrent: false, sortOrder: 1, lastSeenAt: new Date().toISOString() }]);
  }, [...rows, ...personalRows].map(item => item.outputUrl).concat([media(8888), media(9999), ...Array.from({ length: 5 }, (_, index) => media(600 + index))]));
  let page;
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(10_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const openLibrary = async () => {
    await page.getByRole("button", { name: "结果库", exact: true }).click();
    await page.getByRole("combobox", { name: "查看官网项目", exact: true }).selectOption("fixture-catalog");
    await page.getByRole("tab", { name: /项目素材库（全员）/ }).click();
    await page.locator('[data-drag-select-id="fixture-material-501"]').waitFor();
  };
  const order = () => page.locator(".result-grid .result-card").evaluateAll(items => items.map(item => item.getAttribute("data-drag-select-id")));
  const selection = () => page.evaluate(async () => ({ projects: await window.xinying.projects.list(), jobs: await window.xinying.jobs.list(), status: await window.xinying.officialMcp.status() }));
  const before = await selection(), topContext = await page.locator(".platform-context-button").textContent();
  await page.getByRole("button", { name: "结果库", exact: true }).click();
  const picker = page.getByRole("combobox", { name: "查看官网项目", exact: true });
  assert.deepEqual(await picker.locator("option").evaluateAll(items => items.map(item => item.textContent.trim()).sort()), ["别的官方项目", "隔离项目"].sort());
  assert.equal((await before.projects).length, 5);
  await picker.selectOption("foreign-catalog");
  await page.locator('[data-drag-select-id="fixture-material-8888"]').waitFor();
  assert.equal((await order()).length, 1);
  assert.equal(await page.locator(".result-library-sync button").isDisabled(), true);
  assert.equal(await page.locator(".platform-context-button").textContent(), topContext);
  assert.deepEqual(await selection(), before);
  await openLibrary();
  assert.equal(await page.locator(".platform-context-button").textContent(), topContext);
  assert.deepEqual(await selection(), before);
  assert.equal((await order()).length, 120); assert.deepEqual((await order()).slice(0, 2), ["fixture-material-501", "fixture-material-500"]);
  const first = page.locator('[data-drag-select-id="fixture-material-501"]');
  assert.ok((await first.textContent()).includes("最新重新编辑提示词"));
  assert.ok(!(await first.locator(".result-body").textContent()).includes("时间未提供"));
  assert.ok((await page.locator('[data-drag-select-id="fixture-material-500"] .result-body').textContent()).includes("时间未提供"));
  await page.getByRole("button", { name: /继续加载 120 个/ }).click(); assert.equal((await order()).length, 182);
  assert.equal((await order())[0], "fixture-material-501");
  await page.locator(".result-filter-chips button").filter({ has: page.locator("span", { hasText: /^图片$/ }) }).click();
  assert.deepEqual((await order()).slice(0, 2), ["fixture-material-501", "fixture-material-500"]);
  const snapshots = await page.evaluate(async id => ({ results: await window.xinying.results.list(id), projects: await window.xinying.projects.list(), jobs: await window.xinying.jobs.list() }), original.id);
  assert.equal(snapshots.projects.find(item => item.id === draft.id).prompt, "最新重新编辑提示词");
  assert.equal(snapshots.results.find(item => item.id === "fixture-material-501").jobId, null);
  assert.equal(snapshots.results.find(item => item.id === "fixture-material-501").parameters, undefined);
  assert.equal(snapshots.jobs.length, 6);
  await page.reload(); await openLibrary();
  assert.deepEqual((await order()).slice(0, 2), ["fixture-material-501", "fixture-material-500"]);
  await page.getByRole("tab", { name: /我的生成/ }).click();
  await page.waitForFunction(id => document.querySelector(".result-card")?.getAttribute("data-drag-select-id") === id, latestVideoIds[0]);
  assert.equal((await order()).length, 120);
  assert.deepEqual((await order()).slice(0, 5), latestVideoIds);
  assert.equal(await page.getByRole("tab", { name: /我的生成/ }).locator("strong").textContent(), "132");
  assert.equal(await page.locator(".result-filter-chips button").filter({ has: page.locator("span", { hasText: /^视频$/ }) }).locator("b").textContent(), "5");
  await page.getByRole("button", { name: /继续加载 120 个/ }).click(); assert.equal((await order()).length, 132);
  assert.equal((await order()).includes("personal-duplicate"), false);
  assert.equal((await order()).includes(`job:${generation.id}`), true);
  assert.equal((await order()).includes("fixture-material-9999"), true);
  assert.equal((await order()).includes("fixture-material-8888"), false);
  await page.locator(".result-filter-chips button").filter({ has: page.locator("span", { hasText: /^视频$/ }) }).click();
  assert.deepEqual(await order(), latestVideoIds);
  await page.locator(`[data-drag-select-id="${latestVideoIds[0]}"]`).click();
  await page.getByRole("button", { name: "复用并编辑", exact: true }).click();
  assert.equal(await page.getByLabel("重新编辑提示词", { exact: true }).inputValue(), "最新重新编辑提示词");
  await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some(button => button.textContent === "提交生成 1 条" && !button.disabled));
  // Never submit; only inspect the complete original snapshot.
  await page.reload();
  await page.getByRole("button", { name: "结果库", exact: true }).click();
  await page.getByRole("combobox", { name: "查看官网项目", exact: true }).selectOption("fixture-catalog");
  await page.getByRole("tab", { name: /我的生成/ }).click();
  await page.waitForFunction(id => document.querySelector(".result-card")?.getAttribute("data-drag-select-id") === id, latestVideoIds[0]);
  assert.deepEqual((await order()).slice(0, 5), latestVideoIds);
  assert.deepEqual(errors, []);
  fs.mkdirSync(path.join(repo, "test-results"), { recursive: true });
  const screenshot = path.join(repo, "test-results/result-order-ui.png");
  await page.locator(".page-content").evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: screenshot, animations: "disabled" });
  assert.deepEqual(await app.evaluate(() => globalThis.officialFixtureBlockedUrls), []);
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  await app.close(); app = undefined;
  const reopened = new XinyingDatabase(paths.databasePath);
  try {
    const reopenedCore = new XinyingService(reopened, paths);
    const stored = reopenedCore.listResults(original.id).filter(item => item.source === "project");
    assert.deepEqual(stored.slice(0, 2).map(item => item.id), ["fixture-material-501", "fixture-material-500"]);
    assert.equal(stored[0].createdAt, "2026-12-07T08:24:29.527Z");
    assert.deepEqual(reopenedCore.listResultLibrary(original.id).filter(item => item.source === "personal").slice(0, 5).map(item => item.id), latestVideoIds);
    assert.equal(reopenedCore.listOfficialProjectResults("fixture-catalog").filter(item => item.source === "personal").length, 132);
    assert.equal(reopenedCore.listProjects().length, 5);
  } finally { reopened.close(); }
  const report = { ok: true, actualCompiledRendererPreloadIpcSqlite: true, cachedResults: 182, latestInFirstTwo: true, realLocalCompletionAndPrompt: true,
    missingDateNotInvented: true, paginationAndMediaFilterKeepOrder: true, reloadAndReopenKeepOrder: true,
    noAutomaticGenerationSnapshotTrust: true, newRemoteGenerations: 0, realNetwork: shutdown.network, subprocesses: shutdown.subprocesses, screenshot, temporary };
  Object.assign(report, { personalLibraryCount: 132, personalVideoCount: 5, crossDraftPersonalResultsMerged: true, exactOriginalDeduplicated: true,
    officialProjectSelectorCount: 2, localDraftCountPreserved: 5, allProjectConversationsIncluded: true, otherOfficialProjectExcluded: true,
    browsingDoesNotChangeWorkbenchOrMcpBinding: true, personalPaginationFilterReloadRestart: true, personalVideoSnapshotEditable: true });
  fs.writeFileSync(path.join(repo, "test-results/result-order-ui.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {}); await app.close().catch(() => {}); }
}
