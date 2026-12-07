// Actual compiled workbench/preload/IPC with synthetic history and local media.
// No production main, installed profiles, accounts, binding or generation.
const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), Module = require("node:module");
const { app, BrowserWindow, ipcMain, session } = require("electron");
const [repo, temporary] = process.argv.slice(2), originalLoad = Module._load;
assert.equal(path.dirname(fs.realpathSync(temporary)), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-history-covers-/);
Module._load = function (request, parent, isMain) {
  if (Module._resolveFilename(request, parent, isMain) === path.join(repo, "dist-electron/main/main.js")) throw Error("Production main forbidden");
  return originalLoad.call(this, request, parent, isMain);
};
let network = 0, subprocesses = 0, bindings = 0, localReads = 0, remoteReads = 0, recovered = false;
const mediaRequests = [];
globalThis.fetch = async () => { network++; throw Error("External network forbidden"); };
for (const name of ["node:http", "node:https"]) { const api = require(name); api.request = api.get = () => { network++; throw Error("External network forbidden"); }; }
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) require("node:child_process")[name] = () => { subprocesses++; throw Error("Subprocess forbidden"); };
for (const name of ["profile", "session", "logs"]) fs.mkdirSync(path.join(temporary, name));
app.setPath("userData", path.join(temporary, "profile")); app.setPath("sessionData", path.join(temporary, "session")); app.setAppLogsPath(path.join(temporary, "logs"));
app.disableHardwareAcceleration(); app.commandLine.appendSwitch("disable-renderer-backgrounding");
const load = file => require(path.join(repo, "dist-electron", file));
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    if (/^https?:/.test(details.url) && new URL(details.url).hostname !== "history-fixture.invalid") { network++; done({ cancel: true }); } else done({});
  });
  // HTTPS URLs are fulfilled entirely in-process; Chromium can decode and seek
  // real MP4 frames without a web server or cross-origin canvas workaround.
  session.defaultSession.protocol.handle("https", request => {
    const url = new URL(request.url); assert.equal(url.hostname, "history-fixture.invalid");
    mediaRequests.push(url.pathname + url.search);
    if (url.pathname === "/cover.svg") return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#287b68"/><circle cx="160" cy="90" r="60" fill="#ebbd74"/></svg>', { headers: { "Content-Type": "image/svg+xml" } });
    if (url.pathname !== "/clip.mp4") return new Response("Synthetic missing poster", { status: 404 });
    const bytes = fs.readFileSync(path.join(temporary, "clip.mp4")), range = /bytes=(\d+)-(\d*)/.exec(request.headers.get("range") || "");
    const headers = { "Content-Type": "video/mp4", "Accept-Ranges": "bytes" };
    if (!range) return new Response(bytes, { headers });
    const start = Number(range[1]), end = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
    return new Response(bytes.subarray(start, end + 1), { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${bytes.length}`, "Content-Length": String(end - start + 1) } });
  });
  const { createAppPaths } = load("core/paths.js"), { XinyingDatabase } = load("core/database.js"), { XinyingService } = load("core/service.js"), { registerIpcHandlers } = load("main/ipc-handlers.js"), { IPC } = load("shared/ipc.js");
  const paths = createAppPaths(path.join(temporary, "data")), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths), stamp = new Date().toISOString();
  core.syncPlatformCatalog({ workspaces: [{ id: "space", name: "隔离空间", kind: "personal", description: "", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    projects: [{ id: "catalog", workspaceId: "space", name: "生成记录封面检查", remoteId: "remote", shortId: "fixture", homeUrl: "https://blueaivideo.com/home?projectId=remote", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: stamp }],
    currentWorkspaceId: "space", currentProjectId: "catalog", customerOptions: [], creationTypeOptions: [], syncedAt: stamp });
  const project = core.createProject({ name: "生成记录封面检查", prompt: "保留当前提示词，不得因查询、预览或刷新改动", platformWorkspaceId: "space", platformProjectId: "catalog",
    platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session", aspectRatio: "16:9", duration: 12, resolution: "1080p" });
  const before = JSON.stringify(core.listProjects());
  const rows = Array.from({ length: 8 }, (_, i) => ({ eventId: "", prompt: ["没有封面时显示视频静帧", "优先显示官方封面", "封面失效后仍显示视频静帧"][i % 3], mediaKind: "video", status: "completed",
    createdAt: `2026-12-05T10:${String(59 - i).padStart(2, "0")}:00.000Z`, outputUrl: `https://history-fixture.invalid/clip.mp4?card=${i}`, previewUrl: i === 1 ? "https://history-fixture.invalid/cover.svg" : i === 2 ? "https://history-fixture.invalid/missing.jpg" : null,
    settings: { modelName: "Seedance 2.5 全能参考", aspectRatio: "16:9", duration: 12, resolution: "1080p" }, editUnavailableReason: "",
    source: { remoteProjectId: "remote", sessionId: "session", eventId: "", localJobId: `local-${i}`, bindingId: "a".repeat(64), prompt: "保留原提示词", materials: [] } }));
  const page = { sessionId: "session", entries: rows, hasMore: false, beforeEventId: null };
  const official = { clientSessionState: () => ({ source: "official-mcp", status: "logged-in", url: "", checkedAt: stamp }),
    knownConversations: async () => [], boundConversation: () => null,
    localConversationHistory: async (id, sessionId) => { localReads++; assert.equal(id, project.id); assert.equal(sessionId, "session"); return page; },
    conversationHistory: async () => { remoteReads++; if (!recovered) throw Error("官方 MCP 暂未返回历史记录"); return { ...page, entries: [] }; },
    openPlatformConversation() { bindings++; throw Error("Binding forbidden"); } };
  const window = new BrowserWindow({ width: 1440, height: 960, show: false, webPreferences: { preload: path.join(repo, "dist-electron/main/preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  const idle = { phase: "idle", label: "", detail: "", pendingCount: 0, current: null, total: null, startedAt: null };
  registerIpcHandlers(window, core, { getAutomationState: () => idle }, {}, { kick() { throw Error("Generation forbidden"); } }, {}, official);
  ipcMain.removeHandler(IPC.websiteHistoryPage); ipcMain.handle(IPC.websiteHistoryPage, () => { if (!recovered) throw Error("此对话不在所选项目的官网目录中"); return { ...page, entries: [] }; });
  ipcMain.removeHandler(IPC.websiteHistoryConversations); ipcMain.handle(IPC.websiteHistoryConversations, () => ({ projectId: "catalog", items: [], hasMore: false }));
  ipcMain.handle(IPC.updateState, () => ({ status: "unsupported", currentVersion: "fixture" }));
  ipcMain.handle(IPC.managedBackupState, () => ({ phase: "idle" }));
  globalThis.fixture = { recover: () => { recovered = true; },
    stats: () => ({ network, subprocesses, bindings, localReads, remoteReads, mediaRequests, jobs: core.listJobs().length, unchanged: JSON.stringify(core.listProjects()) === before }),
    shutdown: () => { const integrity = db.db.pragma("integrity_check", { simple: true }); db.close(); return integrity; } };
  await window.loadFile(path.join(repo, "dist/index.html"));
}).catch(error => { process.stderr.write(`${error.stack}\n`); app.exit(1); });
app.on("window-all-closed", () => app.quit());
