// Offline visual acceptance host only. Not included in production or delivery.
// Starts the real main/preload/renderer against a fresh workspace-owned profile.
const fs = require("node:fs"), path = require("node:path"), net = require("node:net");
const { randomUUID } = require("node:crypto");
const { app, BrowserWindow, session } = require("electron");
const repo = path.resolve(__dirname, "..");
const area = path.join(repo, "artifacts/ui-liquid-20261213");
fs.mkdirSync(area, { recursive: true });
const isolated = fs.mkdtempSync(path.join(area, "native-acceptance-"));
for (const name of ["app-data", "profile", "session", "logs", "codex-profile", "dsh-profile", "fixture-materials"]) fs.mkdirSync(path.join(isolated, name));
app.setPath("appData", path.join(isolated, "app-data"));
app.setPath("userData", path.join(isolated, "profile"));
app.setPath("sessionData", path.join(isolated, "session"));
app.setAppLogsPath(path.join(isolated, "logs"));
app.getAppPath = () => repo;
process.env.XINYING_DATA_DIR = path.join(isolated, "data");
process.env.CODEX_HOME = path.join(isolated, "codex-profile");
process.env.DSH_HOME = path.join(isolated, "dsh-profile");
process.env.XINYING_DISABLE_AUTO_UPDATE = "1";
delete process.env.VITE_DEV_SERVER_URL;
delete process.env.XINYING_APP_EXECUTABLE;
// Acceptance-only fallback for this host's unavailable Electron GPU process.
// Does not change production flags or the delivered package's GPU behavior.
if (process.argv.includes("--software-rendering")) app.disableHardwareAcceleration();
for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY"]) delete process.env[key];

const ports = net.createServer();
ports.listen(0, "127.0.0.1", () => {
  const port = ports.address().port;
  ports.close(() => {
    process.env.XINYING_CDP_PORT = String(port);
    // Local fixture records through the real persistence API, never a user DB.
    const { createAppPaths } = require(path.join(repo, "dist-electron/core/paths.js"));
    const { XinyingDatabase } = require(path.join(repo, "dist-electron/core/database.js"));
    const { XinyingService } = require(path.join(repo, "dist-electron/core/service.js"));
    const { AiStore } = require(path.join(repo, "dist-electron/main/ai/store.js"));
    const paths = createAppPaths(process.env.XINYING_DATA_DIR), db = new XinyingDatabase(paths.databasePath), core = new XinyingService(db, paths);
    const store = new AiStore(db, { available: () => false, encrypt() { throw Error("No credentials in layout fixture"); }, decrypt() { throw Error("No credentials in layout fixture"); } });
    const project = core.createProject({ name: "山野 · UI 隔离验收", prompt: "固定机位，保留人物与场景关系。\n这是一条本机隔离测试草稿，不会提交生成。", aspectRatio: "16:9", duration: 12, resolution: "1080p" });
    for (const name of ["香氛 / 光与气息", "JIN / Live Session", "运动饮料 · 水的力量", "新季视觉参考整理"]) store.update(store.create(project.id).conversation.id, { title: name });
    const conversation = store.create(project.id).conversation.id;
    store.update(conversation, { title: "山野 · 春季形象短片", draft: "" });
    store.saveMessage({ id: randomUUID(), conversationId: conversation, role: "user", text: "请帮我整理一支 12 秒的山野形象短片。画面自然、安静，用一段轻缓的镜头串起故事，16:9。", status: "completed", createdAt: new Date().toISOString() });
    store.saveMessage({ id: randomUUID(), conversationId: conversation, role: "assistant", text: "以下是 UI 隔离验收内容，不代表已调用 AI 分析或执行生成。\n\n建议让光先进入画面，再让人物进入风景。保持镜头运动克制，让风、晨雾和步态形成连续节奏。\n\n```text\n0—3 秒：衣料与手部近景，清晨侧逆光穿过树叶。\n3—8 秒：镜头平稳拉开，人物沿林间小径自然行走。\n8—12 秒：人物在光线中稍作停留，镜头缓慢停稳。\n```\n\n可以在原有方案、素材与文件标签中继续操作。所有操作仍走真实界面与本机持久化，生成通道不会在本测试中执行。", status: "completed", createdAt: new Date(Date.now() + 1).toISOString() });
    db.close();
    app.on("browser-window-created", (_event, window) => {
      window.on("page-title-updated", event => { event.preventDefault(); });
      window.webContents.on("did-finish-load", () => window.setTitle("心影Pro · UI 隔离验收（非正式版）"));
    });
    // The local acceptance run has no external connection, download or upload.
    app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest((details, done) => done({ cancel: /^https?:/.test(details.url) })));
    globalThis.fetch = async () => { throw Error("External requests disabled in UI layout fixture"); };
    fs.writeFileSync(path.join(isolated, "evidence.json"), JSON.stringify({ isolated, profile: app.getPath("userData"), data: process.env.XINYING_DATA_DIR, codexHome: process.env.CODEX_HOME, port, productionProfileRead: false, realGenerations: 0 }, null, 2), { flag: "wx" });
    require(path.join(repo, "dist-electron/main/main.js"));
    process.stdout.write(JSON.stringify({ isolated, port, fixture: true }) + "\n");
  });
});
