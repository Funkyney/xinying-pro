import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export const PRODUCTION_PROFILE_MARKER = "xinying-director-profile.json";
export const PROMOTED_PROFILE = { schemaVersion: 1, profile: "promoted-local-preview" } as const;
interface Host {
  isPackaged: boolean;
  getPath(name: "appData"): string;
  setPath(name: "userData" | "sessionData", value: string): void;
}

function plain(target: string, kind: "file" | "directory"): void {
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink() || !(kind === "file" ? stat.isFile() : stat.isDirectory()) ||
      fs.realpathSync(target).toLowerCase() !== target.toLowerCase()) {
    throw Error("正式版数据承接路径异常；未打开或迁移数据");
  }
}
function exact(file: string, expected: object): void {
  plain(file, "file");
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!saved || Object.keys(saved).length !== Object.keys(expected).length ||
      Object.entries(expected).some(([key, value]) => saved[key] !== value)) {
    throw Error("正式版数据承接标记不一致；未打开或迁移数据");
  }
}

/** Explicit local opt-in written only by an authorized promotion. No automatic
 * discovery, arbitrary paths, credential copies or preview/update behavior.
 * Continue using the existing profile in place, preserving OS encryption and
 * absolute material paths; the previous stable profile remains untouched. */
export function configureProductionProfile(host: Host, env: NodeJS.ProcessEnv): string | null {
  if (!host.isPackaged || process.platform !== "win32") return null;
  const appData = host.getPath("appData");
  if (!path.isAbsolute(appData)) throw Error("无法确认正式版数据承接位置");
  // Match the established preview's logical filesystem namespace. Windows
  // packaged-app virtualization may give native handles a different backing
  // path without a symlink; lstat + JS realpath still reject actual junctions.
  const parent = fs.realpathSync(appData);
  const marker = path.join(parent, PRODUCTION_PROFILE_MARKER);
  try { fs.lstatSync(marker); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  exact(marker, PROMOTED_PROFILE);
  const root = path.join(parent, "xinying-pro-pure-mcp-local-preview"); plain(root, "directory");
  exact(path.join(root, ".xinying-preview-profile.json"), { schemaVersion: 1, build: "pure-mcp-local-v1" });
  const dataDir = path.join(root, "data"), chromiumDir = path.join(root, "electron-profile");
  plain(dataDir, "directory"); plain(chromiumDir, "directory"); plain(path.join(dataDir, "xinying.sqlite3"), "file");
  env.XINYING_DATA_DIR = dataDir;
  host.setPath("userData", chromiumDir); host.setPath("sessionData", chromiumDir);
  return dataDir;
}

export function configureProductionClient(packageRoot: string, env: NodeJS.ProcessEnv): void {
  // Source CLI/dev runs must never opt into a packaged user's profile.
  if (!packageRoot.endsWith(".asar")) return;
  configureProductionProfile({ isPackaged: true, setPath() {},
    getPath: () => env.APPDATA || path.join(os.homedir(), "AppData", "Roaming") }, env);
}
