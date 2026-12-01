import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import recipe from "../../shared/python-runtime.json";

export const AI_PYTHON_RECIPE = recipe;
export const AI_PYTHON_RECIPE_HASH = createHash("sha256").update(JSON.stringify(recipe)).digest("hex");
export interface AiPythonLocation {
  platform?: NodeJS.Platform; arch?: string; packaged?: boolean; resourcesPath?: string;
  developmentRoot?: string; pathValue?: string;
}
export interface AiPythonRuntime {
  executable: string; source: "bundled" | "managed-cache" | "development-path"; version: string | null;
}
export interface AiPythonManifest {
  schema: 1; target: string; version: string; recipeSha256: string; archiveSha256: string;
}
const targetRecipe = (target: string) => {
  if (target !== "win32-x64") throw new Error("尚未提供 " + target + " 的 Pro 自管 Python；不能把其他平台的解释器当成本机依赖");
  return recipe.targets[target];
};
export function aiPythonBundleTarget(platform: NodeJS.Platform, arch: string): string {
  const target = platform + "-" + arch; targetRecipe(target); return target;
}
export function aiPythonPackagingTarget(platform: NodeJS.Platform, arch: number): string {
  if (arch !== 1) throw new Error("尚未提供此打包架构的 Pro 自管 Python");
  return aiPythonBundleTarget(platform, "x64");
}
const regular = (file: string, maximum: number) => {
  const value = fs.lstatSync(file);
  if (!value.isFile() || value.isSymbolicLink() || value.size < 1 || value.size > maximum) throw new Error("Python 组件缺失、为链接或大小不符");
  return value;
};
function directory(file: string): void {
  const value = fs.lstatSync(file);
  if (!value.isDirectory() || value.isSymbolicLink()) throw new Error("Python 组件目录不是实际普通文件夹");
}
export function aiPythonBundleFiles(target: string): string[] {
  return [...Object.keys(targetRecipe(target).files), "runtime-recipe.json", "NOTICE.txt", "manifest.json"];
}
export function aiPythonNotice(target: string): string {
  const source = targetRecipe(target);
  return [
    "CPython " + recipe.version + " — Python Software Foundation",
    "Copyright (c) 2001 Python Software Foundation; All Rights Reserved",
    "Official Windows embeddable distribution, redistributed byte-for-byte without modifying any upstream file.",
    "All Python, Microsoft Distributable Code, and bundled third-party license notices: LICENSE.txt",
    "Use and redistribution of Microsoft Distributable Code are subject to the restrictions in LICENSE.txt.",
    "Release: " + recipe.releaseUrl, "Archive: " + source.url, "Archive SHA-256: " + source.archiveSha256,
    "Pro adds only this notice, runtime-recipe.json, and manifest.json; no pip, packages, hooks or global installation.",
    "The approved script launcher adds its script directory to sys.path without removing the standard library.",
    "This is a full-access interpreter, not a filesystem or network sandbox.", "",
  ].join("\n");
}
/** Pins EVERY upstream file against the app-owned recipe, not against an
 * editable manifest's claims. No automatic download, install, or PATH fallback
 * is allowed when an installed/managed runtime is missing or corrupt. */
export function verifyAiPythonBundle(root: string, target: string): AiPythonManifest {
  const source = targetRecipe(target);
  directory(root); const base = path.join(root, target); directory(base);
  if (fs.readdirSync(base).sort().join("|") !== aiPythonBundleFiles(target).sort().join("|")) throw new Error("Python 目录包含缺失或未列入配方的文件");
  const manifestFile = path.join(base, "manifest.json"); regular(manifestFile, 4096);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")) as AiPythonManifest;
  if (manifest.schema !== 1 || manifest.target !== target || manifest.version !== recipe.version
    || manifest.recipeSha256 !== AI_PYTHON_RECIPE_HASH || manifest.archiveSha256 !== source.archiveSha256
    || Object.keys(manifest).sort().join("|") !== ["schema", "target", "version", "recipeSha256", "archiveSha256"].sort().join("|")) throw new Error("Python 组件清单与当前 Pro 配方不符");
  for (const [name, info] of Object.entries(source.files)) {
    const file = path.join(base, name); const stat = regular(file, info.bytes);
    if (stat.size !== info.bytes || createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== info.sha256) throw new Error("Python 组件完整性检查失败：" + name);
  }
  for (const [name, text] of [["runtime-recipe.json", JSON.stringify(recipe, null, 2) + "\n"], ["NOTICE.txt", aiPythonNotice(target)]]) {
    const file = path.join(base, name); regular(file, 32 * 1024);
    if (fs.readFileSync(file, "utf8") !== text) throw new Error("Python 来源、配方或许可说明不符");
  }
  return manifest;
}
export function resolveAiPythonRuntime(options: AiPythonLocation = {}): AiPythonRuntime {
  const platform = options.platform ?? process.platform, arch = options.arch ?? process.arch;
  const packaged = options.packaged ?? Boolean(process.versions.electron && !(process as NodeJS.Process & { defaultApp?: boolean }).defaultApp);
  const resources = options.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const root = packaged ? resources && path.join(resources, "python-runtime")
    : options.developmentRoot ?? path.resolve(__dirname, "../../..", "vendor/python-runtime");
  // An unrecognized managed target must never be silently replaced by a PATH
  // interpreter. Other-platform development may still use its explicit PATH.
  const target = platform + "-" + arch;
  if (packaged || root && fs.existsSync(path.join(root, target))) {
    try {
      if (!root) throw new Error("缺少组件目录");
      verifyAiPythonBundle(root, target);
      const executable = path.join(root, target, targetRecipe(target).executable);
      fs.accessSync(executable, fs.constants.R_OK);
      return { executable, source: "bundled", version: recipe.version };
    } catch {
      throw new Error("心影Pro自管 Python 缺失、损坏或尚不支持此平台，请检查依赖状态或修复安装；未扫描外部应用、使用系统 PATH 或自动安装");
    }
  }
  const names = platform === "win32" ? ["python.exe", "python3.exe"] : ["python3", "python"];
  for (const entry of (options.pathValue ?? process.env.PATH ?? process.env.Path ?? "").split(path.delimiter)) {
    const clean = entry.replace(/^"|"$/g, "");
    if (!clean || !path.isAbsolute(clean) || /WindowsApps/i.test(clean)) continue;
    for (const name of names) {
      const file = path.join(clean, name);
      try {
        const stat = fs.lstatSync(file);
        if (stat.isFile() || stat.isSymbolicLink()) {
          const actual = fs.realpathSync(file);
          if (!fs.statSync(actual).isFile()) continue;
          fs.accessSync(actual, platform === "win32" ? fs.constants.R_OK : fs.constants.X_OK);
          return { executable: actual, source: "development-path", version: null };
        }
      } catch { /* Development-only PATH entry, never probe or install packages. */ }
    }
  }
  throw new Error("缺少 Pro 自管 Python；开发环境请运行 npm run build:python。PATH 未找到 Python 3.10+（不含 WindowsApps 别名）；未扫描外部应用或自动安装");
}
export const resolveAiPythonBinary = (): string => resolveAiPythonRuntime().executable;
