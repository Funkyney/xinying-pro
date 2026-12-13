"use strict";
// New, explicit OFFLINE visual QA host. Never imported or shipped by the app.
const path = require("node:path"), net = require("node:net"), fs = require("node:fs");
const { app, session } = require("electron");
if (!process.argv.includes("--suite-fixtures") || app.isPackaged) throw Error("Explicit offline Suite UI fixture mode required");
const repo = path.resolve(__dirname, "..");
const fixtures = require("./suite-ui-fixtures.cjs");
const ticket = fixtures.createSuiteUiFixtureRoot({ confirmOfflineOnly: true });
process.on("uncaughtException", error => {
  fs.writeFileSync(path.join(ticket.root, "host-error.log"), String(error?.stack || error), { flag: "a" });
  process.stderr.write(String(error?.stack || error) + "\n");
  app.exit(1);
});
process.stdout.write(JSON.stringify({ startingSuiteQa: true, pid: process.pid, root: ticket.root }) + "\n");
app.setPath("appData", ticket.appDataDir);
app.setPath("userData", ticket.profileDir);
app.setPath("sessionData", ticket.sessionDir);
app.setAppLogsPath(ticket.logsDir);
app.getAppPath = () => repo;
process.env.XINYING_DATA_DIR = ticket.dataDir;
process.env.CODEX_HOME = ticket.codexHome;
process.env.DSH_HOME = ticket.dshHome;
process.env.APPDATA = ticket.appDataDir;
process.env.XINYING_DISABLE_AUTO_UPDATE = "1";
if (process.argv.includes("--software-rendering")) app.disableHardwareAcceleration();
const blockNetwork = current => current.webRequest.onBeforeRequest((details, done) => done({ cancel: /^https?:/i.test(details.url) }));
app.on("session-created", blockNetwork);
app.whenReady().then(() => blockNetwork(session.defaultSession));
app.on("browser-window-created", (_event, window) => {
  window.on("page-title-updated", event => event.preventDefault());
    window.webContents.on("did-finish-load", () => window.setTitle(process.argv.includes("--opensource-stack")
      ? "心影Pro · Open Source UI 离线验收（合成测试数据）"
      : "心影Pro · Suite UI 离线验收（合成测试数据）"));
});
const ports = net.createServer();
ports.listen(0, "127.0.0.1", () => {
  const port = ports.address().port;
  ports.close(() => {
    process.env.XINYING_CDP_PORT = String(port);
    fixtures.seedSuiteUiFixtures(ticket, { confirmOfflineOnly: true, rendererNetworkBlockedByHost: true });
    process.stdout.write(JSON.stringify({ suiteOfflineQa: true, root: ticket.root, realAccountRead: false, realGenerations: 0 }) + "\n");
    if (process.argv.includes("--suite-fixtures-only")) {
      app.exit(0);
      return;
    }
    require(path.join(repo, "dist-electron/main/main.js"));
  });
});
