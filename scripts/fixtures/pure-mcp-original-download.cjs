const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, dialog, session, shell, net } = require("electron");
const [repo, temporary] = process.argv.slice(2);
assert.ok(path.isAbsolute(repo) && path.isAbsolute(temporary));
assert.equal(path.dirname(temporary), path.join(repo, "test-results"));
assert.match(path.basename(temporary), /^pure-mcp-original-live-/);
const originalLoad = Module._load, nativeFetch = globalThis.fetch;
Module._load = function (request, parent, main) {
  if (Module._resolveFilename(request, parent, main) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main is forbidden");
  return originalLoad.call(this, request, parent, main);
};
let blockedNetwork = 0, mediaRequests = 0, initialized = false;
const deny = () => { blockedNetwork++; throw Error("Only selected exact original media downloads are permitted"); };
globalThis.fetch = deny; net.fetch = net.request = deny; shell.openExternal = deny;
const profile = path.join(temporary, "isolated-profile"); fs.mkdirSync(profile);
app.setPath("userData", profile); app.setPath("sessionData", profile);
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/.test(details.url) }));
  const window = new BrowserWindow({ show: false, width: 960, height: 720, webPreferences: {
    preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true,
  } });
  globalThis.originalDownloadFixture = {
    initialize: async input => {
      assert.equal(initialized, false); initialized = true;
      const load = name => require(path.join(repo, "dist-electron", name + ".js"));
      const { createAppPaths } = load("core/paths"), { XinyingDatabase } = load("core/database"), { XinyingService } = load("core/service");
      const { registerIpcHandlers } = load("main/ipc-handlers");
      const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
      const project = core.createProject({ name: "真实原件下载验收", platformProjectId: input.remoteProjectId, platformWorkspaceId: "isolated-download",
        platformUrl: `https://blueaivideo.com/agentlab?projectId=${input.remoteProjectId}&sessionId=${input.sessionId}` });
      const rows = input.rows.map((row, index) => {
        assert.equal(row.officialMaterial.remoteProjectId, input.remoteProjectId);
        assert.ok(Number.isSafeInteger(row.officialMaterial.materialId));
        return { ...row, id: `original-${index + 1}`, projectId: project.id, platformProjectId: project.platformProjectId, jobId: null,
          platformTaskId: `material:${input.remoteProjectId}:${row.officialMaterial.materialId}`, source: "project", name: `original-${index + 1}${row.mediaKind === "video" ? ".mp4" : ".png"}`,
          prompt: "", marked: false, available: true, outputPath: null, previewUrl: null,
          createdAt: "2026-12-02T01:00:00.000Z", lastSeenAt: "2026-12-02T01:00:00.000Z" };
      });
      core.syncPlatformResults(project.id, rows, "project", { exactOriginalUrls: true });
      const allowed = new Set(rows.map(row => row.outputUrl));
      globalThis.fetch = async (url, init) => {
        if (!allowed.has(String(url)) || init?.credentials !== "omit" || init?.redirect !== "manual" || init?.referrerPolicy !== "no-referrer"
          || Object.keys(init.headers ?? {}).some(name => /authorization|cookie/i.test(name))) return deny();
        mediaRequests++;
        return nativeFetch(url, init);
      };
      const exports = path.join(temporary, "exports"); fs.mkdirSync(exports);
      let singles = 0;
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(exports, ++singles === 1 ? "single-original.mp4" : "single-marked.mp4") });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [exports] });
      const forbidden = new Proxy({}, { get() { return () => { throw Error("No website, worker, OAuth or AI operation in download acceptance"); }; } });
      registerIpcHandlers(window, core, forbidden, forbidden, forbidden, forbidden);
      globalThis.originalDownloadFixture.inspect = () => ({ mediaRequests, blockedNetwork, projectId: project.id,
        results: core.listResults(project.id).map(row => ({ id: row.id, mediaKind: row.mediaKind, outputPath: row.outputPath,
          exactOriginalUnchanged: row.outputUrl === rows.find(source => source.id === row.id).outputUrl,
          officialMaterialId: row.officialMaterial.materialId, clipMarkersMs: row.clipMarkersMs })),
        files: fs.readdirSync(exports).map(name => path.join(exports, name)), outputs: fs.readdirSync(paths.outputsDir), localJobs: core.listJobs().length });
      globalThis.originalDownloadFixture.shutdown = async () => {
        await core.shutdownResultEdits(); assert.equal(db.db.pragma("integrity_check", { simple: true }), "ok"); db.close();
        const reopened = new XinyingDatabase(paths.databasePath);
        try { assert.equal(reopened.rows.platformResults(project.id).length, rows.length); assert.equal(reopened.db.pragma("integrity_check", { simple: true }), "ok"); }
        finally { reopened.close(); }
        return { sqliteReopened: true };
      };
      return { projectId: project.id, ids: rows.map(row => row.id) };
    },
  };
  // A minimal owned renderer runs the PRODUCTION preload/IPC, not a mock API.
  // Full application presentation is verified separately, not claimed here.
  await window.loadURL("data:text/html,<title>Original download IPC acceptance</title>");
}).catch(() => { console.error("Isolated download fixture startup failed"); app.exit(1); });
app.on("window-all-closed", () => app.quit());
