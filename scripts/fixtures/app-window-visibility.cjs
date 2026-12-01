// Native-window-only fixture. Never loads production main or profile data.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { app, BrowserWindow, session } = require("electron");
const [repo, directory, runId, role, requestedCase] = process.argv.slice(2);
assert.match(runId, /^[a-f0-9-]{36}$/);
assert.equal(path.dirname(directory), path.join(repo, "test-results"));
assert.match(path.basename(directory), /^app-window-visibility-/);
const profile = path.join(directory, "synthetic-profile"); fs.mkdirSync(profile, { recursive: true });
app.setName(`xinying-visibility-fixture-${runId}`);
app.setPath("userData", profile); app.setPath("sessionData", profile);
app.disableHardwareAcceleration();
const reportFile = path.join(directory, "native-report.json"), cases = ["hidden", "visible", "minimized"];
const emit = value => process.stdout.write(`${JSON.stringify(value)}\n`);
let window, networkCalls = 0, failed = false, caseIndex = 0, handling = false;
const observations = [];
function fail(error) {
  if (failed) return; failed = true;
  process.stderr.write(`${error.stack ?? error}\n`);
  app.exit(1); // Only this empty, isolated fixture; no production app or data.
}
const watchdog = setTimeout(() => fail(Error("Isolated native visibility fixture timed out")), 30_000);
watchdog.unref();
const primary = app.requestSingleInstanceLock({ runId, requestedCase });
if (role === "secondary") {
  if (primary) fail(Error("Secondary unexpectedly acquired the fixture lock"));
  else { emit({ event: "secondary-rejected", requestedCase }); app.quit(); }
} else {
  assert.equal(role, "primary"); assert.equal(primary, true);
  const { revealAppWindow } = require(path.join(repo, "dist-electron/main/app-window-visibility.js"));
  const nativeState = () => ({ id: window.id, visible: window.isVisible(), minimized: window.isMinimized(), windows: BrowserWindow.getAllWindows().length });
  const waitFor = async predicate => {
    const deadline = Date.now() + 5_000;
    while (!predicate()) { if (Date.now() >= deadline) throw Error("Native state transition timed out"); await new Promise(resolve => setTimeout(resolve, 20)); }
  };
  app.on("second-instance", (_event, _argv, _cwd, data) => { void (async () => {
    assert.equal(handling, false); handling = true;
    assert.equal(data.runId, runId); assert.equal(data.requestedCase, cases[caseIndex]);
    const before = nativeState();
    if (cases[caseIndex] === "hidden") assert.equal(before.visible, false);
    if (cases[caseIndex] === "visible") assert.equal(before.visible, true);
    if (cases[caseIndex] === "minimized") assert.equal(before.minimized, true);
    assert.equal(revealAppWindow(window), true);
    await waitFor(() => window.isVisible() && !window.isMinimized());
    const after = nativeState(); assert.equal(after.id, before.id); assert.equal(after.windows, 1);
    assert.equal(await window.webContents.executeJavaScript("document.getElementById('draft').value"), "synthetic unsent draft; no model or platform");
    observations.push({ case: cases[caseIndex], before, after, originalRendererDraftPreserved: true });
    caseIndex++;
    if (caseIndex === cases.length) {
      assert.equal(networkCalls, 0);
      fs.writeFileSync(reportFile, JSON.stringify({ schemaVersion: 1, verifiedAt: new Date().toISOString(), scope: "real Electron single-instance events and native existing-window visibility using production compiled helper; isolated synthetic profile and local page, not production main or installed-app acceptance", observations, networkCalls, runtime: { platform: process.platform, arch: process.arch, electron: process.versions.electron, node: process.versions.node } }, null, 2), { flag: "wx" });
      clearTimeout(watchdog); app.quit(); return;
    }
    if (cases[caseIndex] === "minimized") { window.minimize(); await waitFor(() => window.isMinimized()); }
    handling = false; emit({ event: "ready", case: cases[caseIndex] });
  })().catch(fail); });
  app.whenReady().then(async () => {
    session.defaultSession.webRequest.onBeforeRequest((details, done) => {
      if (/^https?:/.test(details.url)) { networkCalls++; done({ cancel: true }); } else done({});
    });
    window = new BrowserWindow({ width: 480, height: 320, show: false, title: "心影Pro｜隔离窗口显示测试", webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    await window.loadURL("data:text/html;charset=utf-8," + encodeURIComponent("<!doctype html><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; style-src 'unsafe-inline'\"><title>心影Pro｜隔离窗口显示测试</title><p>Isolated window visibility test — no user data</p><textarea id='draft'>synthetic unsent draft; no model or platform</textarea>"));
    // Consume the initial native show even when a launcher used SW_HIDE, then
    // exercise the subsequent single-instance activation of an actual hidden HWND.
    window.show(); window.hide();
    assert.equal(window.isVisible(), false); emit({ event: "ready", case: cases[0] });
  }).catch(fail);
}
