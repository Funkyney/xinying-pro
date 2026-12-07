import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";
import * as asar from "@electron/asar";
import { copyPureMcpPreviewHost, pureMcpPreviewLayout } from "./packaging/pure-mcp-preview-layout.mjs";
import { assertFileHashes, createAttemptArchive, fileHashes, sha256 } from "./lib/verifier-evidence.mjs";
import { waitForSnapshot } from "./lib/wait-for-snapshot.mjs";

// Production renderer, preload, trusted IPC, AI plan service, shared executor,
// official service and SQLite. ONLY OAuth, platform/Runtime, native picker and
// approval responses are fixtures. Never attach to or change a user's App.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.env.XINYING_SMOKE_EXECUTABLE, undefined);
assert.ok(process.argv.length === 2 || process.argv.length === 4 && process.argv[2] === "--package",
  "Usage: verify-pure-mcp-plan-replacement.mjs [--package <owned-local-preview-directory>]");
const packaged = process.argv.length === 4 ? pureMcpPreviewLayout(process.argv[3], repo) : null;
if (packaged) assert.equal(process.platform, "win32", "This business fixture has not been adapted to macOS");
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), packaged ? "xinying-preview-startup-" : "xinying-plan-replacement-"));
const archive = createAttemptArchive(repo, "pure-mcp-plan-replacement-ui", { attemptId: randomUUID(), startedAt: new Date().toISOString(), temporary });
const sourceFiles = ["scripts/verify-pure-mcp-plan-replacement.mjs", "scripts/fixtures/official-mcp-ui.cjs",
  "scripts/fixtures/pure-mcp-packaged-business.cjs", "scripts/packaging/pure-mcp-preview-layout.mjs", "scripts/lib/verifier-evidence.mjs", "scripts/lib/wait-for-snapshot.mjs"];
const sourceHashes = fileHashes(repo, sourceFiles);
const packageIdentity = packaged ? { executable: sha256(fs.readFileSync(packaged.executable)), asar: sha256(fs.readFileSync(packaged.archive)) } : null;
archive.attempt({ status: "preparing", packageIdentity, sourceHashes });
let copiedHost;
if (packaged) {
  const walk = folder => fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(folder, entry.name); assert.equal(entry.isSymbolicLink(), false);
    return entry.isDirectory() ? walk(file) : [file];
  });
  // Node-side seed/reopen uses checkout core: require ALL compiled bytes to
  // match the ASAR before relying on it to inspect packaged UI persistence.
  for (const root of ["dist", "dist-electron"]) for (const file of walk(path.join(repo, root))) {
    const relative = path.relative(repo, file);
    assert.equal(sha256(asar.extractFile(packaged.archive, relative)), sha256(fs.readFileSync(file)), `Stale packaged input: ${relative}`);
  }
  copiedHost = copyPureMcpPreviewHost(packaged, temporary);
  assert.equal(sha256(fs.readFileSync(copiedHost.executable)), packageIdentity.executable);
  fs.mkdirSync(copiedHost.fixtureApp, { recursive: true });
  fs.writeFileSync(path.join(copiedHost.fixtureApp, "package.json"), JSON.stringify({ name: "xinying-packaged-business-fixture", version: "1.0.0", main: "fixture.cjs" }), { flag: "wx" });
  fs.copyFileSync(path.join(repo, "scripts/fixtures/pure-mcp-packaged-business.cjs"), path.join(copiedHost.fixtureApp, "fixture.cjs"), fs.constants.COPYFILE_EXCL);
}
const content = path.join(temporary, "content"); fs.mkdirSync(content);
for (const [name, background] of [["scene.png", "#aabbaa"], ["marker.png", "#aa2233"], ["replacement.png", "#3344aa"]]) {
  await sharp({ create: { width: 240, height: 320, channels: 3, background } }).png().toFile(path.join(content, name));
}
const sourceContentHashes = fileHashes(content, ["scene.png", "marker.png", "replacement.png"]);
const paths = createAppPaths(temporary), database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths);
const project = core.createProject({ name: "方案人像替换隔离验收", prompt: "原工作台草稿，必须保留直到明确提交", modelName: "Seedance 2.5 全能参考",
  networkEnabled: false, smartBalance: true, autoPortraitAudit: true, audioEnabled: false, duration: 4, resolution: "480p", videoFormat: "mp4", aspectRatio: "9:16",
  platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team", platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-session" });
const [portrait] = core.syncPlatformPortraits([{ id: "replace-this-portrait", officialPortraitId: "old-approved-portrait", displayName: "原授权人像",
  previewUrl: "https://media.bluemediacdn.com/old.png", platformAssetId: "old-asset", mediaKind: "image", workspaceId: "fixture-team", available: true, lastSeenAt: new Date().toISOString() }]);
database.close();
let app, closed;
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
  archive.attempt({ status: "running", packageIdentity, sourceHashes });
  app = await electron.launch({ ...(copiedHost ? { executablePath: copiedHost.executable } : {}),
    args: copiedHost ? [`--fixture-package=${packaged.archive}`, `--fixture-root=${temporary}`, `--fixture-source=${repo}`]
      : [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env, timeout: 20000 });
  closed = new Promise(resolve => app.process().once("close", resolve)); await app.firstWindow();
  await app.evaluate(({ dialog }, input) => {
    const host = globalThis.officialFixtureHost;
    const expectEqual = (actual, expected) => { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error("Unexpected synthetic native-dialog contract"); };
    const { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialMcpTransport } = host.load("main/official-mcp/transport"), { OfficialRuntime } = host.load("main/official-mcp/runtime");
    const module = host.load("main/ai/service"), Original = module.AiDirectorService;
    const state = globalThis.replacementFixture = { creates: [], uploads: [], pickerCalls: 0, feeDialogs: 0, approve: false, webCalls: 0 };
    const context = { context_ref: "fixture-context", project_id: "fixture-project", avp_session_id: "fixture-session", mode: "capability", project_name: "隔离项目" };
    const model = { model_name: "Seedance 2.5 全能参考", model_variant: "doubao-seedance-2-5-260628:reference2video",
      agent_schema: { input_slots: [{ slot: "prompt", required: true }, { slot: "image", max_count: 30 }], params: {
        aspect: { options: ["9:16"] }, resolution: { options: ["480p"] }, duration: { options: [4] }, generateAudio: { supported: true, default: true },
        output_format: { supported: true, options: ["mp4"], default: "mp4" }, is_draft: { supported: true } } },
      function_list: [{ inner_task_type: "reference2video", inputConfig: { imageValidation: { maxSize: 30, formats: ["png"] } },
        outputConfig: { enhance_video_hd: { supported: true, default: true }, auto_portrait_audit: { supported: true, default: false },
          prompt_optimizer: { supported: false, default: null }, toolList: [{ type: "web_search", supported: true, default: false }] } }] };
    OfficialOAuth.prototype.connect = async function () { this.store.write({ clientId: "synthetic-client", accessToken: "synthetic-token", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES }); };
    OfficialRuntime.prototype.available = async () => true;
    OfficialRuntime.prototype.upload = async file => { state.uploads.push(file); return 8100 + state.uploads.length; };
    OfficialMcpTransport.prototype.callTool = async (name, args = {}) => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "create_runtime_lease") return { runtime_endpoint: "https://www.blueaivideo.com/runtime", runtime_lease: "synthetic-lease" };
      if (name === "blue_query_api_docs") {
        const api = args.api_code;
        if (api === "material_detail") return { data: { api_code: api, operation: "query", request_schema: { type: "object", properties: { material_id: { type: "integer", minimum: 1 } } },
          response_schema: { type: "object", properties: { data: { type: "object", properties: { material_id: { type: "integer", minimum: 1 }, material_type: { type: "string" } } } } } } };
        return { data: { api_code: api, operation: api === "t2v_session_task_create" ? "create" : "query", request_schema: { type: "object", properties:
          api === "model_list" ? { select_tag_list: {} } : api === "material_detail" ? { material_id: { type: "integer" } } :
            Object.fromEntries(["model_variant", "prompt", "aspect", "duration", "resolution", "generateAudio", "is_draft", "image"].map(key => [key, {}])) } } };
      }
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
      if (name === "blue_exec_api" && args.api_code === "material_detail") return { data: { material_id: args.body.material_id, material_type: "image", material_name: "synthetic reference", cdn_url: `https://media.bluemediacdn.com/material-${args.body.material_id}.png` } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        state.creates.push(structuredClone(args.body));
        return { data: { id: null, data: { base_task_id: 700000 + state.creates.length, project_id: context.project_id, avp_session_id: context.avp_session_id,
          auto_portrait_audit: { enabled: args.body.auto_portrait_audit }, task_data: { input_params: structuredClone(args.body) } } } };
      }
      throw Error("Unexpected fixture platform call; no web or live fallback permitted");
    };
    const { PlaywrightXinyingAdapter } = host.load("main/playwright-adapter");
    for (const method of ["submitGeneration", "generationCapabilities", "openPlatformProject", "reuseGeneration"]) PlaywrightXinyingAdapter.prototype[method] = async () => { state.webCalls++; throw Error("No webpage operation permitted"); };
    module.AiDirectorService = class extends Original {
      constructor(...args) {
        super(...args); const localCore = args[3];
        this.configureGenerationExecution(localCore, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 15000 });
        const conversation = this.store.create(input.projectId).conversation;
        this.workspace.grant(conversation.id, { root: input.content, mode: "read-only", cloudAnalysis: false, platformUpload: true });
        this.generationPlans.save(conversation.id, { prompt: "@图1 场景，@图2 人物，@图3 道具", count: 2,
          materials: [{ kind: "file", path: input.files.scene }, { kind: "platform-portrait", portraitId: input.portraitId }, { kind: "file", path: input.files.marker }] }, 0);
        state.conversationId = conversation.id;
      }
    };
    dialog.showOpenDialog = async (_window, options) => {
      expectEqual(options.title, "选择生成参考素材（仍受当前工作区权限限制）");
      expectEqual(options.properties, ["openFile"]); state.pickerCalls++;
      return { canceled: false, filePaths: [input.files.replacement] };
    };
    dialog.showMessageBox = async (_window, options) => {
      expectEqual(options.title, "确认心影生成（可能扣费）"); expectEqual(options.defaultId, 0); expectEqual(options.cancelId, 0);
      state.feeDialogs++; return { response: state.approve ? 1 : 0, checkboxChecked: false };
    };
    return host.initialize();
  }, { projectId: project.id, portraitId: portrait.id, content, files: { scene: path.join(content, "scene.png"), marker: path.join(content, "marker.png"), replacement: path.join(content, "replacement.png") } });
  const page = (await Promise.all(app.windows().map(async candidate => await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false) ? candidate : null))).find(Boolean);
  assert.ok(page); page.setDefaultTimeout(12000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(() => { window.planGestureKeys = []; document.addEventListener("keydown", event => { const item = { key: event.key, code: event.code, target: event.target?.getAttribute?.("aria-label") }; window.planGestureKeys.push(item); setTimeout(() => item.prevented = event.defaultPrevented, 0); }, true); });
  await page.evaluate(() => window.xinying.officialMcp.connect());
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  const panel = page.getByRole("region", { name: "可编辑生成方案", exact: true }); await panel.waitFor();
  const order = () => panel.locator('.ai-plan-materials > li').evaluateAll(rows => rows.map(row =>
    row.querySelector("input")?.value.split(/[\\/]/).at(-1) ?? row.querySelector('.ai-plan-material-main > span')?.textContent));
  const waitOrder = expected => waitForSnapshot(order, actual => JSON.stringify(actual) === JSON.stringify(expected), { label: "actual gesture material order" });
  const drag = async (from, to, cancel = null) => {
    await panel.locator('.ai-plan-materials').scrollIntoViewIfNeeded();
    const handle = panel.getByRole("button", { name: `预览素材${from}`, exact: true });
    const source = await handle.boundingBox(), target = await panel.locator('.ai-plan-materials > li').nth(to - 1).boundingBox();
    assert.ok(source && target); const x = source.x + source.width / 2, y = source.y + source.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    try {
      await page.mouse.move(x + 10, y, { steps: 3 });
      await panel.locator('.ai-plan-material-dragging').waitFor();
      assert.equal(await panel.getByRole("button", { name: "保存方案", exact: true }).isDisabled(), true);
      assert.equal(await panel.getByRole("button", { name: "确认生成", exact: true }).isDisabled(), true);
      await page.mouse.move(target.x + target.width / 2, target.y + source.height / 2, { steps: 12 });
      if (cancel === "escape") await page.keyboard.press("Escape");
      if (cancel === "outside") await page.mouse.move(2, 2, { steps: 8 });
    } finally { await page.mouse.up(); }
    await panel.locator('.ai-plan-material-dragging').waitFor({ state: "detached" });
    // PointerSensor deliberately suppresses the click produced by a drop for
    // 50ms. Separate the next independent UI action from that drop-click.
    await page.waitForTimeout(60);
    assert.equal(await page.locator(".ai-plan-material-preview").count(), 0, "A completed or cancelled drag must not open a preview");
  };
  await drag(3, 1);
  const portraitLabel = portrait.id;
  await waitOrder(["marker.png", "scene.png", portraitLabel]);
  await drag(2, 1, "escape"); await waitOrder(["marker.png", "scene.png", portraitLabel]);
  await drag(2, 1, "outside"); await waitOrder(["marker.png", "scene.png", portraitLabel]);
  const keyboardMove = async (index, direction) => {
    await panel.locator('.ai-plan-materials').scrollIntoViewIfNeeded();
    const handle = panel.getByRole("button", { name: `预览素材${index}`, exact: true });
    await handle.focus(); await page.keyboard.press(direction);
    const next = index + (direction === "ArrowLeft" ? -1 : 1);
    assert.equal(await panel.getByRole("button", { name: `预览素材${next}`, exact: true }).evaluate(node => document.activeElement === node), true,
      "Keyboard reorder must preserve focus on the material, not on its former position");
  };
  await keyboardMove(2, "ArrowRight"); await waitOrder(["marker.png", portraitLabel, "scene.png"]);
  await keyboardMove(3, "ArrowLeft"); await waitOrder(["marker.png", "scene.png", portraitLabel]);
  await panel.locator('.ai-plan-material-visual').nth(2).hover();
  await panel.getByRole("button", { name: "替换素材3", exact: true }).click();
  await panel.getByLabel("素材3路径", { exact: true }).waitFor({ state: "attached" });
  await drag(3, 2); await waitOrder(["marker.png", "replacement.png", "scene.png"]);
  const prompt = "  @图1 红色道具；@图2 新人物；@图3 场景。\n保留次序，不沿用旧人物授权。\n";
  await panel.getByRole("textbox", { name: "生成方案提示词", exact: true }).fill(prompt);
  assert.equal(await panel.getByRole("button", { name: "确认生成", exact: true }).isDisabled(), true);
  await panel.getByRole("button", { name: "保存方案", exact: true }).click();
  await panel.getByText("方案已保存在本机；未上传、未生成", { exact: true }).waitFor();
  await page.reload();
  await page.getByRole("button", { name: "更多", exact: true }).click(); await page.getByRole("button", { name: "AI 导演", exact: true }).click();
  await panel.waitFor();
  assert.equal(await panel.getByRole("textbox", { name: "生成方案提示词", exact: true }).inputValue(), prompt);
  const names = await panel.locator('.ai-plan-material-main input').evaluateAll(nodes => nodes.map(node => node.value.split(/[\\/]/).at(-1)));
  assert.deepEqual(names, ["marker.png", "replacement.png", "scene.png"]);
  const screenshots = [];
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    const file = path.join(archive.directory, `plan-replacement-${theme}.png`);
    await page.screenshot({ path: file, animations: "disabled" }); screenshots.push(file);
  }
  await panel.getByRole("button", { name: "确认生成", exact: true }).click();
  await panel.getByRole("alert").getByText("已取消生成，未上传或提交", { exact: true }).waitFor();
  assert.deepEqual(await app.evaluate(() => ({ uploads: globalThis.replacementFixture.uploads.length, creates: globalThis.replacementFixture.creates.length })), { uploads: 0, creates: 0 });
  await app.evaluate(() => { globalThis.replacementFixture.approve = true; });
  await panel.getByRole("button", { name: "确认生成", exact: true }).click();
  await panel.getByText("本版已提交，自动执行结束；如需新一批，请保存新版本后重新确认", { exact: true }).waitFor();
  const state = await app.evaluate(() => globalThis.replacementFixture);
  assert.equal(state.pickerCalls, 1); assert.equal(state.feeDialogs, 2); assert.equal(state.webCalls, 0);
  assert.equal(state.uploads.length, 3); assert.equal(state.creates.length, 2);
  const orderedContentHashes = names.map(name => sourceContentHashes[name]);
  assert.deepEqual(state.uploads.map(file => sha256(fs.readFileSync(file))), orderedContentHashes,
    "Actual upload bytes must follow the edited plan, not merely an ascending synthetic material ID");
  for (const body of state.creates) { assert.equal(body.prompt, prompt); assert.equal(body.auto_portrait_audit, true); assert.deepEqual(body.image, [8101, 8102, 8103].map(material_id => ({ material_id }))); }
  const submission = await page.evaluate(id => window.xinying.ai.generationSubmission(id), state.conversationId);
  assert.equal(submission.status, "submitted"); assert.equal(submission.successBoundary, "heart-generating");
  assert.deepEqual(submission.jobs.map(job => job.platformTaskId), ["official:700001", "official:700002"]);
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  await app.close(); await closed; app = undefined;
  const reopened = new XinyingDatabase(paths.databasePath);
  try {
    const localCore = new XinyingService(reopened, paths);
    assert.deepEqual(localCore.listPlatformPortraits("fixture-team").map(item => item.id), [portrait.id]);
    for (const job of localCore.listJobsByKind("generation")) {
      assert.deepEqual(job.parameters.platformPortraits, []);
      assert.deepEqual(job.parameters.materialOrder.map(key => job.references.find(reference => key === `reference:${reference.id}`)?.name), names);
      assert.deepEqual(job.parameters.materialOrder.map(key => job.references.find(reference => key === `reference:${reference.id}`)?.sha256), orderedContentHashes);
      assert.equal(job.promptSnapshot, prompt);
      const attempt = job.parameters.officialAttempt;
      assert.equal(attempt.state, "accepted");
      assert.deepEqual(attempt.body, state.creates[0]);
      assert.equal(attempt.requestDigest, sha256(JSON.stringify({ project: attempt.projectId, session: attempt.sessionId, body: attempt.body })));
    }
  } finally { reopened.close(); }
  assert.deepEqual(errors, []);
  assertFileHashes(repo, sourceHashes);
  assertFileHashes(content, sourceContentHashes);
  if (packaged) assert.deepEqual({ executable: sha256(fs.readFileSync(packaged.executable)), asar: sha256(fs.readFileSync(packaged.archive)) }, packageIdentity);
  const report = { ok: true, temporary, screenshots, actualRendererPreloadIpcAiPlanAndOfficialExecutor: true, portraitReplacementAndReordering: true,
    planReloadAndSqliteReopen: true, originalCloudPortraitPreserved: true, explicitAutoAudit: true, uploadCount: 3, independentReceipts: 2,
    nativePickerAndFeeDialogs: "synthetic responses, not OS or human approval acceptance", modelCalls: 0, realPlatformCalls: 0, actualPaidGeneration: false,
    exactOrderedIds: [8101, 8102, 8103], network: shutdown.network, subprocesses: shutdown.subprocesses, webCalls: state.webCalls,
    productionMainStarted: false, installedOrUserPreviewRead: false, appOwnOAuthVerified: false,
    actualPackagedExecutable: Boolean(packaged), copiedNativeHost: Boolean(copiedHost), actualPackagedRendererPreloadAndBusinessModules: Boolean(packaged),
    packageDirectory: packaged?.directory ?? null, packageIdentity, packageUnchanged: Boolean(packaged), sourceHashes,
    sourceOnly: !packaged, notOrdinaryUnwrappedLaunch: Boolean(packaged) };
  Object.assign(report, { originalReferenceBytesUnchanged: true, exactUploadContentOrderVerified: true,
    immutableSnapshotContentOrderVerified: true, acceptedRequestDigestVerified: true, orderedContentHashes,
    actualPointerDragNonadjacentAndReplacement: true, actualKeyboardReorder: true, actualEscapeAndOutsideDropCancellation: true,
    dragActionsCannotSaveOrSubmitMidGesture: true });
  const reportSha256 = archive.report(report);
  archive.attempt({ status: "passed", packageIdentity, sourceHashes, reportSha256 });
  console.log(JSON.stringify(report));
} catch (error) {
  if (app) {
    for (const [index, page] of app.windows().entries()) {
      await page.screenshot({ path: path.join(archive.directory, `failure-${index}.png`) }).catch(() => undefined);
      const snapshot = await page.evaluate(() => ({ active: document.activeElement?.outerHTML,
        dragging: document.querySelector('.ai-plan-material-dragging')?.outerHTML,
        keys: window.planGestureKeys, live: [...document.querySelectorAll('[role="status"], [aria-live]')].map(node => node.textContent) })).catch(() => null);
      fs.writeFileSync(path.join(archive.directory, `failure-${index}.json`), JSON.stringify(snapshot, null, 2), { flag: "wx" });
    }
  }
  archive.attempt({ status: "failed", packageIdentity, sourceHashes, error: String(error.stack ?? error) });
  throw error;
} finally {
  if (app) { await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => undefined); await app.close().catch(() => undefined); await closed; }
}
