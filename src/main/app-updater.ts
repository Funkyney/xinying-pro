import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { app, type BrowserWindow, ipcMain, shell } from "electron";
import { autoUpdater } from "electron-updater";
import type { AppUpdateState } from "../shared/contracts";
import { IPC } from "../shared/ipc";

let registered = false;
let state: AppUpdateState = {
  status: "idle",
  currentVersion: "0.0.0",
  installMode: "automatic",
};

const RELEASES_URL = "https://github.com/Funkyney/xinying-pro/releases/latest";

/** Local AI previews must never replace themselves with the public stable app. */
export function isLocalAiPreviewVersion(version: string): boolean {
  return /^\d+\.\d+\.\d+-local\.ai-client\.\d+$/.test(version);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function powershellLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function buildWindowsUpdateRelaunchScript(executablePath: string, targetVersion: string, previousPid: number): string {
  const executable = powershellLiteral(executablePath);
  const version = powershellLiteral(targetVersion);
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$previousPid = ${previousPid}`,
    `$executable = ${executable}`,
    `$targetVersion = ${version}`,
    "Wait-Process -Id $previousPid -Timeout 60",
    "if (Get-Process -Id $previousPid -ErrorAction SilentlyContinue) { exit 1 }",
    "$deadline = (Get-Date).AddMinutes(3)",
    "$updated = $false",
    "while ((Get-Date) -lt $deadline) {",
    "  if (Test-Path -LiteralPath $executable) {",
    "    $installedVersion = (Get-Item -LiteralPath $executable).VersionInfo.ProductVersion",
    "    if ($installedVersion -eq $targetVersion -or $installedVersion.StartsWith(\"$targetVersion.\")) { $updated = $true; break }",
    "  }",
    "  Start-Sleep -Milliseconds 750",
    "}",
    "if (-not $updated) { exit 1 }",
    "Start-Sleep -Seconds 2",
    "if (Test-Path -LiteralPath $executable) {",
    "  Start-Process -FilePath $executable -ArgumentList '--updated'",
    "}",
  ].join("\n");
}

export function macCodeSignatureSupportsAutomaticUpdates(exitCode: number | null, output: string): boolean {
  if (exitCode !== 0 || /Signature=adhoc/i.test(output)) return false;
  return /^Authority=.+$/m.test(output);
}

function macAppBundlePath(executablePath: string): string | null {
  const match = executablePath.match(/^(.+?\.app)(?:\/|$)/i);
  return match?.[1] ?? null;
}

function supportsAutomaticMacUpdates(): boolean {
  if (process.platform !== "darwin" || !app.isPackaged) return true;
  const bundlePath = macAppBundlePath(process.execPath);
  if (!bundlePath) return false;
  const result = spawnSync("/usr/bin/codesign", ["-dv", "--verbose=4", bundlePath], {
    encoding: "utf8",
    windowsHide: true,
  });
  return macCodeSignatureSupportsAutomaticUpdates(result.status, `${result.stdout ?? ""}\n${result.stderr ?? ""}`);
}

function configureUpdaterLog(): void {
  try {
    const directory = path.join(app.getPath("userData"), "logs");
    const filePath = path.join(directory, "updater.log");
    fs.mkdirSync(directory, { recursive: true });
    if (fs.existsSync(filePath) && fs.statSync(filePath).size > 1_000_000) {
      const previous = path.join(directory, "updater.previous.log");
      fs.rmSync(previous, { force: true });
      fs.renameSync(filePath, previous);
    }
    const write = (level: string, values: unknown[]) => {
      const message = values.map((value) => value instanceof Error ? value.stack ?? value.message : String(value)).join(" ");
      fs.appendFileSync(filePath, `${new Date().toISOString()} [${level}] ${message}\n`, "utf8");
    };
    autoUpdater.logger = {
      info: (...values: unknown[]) => write("info", values),
      warn: (...values: unknown[]) => write("warn", values),
      error: (...values: unknown[]) => write("error", values),
      debug: (...values: unknown[]) => write("debug", values),
    };
  } catch {
    // Update logging must never prevent the application from starting.
  }
}

function startWindowsRelaunchGuardian(targetVersion: string): void {
  if (process.platform !== "win32") return;
  const script = buildWindowsUpdateRelaunchScript(process.execPath, targetVersion, process.pid);
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const guardian = spawn("powershell.exe", [
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-WindowStyle",
    "Hidden",
    "-ExecutionPolicy",
    "Bypass",
    "-EncodedCommand",
    encoded,
  ], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  guardian.unref();
}

export function registerAppUpdater(getWindow: () => BrowserWindow | null, handoff?: (install: () => void) => Promise<boolean>, options: { localPreview?: boolean } = {}): void {
  if (registered) return;
  registered = true;
  if (options.localPreview === true || isLocalAiPreviewVersion(app.getVersion())) {
    state = { status: "unsupported", currentVersion: app.getVersion(), installMode: "manual",
      message: "本地体验版不检查、下载或安装正式渠道更新；请使用经确认的本地新包。" };
    // Also block explicit renderer actions. Suppressing only the startup timer
    // or autoDownload still leaves a route back to the public stable channel.
    for (const channel of [IPC.updateState, IPC.updateCheck, IPC.updateDownload, IPC.updateInstall]) {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, () => ({ ...state }));
    }
    return;
  }
  configureUpdaterLog();
  const automaticMacUpdates = supportsAutomaticMacUpdates();
  const manualMacUpdate = app.isPackaged && process.platform === "darwin" && !automaticMacUpdates;
  state = {
    status: app.isPackaged ? "idle" : "unsupported",
    currentVersion: app.getVersion(),
    installMode: manualMacUpdate ? "manual" : "automatic",
    releaseUrl: RELEASES_URL,
    message: app.isPackaged
      ? manualMacUpdate
        ? "当前 macOS 安装包没有 Apple 代码签名；可检查版本并打开官方安装包页面"
        : "点击检查 GitHub Releases 中的新版本"
      : "开发模式不执行自动更新",
  };

  const publish = (patch: Partial<AppUpdateState>) => {
    state = { ...state, ...patch, currentVersion: app.getVersion() };
    const window = getWindow();
    if (window && !window.isDestroyed()) window.webContents.send(IPC.updateStateChanged, state);
    return state;
  };

  let installAfterDownload = false;
  let installTriggered = false;
  const installDownloadedUpdate = async (): Promise<AppUpdateState> => {
    if (state.status !== "downloaded" || installTriggered) return state;
    if (manualMacUpdate) {
      void shell.openExternal(RELEASES_URL);
      return publish({ status: "available", message: "已打开 macOS 安装包页面；配置 Apple 代码签名后即可恢复一键自动安装" });
    }
    installTriggered = true;
    installAfterDownload = false;
    const targetVersion = state.availableVersion ?? app.getVersion();
    publish({ status: "installing", message: "正在保存草稿并等待后台安全结束，随后安装更新…" });
    try {
      if (!handoff) throw Error("尚未连接安全退出检查，未启动安装器");
      const installed = await handoff(() => {
        // Both the guardian and installer are external effects: do not launch
        // either until drafts, owned resources and admitted IPCs are drained.
        startWindowsRelaunchGuardian(targetVersion);
        autoUpdater.quitAndInstall(true, true);
      });
      if (!installed) {
        installTriggered = false;
        publish({ status: "downloaded", message: "尚未完成安全退出，未启动更新；请处理保存提示后再次点击重启安装。" });
      }
    } catch (error) {
      installTriggered = false;
      publish({ status: "downloaded", message: `未启动更新：${errorMessage(error)}；下载文件已保留。若后台已停止，请关闭并重新打开 APP 后重试。` });
    }
    return state;
  };

  autoUpdater.autoDownload = false;
  // Keep all installation initiation behind the host's explicit safe handoff.
  // On Mac this flag also starts native Squirrel fetching during download;
  // instead let quitAndInstall start it after draft/resource checks complete.
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.on("checking-for-update", () => publish({ status: "checking", message: "正在检查 GitHub Releases…" }));
  autoUpdater.on("update-available", (info) => {
    installTriggered = false;
    publish({
      status: "available",
      availableVersion: info.version,
      progress: 0,
      message: manualMacUpdate
        ? `发现心影Pro ${info.version}；当前 macOS 包未签名，请打开下载页安装`
        : `发现心影Pro ${info.version}`,
    });
  });
  autoUpdater.on("update-not-available", () => publish({ status: "not-available", availableVersion: undefined, progress: undefined, message: "当前已经是最新版本" }));
  autoUpdater.on("download-progress", (progress) => publish({ status: "downloading", progress: Math.max(0, Math.min(100, progress.percent)), message: `正在下载 ${Math.round(progress.percent)}%` }));
  autoUpdater.on("update-downloaded", (info) => {
    publish({
      status: "downloaded",
      availableVersion: info.version,
      progress: 100,
      message: installAfterDownload ? "新版已下载，正在自动重启安装…" : "新版已下载，点击即可重启安装",
    });
    if (installAfterDownload) setTimeout(() => { void installDownloadedUpdate(); }, 200);
  });
  autoUpdater.on("error", (error) => {
    const duringInstall = installTriggered;
    installAfterDownload = false;
    installTriggered = false;
    const window = getWindow();
    if (window && !window.isDestroyed() && !window.isVisible()) window.show();
    publish({ status: "error", progress: undefined, message: `更新失败：${errorMessage(error)}${duringInstall ? "；后台可能已安全停止，请关闭并重新打开 APP 后重试。" : ""}` });
  });

  const handle = (channel: string, listener: () => unknown) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, listener);
  };
  handle(IPC.updateState, () => state);
  handle(IPC.updateCheck, async () => {
    if (!app.isPackaged) return state;
    try {
      publish({ status: "checking", message: "正在检查 GitHub Releases…" });
      await autoUpdater.checkForUpdates();
    } catch (error) {
      publish({ status: "error", message: `更新失败：${errorMessage(error)}` });
    }
    return state;
  });
  handle(IPC.updateDownload, async () => {
    if (!app.isPackaged) return state;
    try {
      if (state.status !== "available") {
        await autoUpdater.checkForUpdates();
        if ((state as AppUpdateState).status !== "available") return state;
      }
      if (manualMacUpdate) {
        await shell.openExternal(RELEASES_URL);
        return publish({ status: "available", message: `已打开心影Pro ${state.availableVersion ?? "新版"} 的 macOS 安装包页面` });
      }
      installAfterDownload = true;
      publish({ status: "downloading", progress: 0, message: "开始下载新版，完成后将自动重启安装…" });
      await autoUpdater.downloadUpdate();
      if (state.status === "downloaded") return installDownloadedUpdate();
    } catch (error) {
      installAfterDownload = false;
      publish({ status: "error", message: `下载失败：${errorMessage(error)}` });
    }
    return state;
  });
  handle(IPC.updateInstall, () => {
    return installDownloadedUpdate();
  });

  if (app.isPackaged && process.env.XINYING_DISABLE_AUTO_UPDATE !== "1") {
    setTimeout(() => void autoUpdater.checkForUpdates().catch(() => undefined), 12_000);
  }
}
