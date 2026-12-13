"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const BOOTSTRAP_ENTRY = "scripts/packaging/models-covers-bootstrap.cjs";
const REAL_MAIN = "dist-electron/main/main.js";
const PREVIEW_BUILD = "pure-mcp-local-v1";
const VALIDATION_BUILD = "models-covers-20261214";
const ROOT_FOLDER = "models-covers-validation-profile-20261214";
const OWNER_FILE = ".xinying-models-covers-validation-owner.json";

const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
function ordinaryDirectory(directory, io) {
  const stat = io.lstatSync(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory() || !samePath(io.realpathSync(directory), directory)) {
    throw Error("模型与封面体验目录不是独立普通目录，未打开用户数据");
  }
}
function ownedDirectory(parent, name, purpose, io) {
  const directory = path.join(parent, name);
  let fresh = false;
  try { io.mkdirSync(directory, { mode: 0o700 }); fresh = true; }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  ordinaryDirectory(directory, io);
  const proof = path.join(directory, OWNER_FILE);
  if (fresh) {
    io.writeFileSync(proof, JSON.stringify({ schemaVersion: 1, build: VALIDATION_BUILD, purpose, root: directory, nonce: randomUUID() }), { flag: "wx", mode: 0o600 });
  } else {
    let saved;
    try {
      const stat = io.lstatSync(proof);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > 4096
        || !samePath(io.realpathSync(proof), proof)) throw Error("Invalid marker");
      saved = JSON.parse(io.readFileSync(proof, "utf8"));
    } catch { throw Error("模型与封面体验目录已存在但归属无法确认，未读取或覆盖其中数据"); }
    if (!saved || Object.keys(saved).sort().join(",") !== "build,nonce,purpose,root,schemaVersion"
      || saved.schemaVersion !== 1 || saved.build !== VALIDATION_BUILD || saved.purpose !== purpose || saved.root !== directory
      || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(saved.nonce)) {
      throw Error("模型与封面体验目录归属标记不一致，未打开用户数据");
    }
  }
  return directory;
}

/** Windows-only acceptance isolation. Never resolve, read, copy or migrate an
 * inherited profile/credential. The real preview initializer sees only the new
 * outer appData root and keeps its existing inner-profile behavior unchanged. */
function configureModelsCoversValidation(app, env, executablePath, io = fs, platform = process.platform) {
  if (app.isPackaged !== true || platform !== "win32") throw Error("模型与封面体验引导仅允许 Windows 打包应用使用");
  if (!path.isAbsolute(executablePath)) throw Error("无法确认体验程序位置");
  const executable = path.resolve(executablePath), stat = io.lstatSync(executable);
  if (stat.isSymbolicLink() || !stat.isFile() || !samePath(io.realpathSync(executable), executable)) throw Error("体验程序不是普通文件");
  const parent = path.dirname(executable); ordinaryDirectory(parent, io);
  const packageRoot = app.getAppPath();
  if (!path.isAbsolute(packageRoot)) throw Error("无法确认体验应用资源位置");
  const metadata = JSON.parse(io.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
  if (metadata.main !== BOOTSTRAP_ENTRY || metadata.xinyingLocalPreview !== PREVIEW_BUILD || metadata.xinyingModelsCoversValidation !== VALIDATION_BUILD) {
    throw Error("模型与封面体验构建标记不一致，未加载正式启动入口");
  }
  const root = ownedDirectory(parent, ROOT_FOLDER, "app-data", io);
  const codexHome = ownedDirectory(root, "codex-profile", "codex-integration", io);
  const dshHome = ownedDirectory(root, "dsh-profile", "dsh-integration", io);
  const logs = ownedDirectory(root, "logs", "application-logs", io);
  // Delete by key only. Do not read the inherited values or any original path.
  for (const key of Object.keys(env)) {
    if (/^(?:CODEX_|DSH_|XINYING_|OPENAI_|ANTHROPIC_|GOOGLE_|GEMINI_|TYPESAFE_|VITE_)/i.test(key)
      || /(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|COOKIE|AUTHORIZATION)/i.test(key)
      || /^(?:DATA_DIR|NODE_OPTIONS|ELECTRON_RUN_AS_NODE|ELECTRON_EXTRA_LAUNCH_ARGS|CDP_URL|CDP_ENDPOINT|CHROME_REMOTE_DEBUGGING_PORT|CHROME_REMOTE_DEBUGGING_URL)$/i.test(key)) delete env[key];
  }
  Object.assign(env, { APPDATA: root, CODEX_HOME: codexHome, DSH_HOME: dshHome, XINYING_DISABLE_AUTO_UPDATE: "1" });
  app.setPath("appData", root);
  app.setAppLogsPath(logs);
  return { root, codexHome, dshHome, logs, main: path.join(packageRoot, REAL_MAIN), revision: metadata.xinyingModelsCoversRevision ?? "initial" };
}

function installModelAdaptationTitle(app, revision) {
  if (revision !== "models-adaptation") return;
  let bound = false;
  app.on("browser-window-created", (_event, window) => {
    if (bound) return; bound = true;
    const enforce = () => { if (!window.isDestroyed()) window.setTitle("心影Pro · 模型适配隔离验收"); };
    window.on("page-title-updated", event => { event.preventDefault(); enforce(); }); enforce();
  });
}

module.exports = { configureModelsCoversValidation, installModelAdaptationTitle, BOOTSTRAP_ENTRY, REAL_MAIN, PREVIEW_BUILD, VALIDATION_BUILD, ROOT_FOLDER, OWNER_FILE };

if (require.main === module) {
  const { app, dialog } = require("electron");
  try {
    const isolated = configureModelsCoversValidation(app, process.env, process.execPath);
    installModelAdaptationTitle(app, isolated.revision);
    require(isolated.main);
  } catch (error) {
    dialog.showErrorBox("心影Pro 模型与封面体验版启动已停止", error instanceof Error ? error.message : "无法确认独立体验目录，未打开用户数据");
    app.exit(1);
  }
}
