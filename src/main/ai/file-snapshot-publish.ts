import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";

const stamp = (stat: fs.Stats) => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.mode}`;
const sameEntry = (a: fs.Stats, b: fs.Stats) => a.dev === b.dev && a.ino === b.ino && a.mode === b.mode;
export const aiFileEntryVersion = (file: string, stat: fs.Stats) => createHash("sha256").update(`${file}\0${stamp(stat)}`).digest("hex");

export function unavailableAiHardLink(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code ?? "";
  // Windows/libuv reports EISDIR for an ordinary file on exFAT. This is only
  // considered after our caller has validated an ordinary source/parent.
  return ["EXDEV", "ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EPERM"].includes(code) || process.platform === "win32" && code === "EISDIR";
}

async function readbackTarget(target: string, size: number, identity: fs.Stats, expectedHash: string,
  check: () => fs.Stats): Promise<fs.Stats> {
  check();
  const handle = await fs.promises.open(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  let verifiedStamp: string | undefined;
  try {
    check();
    const before = fs.fstatSync(handle.fd);
    if (!before.isFile() || !sameEntry(before, identity) || before.size !== size) throw Error("目标在原件回读前被替换，保留源文件");
    const beforeReadback = stamp(before), hash = createHash("sha256"), buffer = Buffer.allocUnsafe(256 * 1024);
    let position = 0;
    while (position < size) {
      check();
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - position), position);
      check();
      if (!bytesRead) throw Error("目标回读被截短，保留源文件");
      hash.update(buffer.subarray(0, bytesRead)); position += bytesRead;
    }
    check();
    if (stamp(fs.fstatSync(handle.fd)) !== beforeReadback || hash.digest("hex") !== expectedHash) throw Error("目标原件回读校验失败，保留源文件和目标供核对");
    verifiedStamp = beforeReadback;
  } finally { await handle.close(); }
  const final = check();
  if (stamp(final) !== verifiedStamp) throw Error("目标在完成回读后变化，未删除源文件");
  return final;
}

/** Prefer atomic no-overwrite link publication. On FAT/exFAT, reserve the final
 * path exclusively and stream+readback-verify a copy instead. A visible partial
 * target is never deleted on failure and never permits source removal. */
export async function publishAiFileSnapshot(snapshot: string, target: string, current: () => void,
  authorizeTarget: () => void, published: () => void,
  expected: { stat: fs.Stats; sha256: string }): Promise<{ stat: fs.Stats; linked: boolean }> {
  let source = fs.lstatSync(snapshot);
  const parentPath = path.dirname(target), parent = fs.lstatSync(parentPath);
  if (!source.isFile() || source.isSymbolicLink() || !parent.isDirectory() || parent.isSymbolicLink()) throw Error("复制快照或目标父目录不再是普通文件／目录");
  if (!sameEntry(source, expected.stat) || source.size !== expected.stat.size) throw Error("复制快照已被替换，保留源文件和替换条目");
  const guard = () => {
    current(); authorizeTarget();
    const actual = fs.lstatSync(parentPath);
    if (!actual.isDirectory() || actual.isSymbolicLink() || !sameEntry(actual, parent)) throw Error("复制期间目标父目录变化，保留源文件供核对");
    if (stamp(fs.lstatSync(snapshot)) !== stamp(source)) throw Error("复制快照已变化，未继续发布目标");
  };
  guard();
  let linked = false;
  try {
    fs.linkSync(snapshot, target); linked = true; published();
    // Our new link legitimately changes ctime. Pin that version, but verify
    // bytes against the original input stream, never a newly trusted snapshot.
    const before = source; source = fs.lstatSync(snapshot);
    const result = fs.lstatSync(target);
    if (!sameEntry(source, before) || source.size !== before.size || source.mtimeMs !== before.mtimeMs
      || !result.isFile() || !sameEntry(source, result) || result.size !== source.size || result.mtimeMs !== source.mtimeMs) throw Error("已创建目标但身份或内容版本变化，请核对两端");
    const verified = await readbackTarget(target, source.size, result, expected.sha256, () => {
      guard(); const actual = fs.lstatSync(target);
      if (!actual.isFile() || actual.isSymbolicLink() || !sameEntry(actual, result)) throw Error("复制目标被替换，保留两端，不删除源文件");
      return actual;
    });
    return { stat: verified, linked: true };
  } catch (error) { if (linked || !unavailableAiHardLink(error)) throw error; }
  guard();
  const capacity = await fs.promises.statfs(parentPath, { bigint: true });
  guard();
  if (capacity.bavail * capacity.bsize < BigInt(source.size) + 64n * 1024n * 1024n) throw Error("目标磁盘空间不足：无硬链接卷需要完整目标副本及64MB余量；源文件保留");
  let input: FileHandle | undefined, output: FileHandle | undefined;
  let outputIdentity: fs.Stats | undefined;
  const checkOutput = () => {
    guard();
    const actual = fs.lstatSync(target);
    if (!outputIdentity || !actual.isFile() || actual.isSymbolicLink() || !sameEntry(actual, outputIdentity)) throw Error("复制目标被替换，保留两端，不删除源文件");
    return actual;
  };
  try {
    input = await fs.promises.open(snapshot, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    guard();
    if (stamp(await input.stat()) !== stamp(source)) throw Error("复制快照在打开时变化");
    guard();
    // wx+ is essential: copyFile/rename without exclusive creation may replace
    // another application's new destination. Close the writer before readback
    // so exFAT's close-time timestamp rounding is not mistaken for tampering.
    output = await fs.promises.open(target, "wx+", source.mode & 0o777);
    published(); outputIdentity = fs.fstatSync(output.fd); checkOutput();
    const buffer = Buffer.allocUnsafe(256 * 1024), copiedHash = createHash("sha256");
    let position = 0;
    while (position < source.size) {
      checkOutput();
      const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, source.size - position), position);
      checkOutput();
      if (!bytesRead) throw Error("复制快照被截短，目标可能不完整");
      copiedHash.update(buffer.subarray(0, bytesRead));
      let written = 0;
      while (written < bytesRead) {
        checkOutput();
        const result = await output.write(buffer, written, bytesRead - written, position + written);
        checkOutput();
        if (!result.bytesWritten) throw Error("目标写入未前进，保留源文件和部分目标");
        written += result.bytesWritten;
      }
      position += bytesRead;
    }
    checkOutput(); await output.sync(); checkOutput();
    if (stamp(await input.stat()) !== stamp(source) || fs.fstatSync(output.fd).size !== source.size) throw Error("复制期间快照或目标大小变化");
    if (copiedHash.digest("hex") !== expected.sha256) throw Error("复制快照内容与源文件不符，保留源文件和目标供核对");
  } finally {
    try { await output?.close(); } finally { await input?.close(); }
  }
  return { stat: await readbackTarget(target, source.size, outputIdentity!, expected.sha256, checkOutput), linked: false };
}
