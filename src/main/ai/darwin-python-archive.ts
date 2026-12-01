import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Parser } from "tar";
import recipe from "../../shared/python-runtime-darwin.json";

export const DARWIN_PYTHON_RECIPE = recipe;
export type DarwinPythonTarget = keyof typeof recipe.targets;
export interface DarwinPythonFile { name: string; bytes: Buffer; sha256: string; mode: number; materializedFrom: string | null }
export interface DarwinPythonArchive {
  readonly target: DarwinPythonTarget; readonly archiveSha256: string;
  readonly files: readonly Readonly<Omit<DarwinPythonFile, "bytes"> & { bytes: number }>[];
  readonly directories: readonly string[];
}
interface ArchiveEntry { name: string; type: "File" | "SymbolicLink" | "Directory"; mode: number; bytes: Buffer; link: string }
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
// No caller-authored manifest or structurally similar object can become an
// extraction authority. Original payload bytes never leave this private map.
const pinnedArchives = new WeakMap<DarwinPythonArchive, { files: DarwinPythonFile[]; directories: string[] }>();
const trusted = (archive: DarwinPythonArchive) => {
  const value = pinnedArchives.get(archive);
  if (!value) throw Error("Mac Python 暂存必须来自本进程校验的固定原始归档");
  return value;
};
export function darwinPythonSource(target: string) {
  if (target !== "darwin-arm64" && target !== "darwin-x64") throw Error("尚未固定此 Mac Python 架构");
  return recipe.targets[target];
}
function safeName(value: string, directory = false): string {
  const name = directory && value.endsWith("/") ? value.slice(0, -1) : value;
  if (name.length > 1024 || /[\\:\x00-\x1f\x7f]/.test(name) || !/^python(?:\/|$)/.test(name)
    || name.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part)
      || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw Error("Mac Python 归档路径不安全");
  return name;
}

/** Parse without filesystem extraction. The only mutating entry point below
 * accepts a snapshot produced from the exact pinned distribution, never tar's
 * archive-controlled extraction paths, links, modes or executable hooks. */
export async function inspectDarwinPythonTar(bytes: Buffer, assertActive: () => void = () => {}): Promise<{ files: DarwinPythonFile[]; directories: string[] }> {
  assertActive();
  const entries = new Map<string, ArchiveEntry>(), folded = new Set<string>();
  let expanded = 0;
  await new Promise<void>((resolve, reject) => {
    const parser = new Parser({ strict: true, maxMetaEntrySize: 4096, maxDecompressionRatio: 1000,
      onReadEntry(entry) {
        try {
          assertActive();
          if (!["File", "SymbolicLink", "Directory"].includes(entry.type) || entry.invalid || entry.unsupported) throw Error("Mac Python 归档包含特殊设备或不支持的条目");
          const name = safeName(entry.path, entry.type === "Directory");
          // tar normalizes Windows separators before exposing entry.path.
          // Reject the original spelling as well; normalization is not consent
          // to reinterpret an archive-controlled name or link on another OS.
          if (safeName(entry.header.path ?? "", entry.type === "Directory") !== name
            || (entry.header.linkpath ?? "") !== (entry.linkpath ?? "")) throw Error("Mac Python 归档路径被平台重新解释");
          if (entries.size >= recipe.maximumEntries || folded.has(name.toLowerCase())) throw Error("Mac Python 归档条目过多、重复或大小写冲突");
          const mode = entry.mode ?? 0;
          if (mode & 0o7000 || !Number.isSafeInteger(entry.size) || entry.size < 0) throw Error("Mac Python 归档权限或大小异常");
          if (entry.type !== "File" && entry.size !== 0) throw Error("Mac Python 非文件条目含有数据");
          expanded += entry.size;
          if (expanded > recipe.maximumExpandedBytes) throw Error("Mac Python 展开总量超过限制");
          const item: ArchiveEntry = { name, type: entry.type as ArchiveEntry["type"], mode, bytes: Buffer.alloc(0), link: entry.linkpath ?? "" };
          if (item.type === "SymbolicLink" && (!item.link || /[\\/:\x00-\x1f\x7f]/.test(item.link) || item.link === "." || item.link === "..")) throw Error("Mac Python 仅允许同目录普通文件别名");
          entries.set(name, item); folded.add(name.toLowerCase());
          const chunks: Buffer[] = []; let size = 0;
          entry.on("data", (chunk: Buffer) => {
            try { assertActive(); } catch (error) { parser.abort(error instanceof Error ? error : Error(String(error))); return; }
            size += chunk.length;
            if (size > entry.size) parser.abort(Error("Mac Python 归档内容超出条目大小"));
            else chunks.push(chunk);
          });
          entry.on("end", () => {
            if (size !== entry.size) { parser.abort(Error("Mac Python 归档条目不完整")); return; }
            item.bytes = Buffer.concat(chunks);
          });
          entry.resume();
        } catch (error) { parser.abort(error instanceof Error ? error : Error(String(error))); }
      },
    });
    parser.once("error", reject); parser.once("end", resolve);
    parser.end(bytes);
  });
  assertActive();
  if (!entries.size) throw Error("Mac Python 归档为空");
  const directories = new Set<string>(["python"]), files: DarwinPythonFile[] = [];
  for (const item of entries.values()) {
    assertActive();
    for (let parent = path.posix.dirname(item.name); parent !== "."; parent = path.posix.dirname(parent)) {
      const existing = entries.get(parent);
      if (existing && existing.type !== "Directory") throw Error("Mac Python 文件或链接不能作为父目录");
      directories.add(parent);
    }
    if (item.type === "Directory") { directories.add(item.name); continue; }
    const source = item.type === "SymbolicLink" ? entries.get(path.posix.join(path.posix.dirname(item.name), item.link)) : item;
    if (!source || source.type !== "File") throw Error("Mac Python 别名目标缺失、为目录或链接链");
    files.push({ name: item.name, bytes: source.bytes, sha256: hash(source.bytes),
      mode: source.mode & 0o111 ? 0o500 : 0o400, materializedFrom: item.type === "SymbolicLink" ? source.name : null });
  }
  if (files.reduce((sum, file) => sum + file.bytes.length, 0) > recipe.maximumExpandedBytes) throw Error("Mac Python 别名展开总量超过限制");
  const allNames = new Set<string>();
  for (const name of [...directories, ...files.map(file => file.name)]) {
    if (allNames.has(name.toLowerCase())) throw Error("Mac Python 隐含目录与条目存在大小写冲突");
    allNames.add(name.toLowerCase());
  }
  return { files: files.sort((a, b) => a.name.localeCompare(b.name)), directories: [...directories].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b)) };
}

export async function readPinnedDarwinPythonArchive(file: string, target: DarwinPythonTarget, assertActive: () => void = () => {}): Promise<DarwinPythonArchive> {
  assertActive();
  const source = darwinPythonSource(target), stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size !== source.archiveBytes) throw Error("Mac Python 原始归档大小或身份不符");
  const bytes = fs.readFileSync(file);
  if (bytes.length !== source.archiveBytes || hash(bytes) !== source.archiveSha256) throw Error("Mac Python 原始归档摘要不符");
  assertActive();
  const inspected = await inspectDarwinPythonTar(bytes, assertActive);
  const executable = inspected.files.find(entry => entry.name === source.executable);
  if (!executable || executable.materializedFrom || !(executable.mode & 0o100)) throw Error("Mac Python 主解释器缺失或不是普通可执行文件");
  // Thin Mach-O identity is checked statically, without executing foreign code.
  const magic = executable.bytes.readUInt32LE(0), cpu = executable.bytes.readUInt32LE(4);
  if (magic !== 0xfeedfacf || cpu !== (target === "darwin-arm64" ? 0x0100000c : 0x01000007)) throw Error("Mac Python Mach-O 架构不匹配");
  const archive = Object.freeze({ target, archiveSha256: source.archiveSha256,
    files: Object.freeze(inspected.files.map(file => Object.freeze({ ...file, bytes: file.bytes.length }))),
    directories: Object.freeze([...inspected.directories]) });
  pinnedArchives.set(archive, inspected);
  return archive;
}

const ordinaryDirectory = (directory: string) => {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== directory) throw Error("Mac Python 私有目录不是实际文件夹");
};
/** Expected bytes come from a freshly hash-verified ORIGINAL archive, never a
 * self-authored cache manifest. No executable is run and no network is used. */
export function verifyDarwinPythonCandidate(directory: string, archive: DarwinPythonArchive, assertActive: () => void = () => {}): void {
  assertActive();
  const pinned = trusted(archive);
  ordinaryDirectory(directory);
  if (process.platform !== "win32" && (fs.lstatSync(directory).mode & 0o777) !== 0o700) throw Error("Mac Python 私有根目录权限不符");
  const expectedFiles = new Map(pinned.files.map(file => [file.name, file]));
  const expectedDirectories = new Set(pinned.directories); let files = 0, directories = 0;
  const visit = (relative: string) => {
    for (const name of fs.readdirSync(path.join(directory, relative))) {
      assertActive();
      const entry = relative ? `${relative}/${name}` : name, file = path.join(directory, ...entry.split("/"));
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) throw Error("Mac Python 私有目录不能含符号链接");
      if (stat.isDirectory()) {
        if (!expectedDirectories.has(entry)) throw Error("Mac Python 出现未声明目录");
        if (process.platform !== "win32" && (stat.mode & 0o777) !== 0o700) throw Error("Mac Python 私有目录权限不符");
        directories++; visit(entry); continue;
      }
      const expected = expectedFiles.get(entry);
      if (!expected || !stat.isFile() || stat.nlink !== 1 || stat.size !== expected.bytes.length || hash(fs.readFileSync(file)) !== expected.sha256) throw Error("Mac Python 私有文件完整性不符：" + entry);
      if (process.platform !== "win32" && (stat.mode & 0o777) !== expected.mode) throw Error("Mac Python 私有文件权限不符");
      files++;
    }
  };
  visit("");
  assertActive();
  if (files !== pinned.files.length || directories !== pinned.directories.length) throw Error("Mac Python 私有目录内容缺失");
}

/** Build/runtime preparation primitive. It writes only a newly created private
 * staging directory, does not follow archive links, overwrite a cache, run pip,
 * launch Python, alter signing, or silently repair modified files. Callers must
 * separately finish source/license compliance before distributing the payload. */
export function stageDarwinPythonCandidate(parent: string, archive: DarwinPythonArchive, assertActive: () => void = () => {}): string {
  assertActive();
  const pinned = trusted(archive);
  ordinaryDirectory(parent);
  const destination = path.join(parent, archive.target);
  if (fs.existsSync(destination)) { verifyDarwinPythonCandidate(destination, archive, assertActive); return destination; }
  const staging = fs.mkdtempSync(path.join(parent, `.${archive.target}-staging-`)); fs.chmodSync(staging, 0o700);
  for (const name of pinned.directories) {
    assertActive();
    const target = path.join(staging, ...name.split("/"));
    ordinaryDirectory(path.dirname(target)); fs.mkdirSync(target, { mode: 0o700 });
  }
  for (const file of pinned.files) {
    assertActive();
    const target = path.join(staging, ...file.name.split("/")); ordinaryDirectory(path.dirname(target));
    fs.writeFileSync(target, file.bytes, { flag: "wx", mode: file.mode });
  }
  verifyDarwinPythonCandidate(staging, archive, assertActive);
  assertActive();
  if (fs.existsSync(destination)) throw Error("Mac Python 目标在准备期间出现，保留暂存，不覆盖");
  fs.renameSync(staging, destination); verifyDarwinPythonCandidate(destination, archive, assertActive);
  return destination;
}
