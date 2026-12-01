import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import recipe from "../../shared/media-toolchain.json";

export type AiMediaBinaryName = "ffmpeg" | "ffprobe";
export const AI_MEDIA_RECIPE = recipe;
export const AI_MEDIA_RECIPE_HASH = createHash("sha256").update(JSON.stringify(recipe)).digest("hex");
export interface AiMediaBundleManifest {
  schema: 1; target: string; version: string; recipeSha256: string; sourceSha256: string;
  license: string; files: Record<string, { sha256: string; bytes: number }>;
}
export interface AiMediaBinaryLocation {
  platform?: NodeJS.Platform; arch?: string; packaged?: boolean; resourcesPath?: string;
  developmentRoot?: string; pathValue?: string;
}
const knownTargets = new Set(["win32-x64", "darwin-universal", "linux-x64", "linux-arm64"]);
const names: AiMediaBinaryName[] = ["ffmpeg", "ffprobe"];
export function aiMediaBundleTarget(platform: NodeJS.Platform, arch: string): string {
  const target = platform === "darwin" && ["x64", "arm64"].includes(arch) ? "darwin-universal" : `${platform}-${arch}`;
  if (!knownTargets.has(target)) throw new Error(`尚未提供 ${platform}/${arch} 的随包媒体组件`);
  return target;
}
/** electron-builder Arch enum; unknown/ia32/ARM Windows never gets x64 tools. */
export function aiMediaPackagingTarget(platform: NodeJS.Platform, arch: number): string {
  if (platform === "darwin" && [1, 3, 4].includes(arch)) return "darwin-universal";
  if (arch === 1) return aiMediaBundleTarget(platform, "x64");
  if (arch === 3) return aiMediaBundleTarget(platform, "arm64");
  throw new Error("No approved media bundle for this packaging architecture");
}
export function aiMediaBundleFiles(target: string): string[] {
  if (!knownTargets.has(target)) throw new Error("不支持的媒体组件目标");
  return [...names.map(name => `${name}${target.startsWith("win32-") ? ".exe" : ""}`), "COPYING.LGPLv2.1", "LICENSE.zlib", "NOTICE.txt", "build-recipe.json", `ffmpeg-${recipe.version}.tar.xz`, `zlib-${recipe.zlib.version}.tar.xz`];
}
function regular(file: string, max = 200 * 1024 * 1024): fs.Stats {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > max) throw new Error("媒体组件文件缺失、为链接或大小不符");
  return stat;
}
function directory(file: string): void {
  const stat = fs.lstatSync(file);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("媒体组件目录不完整或为链接");
}
/** Resource paths are derived by Pro, never by a model/tool argument. Hashes are
 * checked before packaging. Runtime relies on the installed app's OS integrity:
 * macOS code signing can legitimately change a Mach-O's bytes after staging. */
export function readAiMediaBundle(root: string, target: string): AiMediaBundleManifest {
  directory(root); directory(path.join(root, target));
  const base = path.join(root, target); const manifestFile = path.join(base, "manifest.json");
  regular(manifestFile, 32 * 1024);
  const value = JSON.parse(fs.readFileSync(manifestFile, "utf8")) as AiMediaBundleManifest;
  const expected = aiMediaBundleFiles(target);
  if (value.schema !== 1 || value.target !== target || value.version !== recipe.version || value.recipeSha256 !== AI_MEDIA_RECIPE_HASH
    || value.sourceSha256 !== recipe.sourceSha256 || value.license !== recipe.license || !value.files || Array.isArray(value.files)
    || Object.keys(value.files).sort().join("|") !== [...expected].sort().join("|")) throw new Error("媒体组件清单与当前应用版本不匹配");
  for (const name of expected) {
    const info = value.files[name];
    if (!info || !/^[a-f0-9]{64}$/.test(info.sha256) || !Number.isSafeInteger(info.bytes) || info.bytes < 1) throw new Error("媒体组件清单无效");
    regular(path.join(base, name));
  }
  for (const name of names) assertAiMediaArchitecture(path.join(base, `${name}${target.startsWith("win32-") ? ".exe" : ""}`), target);
  return value;
}
export function assertAiMediaArchitecture(file: string, target: string): void {
  const fd = fs.openSync(file, "r");
  try {
    const header = Buffer.alloc(64); if (fs.readSync(fd, header, 0, 64, 0) !== 64) throw new Error("媒体组件不是有效可执行文件");
    let valid = false;
    if (target === "win32-x64" && header.toString("ascii", 0, 2) === "MZ") {
      const offset = header.readUInt32LE(60); const pe = Buffer.alloc(6);
      if (offset >= 64 && offset < 1024 * 1024 && fs.readSync(fd, pe, 0, 6, offset) === 6) valid = pe.readUInt32LE(0) === 0x4550 && pe.readUInt16LE(4) === 0x8664;
    } else if (target.startsWith("linux-") && header.subarray(0, 6).equals(Buffer.from([127, 69, 76, 70, 2, 1]))) {
      valid = header.readUInt16LE(18) === (target === "linux-x64" ? 62 : 183);
    } else if (target === "darwin-universal" && [0xcafebabe, 0xcafebabf].includes(header.readUInt32BE(0))) {
      const count = header.readUInt32BE(4); const stride = header.readUInt32BE(0) === 0xcafebabe ? 20 : 32;
      if (count === 2) {
        const entries = Buffer.alloc(count * stride);
        if (fs.readSync(fd, entries, 0, entries.length, 8) === entries.length) {
          const cpus = [entries.readUInt32BE(0), entries.readUInt32BE(stride)].sort();
          valid = cpus[0] === 0x01000007 && cpus[1] === 0x0100000c;
        }
      }
    }
    if (!valid) throw new Error(`媒体组件架构不是 ${target}`);
  } finally { fs.closeSync(fd); }
}
export async function hashAiMediaFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
export async function verifyAiMediaBundle(root: string, target: string): Promise<AiMediaBundleManifest> {
  const manifest = readAiMediaBundle(root, target); const base = path.join(root, target);
  for (const [name, info] of Object.entries(manifest.files)) {
    if (regular(path.join(base, name)).size !== info.bytes || await hashAiMediaFile(path.join(base, name)) !== info.sha256) throw new Error(`媒体组件完整性检查失败：${name}`);
  }
  if (manifest.files[`ffmpeg-${recipe.version}.tar.xz`].sha256 !== recipe.sourceSha256
    || manifest.files[`zlib-${recipe.zlib.version}.tar.xz`].sha256 !== recipe.zlib.sourceSha256
    || fs.readFileSync(path.join(base, "build-recipe.json"), "utf8") !== `${JSON.stringify(recipe, null, 2)}\n`
    || !fs.readFileSync(path.join(base, "COPYING.LGPLv2.1"), "utf8").includes("GNU LESSER GENERAL PUBLIC LICENSE")
    || !fs.readFileSync(path.join(base, "LICENSE.zlib"), "utf8").includes("Jean-loup Gailly")
    || !fs.readFileSync(path.join(base, "LICENSE.zlib"), "utf8").includes("This notice may not be removed")) throw new Error("媒体组件源码、构建配方或许可缺失");
  // A closed package whitelist prevents accidentally shipping a compiler, a
  // private build profile, caches, or credentials beside the actual tools.
  if (fs.readdirSync(base).sort().join("|") !== ["manifest.json", ...aiMediaBundleFiles(target)].sort().join("|")) throw new Error("媒体组件目录包含未列入清单的内容");
  return manifest;
}
export function resolveAiMediaBinary(name: AiMediaBinaryName, options: AiMediaBinaryLocation = {}): string {
  if (!names.includes(name)) throw new Error("未知媒体组件");
  const platform = options.platform ?? process.platform; const arch = options.arch ?? process.arch;
  const packaged = options.packaged ?? Boolean(process.versions.electron && !(process as NodeJS.Process & { defaultApp?: boolean }).defaultApp);
  const resources = options.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const target = aiMediaBundleTarget(platform, arch);
  const root = packaged ? resources && path.join(resources, "media-tools") : options.developmentRoot ?? path.resolve(__dirname, "../../..", "vendor", "media-tools");
  if (packaged || root && fs.existsSync(path.join(root, target))) {
    try {
      if (!root) throw new Error("无资源路径");
      readAiMediaBundle(root, target);
      const file = path.join(root, target, `${name}${platform === "win32" ? ".exe" : ""}`);
      fs.accessSync(file, platform === "win32" ? fs.constants.R_OK : fs.constants.X_OK);
      return file;
    } catch { throw new Error("心影Pro随包媒体组件缺失、损坏或版本不符，请修复安装；未使用系统PATH或调用云端服务"); }
  }
  // Explicitly development-only compatibility. A damaged managed bundle never
  // silently falls back to an unrelated executable or removable drive.
  for (const entry of (options.pathValue ?? process.env.PATH ?? process.env.Path ?? "").split(path.delimiter)) {
    const clean = entry.replace(/^"|"$/g, ""); if (!path.isAbsolute(clean)) continue;
    const file = path.join(clean, `${name}${platform === "win32" ? ".exe" : ""}`);
    try { if (fs.statSync(file).isFile()) { fs.accessSync(file, platform === "win32" ? fs.constants.R_OK : fs.constants.X_OK); return fs.realpathSync(file); } } catch { /* Next explicit development PATH entry. */ }
  }
  throw new Error(`缺少${name}媒体分析组件；开发环境请先运行 npm run build:media，未调用云端服务`);
}
