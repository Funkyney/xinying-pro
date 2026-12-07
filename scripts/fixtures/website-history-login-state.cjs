// Extend the existing isolated production-renderer fixture with public,
// synthetic website read outcomes. No actual login, profile or remote call.
const assert = require("node:assert/strict"), path = require("node:path");
const { app, BrowserWindow, ipcMain } = require("electron");
const repo = process.argv[2];
require("./conversation-selection-feedback.cjs");

app.whenReady().then(() => {
  const { IPC } = require(path.join(repo, "dist-electron/shared/ipc.js"));
  let scenario = "login-required", historyReads = 0, statusReads = 0, loginEvents = 0, rowCount = 0;
  const states = { "login-required": "login-required", authenticated: "authenticated", "history-failed": "authenticated", unknown: "unknown" };
  const status = () => ({ state: states[scenario], checkedAt: new Date().toISOString() });
  ipcMain.removeHandler(IPC.websiteHistoryStatus);
  ipcMain.handle(IPC.websiteHistoryStatus, () => { statusReads++; return status(); });
  ipcMain.removeHandler(IPC.websiteHistoryConversations);
  ipcMain.handle(IPC.websiteHistoryConversations, (_event, projectId) => {
    assert.equal(projectId, "catalog"); historyReads++;
    if (scenario !== "authenticated") throw Error("合成只读历史查询失败；不是实际平台回执");
    const items = Array.from({ length: rowCount }, (_, index) => ({ id: `fixture-history-${index + 1}`, projectId,
      title: `历史创作 ${index + 1} · 根据参考图片继续修改画面与镜头`, updatedAt: new Date().toISOString(), isCurrent: false }));
    return { items, complete: true, checkedAt: new Date().toISOString(), warning: "" };
  });
  const previousStats = globalThis.fixture.stats;
  Object.assign(globalThis.fixture, {
    websiteScenario(value) { assert.ok(Object.hasOwn(states, value)); scenario = value; },
    websiteRowCount(value) { assert.ok(Number.isInteger(value) && value >= 0 && value <= 100); rowCount = value; },
    websiteLoginCompleted() {
      scenario = "authenticated";
      const windows = BrowserWindow.getAllWindows(); assert.equal(windows.length, 1);
      loginEvents++; windows[0].webContents.send(IPC.sessionLoginCompleted);
    },
    stats: () => ({ ...previousStats(), website: { historyReads, statusReads, loginEvents } }),
  });
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
