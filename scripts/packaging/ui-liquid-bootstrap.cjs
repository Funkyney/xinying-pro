"use strict";

const fs = require("node:fs");
const path = require("node:path");

const BOOTSTRAP_ENTRY = "scripts/packaging/ui-liquid-bootstrap.cjs";
const REAL_MAIN = "dist-electron/main/main.js";
const PREVIEW_BUILD = "pure-mcp-local-v1";
const VALIDATION_BUILD = "ui-liquid-20261213";
const ROOT_FOLDER = "ui-validation-profile";
const OWNER_FILE = ".xinying-ui-validation-owner.json";

function samePath(left, right, platform) {
  const a = path.normalize(left), b = path.normalize(right);
  return platform === "win32" ? a.toLocaleLowerCase("en-US") === b.toLocaleLowerCase("en-US") : a === b;
}

function ordinaryDirectory(directory, io, platform) {
  const stat = io.lstatSync(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory()
    || !samePath(io.realpathSync(directory), path.resolve(directory), platform)) {
    throw new Error("UI 验收目录不是独立普通目录，未打开用户数据");
  }
}

function ownedDirectory(parent, name, purpose, io, platform) {
  const directory = path.join(parent, name);
  let fresh = false;
  try { io.mkdirSync(directory, { mode: 0o700 }); fresh = true; }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  ordinaryDirectory(directory, io, platform);
  const proof = path.join(directory, OWNER_FILE);
  const owner = { schemaVersion: 1, build: VALIDATION_BUILD, purpose, root: directory };
  if (fresh) {
    io.writeFileSync(proof, JSON.stringify(owner), { flag: "wx", mode: 0o600 });
  } else {
    let saved;
    try {
      const stat = io.lstatSync(proof);
      if (stat.isSymbolicLink() || !stat.isFile()) throw new Error("Invalid owner marker file");
      saved = JSON.parse(io.readFileSync(proof, "utf8"));
    } catch {
      throw new Error("UI 验收目录已存在但归属无法确认，未读取或覆盖其中数据");
    }
    if (!saved || Object.keys(saved).sort().join(",") !== Object.keys(owner).sort().join(",")
      || saved.schemaVersion !== owner.schemaVersion || saved.build !== owner.build
      || saved.purpose !== owner.purpose || saved.root !== owner.root) {
      throw new Error("UI 验收目录归属标记不一致，未打开用户数据");
    }
  }
  return directory;
}

/** Establish the fresh outer appData boundary before loading any real backend
 * module. The existing configureLocalPreview implementation remains unchanged
 * and creates its original fixed child profile inside this owned outer root.
 * io is injectable only for unit tests; packaged startup always uses node:fs. */
function configureUiValidation(app, env, executablePath, io = fs, platform = process.platform) {
  if (app.isPackaged !== true) throw new Error("UI 验收引导仅允许打包后的独立应用使用");
  if (!path.isAbsolute(executablePath)) throw new Error("无法确认 UI 验收程序位置");
  const executable = path.resolve(executablePath);
  const executableStat = io.lstatSync(executable);
  if (executableStat.isSymbolicLink() || !executableStat.isFile()) throw new Error("UI 验收程序不是普通文件");
  const executableDirectory = path.dirname(executable);
  ordinaryDirectory(executableDirectory, io, platform);
  const parent = io.realpathSync(executableDirectory);

  const packageRoot = app.getAppPath();
  if (!path.isAbsolute(packageRoot)) throw new Error("无法确认 UI 验收应用资源位置");
  const metadata = JSON.parse(io.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
  if (metadata.xinyingLocalPreview !== PREVIEW_BUILD || metadata.main !== BOOTSTRAP_ENTRY) {
    throw new Error("UI 验收构建标记不一致，未加载正式启动入口");
  }

  const root = ownedDirectory(parent, ROOT_FOLDER, "app-data", io, platform);
  const codexHome = ownedDirectory(root, "codex-profile", "codex-integration", io, platform);
  const dshHome = ownedDirectory(root, "dsh-profile", "dsh-integration", io, platform);

  // Do not inspect or resolve the previous values. In particular, never call
  // app.getPath('appData'/'userData') or read a system AppData ownership marker.
  for (const key of [
    "VITE_DEV_SERVER_URL", "XINYING_DATA_DIR", "DATA_DIR", "XINYING_CDP_PORT",
    "XINYING_CDP_URL", "XINYING_CDP_ENDPOINT", "XINYING_BROWSER_ENDPOINT",
    "CDP_URL", "CDP_ENDPOINT", "CHROME_REMOTE_DEBUGGING_PORT", "CHROME_REMOTE_DEBUGGING_URL",
    "XINYING_APP_EXECUTABLE", "XINYING_AI_SESSION_KEY", "TYPESAFE_API_KEY",
    "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY",
  ]) delete env[key];
  env.CODEX_HOME = codexHome;
  env.DSH_HOME = dshHome;
  env.XINYING_DISABLE_AUTO_UPDATE = "1";
  // Windows packaged CLI helpers inherit APPDATA rather than Electron appData.
  // Keep those child processes inside the same new boundary as well.
  if (platform === "win32") env.APPDATA = root;
  if (platform === "linux") env.XDG_CONFIG_HOME = root;
  app.setPath("appData", root);
  return { root, codexHome, dshHome, main: path.join(packageRoot, REAL_MAIN) };
}

module.exports = { configureUiValidation, BOOTSTRAP_ENTRY, REAL_MAIN, PREVIEW_BUILD, VALIDATION_BUILD, ROOT_FOLDER, OWNER_FILE };

if (require.main === module) {
  const { app, dialog } = require("electron");
  try {
    const isolated = configureUiValidation(app, process.env, process.execPath);
    require(isolated.main);
  } catch (error) {
    dialog.showErrorBox("心影Pro UI 验收版启动已停止", error instanceof Error ? error.message : "无法确认独立验收目录，未打开用户数据");
    app.exit(1);
  }
}
