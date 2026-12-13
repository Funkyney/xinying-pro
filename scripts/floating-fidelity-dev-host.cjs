"use strict";

// Explicit, source-only OFFLINE visual QA launcher. Never imported by product.
// Run after building the real app:
// electron scripts/floating-fidelity-dev-host.cjs --floating-fidelity-qa --suite-fixtures
const fs = require("node:fs");
const path = require("node:path");

const title = "心影Pro · Floating UI 对照验收（合成测试数据）";
const dimensions = Object.freeze({ width: 1600, height: 1000 });

function qaWindowPresentation(argv) {
  const windowTitle = argv.includes("--models-cover-fixture") ? "心影Pro · 模型与封面离线验收（UI合成）"
    : argv.includes("--history-cards-fixture") ? "心影Pro · 历史卡片回归（UI合成数据）" : title;
  return argv.includes("--compact-window")
    ? { width: 1120, height: 720, title: `${windowTitle} · 紧凑窗口` }
    : { ...dimensions, title: windowTitle };
}

function applyModelsCoverMotionPreference(app, argv, isPackaged) {
  if (!argv.includes("--models-cover-reduced-motion")) return null;
  require("./models-cover-ui-fixture.cjs").assertModelsCoverOptIn(argv, isPackaged);
  if (app.isReady()) throw Error("Source-only motion preference must be selected before Electron ready");
  app.commandLine.appendSwitch("force-prefers-reduced-motion");
  return { kind: "isolated-chromium-forced-prefers-reduced-motion", sourceOnly: true,
    nativeOsPreferenceTested: false, physicalMacTested: false };
}

function assertExplicitQa(argv, isPackaged) {
  if (isPackaged || !argv.includes("--floating-fidelity-qa") || !argv.includes("--suite-fixtures")) {
    throw Error("Source-only Floating QA requires --floating-fidelity-qa AND --suite-fixtures");
  }
}

function shouldLaunch(argv, electronVersion, isNodeEntry, filename = __filename) {
  // Electron's CommonJS bootstrap need not set require.main to this module.
  // A require/import from any other entry remains inert, even under Electron.
  return isNodeEntry || Boolean(electronVersion && argv[1]
    && path.resolve(argv[1]) === path.resolve(filename)
    && argv.includes("--floating-fidelity-qa") && argv.includes("--suite-fixtures"));
}

function sanitizeQaEnvironment(env, ticket) {
  // Do not read or log inherited secrets. All external agent/app overrides are
  // discarded before replacing the few allowed paths with this new ticket.
  for (const key of Object.keys(env)) {
    if (/^(?:CODEX_|DSH_|XINYING_|OPENAI_|ANTHROPIC_|GOOGLE_|GEMINI_|TYPESAFE_|VITE_)/i.test(key)
      || /(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|COOKIE|AUTHORIZATION)/i.test(key)
      || /^(?:NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ELECTRON_EXTRA_LAUNCH_ARGS)$/i.test(key)) delete env[key];
  }
  Object.assign(env, {
    XINYING_DATA_DIR: ticket.dataDir,
    CODEX_HOME: ticket.codexHome,
    DSH_HOME: ticket.dshHome,
    APPDATA: ticket.appDataDir,
    XINYING_DISABLE_AUTO_UPDATE: "1",
  });
}

function verifyFloatingBuild(repo) {
  const dist = path.join(repo, "dist");
  const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  const assets = [...html.matchAll(/(?:src|href)=["']\.\/assets\/([^"']+\.js)["']/g)].map(match => match[1]);
  if (!assets.length) throw Error("Build the actual product renderer before Floating QA");
  let floating = false;
  for (const asset of assets) {
    if (!/^[A-Za-z0-9_.-]+\.js$/.test(asset)) throw Error("Unsafe product renderer asset path");
    const file = path.join(dist, "assets", asset);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error("Product renderer asset must be an ordinary local file");
    const source = fs.readFileSync(file, "utf8");
    if (/dataset\.design\s*=\s*["'\x60]floating["'\x60]/.test(source)) floating = true;
  }
  if (!floating) throw Error("Current product build is not the approved Floating renderer");
  const main = path.join(repo, "dist-electron", "main", "main.js");
  if (!fs.statSync(main).isFile()) throw Error("Build the actual product main process before Floating QA");
  return { main, renderer: path.join(dist, "index.html"), assets };
}

function blockNetwork(current, fixtureRedirects) {
  current.webRequest.onBeforeRequest((details, done) => {
    // Optional source-only history fixture URLs are redirected BEFORE network;
    // no remote request is allowed and unknown URLs retain the default denial.
    if (fixtureRedirects && Object.hasOwn(fixtureRedirects, details.url)) {
      done({ redirectURL: fixtureRedirects[details.url] });
      return;
    }
    done({ cancel: /^(?:https?|wss?|ftps?):/i.test(details.url) });
  });
  current.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  current.setPermissionCheckHandler(() => false);
}

function applyWindowPresentation(window, presentation = qaWindowPresentation([]), lifecycle = () => {}) {
  window.setSize(presentation.width, presentation.height);
  window.setTitle(presentation.title);
  window.on("page-title-updated", event => event.preventDefault());
  const reveal = event => {
    if (window.isDestroyed?.()) return;
    if (window.isMinimized?.()) window.restore?.();
    // Product windows intentionally start hidden. QA must not depend solely on
    // the first paint event (or the shell's initial hidden startup state).
    window.show?.();
    lifecycle(event);
  };
  window.webContents.on("did-finish-load", () => {
    window.setTitle(presentation.title);
    reveal("did-finish-load");
  });
  window.on("ready-to-show", () => reveal("ready-to-show"));
  window.on("show", () => lifecycle("show"));
  window.on("hide", () => lifecycle("hide"));
  window.on("unresponsive", () => lifecycle("unresponsive"));
  window.webContents.on("did-start-loading", () => lifecycle("did-start-loading"));
  window.webContents.on("did-fail-load", (_event, code, _description, _url, isMainFrame) => lifecycle("did-fail-load", { code, isMainFrame }));
  window.webContents.on("render-process-gone", (_event, details) => lifecycle("render-process-gone", { reason: details.reason, exitCode: details.exitCode }));
  lifecycle("presentation-applied");
  return { observeLifecycle(listener) { lifecycle = listener; lifecycle("presentation-applied"); } };
}

async function launch() {
  const { app, session, ipcMain } = require("electron");
  assertExplicitQa(process.argv, app.isPackaged);
  const presentation = qaWindowPresentation(process.argv);
  const repo = path.resolve(__dirname, "..");
  const build = verifyFloatingBuild(repo);
  const fixtures = require("./suite-ui-fixtures.cjs");
  const ticket = fixtures.createSuiteUiFixtureRoot({ confirmOfflineOnly: true });
  let historyCards, modelsCover;
  let failed = false;
  const fail = error => {
    if (failed) return;
    failed = true;
    // Diagnostic details may include local filenames: keep them in this new
    // owned root, never in an original app/profile or inherited log location.
    fs.appendFileSync(path.join(ticket.root, "floating-host-error.log"), String(error?.stack || error) + "\n", { mode: 0o600 });
    process.stderr.write(JSON.stringify({ floatingFidelityQaFailed: true, pid: process.pid, root: ticket.root }) + "\n");
    app.exit(1);
  };
  process.on("uncaughtException", fail);
  process.on("unhandledRejection", fail);
  try {
    sanitizeQaEnvironment(process.env, ticket);
    app.setPath("appData", ticket.appDataDir);
    app.setPath("userData", ticket.profileDir);
    app.setPath("sessionData", ticket.sessionDir);
    app.setAppLogsPath(ticket.logsDir);
    app.getAppPath = () => repo;
    const motionPreference = applyModelsCoverMotionPreference(app, process.argv, app.isPackaged);
    if (process.argv.includes("--software-rendering")) app.disableHardwareAcceleration();
    app.on("session-created", current => blockNetwork(current, historyCards?.redirects));
    app.whenReady().then(() => blockNetwork(session.defaultSession, historyCards?.redirects)).catch(fail);
    app.on("browser-window-created", (_event, window) => {
      applyWindowPresentation(window, presentation).observeLifecycle((event, detail) => {
        // Only this new isolated root receives bounded native lifecycle data;
        // no renderer messages, URLs, credentials, user files or profiles.
        const destroyed = window.isDestroyed();
        fs.appendFileSync(path.join(ticket.root, "floating-native-lifecycle.jsonl"), JSON.stringify({
          at: new Date().toISOString(), pid: process.pid, event,
          destroyed, visible: !destroyed && window.isVisible(), minimized: !destroyed && window.isMinimized(),
          ...(detail || {}),
        }) + "\n", { mode: 0o600 });
      });
      if (historyCards) require("./history-cards-ui-fixture.cjs").installHistoryCardsFixture(ipcMain, window, historyCards);
      if (modelsCover) require("./models-cover-ui-fixture.cjs").installModelsCoverFixture(ipcMain, window, modelsCover);
    });

    // The real main has its own loopback automation listener. Select a fresh
    // unused port instead of inheriting or connecting to a running app's port.
    // This host contains no automation/browser client or visual capture calls.
    const net = require("node:net");
    const port = await new Promise((resolve, reject) => {
      const reservation = net.createServer();
      reservation.once("error", reject);
      reservation.listen(0, "127.0.0.1", () => {
        const selected = reservation.address().port;
        reservation.close(error => error ? reject(error) : resolve(selected));
      });
    });
    process.env.XINYING_CDP_PORT = String(port);
    // Privileged local media schemes are registered by the unmodified real
    // main. Refuse a late start instead of loading it after Electron is ready.
    if (app.isReady()) throw Error("Floating QA host initialized too late; real main was not loaded");
    const seeded = fixtures.seedSuiteUiFixtures(ticket, { confirmOfflineOnly: true, rendererNetworkBlockedByHost: true });
    if (process.argv.includes("--history-cards-fixture")) {
      historyCards = require("./history-cards-ui-fixture.cjs").createHistoryCardsFixture({
        argv: process.argv, isPackaged: app.isPackaged, ticket, seeded,
        entryPath: build.renderer, networkDenied: true,
      });
    }
    if (process.argv.includes("--models-cover-fixture")) {
      modelsCover = require("./models-cover-ui-fixture.cjs").createModelsCoverFixture({
        argv: process.argv, isPackaged: app.isPackaged, ticket, seeded,
        entryPath: build.renderer, networkDenied: true,
      });
    }
    const report = {
      kind: "floating-ui-offline-synthetic-qa", pid: process.pid, root: ticket.root,
      ...presentation, renderer: build.renderer, rendererAssets: build.assets,
      dataDir: ticket.dataDir, profileDir: ticket.profileDir, sessionDir: ticket.sessionDir,
      logsDir: ticket.logsDir, codexHome: ticket.codexHome, dshHome: ticket.dshHome,
      rendererNetworkDenied: true, mainFetchDenied: true, autoUpdateDisabled: true,
      completedSyntheticJobs: seeded.completedSyntheticJobs, activeJobs: seeded.activeJobs,
      credentialsReadOrCopied: false, oauthOrOfficialContextSeeded: false,
      uploads: 0, realGenerations: 0, originalProfileOpened: false,
      ...(historyCards ? { syntheticHistoryCards: historyCards.report } : {}),
      ...(modelsCover ? { syntheticModelsAndCover: modelsCover.report } : {}),
      ...(motionPreference ? { motionPreference } : {}),
    };
    fs.writeFileSync(path.join(ticket.root, "floating-fidelity-host.json"), JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    process.stdout.write(JSON.stringify({ startingFloatingFidelityQa: true, pid: process.pid, root: ticket.root }) + "\n");
    require(build.main);
  } catch (error) { fail(error); }
}

module.exports = { assertExplicitQa, shouldLaunch, qaWindowPresentation, applyModelsCoverMotionPreference, sanitizeQaEnvironment, verifyFloatingBuild, blockNetwork, applyWindowPresentation, title, dimensions };
if (shouldLaunch(process.argv, process.versions.electron, require.main === module)) launch().catch(() => {
  // Failures before a fresh root exists must not create logs in a user path.
  process.stderr.write("Floating QA not started; explicit flags and current source build are required.\n");
  process.exitCode = 1;
  if (process.versions.electron) require("electron").app.exit(1);
});
