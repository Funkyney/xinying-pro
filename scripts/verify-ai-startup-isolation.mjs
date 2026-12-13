import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Execute the actual compiled composition root in a VM with fail-closed
// dependency stubs. No Electron app, database, browser, model or platform starts.
// The extension manager and its filesystem operations are production code,
// confined by this harness to fresh synthetic homes, never the user's profile.
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const entry = path.join(root, "dist-electron/main/main.js");
const { CodexExtensionManager } = require(path.join(root, "dist-electron/main/codex-extension.js"));
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-startup-isolation-"));
const version = "0.5.13";

async function snapshot(directory) {
  const entries = [];
  async function visit(target) {
    const stat = await fs.promises.lstat(target, { bigint: true });
    entries.push({ path: path.relative(directory, target) || ".", directory: stat.isDirectory(),
      mtimeNs: stat.mtimeNs.toString(), mode: stat.mode.toString(),
      sha256: stat.isFile() ? createHash("sha256").update(await fs.promises.readFile(target)).digest("hex") : null });
    if (stat.isDirectory()) for (const name of (await fs.promises.readdir(target)).sort()) await visit(path.join(target, name));
  }
  if (fs.existsSync(directory)) await visit(directory);
  return entries;
}

async function verify(mode) {
  const preview = mode === "pure-mcp-preview";
  const packaged = preview || mode === "packaged-formal";
  const fixtureRoot = path.join(temporary, mode), codexHome = path.join(fixtureRoot, "external-codex");
  const bundle = path.join(fixtureRoot, "bundled", "xinying-pro-generate");
  await fs.promises.mkdir(bundle, { recursive: true });
  await fs.promises.writeFile(path.join(bundle, "SKILL.md"), "---\nname: xinying-pro-generate\ndescription: Synthetic startup isolation fixture\n---\n");
  const runtime = { appVersion: "0.5.12", appExecutable: process.execPath, cliEntry: path.join(fixtureRoot, "old-cli.js"),
    mcpEntry: path.join(fixtureRoot, "old-mcp.mjs"), bundledSkillPath: bundle, codexHome };
  if (mode === "managed-old") await new CodexExtensionManager(runtime).install();
  if (mode === "unmanaged") {
    await fs.promises.mkdir(path.join(codexHome, "skills", "xinying-pro-generate"), { recursive: true });
    await fs.promises.writeFile(path.join(codexHome, "skills", "xinying-pro-generate", "SKILL.md"), "custom synthetic skill\n");
    await fs.promises.writeFile(path.join(codexHome, "config.toml"), 'model = "synthetic-external-model"\n');
  }
  if (mode !== "absent") {
    await fs.promises.mkdir(path.join(codexHome, "sessions"), { recursive: true });
    await fs.promises.mkdir(path.join(codexHome, "skills", "xinying-pro-generate.backup-legacy"), { recursive: true });
    await fs.promises.writeFile(path.join(codexHome, "auth.json"), '{"fixture":"not-a-real-account"}\n');
    await fs.promises.writeFile(path.join(codexHome, "sessions", "fake.jsonl"), "synthetic conversation\n");
  }
  const before = await snapshot(codexHome);
  const environment = preview ? { XINYING_DATA_DIR: path.join(fixtureRoot, "stable-do-not-use"), XINYING_CDP_PORT: "9333", VITE_DEV_SERVER_URL: "http://127.0.0.1:5173" } : {};
  const appData = path.join(fixtureRoot, "app-data"), electronPaths = {}, switches = {};
  if (packaged) {
    fs.mkdirSync(appData, { recursive: true });
    fs.writeFileSync(path.join(fixtureRoot, "package.json"), JSON.stringify(preview ? { xinyingLocalPreview: "pure-mcp-local-v1" } : { version }));
  }
  const calls = { constructors: 0, status: 0, install: 0, update: 0, registered: 0, workerStarts: 0, quitRegistrations: 0,
    bundledSkills: 0, runtimePreparation: 0, windowShows: 0, mobileRegistryInstall: 0, mobileRegistryAttach: 0,
    mobileStart: 0, dshConstructors: 0, coverProtocol: 0, coverIpc: 0, videoAuthorizationEnable: 0 };
  const pending = [], errors = [], windows = [], startupOrder = [], skillManager = {};
  let manager, quitActions, activity; let rendererQuitCancels = 0;
  class FixtureExtensionManager extends CodexExtensionManager {
    constructor(options) { super({ ...options, codexHome, bundledSkillPath: bundle }); calls.constructors++; manager = this; }
    status() { calls.status++; return super.status(); }
    install(...args) { calls.install++; const result = super.install(...args); pending.push(result); return result; }
    updateManagedInstallation() { calls.update++; const result = super.updateManagedInstallation(); pending.push(result); return result; }
  }
  const app = Object.assign(new EventEmitter(), { setName() {}, requestSingleInstanceLock: () => {
    if (preview) { assert.equal(electronPaths.userData, path.join(appData, "xinying-pro-pure-mcp-local-preview", "electron-profile")); assert.equal(electronPaths.sessionData, electronPaths.userData); }
    return true;
  }, quit() { errors.push("unexpected quit"); }, getPath(name) { assert.equal(name, "appData"); return appData; }, setPath(name, value) { electronPaths[name] = value; },
    commandLine: { appendSwitch(name, value) { switches[name] = value; } }, whenReady: () => {
      if (preview) { assert.equal(switches["remote-debugging-port"], "0"); fs.writeFileSync(path.join(electronPaths.userData, "DevToolsActivePort"), "23456\n/devtools/browser/synthetic-owned-browser\n"); }
      return Promise.resolve();
    }, isPackaged: packaged, getAppPath: () => fixtureRoot, getVersion: () => preview ? "1.0.0" : version });
  class Window extends EventEmitter {
    static getAllWindows() { return windows; }
    constructor() { super(); windows.push(this); this.webContents = Object.assign(new EventEmitter(), {
      isDestroyed: () => false, send() {}, setWindowOpenHandler() {},
    }); }
    isDestroyed() { return false; }
    show() { calls.windowShows++; }
    loadFile() { startupOrder.push("renderer-load"); return Promise.resolve(); }
    loadURL() { startupOrder.push("renderer-load"); return Promise.resolve(); }
  }
  class CoreService {
    videoAuthorizations = { enable() { calls.videoAuthorizationEnable++; } };
    recoverInterruptedJobs() {}
  }
  class TypeSafe { pageRecoveryAdvisor() {} recoveryAdvisor() {} }
  class Director {
    skillManager = skillManager;
    generationSubmissions = { configureReceipts() {} };
    generationTargets = { configure() {} };
    chatGenerations = { configureImageEditPreflight() {} };
    configureGenerationCapabilities() {}
    configureGenerationExecution() {}
  }
  const stubs = {
    electron: { app, BrowserWindow: Window, dialog: { showErrorBox: (...args) => errors.push(args) }, net: {}, protocol: { registerSchemesAsPrivileged() {}, handle() {} }, safeStorage: {}, shell: {},
      ipcMain: { removeHandler() {}, handle() {} } },
    "../core/paths": { createAppPaths: () => {
      if (preview) assert.equal(environment.XINYING_DATA_DIR, path.join(appData, "xinying-pro-pure-mcp-local-preview", "data"));
      const dataDir = environment.XINYING_DATA_DIR ?? path.join(fixtureRoot, "pro-data");
      return { dataDir, databasePath: path.join(dataDir, "fixture.sqlite"), outputsDir: path.join(fixtureRoot, "outputs") };
    } },
    "../core/database": { XinyingDatabase: class {} }, "../core/service": { XinyingService: CoreService },
    "./selector-pack": { loadSelectorPack: () => ({}) }, "./platform-view": { PlatformViewManager: class {} },
    "./playwright-adapter": { PlaywrightXinyingAdapter: class {} },
    "./web-submission-recovery": { recordWebSubmissionCheckpoint() { throw Error("unexpected submission checkpoint at startup"); } },
    "./job-worker": { JobWorker: class { start() { calls.workerStarts++; } } }, "./typesafe-service": { TypeSafeService: TypeSafe },
    "./ipc-handlers": { registerIpcHandlers: (...args) => { calls.registered++; assert.equal(args[3], manager); } },
    "./app-updater": { registerAppUpdater(_window, _handoff, options) { assert.equal(options.localPreview, preview); } }, "../shared/ipc": { IPC: {} },
    "../shared/automation-port": { reserveAutomationPort: () => 0 },
    "./codex-extension": { CodexExtensionManager: FixtureExtensionManager }, "./output-pipe": { guardClosedOutputPipe() {} },
    "./dsh-extension": { DshExtensionManager: class { constructor() { calls.dshConstructors++; } } },
    "./mobile-access/ipc-registry": { xinyingIpcRegistry: {
      install() { calls.mobileRegistryInstall++; }, attachWebContents() { calls.mobileRegistryAttach++; },
    } },
    "./mobile-access/embedded-dsh-mobile": { EmbeddedMobileAccessHost: class {
      start() { calls.mobileStart++; return Promise.resolve(); }
      shutdown() { throw Error("unexpected mobile shutdown at startup"); }
    } },
    "./ai/permissions": { isTrustedAiFrame() { throw Error("unexpected mobile IPC invocation at startup"); } },
    "./home-cover-service": { HomeCoverService: class {} },
    "./home-cover-ipc": {
      registerHomeCoverProtocol() { calls.coverProtocol++; }, registerHomeCoverIpc() { calls.coverIpc++; return () => {}; },
    },
    "../shared/home-cover": { HOME_COVER_SCHEME: "xinying-home-cover" },
    "./local-video-response": { localVideoResponse() { throw Error("unexpected media access"); } },
    "./official-mcp/oauth": { OfficialOAuth: class {} }, "./official-mcp/credential-store": { officialCredentialStore: () => ({}) },
    "./official-mcp/service": { OfficialMcpService: class {
      prepareRuntime() {
        calls.runtimePreparation++; startupOrder.push("runtime-setup");
        // Never settle: the compiled startup must still load/show its window
        // and start its worker without awaiting component preparation.
        return new Promise(() => {});
      }
    } }, "./ai/service": { AiDirectorService: Director },
    "./ai/bundled-skills": { prepareBundledSkills(manager, resources) {
      assert.equal(manager, skillManager);
      assert.equal(resources, path.join(fixtureRoot, "resources"));
      calls.bundledSkills++; startupOrder.push("bundled-skills");
    } },
    "./ai/runtime": { AiRuntime: class {} }, "./ai/store": { AiStore: class {} },
    "./ai/ipc": { registerAiIpc: () => () => {} }, "./app-quit": { AppQuitCoordinator: class { waiting = false; constructor(actions) { quitActions = actions; } } },
    "./app-activity": { AppActivityGate: class { frozen = false; constructor() { activity = this; } } },
    "./renderer-quit": { RendererQuitBarrier: class { cancel() { rendererQuitCancels++; } },
      registerRendererQuitRequest(window, request) {
        assert.equal(window, windows[0]); assert.equal(typeof request, "function"); calls.quitRegistrations++;
        return () => {};
      } },
    "./app-drain": { AppDrainError: class extends Error {}, drainAppResources() { throw Error("unexpected resource drain at startup"); } },
    "./app-window-visibility": { revealAppWindow() { throw Error("unexpected existing-window activation at startup"); } },
    "./managed-backup-ipc": { ManagedBackupExitError: class extends Error {}, registerManagedBackupIpc() {} },
    "./ai/generation-target": { projectGenerationTarget: () => { throw Error("unexpected target selection"); } },
    "../shared/local-preview-profile": require(path.join(root, "dist-electron/shared/local-preview-profile.js")),
    "../shared/production-profile": require(path.join(root, "dist-electron/shared/production-profile.js")),
  };
  const exports = {};
  vm.runInNewContext(await fs.promises.readFile(entry, "utf8"), {
    exports, module: { exports }, __filename: entry, __dirname: path.dirname(entry),
    process: { stdout: {}, stderr: {}, execPath: process.execPath, argv: [], env: environment, resourcesPath: path.join(fixtureRoot, "resources"), exit() { throw Error("unexpected startup exit"); } },
    require: name => {
      if (name === "node:path" || name === "node:url") return require(name);
      if (Object.hasOwn(stubs, name)) return stubs[name];
      throw Error(`Startup dependency not isolated: ${name}`);
    },
  }, { filename: entry, timeout: 10_000 });
  await new Promise(resolve => setImmediate(resolve));
  for (const window of windows) window.emit("ready-to-show");
  await Promise.allSettled(pending);
  assert.deepEqual(errors, []);
  assert.equal(windows.length, 1); assert.equal(calls.registered, 1); assert.equal(calls.workerStarts, 1); assert.equal(calls.constructors, 1);
  assert.equal(calls.quitRegistrations, 1);
  assert.equal(calls.windowShows, 1);
  assert.equal(calls.videoAuthorizationEnable, 1);
  assert.deepEqual({ registryInstall: calls.mobileRegistryInstall, registryAttach: calls.mobileRegistryAttach,
    mobileStart: calls.mobileStart, dshConstructors: calls.dshConstructors, coverProtocol: calls.coverProtocol, coverIpc: calls.coverIpc },
  { registryInstall: 1, registryAttach: 1, mobileStart: 1, dshConstructors: 1, coverProtocol: 1, coverIpc: 1 });
  assert.equal(calls.bundledSkills, packaged ? 1 : 0);
  assert.equal(calls.runtimePreparation, packaged ? 1 : 0);
  assert.deepEqual(startupOrder, packaged ? ["bundled-skills", "runtime-setup", "renderer-load"] : ["renderer-load"]);
  assert.deepEqual({ status: calls.status, install: calls.install, update: calls.update }, { status: 0, install: 0, update: 0 });
  assert.deepEqual(await snapshot(codexHome), before, "ordinary startup changed external files");
  // Exercise the compiled composition root's real failure callback: backup
  // flush failure must restore interaction, but never add a second modal over
  // the dedicated return/exit sheet. Ordinary quit failures still need feedback.
  quitActions.failed(new stubs["./managed-backup-ipc"].ManagedBackupExitError("synthetic flush failure"));
  assert.equal(rendererQuitCancels, 1); assert.deepEqual(errors, []);
  activity.frozen = true;
  quitActions.failed(new stubs["./managed-backup-ipc"].ManagedBackupExitError("synthetic drain failure"));
  assert.equal(rendererQuitCancels, 1); assert.deepEqual(errors, []);
  quitActions.failed(Error("synthetic ordinary quit failure"));
  assert.equal(errors.length, 1); assert.match(errors[0][1], /新操作已暂停/); errors.length = 0;
  activity.frozen = false;
  const startupCalls = { ...calls };
  const status = await manager.status();
  if (preview) {
    assert.equal(status.state, "disabled"); assert.equal(status.skillPath, "");
    assert.equal(await manager.updateManagedInstallation(), null); await assert.rejects(manager.install(true), /不安装外部/);
    assert.deepEqual(await snapshot(codexHome), before);
    assert.equal(environment.XINYING_DISABLE_AUTO_UPDATE, "1"); assert.equal(environment.XINYING_CDP_PORT, undefined); assert.equal(environment.VITE_DEV_SERVER_URL, undefined);
    assert.equal(fs.existsSync(path.join(fixtureRoot, "stable-do-not-use")), false);
    return { mode, startupCalls, embeddedPreviewProfileBeforeLockAndDatabase: true, dynamicPortAndNoInheritedDevServer: true,
      previewUpdaterPolicyWired: true, externalExtensionDisabled: true, externalEntriesUnchanged: before.length, electronAndPortReceiptAreSynthetic: true,
      bundledSkillsUseOnlyAppResources: true, pendingRuntimePreparationDoesNotBlockWindowOrWorker: true };
  }
  assert.equal(status.state, mode === "managed-old" ? "update-available" : ["absent", "packaged-formal"].includes(mode) ? "not-installed" : "conflict");
  assert.deepEqual(await snapshot(codexHome), before, "read-only status changed external files");
  if (mode === "unmanaged") {
    await assert.rejects(manager.install(), /请确认备份/);
    assert.deepEqual(await snapshot(codexHome), before);
  }
  const installed = await manager.install(mode === "unmanaged");
  assert.equal(installed.state, "installed"); assert.equal(installed.installedVersion, version);
  if (mode === "unmanaged") assert.equal(await fs.promises.readFile(path.join(installed.backupPath, "SKILL.md"), "utf8"), "custom synthetic skill\n");
  if (mode !== "absent") {
    assert.equal(await fs.promises.readFile(path.join(codexHome, "auth.json"), "utf8"), '{"fixture":"not-a-real-account"}\n');
    assert.equal(await fs.promises.readFile(path.join(codexHome, "sessions", "fake.jsonl"), "utf8"), "synthetic conversation\n");
  }
  return { mode, startupCalls, externalEntriesUnchanged: before.length, explicitStatus: status.state, explicitInstall: installed.state,
    unmanagedBackupVerified: mode === "unmanaged", accountAndHistoryAreSynthetic: true,
    ...(packaged ? { bundledSkillsUseOnlyAppResources: true, pendingRuntimePreparationDoesNotBlockWindowOrWorker: true } : {}),
    backupFailureFeedback: { preFreezeInteractionRestored: true, pausedQueuesNotRestarted: true, noDuplicateModal: true, ordinaryQuitFailureStillShown: true } };
}

try {
  const outcomes = [];
  for (const mode of ["absent", "managed-old", "unmanaged", "packaged-formal", "pure-mcp-preview"]) outcomes.push(await verify(mode));
  const report = { verifiedAt: new Date().toISOString(), outcomes,
    buildHashes: Object.fromEntries(["main", "codex-extension", "ipc-handlers"].map(name => [name, createHash("sha256").update(fs.readFileSync(path.join(path.dirname(entry), `${name}.js`))).digest("hex")])),
    verifierSha256: createHash("sha256").update(fs.readFileSync(fileURLToPath(import.meta.url))).digest("hex"),
    compiledCompositionRootExecutedInVm: true, electronAndOtherStartupServicesAreStubs: true, extensionManagerIsProduction: true,
    mobileHostAndHomeCoverAreStubs: true, realMobileServerStarted: false,
    realExternalProfileAccessed: false, productionElectronStarted: false, realApiOrPlatformRequests: 0 };
  fs.mkdirSync(path.join(root, "test-results"), { recursive: true });
  fs.writeFileSync(path.join(root, "test-results/ai-startup-isolation.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  assert.equal(path.dirname(temporary), os.tmpdir()); assert.ok(path.basename(temporary).startsWith("xinying-startup-isolation-"));
  await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
