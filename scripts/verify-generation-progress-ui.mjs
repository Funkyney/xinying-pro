import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createAppPaths } from "../dist-electron/core/paths.js";
import { XinyingDatabase } from "../dist-electron/core/database.js";
import { XinyingService } from "../dist-electron/core/service.js";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, "..");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-progress-review-"));
const shots = path.join(appDir, "test-results");
fs.mkdirSync(shots, { recursive: true });
const paths = createAppPaths(dataDir);
const database = new XinyingDatabase(paths.databasePath);
const service = new XinyingService(database, paths);
const project = service.createProject({
  name: "账号进度浮窗验收",
  prompt: "固定机位，人物缓慢转身。",
  modelName: "Seedance 2.5 全能参考",
  mode: "reference-to-video",
  aspectRatio: "16:9",
  duration: 5,
  resolution: "720p",
  audioEnabled: true,
  platformWorkspaceId: "progress-workspace",
  platformProjectId: "progress-project",
  platformUrl: "https://blueaivideo.com/avpAgent?projectId=progress-project&sessionId=progress-session",
});
database.close();

const cdpPort = await new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    server.close((error) => error ? reject(error) : resolve(port));
  });
});

let electronApp;
try {
  electronApp = await electron.launch({
    args: [`--user-data-dir=${path.join(dataDir, "electron-user-data")}`, appDir],
    cwd: appDir,
    env: { ...process.env, CODEX_HOME: path.join(dataDir, "codex-home"), XINYING_DATA_DIR: dataDir, XINYING_CDP_PORT: String(cdpPort), XINYING_DISABLE_AUTO_UPDATE: "1" },
    timeout: 30_000,
  });
  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 920));
  const window = await electronApp.firstWindow();
  await window.waitForSelector("text=心影Pro", { timeout: 20_000 });
  await window.getByRole("button", { name: "结果库", exact: true }).click();
  await window.getByRole("heading", { name: "结果库", exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  const select = window.locator(".heading-actions select");
  if (await select.count()) await select.selectOption(project.id);
  const trigger = window.getByRole("button", { name: /生成进度/ });
  await trigger.waitFor({ state: "visible", timeout: 10_000 });
  await trigger.click();
  const panel = window.locator(".generation-progress-panel");
  await panel.waitFor({ state: "visible", timeout: 10_000 });
  await window.getByRole("button", { name: "登录心影后继续检测" }).or(panel.locator(".generation-progress-empty")).first().waitFor({ state: "visible", timeout: 30_000 });
  const visualState = await window.evaluate(() => ({
    status: document.querySelector(".generation-progress-status")?.textContent ?? "",
    loginRequired: Boolean(document.querySelector(".generation-progress-login")),
    rows: document.querySelectorAll(".generation-progress-list li").length,
  }));
  await window.screenshot({ path: path.join(shots, "generation-progress-desktop.png") });

  const inside = async (label) => {
    const box = await panel.boundingBox();
    const size = await window.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
    if (!box || box.x < -0.5 || box.y < -0.5 || box.x + box.width > size.width + 0.5 || box.y + box.height > size.height + 0.5) {
      throw new Error(`${label} 浮窗超出视口：${JSON.stringify({ box, size })}`);
    }
    return { box, size };
  };
  const desktop = await inside("1440x920");

  const header = panel.locator("header");
  const before = await panel.boundingBox();
  await window.mouse.move(before.x + 60, before.y + 24);
  await window.mouse.down();
  await window.mouse.move(before.x - 90, before.y - 40, { steps: 12 });
  await window.mouse.up();
  const dragged = await panel.boundingBox();
  if (Math.abs(dragged.x - before.x) < 40 || Math.abs(dragged.y - before.y) < 20) throw new Error("拖动浮窗没有改变位置");
  const stored = await window.evaluate(() => JSON.parse(window.localStorage.getItem("xinying:generation-progress-position:v1") ?? "null"));
  if (!stored) throw new Error("拖动后没有保存位置");
  await window.getByRole("button", { name: "关闭生成进度" }).click();
  await panel.waitFor({ state: "detached", timeout: 5_000 });
  await trigger.click();
  await panel.waitFor({ state: "visible", timeout: 10_000 });
  const reopened = await panel.boundingBox();
  if (Math.abs(reopened.x - dragged.x) > 2 || Math.abs(reopened.y - dragged.y) > 2) throw new Error("重开浮窗没有恢复上次位置");

  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1120, 720));
  await window.waitForTimeout(600);
  const compact = await inside("1120x720");
  await window.screenshot({ path: path.join(shots, "generation-progress-1120.png") });

  await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(390, 844));
  await window.waitForTimeout(800);
  const mobile = await inside("390x844");
  if (mobile.box.width > 367) throw new Error(`手机浮窗过宽：${mobile.box.width}`);
  await window.screenshot({ path: path.join(shots, "generation-progress-mobile.png") });
  await window.getByRole("button", { name: "关闭生成进度" }).click();
  await panel.waitFor({ state: "detached", timeout: 5_000 });

  process.stdout.write(JSON.stringify({ ok: true, projectId: project.id, visualState, desktop, compact, mobile, stored, screenshots: ["generation-progress-desktop.png", "generation-progress-1120.png", "generation-progress-mobile.png"] }) + "\n");
} finally {
  await electronApp?.close().catch(() => undefined);
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

