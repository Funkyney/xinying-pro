import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { _electron as electron } from "playwright-core";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";
import { assertFileHashes, createAttemptArchive, fileHashes, sha256 } from "./lib/verifier-evidence.mjs";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";

// Real Electron renderer/preload/IPC/worker/SQLite and encrypted local storage.
// Only external OAuth, MCP and material upload are fixtures. Never uses a live
// account, CLI credentials, browser profile, Codex connection or paid task.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-official-ui-")), attemptId = randomUUID(), startedAt = new Date().toISOString();
const archive = createAttemptArchive(root, "official-mcp-ui", { attemptId, startedAt, temporary: temp });
const { directory, reportFile } = archive, attempt = status => archive.attempt(status);
const files = ["scripts/verify-official-mcp.mjs", "scripts/fixtures/official-mcp-ui.cjs", "scripts/lib/wait-for-snapshot.mjs", "scripts/lib/verifier-evidence.mjs", "tests/verifier-snapshot-wait.test.ts", "tests/verifier-evidence.test.ts", "tests/official-mcp-verifier.test.ts", "src/main/ipc-handlers.ts", "src/main/job-worker.ts", "src/main/official-mcp/service.ts", "src/main/official-mcp/request-contract.ts", "src/main/official-mcp/results.ts", "src/main/official-mcp/credential-store.ts", "src/renderer/OfficialMcpSettings.tsx", "src/renderer/components/ProjectConversations.tsx", "src/renderer/components/OfficialProjectPicker.tsx", "dist/index.html", "dist-electron/main/preload.js", "dist-electron/main/ipc-handlers.js", "dist-electron/main/job-worker.js", ...["service", "request-contract", "results", "credential-store"].map(name => `dist-electron/main/official-mcp/${name}.js`), ...fs.readdirSync(path.join(root, "dist/assets")).filter(name => /\.(js|css)$/.test(name)).map(name => `dist/assets/${name}`)];
files.push("src/main/official-mcp/recovery-ipc.ts", "dist-electron/main/official-mcp/recovery-ipc.js", "src/shared/ipc.ts", "src/shared/contracts.ts", "src/main/preload.ts",
  "tests/official-context-recovery.test.ts", "tests/official-context-recovery-ipc.test.ts", "tests/official-context-recovery-ui.test.ts");
files.push("src/main/official-mcp/adoption-ipc.ts", "dist-electron/main/official-mcp/adoption-ipc.js",
  "tests/official-context-adoption.test.ts", "tests/official-context-adoption-ipc.test.ts");
files.push("src/main/official-mcp/model-inspection.ts", "dist-electron/main/official-mcp/model-inspection.js",
  "src/main/official-mcp/contract-inspection.ts", "dist-electron/main/official-mcp/contract-inspection.js",
  "tests/official-model-inspection.test.ts", "tests/official-contract-inspection.test.ts", "tests/official-mcp-service.test.ts",
  "tests/official-projection-location.test.ts", "tests/official-scalar-union.test.ts", "tests/official-exact-union.test.ts", "tests/official-declaration-survey.test.ts");
files.push("src/main/official-mcp/capability-inspection.ts", "dist-electron/main/official-mcp/capability-inspection.js",
  "src/renderer/components/OfficialCapabilityInspector.tsx", "tests/official-capability-inspection.test.ts", "tests/official-capability-service.test.ts",
  "tests/official-capability-ui.test.ts", "tests/official-capability-ipc.test.ts", "tests/official-media-declarations.test.ts");
files.push("src/main/official-mcp/uploaded-material.ts", "dist-electron/main/official-mcp/uploaded-material.js",
  "tests/official-uploaded-material.test.ts", "tests/official-material-fixture.ts", "tests/official-mcp-image.test.ts");
files.push("src/main/official-mcp/documented-history.ts", "dist-electron/main/official-mcp/documented-history.js",
  "src/main/official-mcp/plan.ts", "dist-electron/main/official-mcp/plan.js",
  "tests/official-documented-history.test.ts", "tests/official-prompt-history.test.ts",
  "tests/official-mcp-reconciliation.test.ts", "tests/ai-generation-submission.test.ts");
const before = fileHashes(root, files), screenshots = [];
attempt({ status: "running" });
const paths = createAppPaths(temp), db = new XinyingDatabase(paths.databasePath);
const service = new XinyingService(db, paths);
const defaults = { prompt: "固定镜头，缓慢推进。", mode: "reference-to-video", modelName: "Seedance 2.5 全能参考", smartBalance: true, networkEnabled: false,
  aspectRatio: "16:9", duration: 5, resolution: "720p", videoFormat: "mp4", platformWorkspaceId: "fixture-team", platformProjectId: "fixture-catalog",
  platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=old-session" };
const project = service.createProject({ ...defaults, name: "官方通道隔离验收" });
for (const [name, data] of [["第一段.wav", "first"], ["第二段.wav", "second"]]) {
  const file = path.join(temp, name); fs.writeFileSync(file, data); service.addReferences(project.id, [file]);
}
const fallback = service.createProject({ ...defaults, name: "保留自动图片审核", platformUrl: defaults.platformUrl.replace("old-session", "fixture-session") });
const image = path.join(temp, "reference.png");
fs.writeFileSync(image, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZVAAAAABJRU5ErkJggg==", "base64"));
service.addReferences(fallback.id, [image]); db.close();
const context = { context_ref: "fixture-context", project_id: "fixture-project", avp_session_id: "fixture-session", project_name: "隔离项目", mode: "capability" };
// Explicitly synthetic text-capable success-path schema, not live metadata.
const properties = Object.fromEntries(["model_variant", "prompt", "text", "aspect", "duration", "resolution", "generateAudio", "is_draft", "image", "firstFrame", "tailFrame", "video", "audio"].map(key => [key, {}]));
properties.image = { type: "array", items: { type: "object", properties: { material_id: { type: "integer" }, cdn_url: { type: "string" } } } };
const model = { model_name: defaults.modelName, model_variant: "doubao-seedance-2-5-260628:reference2video",
  agent_schema: { input_slots: [{ slot: "prompt", required: true }, { slot: "image", max_count: 30 }, { slot: "video", max_count: 10 }, { slot: "audio", max_count: 10 }],
    params: { aspect: { options: ["16:9", "9:16"] }, resolution: { options: ["480p", "720p", "1080p"] }, duration: { options: [5, 10] }, generateAudio: { supported: true, default: true }, output_format: { supported: true, options: ["mp4", "mov"], default: "mp4" }, is_draft: { supported: true } } },
  function_list: [{ inner_task_type: "reference2video", inputConfig: { imageValidation: { maxSize: 30, formats: ["png"] }, audioValidation: { maxSize: 15, formats: ["wav"] } },
    outputConfig: { enhance_video_hd: { supported: true, default: true }, auto_portrait_audit: { supported: true, default: false }, toolList: [{ type: "web_search", supported: true, default: false }] } }] };
let app, exited, failure, evidence, nativeExit, persistence;
const errors = [];
try {
  if (process.env.XINYING_SMOKE_EXECUTABLE) throw Error("This verifier only permits the isolated source fixture, never an installed application");
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" }; for (const name of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[name]) env[name] = process.env[name];
  app = await electron.launch({ args: [path.join(root, "scripts/fixtures/official-mcp-ui.cjs"), root, temp], cwd: temp, env });
  const child = app.process();
  child.stdout?.on("data", data => fs.appendFileSync(path.join(directory, "host-stdout.log"), data));
  child.stderr?.on("data", data => fs.appendFileSync(path.join(directory, "host-stderr.log"), data));
  exited = new Promise(resolve => child.once("close", (code, signal) => resolve({ code, signal })));
  await app.firstWindow();
  await app.context().route("https://**/*", route => route.abort());
  await app.evaluate(async ({ dialog }, fixtures) => {
    const load = relative => globalThis.officialFixtureHost.load(relative);
    const { OfficialRuntime } = load("main/official-mcp/runtime");
    const { OfficialOAuth, OFFICIAL_SCOPES } = load("main/official-mcp/oauth");
    const { OfficialMcpTransport } = load("main/official-mcp/transport");
    const { OfficialMcpService } = load("main/official-mcp/service");
    const { PlaywrightXinyingAdapter } = load("main/playwright-adapter");
    globalThis.officialFixture = { calls: [], uploads: [], creates: [], runtimeChecks: [], statusRuntimeChecks: [], webSubmissions: 0, dialogResponse: 0, lostReceipt: false, context: fixtures.context, webOpens: [], listError: false, indexedOfficial: false };
    const state = globalThis.officialFixture;
    // Settings legitimately checks runtime availability too. Scope only the
    // real submit call's async descendants; concurrent status reads must not
    // be misclassified or disabled to satisfy the submission assertion.
    const { AsyncLocalStorage } = process.getBuiltinModule("node:async_hooks");
    const submissionScope = new AsyncLocalStorage();
    const actualSubmit = OfficialMcpService.prototype.submitIfSupported;
    OfficialMcpService.prototype.submitIfSupported = function (...args) {
      return submissionScope.run(true, () => actualSubmit.apply(this, args));
    };
    dialog.showMessageBox = async () => ({ response: state.dialogResponse, checkboxChecked: false });
    OfficialOAuth.prototype.connect = async function () {
      this.store.write({ clientId: "isolated-fixture-client", accessToken: "isolated-fixture-token", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES });
    };
    // The uploader disappears after the first take's uploads. Subsequent takes
    // must reuse verified assets without consulting or launching this runtime.
    OfficialRuntime.prototype.available = async () => {
      (submissionScope.getStore() === true ? state.runtimeChecks : state.statusRuntimeChecks).push(state.uploads.length);
      return state.uploads.length === 0;
    };
    OfficialRuntime.prototype.upload = async function (file) { state.uploads.push(file); return 100 + state.uploads.length; };
    OfficialMcpTransport.prototype.callTool = async function (name, args = {}) {
      state.calls.push({ name, api: args.api_code, query: args.query, page: args.page, contextRef: args.context_ref, mode: args.mode, newSessionRequested: args.new_session === true });
      if (name === "get_current_context") return { user: { name: "隔离验收账号" }, active_context: state.contextUnavailable ? null : state.context };
      if (name === "blue_list_apis") return { data: { apis: [{ api_code: "t2v_session_task_create" }, { api_code: "model_list" }, { api_code: "material_detail" }] } };
      if (name === "browse_contexts") {
        const rows = Array.from({ length: 122 }, (_, i) => ({ context_ref: i === 0 ? "fixture-directory" : `directory-${i}`, project_id: i === 0 ? "fixture-project" : `remote-${i}`,
          project_name: i === 25 ? "远端专属项目" : `官方项目 ${i + 1}`, group_id: "fixture-group", group_name: "验收组织", team_id: "fixture-team", team_name: i % 2 ? "验收团队乙" : "验收团队甲", space_type: "TEAM" }));
        const filtered = rows.filter(row => !args.query || row.project_name.includes(args.query) || row.project_id.includes(args.query));
        const start = (args.page - 1) * 25;
        return { items: filtered.slice(start, start + 25), total: filtered.length, page: args.page, page_size: 25, has_more: start + 25 < filtered.length };
      }
      if (name === "switch_context") {
        state.contextUnavailable = false;
        if (state.recoveryWrongSession) return { active_context: { ...fixtures.context, avp_session_id: "unexpected-recovery-session" } };
        state.context = args.context_ref === "directory-25" ? { ...fixtures.context, context_ref: "new-directory-session", project_id: "remote-25", project_name: "远端专属项目", avp_session_id: "directory-session" } : fixtures.context;
        return { active_context: state.context };
      }
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query",
        ...(args.api_code === "material_detail" ? { response_schema: { properties: { data: { properties: { material_id: { type: "integer" }, cdn_url: { type: "string" }, source_info: { type: "object" } } } } } } : {}),
        request_schema: args.api_code === "t2v_session_task_create" && state.createSchema ? state.createSchema
          : { type: "object", properties: args.api_code === "model_list" ? { select_tag_list: {} } : args.api_code === "t2v_session_task_create" ? fixtures.properties : args.api_code === "task_detail" ? { task_ids: {}, project_id: {} } : args.api_code === "material_detail" ? { material_id: { type: "integer" } } : {} } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [fixtures.model] } };
      // Synthetic detail values, never a claim about a live upload response.
      if (name === "blue_exec_api" && args.api_code === "material_detail") return { data: { material_id: args.body.material_id,
        cdn_url: `https://media.example/fixture-${args.body.material_id}.wav`,
        source_info: { SourceInfo: { NormalizedFileType: "audio", NormalizedFormat: "wav", Duration: 2.5 } } } };
      if (name === "create_runtime_lease") return { runtime_endpoint: "https://www.blueaivideo.com/runtime", runtime_lease: "isolated-fixture-lease" };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        state.creates.push(args.body);
        if (state.lostReceipt) throw new Error("Simulated lost response after dispatch");
        // Explicit synthetic scope for the existing successful-response case.
        // Production receipt verification must still reject an absent scope;
        // this does not assert that the real platform returns these fields.
        return { data: { id: 200 + state.creates.length, data: { base_task_id: 300 + state.creates.length,
          project_id: fixtures.context.project_id, avp_session_id: fixtures.context.avp_session_id } } };
      }
      if (name === "blue_exec_api" && args.api_code === "task_detail") return { data: [{ task_id: args.body.task_ids[0], status: "SUCCESS", artifacts: [{ state: "ready", media_type: "video", url: "https://media.example/fixture.mp4" }] }] };
      throw new Error(`Unexpected fixture operation: ${name}/${args.api_code}`);
    };
    PlaywrightXinyingAdapter.prototype.submitGeneration = async job => {
      if (!job.parameters.autoPortraitAudit || job.references.length !== 1) throw new Error("Audit was lost before webpage fallback");
      state.webSubmissions++;
      return { status: "running", message: "隔离网页提交", platformTaskId: "chat:fixture-project:fixture-session:1" };
    };
    PlaywrightXinyingAdapter.prototype.inspectRunningJob = async () => { throw new Error("Official tasks must never be queried by webpage"); };
    PlaywrightXinyingAdapter.prototype.listPlatformConversations = async () => {
      if (state.listError) throw new Error("模拟网页目录暂不可用");
      return [{ id: "web-older", projectId: "fixture-catalog", title: "网页已有旧对话", updatedAt: "", isCurrent: false },
        ...(state.indexedOfficial ? [{ id: fixtures.context.avp_session_id, projectId: "fixture-catalog", title: "官网重命名对话", updatedAt: "2026-11-27T00:00:00Z", isCurrent: false }] : [])];
    };
    PlaywrightXinyingAdapter.prototype.conversationHistory = async (_project, sessionId) => ({ sessionId, entries: [], hasMore: false, beforeEventId: null });
    PlaywrightXinyingAdapter.prototype.openPlatformProject = async (_catalog, projectId, sessionId) => {
      state.webOpens.push({ projectId, sessionId });
      if (sessionId !== "web-older") throw new Error("MCP 对话不应通过网页重新打开或新建");
      const timestamp = new Date().toISOString();
      return { workspace: { id: "fixture-team", name: "验收团队", kind: "team", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: timestamp },
        project: { id: "fixture-catalog", workspaceId: "fixture-team", name: "隔离项目", shortId: "fixture", remoteId: "fixture-project", homeUrl: "https://blueaivideo.com/home?projectId=fixture-project", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: timestamp },
        generationUrl: `https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=${sessionId}` };
    };
    await globalThis.officialFixtureHost.initialize();
  }, { context, model, properties });
  let page;
  for (let attempt = 0; attempt < 80 && !page; attempt++) {
    for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) { page = candidate; break; }
    if (!page) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(page, "Main renderer bridge must exist");
  await page.waitForFunction(() => document.visibilityState === "visible");
  page.on("pageerror", error => errors.push(error.message));
  await page.getByRole("button", { name: "更多", exact: true }).click();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("heading", { name: "官方心影 MCP", exact: true }).waitFor();
  await page.getByRole("button", { name: "连接官方心影", exact: true }).click();
  await page.getByRole("button", { name: "重新连接官方心影", exact: true }).waitFor();
  await page.getByText("共 122 个可访问项目 · 本页 25 个", { exact: true }).waitFor();
  assert.equal(await page.getByRole("radio").count(), 25);
  let catalogState = await app.evaluate(() => globalThis.officialFixture);
  const directoryCalls = catalogState.calls.filter(call => call.name === "browse_contexts").length;
  // Actual production renderer -> preload -> native-confirmation callback ->
  // official service. Only the server response and dialog response are synthetic.
  const recoveryBefore = await page.evaluate(() => window.xinying.projects.list());
  const restoreOriginal = page.getByRole("button", { name: "恢复原对话…", exact: true });
  await app.evaluate(() => { globalThis.officialFixture.contextUnavailable = true; globalThis.officialFixture.dialogResponse = 0; });
  const beforeLostContext = (await app.evaluate(() => globalThis.officialFixture)).calls.length;
  await page.getByRole("button", { name: "检查连接与接口", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "官方未返回已绑定的活动会话" }).waitFor();
  await page.getByRole("status", { name: "官方会话核对详情", exact: true }).filter({ hasText: "未返回活动会话" }).waitFor();
  assert.deepEqual((await app.evaluate(() => globalThis.officialFixture)).calls.slice(beforeLostContext).map(call => call.name), ["get_current_context"]);
  const beforeCancel = (await app.evaluate(() => globalThis.officialFixture)).calls.length;
  await restoreOriginal.click();
  await page.getByText("已取消恢复；未请求切换、新建或生成。", { exact: true }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.officialFixture)).calls.length, beforeCancel, "Cancel original recovery must not contact the server");
  await app.evaluate(() => { globalThis.officialFixture.dialogResponse = 1; globalThis.officialFixture.recoveryWrongSession = true; });
  await restoreOriginal.click();
  await page.getByRole("alert").filter({ hasText: "官方未确认原项目和原对话" }).waitFor();
  const mismatched = await page.evaluate(() => window.xinying.officialMcp.status());
  assert.equal(mismatched.sessionId, context.avp_session_id);
  assert.deepEqual(mismatched.contextMismatch.differences, ["session"]);
  assert.equal(mismatched.contextMismatch.stage, "restore");
  assert.equal(mismatched.contextMismatch.expected.sessionId, context.avp_session_id);
  assert.equal(mismatched.contextMismatch.actual.sessionId, "unexpected-recovery-session");
  assert.ok(!/context_ref|fixture-context|isolated-fixture-(token|lease)/.test(JSON.stringify(mismatched.contextMismatch)));
  const mismatchNotice = page.getByRole("status", { name: "官方会话核对详情", exact: true });
  await mismatchNotice.filter({ hasText: "unexpected-recovery-session" }).waitFor();
  assert.ok((await mismatchNotice.innerText()).includes("远端状态可能已变化"));
  assert.equal(await mismatchNotice.locator("button").count(), 0, "Diagnostics do not silently offer/use a new binding");
  await app.browserWindow(page).then(window => window.evaluate(window => window.setSize(1120, 1000)));
  await mismatchNotice.scrollIntoViewIfNeeded();
  const mismatchLayout = await mismatchNotice.evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth }));
  assert.ok(mismatchLayout.scrollWidth <= mismatchLayout.width + 1);
  const mismatchScreenshot = path.join(directory, "official-context-mismatch-1120-light.png");
  await mismatchNotice.screenshot({ path: mismatchScreenshot }); screenshots.push(mismatchScreenshot);
  assert.deepEqual(await page.evaluate(() => window.xinying.projects.list()), recoveryBefore);
  const beforeRecovery = (await app.evaluate(() => globalThis.officialFixture)).calls.length;
  await app.evaluate(() => { globalThis.officialFixture.recoveryWrongSession = false; });
  await restoreOriginal.click();
  await page.getByText("已恢复原官方对话；未新建、上传或生成。请另行检查接口权限。", { exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.xinying.officialMcp.status())).contextMismatch, undefined);
  assert.equal(await mismatchNotice.count(), 0);
  const recoveryState = await app.evaluate(() => globalThis.officialFixture);
  assert.deepEqual(recoveryState.calls.slice(beforeRecovery).map(call => call.name), ["switch_context", "get_current_context"]);
  assert.deepEqual(recoveryState.calls[beforeRecovery], { name: "switch_context", api: undefined, query: undefined, page: undefined,
    contextRef: context.context_ref, mode: "capability", newSessionRequested: false });
  assert.equal(recoveryState.uploads.length, 0); assert.equal(recoveryState.creates.length, 0);
  assert.deepEqual(await page.evaluate(() => window.xinying.projects.list()), recoveryBefore);
  const recoverySwitches = recoveryState.calls.filter(call => call.name === "switch_context").length;
  assert.equal(recoverySwitches, 2, "One explicit mismatch and one explicit successful restore; no replay");
  for (const width of [1440, 1120]) for (const theme of ["light", "dark"]) {
    await app.browserWindow(page).then(window => window.evaluate((window, width) => window.setSize(width, 1000), width));
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
    const panel = page.locator('.official-mcp-panel').first();
    await restoreOriginal.scrollIntoViewIfNeeded();
    const layout = await panel.evaluate(panel => ({ width: panel.clientWidth, scrollWidth: panel.scrollWidth,
      buttons: [...panel.querySelectorAll('.official-mcp-actions button')].map(button => { const rect = button.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; }),
      rect: { left: panel.getBoundingClientRect().left, right: panel.getBoundingClientRect().right } }));
    assert.ok(layout.scrollWidth <= layout.width + 1, "Recovery controls must not overflow the panel");
    assert.ok(layout.buttons.every(button => button.left >= layout.rect.left && button.right <= layout.rect.right), "Every recovery control remains inside the panel");
    for (let i = 0; i < layout.buttons.length; i++) for (let j = i + 1; j < layout.buttons.length; j++) {
      const a = layout.buttons[i], b = layout.buttons[j]; assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, "Controls must not overlap");
    }
    const recoveryScreenshot = path.join(directory, `official-context-recovery-${width}-${theme}.png`);
    await panel.screenshot({ path: recoveryScreenshot }); screenshots.push(recoveryScreenshot);
  }
  await app.browserWindow(page).then(window => window.evaluate(window => window.setSize(1440, 1000)));
  await page.evaluate(() => document.documentElement.dataset.theme = "light");
  await app.evaluate(() => { globalThis.officialFixture.dialogResponse = 0; });
  await page.getByRole("searchbox", { name: "搜索官方项目或团队", exact: true }).fill("远端专属");
  assert.equal((await app.evaluate(() => globalThis.officialFixture)).calls.filter(call => call.name === "browse_contexts").length, directoryCalls, "Typing must not issue an API request per keystroke");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.getByText("共 1 个可访问项目 · 本页 1 个", { exact: true }).waitFor();
  await page.getByRole("radio").check();
  assert.equal((await page.evaluate(() => window.xinying.projects.list())).length, 2, "Searching/selecting must not import a project");
  assert.equal((await app.evaluate(() => globalThis.officialFixture)).calls.filter(call => call.name === "switch_context").length, recoverySwitches, "Directory search must not switch context");
  await page.getByRole("searchbox", { name: "搜索官方项目或团队", exact: true }).fill("");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.getByText("共 122 个可访问项目 · 本页 25 个", { exact: true }).waitFor();
  assert.equal(await page.getByRole("radio", { checked: true }).count(), 0, "Changing the result set clears hidden selection");
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await page.getByText("第 2 页 / 5 页", { exact: true }).waitFor();
  await page.getByText("远端专属项目", { exact: true }).waitFor();
  await page.getByRole("button", { name: /本地已绑定/ }).click();
  const connected = await page.evaluate(() => window.xinying.officialMcp.status());
  assert.equal(connected.connected, true);
  assert.ok(!/isolated-fixture-(token|lease)/.test(JSON.stringify(connected)), "IPC must not expose tokens or leases");
  await page.getByRole("checkbox", { name: "优先使用官方 MCP" }).uncheck();
  await waitForSnapshot(() => page.evaluate(() => window.xinying.officialMcp.status()), state => state.enabled === false, { label: "official MCP disabled" });
  await page.getByRole("checkbox", { name: "优先使用官方 MCP" }).check();
  await waitForSnapshot(() => page.evaluate(() => window.xinying.officialMcp.status()), state => state.enabled === true, { label: "official MCP enabled" });
  await page.locator("#official-project").selectOption(project.id);
  const conversationButton = page.getByRole("button", { name: "新建并绑定官方对话…", exact: true });
  await conversationButton.click();
  await page.waitForFunction(() => !document.querySelector("#official-project")?.disabled);
  assert.ok((await page.evaluate(id => window.xinying.projects.list().then(rows => rows.find(p => p.id === id)), project.id)).platformUrl.includes("old-session"));
  await app.evaluate(() => { globalThis.officialFixture.dialogResponse = 1; });
  await conversationButton.click();
  await waitForSnapshot(() => page.evaluate(() => window.xinying.projects.list()), rows => rows.some(p => p.id === project.id && p.platformUrl.includes("fixture-session")), { label: "new bound official conversation" });
  const inspectionBefore = { projects: await page.evaluate(() => window.xinying.projects.list()), jobs: await page.evaluate(() => window.xinying.jobs.list()),
    fixture: await app.evaluate(() => globalThis.officialFixture) };
  await page.getByRole("button", { name: "检查连接与接口", exact: true }).click();
  await page.getByText("只读连接与接口检查完成；同目标时同时查询已保存工作台模型的六项声明。未上传或生成，不代表全部参数可用", { exact: true }).waitFor();
  const modelInspection = (await page.evaluate(() => window.xinying.officialMcp.status())).contractInspection;
  assert.ok([project.id, fallback.id].includes(modelInspection.model.localProjectId));
  assert.equal(modelInspection.model.modelVariant, model.model_variant);
  assert.equal(modelInspection.model.features.find(feature => feature.field === "web_search").supported, true);
  assert.ok(!modelInspection.declaredFields.includes("web_search"));
  assert.ok(!/isolated-fixture-(token|lease)|context_ref|agent_schema|function_list/.test(JSON.stringify(modelInspection)));
  const inspectionAfter = await app.evaluate(() => globalThis.officialFixture);
  assert.deepEqual(inspectionAfter.calls.slice(inspectionBefore.fixture.calls.length).map(call => [call.name, call.api]), [
    ["get_current_context", undefined], ["blue_query_api_docs", "t2v_session_task_create"],
    ["blue_query_api_docs", "model_list"], ["blue_exec_api", "model_list"],
  ]);
  assert.deepEqual(inspectionAfter.creates, inspectionBefore.fixture.creates);
  assert.deepEqual(inspectionAfter.uploads, inspectionBefore.fixture.uploads);
  assert.deepEqual(await page.evaluate(() => window.xinying.projects.list()), inspectionBefore.projects);
  assert.deepEqual(await page.evaluate(() => window.xinying.jobs.list()), inspectionBefore.jobs);
  const declarationNotice = page.locator(".official-mcp-settings .extension-notice").filter({ has: page.locator("details") });
  await declarationNotice.locator("summary").filter({ hasText: "已保存工作台模型" }).click();
  await declarationNotice.getByText("不是 AI 方案检查或提交许可", { exact: false }).waitFor();
  assert.ok((await declarationNotice.innerText()).includes("联网搜索：模型声明支持；提交入口未声明"));
  const modelInspectionScreenshot = path.join(directory, "official-model-declarations.png");
  await declarationNotice.screenshot({ path: modelInspectionScreenshot }); screenshots.push(modelInspectionScreenshot);
  const screenshot = path.join(directory, "official-mcp-settings.png");
  fs.mkdirSync(path.dirname(screenshot), { recursive: true });
  await page.screenshot({ path: screenshot, fullPage: true });
  screenshots.push(screenshot);
  for (const shape of ["composed", "property-reference", "scalar-union", "exact-union", "unresolved", "opaque-field", "unsupported-pattern"]) {
    const resolved = ["composed", "property-reference", "scalar-union", "exact-union"].includes(shape);
    const createSchema = shape === "composed" ? { type: "object", allOf: [{ properties }, { properties: { web_search: { type: "boolean" } } }] }
      : shape === "property-reference" ? { type: "object", $defs: { flag: { type: "boolean" } }, properties: {
        ...properties, prompt: { allOf: [{ type: "string" }, { minLength: 1 }] }, is_draft: { $ref: "#/$defs/flag" },
        web_search: { anyOf: [{ $ref: "#/$defs/flag" }, { type: "null" }], default: false },
      } }
      : shape === "scalar-union" ? { type: "object", properties: { ...properties, web_search: { type: "boolean" },
        aspect: { anyOf: [{ const: "4:3" }, { const: "16:9" }, { type: "null" }], default: null } } }
      : shape === "exact-union" ? { type: "object", properties: { ...properties, web_search: { type: "boolean" },
        background_color: { anyOf: [{ type: "string" }, { type: "object", allOf: [{ properties: { x: { type: "integer" } } }, { additionalProperties: false }] },
          { type: "array", items: { type: "integer" } }, { type: "null" }], default: null } } }
      : shape === "unresolved" ? { type: "object", properties: { ...properties, web_search: {} }, allOf: [{ properties: { web_search: { const: true } } }] }
      : shape === "opaque-field" ? { type: "object", $defs: { PRIVATE_DEFINITION_FIXTURE_ONLY: { anyOf: [{ type: "array", items: { type: "string" } }, { type: "integer", default: 1 }] } },
        properties: { ...properties, image: { $ref: "#/$defs/PRIVATE_DEFINITION_FIXTURE_ONLY" } } }
      : { type: "object", properties: { ...properties, prompt: { type: "string", pattern: "PRIVATE_PATTERN_FIXTURE_ONLY" } } };
    await app.evaluate((_electron, value) => { globalThis.officialFixture.createSchema = value; }, createSchema);
    const checkStart = await app.evaluate(() => globalThis.officialFixture);
    await page.getByRole("button", { name: "检查连接与接口", exact: true }).click();
    await page.waitForFunction(expected => window.xinying.officialMcp.status().then(state => {
      const projection = state.contractInspection?.requestProjection;
      return projection?.status === expected.status && projection?.issue?.reason === expected.reason && !state.busy;
    }), { status: resolved ? "resolved" : "unresolved", reason: resolved ? undefined : shape === "unresolved" ? "conflicting-declaration" : shape === "opaque-field" ? "opaque-property" : "unsupported-keyword" });
    const observed = (await page.evaluate(() => window.xinying.officialMcp.status())).contractInspection;
    if (resolved) {
      assert.deepEqual(observed.declaredFields, shape === "composed" ? [] : ["web_search", "is_draft"]);
      assert.deepEqual(observed.requestProjection, { status: "resolved", declaredFields: ["web_search", "is_draft"] });
      await declarationNotice.getByText("无条件入口已声明：联网搜索、样片模式。", { exact: false }).waitFor();
      assert.ok((await declarationNotice.innerText()).includes("联网搜索：模型声明支持；提交入口已声明"));
    } else {
      assert.deepEqual(observed.requestProjection, { status: "unresolved", issue: shape === "unresolved"
        ? { reason: "conflicting-declaration" } : shape === "opaque-field" ? { reason: "opaque-property", field: "image", construct: "anyOf-branches" }
          : { reason: "unsupported-keyword", keyword: "pattern" } });
      await declarationNotice.getByText("无条件入口未能安全核对，不能将未确认解释为未开放", { exact: false }).waitFor();
      await declarationNotice.getByText(shape === "unresolved" ? "适配诊断：同一字段存在不同的无条件声明"
        : shape === "opaque-field" ? "公开字段：image；声明结构：anyOf 分支不能等效简化" : "适配诊断：含当前适配器暂不支持的约束（pattern）", { exact: false }).waitFor();
      assert.ok((await declarationNotice.innerText()).includes("无条件入口未能安全核对"));
      assert.ok((await declarationNotice.innerText()).includes("联网搜索：模型声明支持；提交入口未能安全核对"));
      assert.ok(!JSON.stringify(observed).includes("PRIVATE_DEFINITION_FIXTURE_ONLY"));
      assert.ok(!(await declarationNotice.innerText()).includes("PRIVATE_DEFINITION_FIXTURE_ONLY"));
    }
    const checkEnd = await app.evaluate(() => globalThis.officialFixture);
    assert.deepEqual(checkEnd.calls.slice(checkStart.calls.length).map(call => [call.name, call.api]), [
      ["get_current_context", undefined], ["blue_query_api_docs", "t2v_session_task_create"],
      ["blue_query_api_docs", "model_list"], ["blue_exec_api", "model_list"],
    ]);
    assert.deepEqual(checkEnd.uploads, checkStart.uploads); assert.deepEqual(checkEnd.creates, checkStart.creates);
    assert.deepEqual(await page.evaluate(() => window.xinying.projects.list()), inspectionBefore.projects);
    assert.deepEqual(await page.evaluate(() => window.xinying.jobs.list()), inspectionBefore.jobs);
    assert.ok(!/isolated-fixture-(token|lease)|context_ref|request_schema|PRIVATE_PATTERN_FIXTURE_ONLY/.test(JSON.stringify(observed)));
    assert.ok(!(await declarationNotice.innerText()).includes("PRIVATE_PATTERN_FIXTURE_ONLY"));
    const projectionScreenshot = path.join(directory, `official-contract-${shape}.png`);
    await declarationNotice.screenshot({ path: projectionScreenshot }); screenshots.push(projectionScreenshot);
  }
  // A declaration survey is not a mapper: nested/branch occurrences and a
  // literal tools array must never become independent root feature controls.
  const surveySchema = { type: "object", properties: { ...properties,
    tools: { type: "array", items: { type: "object", properties: { type: { enum: ["web_search"] } } } },
    PRIVATE_SURVEY_CONTAINER: { type: "object", properties: { web_search: { type: "boolean" } } },
  }, anyOf: [{ properties: { auto_portrait_audit: { type: "boolean" } } }] };
  await app.evaluate((_electron, value) => { globalThis.officialFixture.createSchema = value; }, surveySchema);
  const surveyStart = await app.evaluate(() => globalThis.officialFixture);
  await page.getByRole("button", { name: "检查连接与接口", exact: true }).click();
  const surveyExpected = { status: "inspected", fields: [
    { field: "auto_portrait_audit", locations: ["branch"] }, { field: "web_search", locations: ["nested"] },
    { field: "is_draft", locations: ["root"] }, { field: "tools", locations: ["root"] },
  ] };
  await waitForSnapshot(() => page.evaluate(() => window.xinying.officialMcp.status()), state => !state.busy
    && JSON.stringify(state.contractInspection?.declarationSurvey) === JSON.stringify(surveyExpected), { label: "reachable declaration survey" });
  const surveyObserved = (await page.evaluate(() => window.xinying.officialMcp.status())).contractInspection;
  assert.deepEqual(surveyObserved.declaredFields, ["is_draft"]);
  assert.deepEqual(surveyObserved.requestProjection, { status: "resolved", declaredFields: ["is_draft"] });
  assert.deepEqual(surveyObserved.declarationSurvey, surveyExpected);
  const surveyDetails = declarationNotice.locator("details").filter({ has: page.getByText("嵌套与工具列表声明（只读）", { exact: true }) });
  await surveyDetails.locator("summary").click();
  await surveyDetails.getByText("联网搜索：嵌套对象或数组项", { exact: true }).waitFor();
  await surveyDetails.getByText("工具列表：请求顶层", { exact: true }).waitFor();
  assert.ok((await surveyDetails.innerText()).includes("不代表可用路径，不会据此改写请求"));
  assert.ok((await declarationNotice.innerText()).includes("联网搜索：模型声明支持；提交入口未声明"));
  const surveyEnd = await app.evaluate(() => globalThis.officialFixture);
  assert.deepEqual(surveyEnd.calls.slice(surveyStart.calls.length).map(call => [call.name, call.api]), [
    ["get_current_context", undefined], ["blue_query_api_docs", "t2v_session_task_create"],
    ["blue_query_api_docs", "model_list"], ["blue_exec_api", "model_list"],
  ]);
  assert.deepEqual(surveyEnd.creates, surveyStart.creates); assert.deepEqual(surveyEnd.uploads, surveyStart.uploads);
  assert.deepEqual(await page.evaluate(() => window.xinying.projects.list()), inspectionBefore.projects);
  assert.deepEqual(await page.evaluate(() => window.xinying.jobs.list()), inspectionBefore.jobs);
  assert.ok(!/PRIVATE_SURVEY_CONTAINER|context_ref|request_schema|isolated-fixture-(token|lease)/.test(JSON.stringify(surveyObserved)));
  assert.ok(!(await declarationNotice.innerText()).includes("PRIVATE_SURVEY_CONTAINER"));
  const surveyScreenshot = path.join(directory, "official-contract-declaration-survey.png");
  await declarationNotice.screenshot({ path: surveyScreenshot }); screenshots.push(surveyScreenshot);
  await app.evaluate(() => { delete globalThis.officialFixture.createSchema; });
  // Each inspection intentionally refreshes the production documentation
  // cache. Refresh the restored synthetic baseline too; deleting the remote
  // fixture override alone must not silently replace the cached contract.
  const baselineBefore = await app.evaluate(() => globalThis.officialFixture);
  await page.getByRole("button", { name: "检查连接与接口", exact: true }).click();
  await declarationNotice.getByText("无条件入口已声明：样片模式。", { exact: false }).waitFor();
  const baselineInspection = (await page.evaluate(() => window.xinying.officialMcp.status())).contractInspection;
  assert.deepEqual(baselineInspection.requestProjection, { status: "resolved", declaredFields: ["is_draft"] });
  const baselineAfter = await app.evaluate(() => globalThis.officialFixture);
  assert.deepEqual(baselineAfter.calls.slice(baselineBefore.calls.length).map(call => [call.name, call.api]), [
    ["get_current_context", undefined], ["blue_query_api_docs", "t2v_session_task_create"],
    ["blue_query_api_docs", "model_list"], ["blue_exec_api", "model_list"],
  ]);
  assert.deepEqual(baselineAfter.creates, inspectionBefore.fixture.creates); assert.deepEqual(baselineAfter.uploads, inspectionBefore.fixture.uploads);
  assert.deepEqual(await page.evaluate(() => window.xinying.projects.list()), inspectionBefore.projects);
  assert.deepEqual(await page.evaluate(() => window.xinying.jobs.list()), inspectionBefore.jobs);
  const capabilityBefore = await app.evaluate(() => globalThis.officialFixture);
  const capabilityInspector = page.locator('.official-capability-inspector');
  assert.equal(await capabilityInspector.getAttribute('open'), null);
  await capabilityInspector.locator(':scope > summary').click();
  await capabilityInspector.getByRole('button', { name: '读取当前能力目录', exact: true }).click();
  await capabilityInspector.getByRole('button', { name: 't2v_session_task_create', exact: true }).click();
  const capabilityReport = capabilityInspector.getByRole('status', { name: '选中接口的公开请求字段', exact: true });
  await capabilityReport.waitFor();
  assert.ok((await capabilityReport.innerText()).includes('is_draft'));
  assert.ok((await capabilityReport.innerText()).includes('本次只读取文档，未执行该接口'));
  await capabilityReport.locator('.official-media-declarations > summary').click();
  assert.ok((await capabilityReport.getByRole('region', { name: '请求中的素材与历史声明', exact: true }).innerText()).includes('image[].cdn_url'));
  const mediaRequestScreenshot = path.join(directory, 'official-media-request-declarations.png');
  await capabilityReport.screenshot({ path: mediaRequestScreenshot }); screenshots.push(mediaRequestScreenshot);
  await capabilityInspector.getByRole('button', { name: 'material_detail', exact: true }).click();
  const mediaResponse = capabilityInspector.getByRole('status', { name: '选中接口的公开请求字段', exact: true });
  await mediaResponse.getByRole('heading', { name: 'material_detail', exact: true }).waitFor();
  if (await mediaResponse.locator('.official-media-declarations').getAttribute('open') === null) await mediaResponse.locator('.official-media-declarations > summary').click();
  assert.ok((await mediaResponse.getByRole('region', { name: '响应中的素材声明', exact: true }).innerText()).includes('data.cdn_url'));
  const capabilityAfter = await app.evaluate(() => globalThis.officialFixture);
  assert.deepEqual(capabilityAfter.calls.slice(capabilityBefore.calls.length).map(call => [call.name, call.api, call.contextRef]), [
    ['get_current_context', undefined, context.context_ref], ['blue_list_apis', undefined, context.context_ref],
    ['get_current_context', undefined, context.context_ref], ['blue_query_api_docs', 't2v_session_task_create', context.context_ref],
    ['get_current_context', undefined, context.context_ref], ['blue_query_api_docs', 'material_detail', context.context_ref],
  ]);
  assert.deepEqual(capabilityAfter.creates, capabilityBefore.creates); assert.deepEqual(capabilityAfter.uploads, capabilityBefore.uploads);
  assert.deepEqual(await page.evaluate(() => window.xinying.projects.list()), inspectionBefore.projects);
  assert.deepEqual(await page.evaluate(() => window.xinying.jobs.list()), inspectionBefore.jobs);
  const capabilityScreenshot = path.join(directory, 'official-capability-inspector.png');
  await capabilityInspector.screenshot({ path: capabilityScreenshot }); screenshots.push(capabilityScreenshot);
  await capabilityInspector.locator(':scope > summary').click();
  const more = page.getByRole("button", { name: "更多", exact: true });
  const openMore = async () => { for (let i = 0; i < 2 && await more.getAttribute("aria-expanded") !== "true"; i++) await more.click(); await page.getByRole("region", { name: "更多功能", exact: true }).waitFor(); };
  await openMore(); await page.getByRole("button", { name: "生成工作台", exact: true }).click();
  const sidebar = page.locator('.project-conversations');
  const officialRow = sidebar.locator('.project-conversation-item').filter({ hasText: '官方 MCP' });
  await officialRow.getByText('官方 MCP · 当前对话', { exact: true }).waitFor();
  await officialRow.click();
  assert.equal((await app.evaluate(() => globalThis.officialFixture)).webOpens.length, 0, 'Clicking the current MCP conversation must not navigate the webpage');
  const prompt = page.locator('.prompt-panel textarea');
  await prompt.fill('切回官方 MCP 时必须保留的草稿');
  await sidebar.getByRole('button', { name: /网页已有旧对话/ }).click();
  await officialRow.getByText('官方 MCP · 点击使用', { exact: true }).waitFor();
  await officialRow.click();
  await officialRow.getByText('官方 MCP · 当前对话', { exact: true }).waitFor();
  assert.equal(await prompt.inputValue(), '切回官方 MCP 时必须保留的草稿');
  assert.equal((await app.evaluate(() => globalThis.officialFixture)).webOpens.length, 1, 'Reselecting MCP must bind locally, not reopen it through the webpage');
  assert.equal((await app.evaluate(() => globalThis.officialFixture)).calls.filter(call => call.name === 'switch_context').length, recoverySwitches + 1, 'Reselecting must not create another official context/session');
  await app.evaluate(() => { globalThis.officialFixture.listError = true; });
  await sidebar.getByRole('button', { name: '刷新对话', exact: true }).click();
  await sidebar.getByRole('alert').waitFor();
  await officialRow.getByText('官方 MCP · 当前对话', { exact: true }).waitFor();
  await app.evaluate(() => { globalThis.officialFixture.listError = false; globalThis.officialFixture.indexedOfficial = true; });
  await sidebar.getByRole('button', { name: '刷新对话', exact: true }).click();
  await officialRow.getByText('官网重命名对话', { exact: true }).waitFor();
  assert.equal(await officialRow.count(), 1, 'A later webpage index must not duplicate the official row');
  const sidebarScreenshot = path.join(directory, "official-conversation-sidebar.png");
  await sidebar.screenshot({ path: sidebarScreenshot }); screenshots.push(sidebarScreenshot);
  await page.locator('.page-content').evaluate(node => node.scrollTo({ top: 0, behavior: 'instant' }));
  await page.getByRole('button', { name: '更多', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  // An explicit synthetic live-style schema omits text but admits additional
  // fields. Independent bundled semantics supply text; this is NOT a newly
  // observed schema declaration. Force the real document cache to refresh.
  const historySchema = { type: "object", properties: { ...properties } }; delete historySchema.properties.text;
  await app.evaluate((_electron, schema) => { globalThis.officialFixture.createSchema = schema; }, historySchema);
  await page.evaluate(() => window.xinying.officialMcp.test());
  const batch = await page.evaluate(id => window.xinying.jobs.submit(id, 2), project.id);
  async function waitStatus(ids, status) {
    const deadline = Date.now() + 30000;
    let rows;
    do {
      rows = await page.evaluate(ids => Promise.all(ids.map(id => window.xinying.jobs.status(id))), ids);
      if (rows.every(row => row.status === status)) return;
      if (rows.some(row => ["failed", "needs-login", "needs-human"].includes(row.status) && row.status !== status)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    assert.fail(`Expected ${status}, received ${JSON.stringify(rows)}`);
  }
  await waitStatus(batch.jobs.map(job => job.id), "running");
  let fixture = await app.evaluate(() => globalThis.officialFixture);
  assert.equal(fixture.creates.length, 2, JSON.stringify({ fixture, status: await page.evaluate(() => window.xinying.officialMcp.status()),
    events: await page.evaluate(ids => Promise.all(ids.map(id => window.xinying.jobs.events(id))), batch.jobs.map(job => job.id)) }));
  assert.equal(fixture.uploads.length, 2); assert.equal(fixture.webSubmissions, 0);
  assert.deepEqual(fixture.runtimeChecks, [0], "The cached second take must not require the now-unavailable uploader");
  assert.ok(fixture.statusRuntimeChecks.length > 0, "Settings runtime checks must remain active and separately observed");
  for (const job of batch.jobs) {
    const saved = await page.evaluate(id => window.xinying.jobs.list().then(rows => rows.find(row => row.id === id)), job.id);
    const events = await page.evaluate(id => window.xinying.jobs.events(id), job.id);
    assert.equal(saved.promptSnapshot, defaults.prompt);
    assert.equal(saved.parameters.officialAttempt.body.prompt, defaults.prompt);
    assert.equal(saved.parameters.officialAttempt.body.text, defaults.prompt);
    assert.equal(events.filter(event => event.code === "OFFICIAL_DOCUMENTED_HISTORY_FIELD").length, 1);
    assert.ok(!Object.hasOwn(saved.parameters, "officialSupplementalFields"), "Provenance must not relax the immutable parameter checkpoint guard");
  }
  assert.deepEqual((await app.evaluate(() => globalThis.officialFixture)).createSchema, historySchema, "Raw contract must not be mutated");
  // Additional compiled planner/validator safety check, not a second UI submit.
  const compiledHistorySafety = await app.evaluate((_electron, { schema, task, context, model }) => {
    const load = relative => globalThis.officialFixtureHost.load(relative);
    const { officialCreatePlanningContract } = load("main/official-mcp/documented-history");
    const { planOfficialJob } = load("main/official-mcp/plan");
    const { officialRequestProperties, preflightOfficialRequest } = load("main/official-mcp/request-contract");
    const rawBefore = JSON.stringify(schema), contract = officialCreatePlanningContract({ api_code: "t2v_session_task_create", operation: "create", request_schema: schema });
    if (!contract) throw Error("Expected the exact synthetic create-document identity");
    const plan = planOfficialJob(task, context, [model], contract.properties);
    if (!plan.supported) throw Error("Expected synthetic history plan");
    const openAccepted = preflightOfficialRequest(schema, plan.body, plan.materials) === null;
    const closedRejected = preflightOfficialRequest({ ...schema, additionalProperties: false }, plan.body, plan.materials) !== null;
    const declaredText = Object.hasOwn(officialRequestProperties(schema), "text");
    return { openAccepted, closedRejected, declaredText, schemaUnchanged: JSON.stringify(schema) === rawBefore };
  }, { schema: historySchema, task: batch.jobs[0], context, model });
  assert.deepEqual(compiledHistorySafety, { openAccepted: true, closedRejected: true, declaredText: false, schemaUnchanged: true });
  assert.deepEqual(fixture.creates.map(body => body.audio.map(item => item.material_id)), [[101, 102], [101, 102]]);
  for (const body of fixture.creates) for (const item of body.audio) {
    assert.equal(item.cdn_url, `https://media.example/fixture-${item.material_id}.wav`);
    assert.deepEqual(item.source_info, { SourceInfo: { NormalizedFileType: "audio", NormalizedFormat: "wav", Duration: 2.5 } });
  }
  assert.ok(!fixture.calls.some(call => call.api === "task_detail"), "Submission acceptance must not issue a result query");
  await page.evaluate(ids => window.xinying.jobs.refresh(ids), batch.jobs.map(job => job.id));
  await waitStatus(batch.jobs.map(job => job.id), "completed");
  const webJob = await page.evaluate(id => window.xinying.jobs.submit(id), fallback.id);
  await waitStatus([webJob.id], "running");
  await app.evaluate(() => { globalThis.officialFixture.lostReceipt = true; });
  const unknown = await page.evaluate(id => window.xinying.jobs.submit(id), project.id);
  await waitStatus([unknown.id], "needs-human");
  await page.evaluate(id => window.xinying.jobs.resume(id), unknown.id);
  await waitStatus([unknown.id], "needs-human");
  fixture = await app.evaluate(() => globalThis.officialFixture);
  assert.equal(fixture.creates.length, 3, "Unknown receipt must not be replayed");
  assert.equal(fixture.webSubmissions, 1, "Only preflight-declined task may use webpage");
  assert.equal(fixture.uploads.length, 2, "Confirmed uploads must be reused");
  assert.deepEqual(fixture.runtimeChecks, [0], "Cached and unknown-receipt retries must not inspect the upload runtime");
  // Only the owned synthetic SQLite fixture is altered. Corrupt cache must be
  // handled by the actual IPC/worker as manual attention, never as a cache miss.
  const corruptedRows = await app.evaluate((_electron, temporary) => {
    const load = relative => globalThis.officialFixtureHost.load(relative);
    const { createAppPaths } = load("core/paths"), { XinyingDatabase } = load("core/database");
    const isolated = new XinyingDatabase(createAppPaths(temporary).databasePath);
    try { return isolated.db.prepare("UPDATE settings SET value_json = 'null' WHERE key LIKE 'official_upload:%'").run().changes; }
    finally { isolated.close(); }
  }, temp);
  assert.equal(corruptedRows, 2);
  const corruptJob = await page.evaluate(id => window.xinying.jobs.submit(id), project.id);
  await waitStatus([corruptJob.id], "needs-human");
  const stoppedCorrupt = await page.evaluate(id => window.xinying.jobs.list().then(rows => rows.find(row => row.id === id)), corruptJob.id);
  assert.equal(stoppedCorrupt.errorCode, "OFFICIAL_UPLOAD_CACHE_INVALID"); assert.equal(stoppedCorrupt.retryCount, 0);
  assert.equal(stoppedCorrupt.parameters.officialAttempt, undefined);
  fixture = await app.evaluate(() => globalThis.officialFixture);
  assert.equal(fixture.creates.length, 3); assert.equal(fixture.uploads.length, 2); assert.equal(fixture.webSubmissions, 1);
  assert.deepEqual(fixture.runtimeChecks, [0]);
  await page.getByRole("button", { name: "官方项目", exact: true }).click();
  await page.getByRole("searchbox", { name: "搜索官方项目或团队", exact: true }).fill("远端专属");
  await page.getByRole("button", { name: "搜索", exact: true }).click();
  await page.getByText("共 1 个可访问项目 · 本页 1 个", { exact: true }).waitFor();
  await page.getByRole("radio", { name: /远端专属项目/ }).check();
  await app.evaluate(() => { globalThis.officialFixture.dialogResponse = 0; });
  await conversationButton.click();
  await page.waitForFunction(() => !document.querySelector('.official-project-sources button')?.disabled);
  assert.equal((await page.evaluate(() => window.xinying.projects.list())).length, 2, "Cancelling must not import a directory project");
  await app.evaluate(() => { globalThis.officialFixture.dialogResponse = 1; });
  await conversationButton.click();
  await waitForSnapshot(() => page.evaluate(() => window.xinying.projects.list()), rows => rows.some(project => project.platformUrl.includes('projectId=remote-25') && project.platformUrl.includes('sessionId=directory-session')), { label: "directory project imported and bound" });
  assert.equal((await page.evaluate(() => window.xinying.projects.list())).length, 3);
  const pickerScreenshot = path.join(directory, "official-project-picker.png");
  await page.locator('.official-project-picker').screenshot({ path: pickerScreenshot }); screenshots.push(pickerScreenshot);
  // A returned different session is a separate, explicit local adoption, never
  // an implicit successful restore. Exercise the real new UI/preload/IPC/service.
  const adoptionBefore = { projects: await page.evaluate(() => window.xinying.projects.list()), jobs: await page.evaluate(() => window.xinying.jobs.list()) };
  const adoptionOriginal = await page.evaluate(() => window.xinying.officialMcp.status());
  await app.evaluate(() => { const state = globalThis.officialFixture; state.context = { ...state.context, context_ref: "fixture-returned-adoption-ref", avp_session_id: "approved-adoption-session" }; });
  await page.getByRole("button", { name: "检查连接与接口", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "官方未返回原工作区/对话" }).waitFor();
  const adoptionButton = page.getByRole("button", { name: "采用返回的同项目对话…", exact: true });
  await adoptionButton.waitFor();
  const adoptionStart = (await app.evaluate(() => globalThis.officialFixture)).calls.length;
  await app.evaluate(() => { globalThis.officialFixture.dialogResponse = 0; });
  await adoptionButton.click();
  await page.getByText("已取消采用；原绑定保留，未请求核对或生成。", { exact: true }).waitFor();
  assert.equal((await app.evaluate(() => globalThis.officialFixture)).calls.length, adoptionStart);
  assert.equal((await page.evaluate(() => window.xinying.officialMcp.status())).sessionId, adoptionOriginal.sessionId);
  for (const [width, theme] of [[1120, "light"], [1440, "dark"]]) {
    await app.browserWindow(page).then(window => window.evaluate((window, width) => window.setSize(width, 1000), width));
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
    await adoptionButton.scrollIntoViewIfNeeded();
    const panel = page.locator('.official-mcp-panel').first();
    const sizing = await panel.evaluate(node => ({ width: node.clientWidth, scrollWidth: node.scrollWidth }));
    assert.ok(sizing.scrollWidth <= sizing.width + 1, "Adoption controls remain within panel");
    const adoptionScreenshot = path.join(directory, `official-context-adoption-${width}-${theme}.png`);
    await panel.screenshot({ path: adoptionScreenshot }); screenshots.push(adoptionScreenshot);
  }
  await app.evaluate(() => { globalThis.officialFixture.dialogResponse = 1; globalThis.officialFixture.context.avp_session_id = "third-session-not-approved"; });
  await adoptionButton.click();
  await page.getByRole("alert").filter({ hasText: "官方未确认已批准的同项目会话" }).waitFor();
  assert.equal((await page.evaluate(() => window.xinying.officialMcp.status())).sessionId, adoptionOriginal.sessionId);
  assert.equal((await app.evaluate(() => globalThis.officialFixture)).calls.length, adoptionStart + 1, "Changed target stops after the first read");
  await app.evaluate(() => { globalThis.officialFixture.context.avp_session_id = "approved-adoption-session"; });
  await page.getByRole("button", { name: "检查连接与接口", exact: true }).click();
  await page.getByRole("status", { name: "官方会话核对详情", exact: true }).filter({ hasText: "approved-adoption-session" }).waitFor();
  const adoptionCommitStart = (await app.evaluate(() => globalThis.officialFixture)).calls.length;
  await adoptionButton.click();
  await page.getByText("已核对并采用指定的同项目会话；未新建、上传或生成，原草稿和方案未改动。", { exact: true }).waitFor();
  const adopted = await page.evaluate(() => window.xinying.officialMcp.status());
  assert.equal(adopted.remoteProjectId, adoptionOriginal.remoteProjectId); assert.equal(adopted.sessionId, "approved-adoption-session");
  assert.equal(adopted.contextMismatch, undefined);
  const adoptionEnd = await app.evaluate(() => globalThis.officialFixture);
  assert.deepEqual(adoptionEnd.calls.slice(adoptionCommitStart).map(call => [call.name, call.contextRef]), [
    ["get_current_context", "new-directory-session"], ["get_current_context", "fixture-returned-adoption-ref"],
  ]);
  assert.equal(adoptionEnd.creates.length, fixture.creates.length); assert.equal(adoptionEnd.uploads.length, fixture.uploads.length);
  assert.deepEqual(await page.evaluate(() => window.xinying.projects.list()), adoptionBefore.projects);
  assert.deepEqual(await page.evaluate(() => window.xinying.jobs.list()), adoptionBefore.jobs);
  assert.deepEqual(errors, []);
  await page.evaluate(() => window.xinying.officialMcp.disconnect());
  assert.equal((await page.evaluate(() => window.xinying.officialMcp.status())).connected, false);
  evidence = { ok: true, desktopConnectionSettings: true, cancelPreservesConversation: true, explicitNewConversation: true, officialProjectSearchAndPagination: true, cancelledDirectoryImportPreserved: true, officialOnlyProjectBound: true, confirmedMcpConversationVisible: true, reselectMcpWithoutWebOrNewSession: true, conversationRefreshFailurePreserved: true,
    readOnlyModelDeclarationsThroughActualUiAndIpc: true, modelInspectionFourReadOnlyCalls: true, modelInspectionNoUploadCreateOrDraftChange: true,
    originalScopeCapabilityDiscoveryThroughUi: true, capabilityDiscoveryNoExecUploadSwitchOrDraftChange: true,
    boundedMediaRequestAndResponseDeclarationsThroughUi: true, mediaInspectionSixMetadataCallsOnly: true,
    unconditionalAndUnresolvedContractProjectionThroughUi: true, boundedProjectionReasonsThroughUi: true, projectionNoExtraRemoteCallsOrGeneration: true,
    propertyReferenceAndNullableProjectionThroughUi: true, scalarUnionProjectionThroughUi: true, exactMixedUnionProjectionThroughUi: true,
    explicitOriginalContextRecovery: true, recoveryCancellationNoRemoteRequest: true, recoveryMismatchPreservesBinding: true, recoveryExactIndependentReadback: true, recoveryNoUploadOrGeneration: true, recoveryTwoSizesTwoThemes: true,
    contextMismatchIdentityProjection: true, contextMismatchNoRebinding: true,
    explicitSameProjectSessionAdoption: true, adoptionCancelNoRemote: true, adoptionChangedTargetRejected: true,
    adoptionTwoIndependentReads: true, adoptionNoSwitchUploadOrGeneration: true, adoptionDraftsAndJobsPreserved: true,
    documentedHistoryThroughActualIpcWorkerAndSqlite: true, immutablePromptAndHistoryText: true, historyProvenanceEvents: true, compiledHistorySafety,
    cachedTakesDoNotRequireRuntime: true, corruptCacheStopsBeforeUploadFallbackOrPaidReplay: true, uploadRuntimeChecks: fixture.runtimeChecks.length,
    settingsRuntimeChecksObservedSeparately: fixture.statusRuntimeChecks.length,
    batchAcceptedWithoutWebpage: 2, confirmedUploads: 2, completeOrderedAudioPlaybackMetadata: true, explicitResultRefresh: true, imageAuditPreservedOnFallback: true, unknownReceiptNotReplayed: true, secureIpc: true, screenshot, realGenerations: 0 };
} catch (error) { failure = error;
} finally {
  if (app) {
    try { persistence = await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()); } catch (error) { failure ??= error; }
    await app.close().catch(error => { failure ??= error; }); nativeExit = await exited; if (nativeExit.code !== 0 || nativeExit.signal) failure ??= Error(`Native fixture exit: ${JSON.stringify(nativeExit)}`);
  }
  // Retain synthetic data and all attempt evidence, including failures.
}
if (!failure) try { assertFileHashes(root, before); } catch (error) { failure = error; }
if (failure) { attempt({ status: "failed", nativeExit, error: String(failure.stack ?? failure) }); throw failure; }
const report = { verifiedAt: new Date().toISOString(), ...evidence, persistence, nativeExit, hashes: before, screenshots,
  screenshotHashes: Object.fromEntries(screenshots.map(file => [file, sha256(fs.readFileSync(file))])),
  scope: "Actual compiled renderer, sandbox preload, trusted IPC, official service, worker and SQLite; OAuth, Runtime and remote MCP transport are synthetic. Not actual account, platform, upload or paid-generation acceptance." };
const reportSha256 = archive.report(report); attempt({ status: "passed", reportSha256, nativeExit }); console.log(JSON.stringify({ ...report, attemptId, startedAt, temporary: temp, reportFile }, null, 2));
