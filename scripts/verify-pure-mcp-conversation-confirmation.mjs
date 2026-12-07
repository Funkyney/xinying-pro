import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";

// Production preload/trusted IPC/consent closure/service/SQLite in a disposable
// host. OAuth, context responses and affirmative/cancel responses are synthetic.
// The final pending modal uses REAL Electron dialog.showMessageBox, cancelled
// by the real activity freeze. Never approves a real platform operation.
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.equal(process.platform, "win32");
assert.equal(process.env.XINYING_SMOKE_EXECUTABLE, undefined);
const reportPath = path.join(repo, "test-results/pure-mcp-conversation-confirmation-ui.json");
assert.equal(fs.existsSync(reportPath), false, "Preserve the previous acceptance report rather than replacing it");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-conversation-confirmation-"));
const attemptPath = path.join(repo, `test-results/pure-mcp-conversation-confirmation-attempt-${randomUUID()}.json`);
const paths = createAppPaths(temporary), database = new XinyingDatabase(paths.databasePath), core = new XinyingService(database, paths);
const project = core.createProject({ name: "会话确认隔离验收", prompt: "确认前提示词，不上传或生成。", platformProjectId: "fixture-catalog", platformWorkspaceId: "fixture-team",
  platformUrl: "https://blueaivideo.com/avpAgent?projectId=fixture-project&sessionId=fixture-original" });
database.close();
let app, terminal;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) { const value = await check(); if (value) return value; await delay(25); }
  throw Error(`Timed out waiting for ${label}`);
}
try {
  const env = { PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" };
  for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP"]) if (process.env[key]) env[key] = process.env[key];
  app = await electron.launch({ args: [path.join(repo, "scripts/fixtures/official-mcp-ui.cjs"), repo, temporary], cwd: temporary, env });
  terminal = new Promise(resolve => app.process().once("close", (code, signal) => resolve({ code, signal })));
  await app.firstWindow();
  await app.evaluate(({ dialog }, fixture) => {
    const host = globalThis.officialFixtureHost;
    const { OfficialOAuth, OFFICIAL_SCOPES } = host.load("main/official-mcp/oauth");
    const { OfficialMcpTransport } = host.load("main/official-mcp/transport");
    const { OfficialRuntime } = host.load("main/official-mcp/runtime");
    const { AppActivityGate } = host.load("main/app-activity");
    const handlers = host.load("main/ipc-handlers"), register = handlers.registerIpcHandlers;
    const originalDialog = dialog.showMessageBox.bind(dialog);
    const state = globalThis.conversationConfirmationFixture = { gate: new AppActivityGate(), mode: "cancel", dialogs: 0, newSessions: 0,
      nativeCalls: 0, nativeReturned: false, nativeAborted: false, pendingSignalPresent: false, acceptedClosures: 0,
      context: { context_ref: "fixture-original-context", project_id: "fixture-project", avp_session_id: "fixture-original", project_name: "隔离项目", mode: "capability" } };
    OfficialOAuth.prototype.connect = async function () { this.store.write({ clientId: "conversation-confirmation-fixture", accessToken: "synthetic-never-live", expiresAt: Date.now() + 3600000, scope: OFFICIAL_SCOPES }); };
    OfficialRuntime.prototype.available = async () => false;
    OfficialMcpTransport.prototype.callTool = async (name, args = {}) => {
      if (name === "get_current_context") return { active_context: state.context };
      if (name === "browse_contexts") return { items: [{ context_ref: "fixture-directory", project_id: "fixture-project", project_name: "隔离项目", group_id: "fixture-group", group_name: "组织", team_id: "fixture-team", team_name: "团队", space_type: "TEAM" }], page: args.page, page_size: args.page_size, total: 1, has_more: false };
      if (name === "switch_context" && args.new_session === true) {
        state.newSessions++; state.context = { ...state.context, context_ref: `fixture-context-${state.newSessions}`, avp_session_id: `fixture-new-${state.newSessions}` };
        return { active_context: state.context };
      }
      throw Error(`Unexpected operation in consent-only fixture: ${name}`);
    };
    handlers.registerIpcHandlers = (...args) => {
      state.core = args[1]; args[8] = state.gate;
      const official = args[7], prepare = official.prepareConversationCreation.bind(official);
      official.prepareConversationCreation = (...selection) => {
        const prepared = prepare(...selection), create = prepared.create;
        prepared.create = () => { state.acceptedClosures++; return create(); };
        return prepared;
      };
      return register(...args);
    };
    dialog.showMessageBox = async (parent, options) => {
      state.dialogs++; state.pendingSignalPresent = options.signal instanceof AbortSignal;
      if (state.mode === "cancel") return { response: 0, checkboxChecked: false };
      if (state.mode === "hold") return new Promise(resolve => { state.finishPending = response => { state.finishPending = null; resolve({ response, checkboxChecked: false }); }; });
      if (state.mode !== "native-cancel") throw Error("Unexpected synthetic native confirmation mode");
      state.nativeCalls++;
      options.signal.addEventListener("abort", () => { state.nativeAborted = true; }, { once: true });
      // A real unaccepted native modal must not outlive the host's quit freeze.
      const timer = setTimeout(() => state.gate.freeze(), 500);
      try { const result = await originalDialog(parent, options); state.nativeReturned = true; return result; }
      finally { clearTimeout(timer); }
    };
    return host.initialize();
  }, { projectId: project.id });
  let page;
  for (const candidate of app.windows()) if (await candidate.evaluate(() => Boolean(window.xinying)).catch(() => false)) page = candidate;
  assert.ok(page); page.setDefaultTimeout(10_000);
  await page.evaluate(() => window.xinying.officialMcp.connect());
  const selection = await page.evaluate(async () => (await window.xinying.officialMcp.projects()).items[0].contextRef);
  const cancelled = await page.evaluate(id => window.xinying.officialMcp.createConversation(id), project.id);
  assert.equal(cancelled.sessionId, "fixture-original");
  assert.equal(await app.evaluate(() => globalThis.conversationConfirmationFixture.newSessions), 0);

  await app.evaluate(() => { globalThis.conversationConfirmationFixture.mode = "hold"; });
  const accepted = page.evaluate(id => window.xinying.officialMcp.createConversation(id), project.id);
  await until(() => app.evaluate(() => Boolean(globalThis.conversationConfirmationFixture.finishPending)), "first held native response");
  const duplicate = await page.evaluate(async ref => {
    try { await window.xinying.officialMcp.createDirectoryConversation(ref); return { unexpectedlyAllowed: true }; }
    catch (error) { return { message: error.message }; }
  }, selection);
  assert.match(duplicate.message, /已有新建会话/);
  assert.equal(await app.evaluate(() => globalThis.conversationConfirmationFixture.dialogs), 2);
  await app.evaluate(() => globalThis.conversationConfirmationFixture.finishPending(1));
  assert.equal((await accepted).sessionId, "fixture-new-1");

  const stale = page.evaluate(async id => {
    try { await window.xinying.officialMcp.createConversation(id); return { unexpectedlyAllowed: true }; }
    catch (error) { return { message: error.message }; }
  }, project.id);
  await until(() => app.evaluate(() => Boolean(globalThis.conversationConfirmationFixture.finishPending)), "stale target confirmation");
  await app.evaluate((_electron, id) => {
    const state = globalThis.conversationConfirmationFixture;
    state.core.updateProject(id, { prompt: "确认期间编辑的新提示词必须保留。" }); state.finishPending(1);
  }, project.id);
  assert.match((await stale).message, /OFFICIAL_CONVERSATION_CONFIRMATION_CHANGED|原新建会话确认/);
  assert.equal(await app.evaluate(() => globalThis.conversationConfirmationFixture.newSessions), 1);

  await app.evaluate(() => { globalThis.conversationConfirmationFixture.mode = "native-cancel"; });
  const nativeCancelled = await page.evaluate(id => window.xinying.officialMcp.createConversation(id), project.id);
  assert.equal(nativeCancelled.sessionId, "fixture-new-1");
  const observation = await app.evaluate(async (_electron, id) => {
    const state = globalThis.conversationConfirmationFixture; await state.gate.drain();
    return { dialogs: state.dialogs, newSessions: state.newSessions, nativeCalls: state.nativeCalls,
      nativeReturned: state.nativeReturned, nativeAborted: state.nativeAborted, pendingSignalPresent: state.pendingSignalPresent,
      acceptedClosures: state.acceptedClosures, activityFrozen: state.gate.frozen, remainingActivity: state.gate.active,
      prompt: state.core.getProject(id).prompt, projectUrl: state.core.getProject(id).platformUrl };
  }, project.id);
  assert.deepEqual(observation, { dialogs: 4, newSessions: 1, nativeCalls: 1, nativeReturned: true, nativeAborted: true, pendingSignalPresent: true,
    acceptedClosures: 2, activityFrozen: true, remainingActivity: 0, prompt: "确认期间编辑的新提示词必须保留。",
    projectUrl: "https://blueaivideo.com/agentlab?projectId=fixture-project&sessionId=fixture-new-1&tab=generation" });
  const shutdown = await app.evaluate(() => globalThis.officialFixtureHost.shutdown());
  assert.deepEqual(shutdown.jobs, []); assert.equal(shutdown.network, 0); assert.equal(shutdown.subprocesses, 0);
  await app.close(); assert.deepEqual(await terminal, { code: 0, signal: null }); app = undefined;
  const reopened = new XinyingDatabase(paths.databasePath);
  try { assert.equal(new XinyingService(reopened, paths).getProject(project.id).prompt, observation.prompt); }
  finally { reopened.close(); }
  const report = { ok: true, platform: "win32", temporary, actualPreloadTrustedIpcServiceSqlite: true,
    syntheticOAuthAndPlatform: true, syntheticAffirmativeConfirmation: true, realNativeUnacceptedModal: true,
    realNativeModalCancelledByActivityFreeze: true, nativeVisibilityNotAsserted: true, sharedGateRejectedCrossEntryDuplicate: true,
    changedDraftStoppedBeforeRemoteCreate: true, finalNewSyntheticSessions: 1, sqliteReopened: true, originalUserProfilesRead: false,
    realNetwork: shutdown.network, subprocesses: shutdown.subprocesses, uploads: 0, realGenerations: 0, productionMainStarted: false };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), { flag: "wx" });
  fs.writeFileSync(attemptPath, JSON.stringify({ status: "passed", temporary, reportPath }, null, 2), { flag: "wx" }); console.log(JSON.stringify(report));
} catch (error) {
  fs.writeFileSync(attemptPath, JSON.stringify({ status: "failed", temporary, error: String(error.stack ?? error) }, null, 2), { flag: "wx" });
  throw error;
} finally {
  if (app) {
    await app.evaluate(async () => { const state = globalThis.conversationConfirmationFixture; state?.finishPending?.(0); state?.gate.freeze(); await state?.gate.drain(); }).catch(() => {});
    await app.evaluate(() => globalThis.officialFixtureHost.shutdown?.()).catch(() => {});
    await app.close().catch(() => {}); await terminal;
  }
}
