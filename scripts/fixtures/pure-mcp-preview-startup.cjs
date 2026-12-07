const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { app, BrowserWindow, session, net, shell, dialog } = require("electron");
const flags = process.argv.slice(1).filter(value => value.startsWith("--fixture-"));
const flag = name => {
  const values = flags.filter(value => value.startsWith(`--fixture-${name}=`)); assert.equal(values.length, 1);
  const value = values[0].slice(values[0].indexOf("=") + 1); assert.ok(path.isAbsolute(value)); return value;
};
const packageRoot = flag("package"), temporary = flag("root"), protectedHome = flag("protected-home"), protectedAppData = flag("protected-app-data");
assert.equal(flags.length, 4);
assert.ok(path.isAbsolute(packageRoot) && path.isAbsolute(temporary));
process.on("uncaughtException", error => { fs.writeFileSync(path.join(temporary, "bootstrap-error.txt"), error.stack ?? error.message); app.exit(1); });
process.on("unhandledRejection", error => { fs.writeFileSync(path.join(temporary, "bootstrap-error.txt"), error instanceof Error ? error.stack : String(error)); app.exit(1); });
assert.equal(path.basename(packageRoot), "app.asar");
assert.match(path.basename(temporary), /^xinying-preview-startup-/);
assert.equal(JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8")).xinyingLocalPreview, "pure-mcp-local-v1");
assert.equal(app.isPackaged, true);
const { appData: data } = require("./pure-mcp-isolation-paths.cjs").previewFixturePaths(temporary);
fs.mkdirSync(data, { recursive: true });
// Only the bootstrap is synthetic: redirect the OS appData root before loading
// the unchanged packaged composition root. No installed profile is opened.
app.setPath("appData", data);
app.getAppPath = () => packageRoot;
process.resourcesPath = path.dirname(packageRoot);
app.disableHardwareAcceleration();
const effects = { nodeNetwork: 0, blockedWebRequests: 0, subprocesses: 0, externalBrowser: 0, forbiddenProfileAccess: 0, browserAutomationLoads: 0, nativeErrors: [] };
// The verifier may use a browser externally, but production main must start
// without even loading a browser engine or legacy automatic submission path.
const Module = require("node:module"), originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (typeof request === "string" && (/^playwright(?:-core)?(?:\/|$)/.test(request)
    || /(?:^|[/\\])(?:playwright-adapter|web-submission-recovery|web-generation-request|page-control-recovery)(?:\.(?:js|cjs|mjs))?$/.test(request))) {
    effects.browserAutomationLoads++;
    throw Error("Production browser automation import forbidden in pure MCP startup");
  }
  return originalLoad.call(this, request, parent, isMain);
};
// HOME in the fixture child is synthetic on Mac. Protect the parent host's
// actual locations, not that isolated HOME or the redirected appData itself.
const forbiddenRoots = [path.join(protectedAppData, "xinying-director"), path.join(protectedAppData, "xinying-pro-pure-mcp-local-preview"),
  path.join(protectedHome, "AppData/Roaming/xinying-director"), path.join(protectedHome, ".codex"), path.join(protectedHome, ".agents")]
  .map(value => path.resolve(value).toLowerCase());
function guard(file) {
  if (typeof file !== "string" && !Buffer.isBuffer(file)) return;
  const target = path.resolve(String(file)).toLowerCase();
  if (forbiddenRoots.some(root => target === root || target.startsWith(root + path.sep))) {
    effects.forbiddenProfileAccess++; throw Error("Installed or external profile access forbidden in preview startup fixture");
  }
}
for (const name of ["accessSync", "readFileSync", "writeFileSync", "appendFileSync", "readdirSync", "lstatSync", "statSync", "realpathSync", "existsSync", "openSync", "mkdirSync", "unlinkSync"]) {
  const original = fs[name]; fs[name] = function(file, ...args) { guard(file); return original.call(this, file, ...args); };
}
for (const name of ["access", "readFile", "writeFile", "appendFile", "readdir", "lstat", "stat", "realpath", "open", "mkdir", "unlink"]) {
  const original = fs.promises[name]; fs.promises[name] = async function(file, ...args) { guard(file); return original.call(this, file, ...args); };
}
const forbiddenNetwork = () => { effects.nodeNetwork++; throw Error("No platform/model network in preview startup fixture"); };
globalThis.fetch = async () => forbiddenNetwork(); net.fetch = async () => forbiddenNetwork(); net.request = forbiddenNetwork;
for (const name of ["node:http", "node:https"]) { const api = require(name); api.get = api.request = forbiddenNetwork; }
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = () => { effects.subprocesses++; throw Error("No engine or upload subprocess at isolated startup"); };
shell.openExternal = async () => { effects.externalBrowser++; throw Error("No real OAuth in startup fixture"); };
dialog.showErrorBox = (title, message) => { effects.nativeErrors.push({ title, message }); };
app.on("session-created", current => current.webRequest.onBeforeRequest((details, callback) => {
  if (/^https?:/.test(details.url)) { effects.blockedWebRequests++; callback({ cancel: true }); } else callback({});
}));
const originalShow = BrowserWindow.prototype.show;
BrowserWindow.prototype.show = function() { this.showInactive(); };
app.on("web-contents-created", (_event, contents) => {
  contents.on("did-fail-load", (_event, code, _description, url) => {
    // Remote navigation is never permitted by this isolated acceptance host.
    if (!/^https?:/.test(url)) effects.nativeErrors.push({ code, url });
  });
});
const originalMain = path.join(packageRoot, "dist-electron/main/main.js");
setInterval(() => fs.writeFileSync(path.join(temporary, "runtime-state.json"), JSON.stringify({ effects,
  windows: BrowserWindow.getAllWindows().map(window => ({ title: window.getTitle(), url: window.webContents.getURL() })) })), 500).unref();
require(originalMain);
app.whenReady().then(async () => {
  // The real main must have overridden all hostile inherited launch settings.
  const profile = path.join(data, "xinying-pro-pure-mcp-local-preview");
  assert.equal(app.getPath("userData"), path.join(profile, "electron-profile"));
  assert.equal(app.getPath("sessionData"), app.getPath("userData"));
  assert.equal(process.env.XINYING_DATA_DIR, path.join(profile, "data"));
  assert.equal(process.env.XINYING_CDP_PORT, undefined); assert.equal(process.env.VITE_DEV_SERVER_URL, undefined);
  assert.equal(app.commandLine.getSwitchValue("remote-debugging-port"), "0");
  assert.equal(app.getName(), "xinying-pro-pure-mcp-local-preview");
}).catch(error => { effects.nativeErrors.push({ title: "fixture assertion", message: error.message }); });
// Observability only; the verifier reads this through the native quit barrier.
app.on("will-quit", () => {
  BrowserWindow.prototype.show = originalShow;
  Module._load = originalLoad;
  fs.writeFileSync(path.join(temporary, "startup-effects.json"), JSON.stringify(effects, null, 2));
});
