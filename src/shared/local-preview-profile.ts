import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export const LOCAL_PREVIEW_BUILD = "pure-mcp-local-v1";
const PROFILE_FOLDER = "xinying-pro-pure-mcp-local-preview";
const MARKER = ".xinying-preview-profile.json";
const marker = { schemaVersion: 1, build: LOCAL_PREVIEW_BUILD };

interface ProfileHost {
  isPackaged: boolean;
  getAppPath(): string;
  getPath(name: "appData"): string;
  setPath(name: "userData" | "sessionData", value: string): void;
}
export interface LocalPreviewProfile { root: string; dataDir: string; chromiumDir: string }
const ENDPOINT_FILE = "preview-browser.json";

function regular(file: string): boolean {
  try { const stat = fs.lstatSync(file); if (stat.isSymbolicLink() || !stat.isFile()) throw Error("本地体验目录中的文件类型异常，未打开原数据"); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}
function directory(parent: string, name: string): string {
  const target = path.join(parent, name);
  try { fs.mkdirSync(target, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink() || !stat.isDirectory() || fs.realpathSync(target) !== target) throw Error("本地体验目录不是独立普通目录，未打开原数据");
  return target;
}

/** Only an embedded build marker opts in. Environment variables, executable
 * names and the production version number cannot turn a stable build into a
 * preview. Called before the single-instance lock, SQLite or Chromium session.
 * Never migrate, read or copy a stable profile or an external credential. */
export function configureLocalPreview(host: ProfileHost, env: NodeJS.ProcessEnv): LocalPreviewProfile | null {
  if (!host.isPackaged) return null;
  const metadata = JSON.parse(fs.readFileSync(path.join(host.getAppPath(), "package.json"), "utf8"));
  if (!Object.hasOwn(metadata, "xinyingLocalPreview")) return null;
  if (metadata.xinyingLocalPreview !== LOCAL_PREVIEW_BUILD) throw Error("无法识别本地体验构建标记，未打开任何用户数据");
  const appData = host.getPath("appData");
  if (!path.isAbsolute(appData)) throw Error("无法确认本地体验目录，未采用正式数据目录");
  const parent = fs.realpathSync(appData), candidate = path.join(parent, PROFILE_FOLDER);
  const existed = fs.existsSync(candidate), root = directory(parent, PROFILE_FOLDER), proof = path.join(root, MARKER);
  if (regular(proof)) {
    const saved = JSON.parse(fs.readFileSync(proof, "utf8"));
    if (saved?.schemaVersion !== marker.schemaVersion || saved?.build !== marker.build || Object.keys(saved).length !== 2) throw Error("本地体验目录归属标记不一致，未打开原数据");
  } else {
    if (existed && fs.readdirSync(root).length) throw Error("本地体验目标已包含未归属的数据，未覆盖或迁移");
    fs.writeFileSync(proof, JSON.stringify(marker), { flag: "wx", mode: 0o600 });
  }
  const dataDir = directory(root, "data"), chromiumDir = directory(root, "electron-profile");
  for (const name of ["xinying.sqlite3", "xinying.sqlite3-wal", "xinying.sqlite3-shm", "automation-port", ENDPOINT_FILE]) regular(path.join(dataDir, name));
  host.setPath("userData", chromiumDir); host.setPath("sessionData", chromiumDir);
  // Override a launcher's stale data override; a preview must not attach to the
  // stable database, renderer dev server or updater even when inherited.
  env.XINYING_DATA_DIR = dataDir;
  env.XINYING_DISABLE_AUTO_UPDATE = "1";
  delete env.XINYING_CDP_PORT; delete env.VITE_DEV_SERVER_URL;
  return { root, dataDir, chromiumDir };
}

/** Chromium receives port 0 for this build and allocates its own loopback port.
 * Persist only that allocated port in the isolated data directory. No 9333/4
 * fallback and no inherited endpoint can route the preview to a stable app. */
function previewPort(profile: LocalPreviewProfile): { port: number; browserPath: string } | null {
  const file = path.join(profile.chromiumDir, "DevToolsActivePort");
  let text: string;
  try {
    if (!regular(file)) return null;
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    // Chromium may briefly lock or replace its own receipt while starting.
    // Retry this exact isolated file within the existing deadline only; never
    // use an old/default endpoint or swallow invalid files/permission errors.
    if (["EBUSY", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
    throw error;
  }
  const lines = text.trim().split(/\r?\n/);
  const port = /^\d{1,5}$/.test(lines[0]) ? Number(lines[0]) : 0;
  if (port < 1024 || port > 65535 || !/^\/devtools\/browser\/[\w-]+$/.test(lines[1] ?? "")) throw Error("本地体验版调试端口回执无效，未连接其他心影Pro");
  return { port, browserPath: lines[1] };
}

/** Only the owner of the single-instance lock may clear old launch receipts.
 * Never accept the previous process's port or a launcher-supplied endpoint. */
export function prepareLocalPreviewPort(profile: LocalPreviewProfile): void {
  for (const file of [path.join(profile.chromiumDir, "DevToolsActivePort"), path.join(profile.dataDir, "automation-port"), path.join(profile.dataDir, ENDPOINT_FILE)]) {
    if (regular(file)) fs.unlinkSync(file);
  }
}

export async function recordLocalPreviewPort(profile: LocalPreviewProfile): Promise<number> {
  const deadline = Date.now() + 5_000;
  let receipt = previewPort(profile);
  while (!receipt && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 25));
    receipt = previewPort(profile);
  }
  if (!receipt) throw Error("本地体验版尚未确认独立调试端口，未连接其他心影Pro");
  const saved = path.join(profile.dataDir, "automation-port"); regular(saved);
  const endpoint = path.join(profile.dataDir, ENDPOINT_FILE); regular(endpoint);
  fs.writeFileSync(saved, String(receipt.port), { mode: 0o600 });
  fs.writeFileSync(endpoint, JSON.stringify(receipt), { mode: 0o600 });
  return receipt.port;
}

/** CLI/MCP entrypoints may run under ELECTRON_RUN_AS_NODE and never import the
 * Electron main. Apply the same embedded profile boundary there as well. */
export function configurePackagedPreviewClient(packageRoot: string, env: NodeJS.ProcessEnv): LocalPreviewProfile | null {
  const profile = configureLocalPreview({ isPackaged: true, getAppPath: () => packageRoot, setPath() {}, getPath: () => {
    if (process.platform === "win32") return env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return process.platform === "darwin" ? path.join(os.homedir(), "Library", "Application Support") : env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  } }, env);
  if (profile) delete env.XINYING_APP_EXECUTABLE;
  return profile;
}

export function localPreviewPortCandidates(profile: LocalPreviewProfile): number[] {
  const file = path.join(profile.dataDir, "automation-port");
  if (!regular(file)) return [];
  const text = fs.readFileSync(file, "utf8").trim(), port = /^\d{1,5}$/.test(text) ? Number(text) : 0;
  return port >= 1024 && port <= 65535 ? [port] : [];
}

/** Exact browser UUID, not just a reusable TCP port. A stale receipt cannot
 * attach a CLI/MCP client to a different browser which later owns that port. */
export function localPreviewEndpoint(profile: LocalPreviewProfile): string | null {
  const file = path.join(profile.dataDir, ENDPOINT_FILE);
  if (!regular(file)) return null;
  let value: unknown;
  try { value = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
  if (!value || typeof value !== "object") return null;
  const { port, browserPath } = value as Record<string, unknown>;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535 || typeof browserPath !== "string" || !/^\/devtools\/browser\/[\w-]+$/.test(browserPath)) return null;
  if (localPreviewPortCandidates(profile)[0] !== port) return null;
  return `ws://127.0.0.1:${port}${browserPath}`;
}
