// Run only with the actual package EXE in ELECTRON_RUN_AS_NODE mode. Electron
// window/dialog surfaces are fixture shims; no production app/main is started.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createHash } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const Module = require("node:module");
const childProcess = require("node:child_process");
const verifyConversationGeneration = require("./ai-conversation-assertions.cjs");
const verifyCreativeWorkflow = require("./ai-creative-workflow-assertions.cjs");
const verifyPreviewUpdater = require("./ai-preview-updater.cjs");

(async () => {
  assert.ok(process.versions.electron, "Use the actual packaged Electron executable");
  assert.equal(process.env.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(process.env.PATH, "");
  const [resources, temporary] = process.argv.slice(2);
  const asar = path.join(resources, "app.asar");
  const productionEntry = path.join(asar, "dist-electron/main/main.js");
  assert.ok(path.basename(temporary).startsWith("xinying-ai-conversation-"));
  // Electron's patched fs intentionally presents ASAR as a virtual directory.
  assert.ok(require("original-fs").statSync(asar).isFile());
  const content = path.join(temporary, "content"); fs.mkdirSync(content);
  const sharp = require(path.join(asar, "node_modules/sharp"));
  for (const [name, width, height, background] of [["second.png", 60, 90, "#427c91"], ["first.png", 90, 60, "#b48e67"]]) {
    await sharp({ create: { width, height, channels: 3, background } }).png().toFile(path.join(content, name));
  }
  let initialization, configuredUserData, networkBlockInstalled = false, fileProtocolHandler;
  const handlers = new Map(), windows = [], visibilityEvents = [];
  const app = Object.assign(new EventEmitter(), {
    setPath(name, directory) {
      assert.ok(["userData", "sessionData"].includes(name)); assert.equal(directory, path.join(temporary, name === "userData" ? "profile" : name));
      if (name === "userData") configuredUserData = directory;
    },
    setAppLogsPath(directory) { assert.equal(directory, path.join(temporary, "logs")); },
    whenReady: () => ({ then(callback) { initialization = Promise.resolve().then(callback); return initialization; } }),
    exit(code) { throw Error(`Fixture initialization failed (exit ${code})`); },
    quit() { throw Error("Unexpected native app quit; no real app is running"); },
  });
  class Window extends EventEmitter {
    constructor(options) {
      super(); windows.push(this);
      this.visible = options?.show !== false; this.minimized = false; this.focused = false;
      this.webContents = Object.assign(new EventEmitter(), { id: windows.length, mainFrame: { url: "" }, send() {} });
    }
    isDestroyed() { return false; }
    isMinimized() { return this.minimized; }
    isVisible() { return this.visible; }
    restore() { this.minimized = false; visibilityEvents.push("restore"); }
    show() { this.visible = true; visibilityEvents.push("show"); }
    focus() { assert.equal(this.visible, true); this.focused = true; visibilityEvents.push("focus"); }
    async loadURL(url) {
      assert.equal(url, pathToFileURL(path.join(asar, "dist/index.html")).href);
      assert.equal(typeof fileProtocolHandler, "function");
      const response = await fileProtocolHandler({ url });
      assert.equal(response.headers.get("content-type"), "text/html");
      assert.equal(await response.text(), "<title>Isolated conversation generation fixture</title>");
      this.webContents.mainFrame.url = url;
    }
  }
  const unexpected = () => { throw Error("Unexpected native operation in headless packaged fixture"); };
  const electron = { app, BrowserWindow: Window,
    dialog: { showMessageBox: unexpected, showOpenDialog: unexpected, showSaveDialog: unexpected },
    shell: { trashItem: unexpected },
    ipcMain: { handle(channel, callback) { assert.ok(!handlers.has(channel)); handlers.set(channel, callback); }, removeHandler(channel) { handlers.delete(channel); } },
    session: { defaultSession: { protocol: { handle(scheme, callback) {
      assert.equal(scheme, "file"); assert.equal(fileProtocolHandler, undefined); fileProtocolHandler = callback;
    } }, webRequest: { onBeforeRequest(callback) {
      callback({ url: "https://fixture.invalid/must-be-blocked" }, result => { assert.equal(result.cancel, true); networkBlockInstalled = true; });
    } } } },
  };
  const originalLoad = Module._load, originalArgv = process.argv, originalSpawn = childProcess.spawn;
  const engineChildren = [], engineExits = [];
  let result;
  try {
    childProcess.spawn = (binary, args, options) => {
      // The shared fixture additionally restricts the exact bundled binary,
      // private home/cwd, arguments and credential-free child environment.
      const child = originalSpawn(binary, args, options), index = engineChildren.length;
      engineChildren.push(child);
      child.once("close", (code, signal) => { engineExits.push({ index, executable: path.basename(binary), code, signal }); });
      return child;
    };
    Module._load = function(request, parent, isMain) {
      if (request === "electron") return electron;
      const resolved = Module._resolveFilename(request, parent, isMain);
      assert.notEqual(resolved, productionEntry, "Never start the production main or load real user/auth profiles");
      return originalLoad.call(this, request, parent, isMain);
    };
    process.argv = [process.execPath, path.join(__dirname, "ai-conversation-generation.cjs"), asar, temporary];
    require("./ai-conversation-generation.cjs");
    assert.ok(initialization, "Fixture must register its initialization");
    await initialization;
    assert.ok(globalThis.fixture); assert.ok(networkBlockInstalled);
    assert.equal(configuredUserData, path.join(temporary, "profile"));
    assert.equal(windows.length, 1); assert.ok(handlers.size > 30, "Actual production IPC must be registered");
    const { AI_MODEL } = require(path.join(asar, "dist-electron/shared/ai-contracts.js"));
    assert.equal(AI_MODEL, "gpt-6.1-sol");
    result = await verifyConversationGeneration((mode, replay = false) => globalThis.fixture.run(mode, replay));
    // Assert outside the dialog callback: production error handling must not
    // swallow an assertion and make a headless fixture appear successful.
    assert.equal(windows[0].visible, true); assert.equal(windows[0].focused, true);
    assert.deepEqual(visibilityEvents, ["show", "focus", "focus", "focus", "focus", "focus"]);
    const context = await globalThis.fixture.inspectContext();
    assert.equal(context.requests, 2); assert.equal(context.duplicatePlanSnapshotRemoved, true);
    assert.equal(context.canonicalProposalUnchanged, true); assert.equal(context.workbenchUnchanged, true);
    assert.equal(context.newJobs, 0); assert.equal(context.newDialogs, 0); assert.equal(context.newDispatches, 0);
    assert.ok(context.modelBytes < context.fullLocalBytes);
    const creativeWorkflow = verifyCreativeWorkflow(await globalThis.fixture.creativeWorkflow());
    const projectMediaWorkflow = await globalThis.fixture.projectMediaWorkflow();
    assert.deepEqual([projectMediaWorkflow.modelRequests, projectMediaWorkflow.nativeConfirmations, projectMediaWorkflow.generationConfirmations,
      projectMediaWorkflow.dispatches, projectMediaWorkflow.originalDownloads, projectMediaWorkflow.copies, projectMediaWorkflow.downloaded,
      projectMediaWorkflow.actualImagesReturned], [11, 2, 0, 0, 1, 2, 1, 2]);
    assert.deepEqual(projectMediaWorkflow.connectorApprovals, ["request_project_media", "request_project_media", "request_project_media"]);
    for (const key of ["sameNativeThread", "sourceAndWorkbenchUnchanged", "nextDraftAndPermissionsUnchanged", "replayCreatedNoFiles"])
      assert.equal(projectMediaWorkflow[key], true, key);
    assert.equal(projectMediaWorkflow.liveDownloadVerified, false);
    assert.ok(projectMediaWorkflow.receipts.every(receipt => receipt.status === "completed"));
    const runtimeResources = await globalThis.fixture.shutdown();
    assert.equal(runtimeResources.creativeWorkflowReopened, true); assert.equal(runtimeResources.projectMediaWorkflowReopened, true);
    assert.deepEqual(runtimeResources.observed, { modelRequests: 49, nativeConfirmations: 8, dispatches: 7, receiptInspections: 0 });
    assert.deepEqual(visibilityEvents, ["show", "focus", "focus", "focus", "focus", "focus", "focus"]);
    assert.ok(runtimeResources.engineLaunches > 0); assert.equal(runtimeResources.engineLaunches, runtimeResources.engineCloses);
    assert.equal(engineChildren.length, runtimeResources.engineLaunches); assert.equal(engineExits.length, engineChildren.length);
    assert.equal(handlers.size, 0, "Real IPC registrations must be released on shutdown");
    assert.ok(!require.cache[productionEntry]);
    const { bundledCodexBinary } = require(path.join(asar, "dist-electron/main/ai/security.js"));
    const engine = bundledCodexBinary();
    assert.ok(engine.startsWith(path.join(resources, "app.asar.unpacked") + path.sep));
    const packageMetadata = require(path.join(asar, "package.json")), packageVersion = packageMetadata.version;
    const localMcpPreview = packageMetadata.xinyingLocalPreview === "pure-mcp-local-v1";
    if (Object.hasOwn(packageMetadata, "xinyingLocalPreview")) assert.equal(localMcpPreview, true);
    const { IPC } = require(path.join(asar, "dist-electron/shared/ipc.js"));
    // This generic package probe also accepts public-version packages. Their
    // updater is intentionally not the AI-preview-only branch; do not turn a
    // release into a preview, suppress a real failing preview assertion, or
    // claim that production update/install has been tested by this fixture.
    const previewUpdater = localMcpPreview || /^\d+\.\d+\.\d+-local\.ai-client\.\d+$/.test(packageVersion)
      ? verifyPreviewUpdater(fs.readFileSync(path.join(asar, "dist-electron/main/app-updater.js"), "utf8"), packageVersion, IPC, { localPreview: localMcpPreview })
      : { verified: false, notApplicable: true, reason: "Public-version package: preview-only update gate is not applicable; production updater was not executed", productionUpdaterOperations: 0 };
    const buildHashes = Object.fromEntries(["service", "generation-submission", "tool-server", "ipc", "runtime", "text-approval", "generation-request-schema"]
      .map(name => [name, createHash("sha256").update(fs.readFileSync(path.join(asar, "dist-electron/main/ai", `${name}.js`))).digest("hex")]));
    result = { ok: true, ...result, context, creativeWorkflow, projectMediaWorkflow, resources: runtimeResources, engineExits,
      model: AI_MODEL, packageVersion, previewUpdater,
      buildHashes, confirmationWindowVisibility: { initiallyHidden: true, events: visibilityEvents, realNativeWindow: false },
      actualPackagedExecutable: true, actualBundledEngine: true, asarProductionModules: true,
      cleanPath: true, electronWindowAndDialogAreFixtures: true, providerIsFixture: true, platformIsFixture: true,
      liveApiVerified: false, liveGenerationVerified: false, productionMainStarted: false, installedUserProfileAccessed: false };
  } finally {
    try { await globalThis.fixture?.shutdown(); }
    finally { childProcess.spawn = originalSpawn; Module._load = originalLoad; process.argv = originalArgv; }
  }
  process.stdout.write(JSON.stringify(result) + "\n");
})().catch(error => { console.error(error); process.exitCode = 1; });
