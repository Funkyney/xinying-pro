import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { AiFolderInfo } from "../../shared/ai-contracts";

export type AiFileAccessResolver = <T>(candidate: string | undefined, operation: string, write: boolean,
  action: (file: string, requested: string) => T, allowMissing?: boolean) => T;
type Entry = { relative: string; directory: boolean; stat: fs.Stats; hash?: string };
export type AiFolderSnapshot = { info: AiFolderInfo; entries: Entry[] };
// A bound is a refusal, never permission to silently omit the rest of a tree.
export const AI_FOLDER_MAX_ENTRIES = 10_000;
export const AI_FOLDER_MAX_BYTES = 64 * 1024 ** 3;
const stamp = (stat: fs.Stats) => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.mode}:${stat.nlink}`;
const sameEntry = (a: fs.Stats, b: fs.Stats) => a.dev === b.dev && a.ino === b.ino && a.mode === b.mode && a.isDirectory() === b.isDirectory();
const samePath = (a: string, b: string) => path.relative(a, b) === "";

function inspect(candidate: string, access: AiFileAccessResolver, write: boolean): { file: string; stat: fs.Stats } {
  return access(candidate, "folder-entry", write, (file, requested) => {
    if (!samePath(file, requested) || fs.lstatSync(requested).isSymbolicLink()) throw new Error("文件夹整理不跟随符号链接或目录联接，请选择真实位置");
    const stat = fs.lstatSync(file);
    if (!stat.isDirectory() && !stat.isFile()) throw new Error("文件夹包含非常规条目，未继续整理");
    return { file, stat };
  });
}

/** Full bounded manifest, including empty directories, byte hashes and entry
 * identities. Private/sensitive/unreadable children fail the entire request. */
export async function scanAiFolder(candidate: string, access: AiFileAccessResolver, current: () => void, write = false): Promise<AiFolderSnapshot> {
  current();
  const root = access(candidate, "folder-root", write, file => file);
  const source = inspect(candidate, access, write);
  if (!source.stat.isDirectory() || !samePath(root, source.file)) throw new Error("请选择普通文件夹");
  const entries: Entry[] = [], buffer = Buffer.allocUnsafe(256 * 1024); let size = 0, fileCount = 0, directoryCount = 0;
  const visit = async (relative: string, depth: number): Promise<void> => {
    current();
    if (depth > 64 || entries.length >= AI_FOLDER_MAX_ENTRIES) throw new Error("文件夹超过整理上限（10000个条目／64层）；请缩小范围，不会只处理部分文件");
    const absolute = path.join(root, relative);
    const before = inspect(absolute, access, write);
    const entry: Entry = { relative, directory: before.stat.isDirectory(), stat: before.stat };
    entries.push(entry);
    if (entry.directory) {
      if (relative) directoryCount++;
      // opendir iteration bounds memory even for a single enormous directory.
      const directory = await fs.promises.opendir(absolute);
      try {
        let item: fs.Dirent | null;
        while ((item = await directory.read())) {
          current();
          const child = path.join(relative, item.name);
          await visit(child, depth + 1);
        }
      } finally { await directory.close(); }
    } else {
      size += before.stat.size; fileCount++;
      if (!Number.isSafeInteger(size) || size > AI_FOLDER_MAX_BYTES) throw new Error("文件夹内容超过64GB单次整理上限，请缩小范围；未截断处理");
      const handle = await fs.promises.open(absolute, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        if (stamp(await handle.stat()) !== stamp(before.stat)) throw new Error("扫描时源文件变化，请重新检查文件夹");
        const hash = createHash("sha256"); let position = 0;
        while (position < before.stat.size) {
          current();
          const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, before.stat.size - position), position);
          if (!bytesRead) throw new Error("扫描时源文件被截短，请重新检查文件夹");
          hash.update(buffer.subarray(0, bytesRead)); position += bytesRead;
        }
        if (stamp(await handle.stat()) !== stamp(before.stat)) throw new Error("扫描时源文件变化，请重新检查文件夹");
        entry.hash = hash.digest("hex");
      } finally { await handle.close(); }
    }
    current();
    if (stamp(inspect(absolute, access, write).stat) !== stamp(before.stat)) throw new Error("扫描时文件夹内容或位置变化，请重新检查");
  };
  await visit("", 0);
  current();
  // Detect earlier entries changing while later files were being hashed.
  for (const entry of entries) {
    current();
    if (stamp(inspect(path.join(root, entry.relative), access, write).stat) !== stamp(entry.stat)) throw new Error("扫描期间文件夹变化，请重新检查");
  }
  entries.sort((a, b) => a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0);
  const digest = createHash("sha256").update(`xinying-folder-v1\0${root}\0`);
  for (const entry of entries) digest.update(JSON.stringify([entry.relative, entry.directory, stamp(entry.stat), entry.hash ?? ""]));
  return { info: { path: root, name: path.basename(root), directory: true, versionScope: "tree", size,
    version: digest.digest("hex"), modifiedAt: source.stat.mtime.toISOString(), fileCount, directoryCount }, entries };
}

/** Check paths and entry identities again without rereading all bytes. Directory
 * stamps detect additions/removals; full hashes are checked by scanAiFolder. */
export function assertAiFolderSnapshot(snapshot: AiFolderSnapshot, access: AiFileAccessResolver, current: () => void, write = false): void {
  current(); access(snapshot.info.path, "folder-root", write, file => {
    if (!samePath(file, snapshot.info.path)) throw new Error("文件夹实际位置变化");
  });
  for (const entry of snapshot.entries) {
    current();
    if (stamp(inspect(path.join(snapshot.info.path, entry.relative), access, write).stat) !== stamp(entry.stat)) throw new Error("文件夹内容或位置已变化，保留源文件夹供核对");
  }
}

export function assertAiFolderCopy(source: AiFolderSnapshot, target: AiFolderSnapshot): void {
  if (source.entries.length !== target.entries.length) throw new Error("目标文件夹条目数量不一致，保留源文件夹");
  for (let i = 0; i < source.entries.length; i++) {
    const a = source.entries[i], b = target.entries[i];
    if (a.relative !== b.relative || a.directory !== b.directory || (!a.directory && (a.stat.size !== b.stat.size || a.hash !== b.hash))) {
      throw new Error("目标文件夹内容校验不一致，保留源文件夹");
    }
  }
}

/** Exclusive destination creation: never use directory rename-overwrite or
 * merge. Failure leaves the exact partial destination visible for inspection;
 * neither source nor a user-populated destination is recursively deleted. */
export async function copyAiFolder(source: AiFolderSnapshot, target: string, access: AiFileAccessResolver,
  signal: AbortSignal, current: () => void, published: () => void): Promise<void> {
  const parent = inspect(path.dirname(target), access, true);
  if (!parent.stat.isDirectory()) throw new Error("目标父文件夹无效");
  const capacity = await fs.promises.statfs(parent.file, { bigint: true });
  current();
  if (capacity.bavail * capacity.bsize < BigInt(source.info.size) + 64n * 1024n * 1024n) throw new Error("目标磁盘空间不足（需容纳完整副本并保留64MB余量），未创建目标或回收源目录");
  const created = new Map<string, fs.Stats>();
  const guard = (relative: string): string => {
    current();
    if (!sameEntry(inspect(parent.file, access, true).stat, parent.stat)) throw new Error("目标父文件夹位置变化，未继续复制");
    let folder = path.dirname(relative);
    while (folder !== ".") {
      const expected = created.get(folder);
      if (!expected || !sameEntry(inspect(path.join(target, folder), access, true).stat, expected)) throw new Error("目标文件夹位置变化，未继续复制");
      folder = path.dirname(folder);
    }
    if (created.has("") && !sameEntry(inspect(target, access, true).stat, created.get("")!)) throw new Error("目标根文件夹位置变化，未继续复制");
    return path.join(target, relative);
  };
  // Root is first; parent folders always precede their children in this order.
  const entries = [...source.entries].sort((a, b) => a.relative.split(path.sep).length - b.relative.split(path.sep).length || (a.relative < b.relative ? -1 : 1));
  for (const entry of entries) {
    const destination = guard(entry.relative);
    const original = path.join(source.info.path, entry.relative);
    if (stamp(inspect(original, access, false).stat) !== stamp(entry.stat)) throw new Error("复制前源条目变化，保留源文件夹");
    access(destination, "folder-destination", true, file => {
      if (!samePath(file, destination)) throw new Error("目标实际位置变化，未继续复制");
    }, true);
    if (entry.directory) {
      fs.mkdirSync(destination, { mode: 0o700 });
      if (!entry.relative) published();
      created.set(entry.relative, fs.lstatSync(destination));
      continue;
    }
    const input = await fs.promises.open(original, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      current(); guard(entry.relative);
      if (stamp(await input.stat()) !== stamp(entry.stat)) throw new Error("源文件在复制前变化");
      const output = await fs.promises.open(destination, "wx", entry.stat.mode & 0o777);
      let read: fs.ReadStream | undefined, write: fs.WriteStream | undefined;
      try {
        const outputIdentity = await output.stat();
        const guardOutput = () => {
          guard(entry.relative);
          if (!sameEntry(inspect(destination, access, true).stat, outputIdentity)) throw new Error("复制目标被替换，未继续写入或回收源目录");
        };
        guardOutput();
        const hash = createHash("sha256");
        if (entry.stat.size) {
          read = input.createReadStream({ autoClose: false, start: 0, end: entry.stat.size - 1, highWaterMark: 256 * 1024 });
          write = output.createWriteStream({ autoClose: false });
          const hashing = new Transform({ transform(chunk, _encoding, callback) { try { current(); guardOutput(); hash.update(chunk); callback(null, chunk); } catch (error) { callback(error as Error); } } });
          await pipeline(read, hashing, write, { signal });
        }
        current(); guardOutput();
        if (stamp(await input.stat()) !== stamp(entry.stat) || (await output.stat()).size !== entry.stat.size || hash.digest("hex") !== entry.hash) throw new Error("复制时源文件变化或内容校验失败，保留源文件夹");
        await output.chmod(entry.stat.mode & 0o777);
        await output.utimes(entry.stat.atime, entry.stat.mtime);
        await output.sync();
      } finally { read?.destroy(); write?.destroy(); await output.close(); }
    } finally { await input.close(); }
  }
  // Restore ordinary mode/mtime, not ownership, ACLs, xattrs or hard-link identity.
  for (const entry of entries.filter(item => item.directory).reverse()) {
    const destination = guard(entry.relative);
    fs.utimesSync(destination, entry.stat.atime, entry.stat.mtime);
    fs.chmodSync(destination, entry.stat.mode & 0o777);
    created.set(entry.relative, fs.lstatSync(destination));
  }
  current();
}
