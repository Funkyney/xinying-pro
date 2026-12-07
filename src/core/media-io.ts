import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AppError } from "./errors";

const hashes = new Map<string, string>();
const stamp = (s: fs.Stats) => JSON.stringify([s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs]);
const key = (file: string, s: fs.Stats) => `${path.resolve(file)}\0${stamp(s)}`;
const changed = () => new AppError("REFERENCE_CHANGED", "素材在本地准备期间发生变化，未继续处理；请核对原文件后重试");
function remember(file: string, s: fs.Stats, digest: string) {
  hashes.set(key(file, s), digest);
  if (hashes.size > 2048) hashes.delete(hashes.keys().next().value!);
}
export function hashMediaFile(file: string, noFollow = false): string {
  if (noFollow && fs.lstatSync(file).isSymbolicLink()) throw changed();
  const before = fs.statSync(file), cached = hashes.get(key(file, before));
  if (cached) return cached;
  const hash = crypto.createHash("sha256"), fd = fs.openSync(file, fs.constants.O_RDONLY | (noFollow ? fs.constants.O_NOFOLLOW ?? 0 : 0)), buffer = Buffer.allocUnsafe(4 * 1024 * 1024);
  try { let length: number; while ((length = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, length)); }
  finally { fs.closeSync(fd); }
  const after = fs.statSync(file); if (stamp(before) !== stamp(after)) throw changed();
  const digest = hash.digest("hex"); remember(file, after, digest); return digest;
}
async function hashAsync(file: string, check: () => void): Promise<{ digest: string; stat: fs.Stats }> {
  check(); const before = await fs.promises.stat(file); if (!before.isFile()) throw changed();
  const cached = hashes.get(key(file, before)); if (cached) return { digest: cached, stat: before };
  const hash = crypto.createHash("sha256");
  let checkedAt = Date.now();
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) {
    if (Date.now() - checkedAt >= 100) { check(); checkedAt = Date.now(); }
    hash.update(chunk);
  }
  const after = await fs.promises.stat(file); check(); if (stamp(before) !== stamp(after)) throw changed();
  const digest = hash.digest("hex"); remember(file, after, digest); return { digest, stat: after };
}
type Copy = { file: string; stamp: string };
let activeCopies: Map<string, Copy[]> | undefined;

/** Consume a byte-verified independent copy using metadata-only publication.
 * No source hardlinks, no async callback inside a SQLite transaction. */
export function copyMediaFile(source: fs.PathLike, destination: fs.PathLike, flags = 0): void {
  if (!activeCopies || typeof source !== "string" || typeof destination !== "string") { fs.copyFileSync(source, destination, flags); return; }
  const digest = hashMediaFile(source), copy = activeCopies.get(digest)?.shift();
  if (!copy) { fs.copyFileSync(source, destination, flags); return; }
  if (stamp(fs.statSync(copy.file)) !== copy.stamp) throw changed();
  if (flags & fs.constants.COPYFILE_EXCL) { fs.linkSync(copy.file, destination); fs.unlinkSync(copy.file); }
  else fs.renameSync(copy.file, destination);
  remember(destination, fs.statSync(destination), digest);
}

/** Perform expensive hashing/copying before the synchronous transactional
 * commit. The caller must check permissions first and recheck its live draft
 * in check/commit. Prepared copies exist only for this synchronous callback. */
export async function withPreparedMedia<T>(root: string, files: Array<{ path: string; copies: number }>, commit: () => T, check: () => void = () => undefined,
  aliases: (digest: string) => string[] = () => []): Promise<T> {
  const copies = new Map<string, Copy[]>(), versions = new Map<string, string>(), created: string[] = [];
  let directory: string | undefined;
  try {
    for (const entry of files) {
      check(); if (!Number.isSafeInteger(entry.copies) || entry.copies < 0 || entry.copies > 25) throw Error("Invalid media preparation count");
      const source = await hashAsync(entry.path, check); versions.set(entry.path, stamp(source.stat));
      // A deduplicated shared-library source can have a different private path.
      // Warm and verify it asynchronously too; never trust its DB hash as proof
      // of unchanged bytes, or let that cache miss reintroduce a blocking read.
      for (const alias of aliases(source.digest)) {
        if (versions.has(alias)) continue;
        try {
          const current = await hashAsync(alias, check);
          if (current.digest !== source.digest) throw changed();
          versions.set(alias, stamp(current.stat));
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      }
      for (let index = 0; index < entry.copies; index++) {
        check(); directory ??= await fs.promises.mkdtemp(path.join(root, ".media-prepare-"));
        const file = path.join(directory, crypto.randomUUID()); created.push(file);
        await fs.promises.copyFile(entry.path, file, fs.constants.COPYFILE_EXCL);
        const prepared = await hashAsync(file, check);
        if (prepared.digest !== source.digest) throw changed();
        const pool = copies.get(source.digest) ?? []; pool.push({ file, stamp: stamp(prepared.stat) }); copies.set(source.digest, pool);
      }
    }
    check(); for (const [file, version] of versions) if (stamp(fs.statSync(file)) !== version) throw changed();
    const previous = activeCopies; activeCopies = copies;
    try { return commit(); } finally { activeCopies = previous; }
  } finally {
    for (const file of created) await fs.promises.unlink(file).catch(error => { if (error.code !== "ENOENT") throw error; });
    if (directory) await fs.promises.rmdir(directory);
  }
}
