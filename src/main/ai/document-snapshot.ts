import fs from "node:fs";
import { createHash } from "node:crypto";
import { AI_DOCUMENT_MAX_BYTES } from "./documents";

/** Called only after workspace authorization; no path is sent to the worker. */
export function readAiDocumentSnapshot(file: string) {
  const pathStat = fs.lstatSync(file);
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fs.fstatSync(descriptor);
    const sameIdentity = (current: fs.Stats, expected: fs.Stats) => current.isFile() && current.dev === expected.dev && current.ino === expected.ino
      && current.size === expected.size && current.mtimeMs === expected.mtimeMs && current.nlink === expected.nlink;
    const sameStamp = (current: fs.Stats, expected: fs.Stats) => sameIdentity(current, expected) && current.ctimeMs === expected.ctimeMs;
    // Windows path/handle ctime can differ. Compare each with its own original,
    // while still requiring the same file identity, size and modification time.
    if (!stat.isFile() || !pathStat.isFile() || !stat.size || stat.size > AI_DOCUMENT_MAX_BYTES) throw Error("文档必须是非空普通文件，且不超过 32 MB");
    if (!sameIdentity(stat, pathStat)) throw Error("读取时文档发生变化，请重新读取");
    const bytes = Buffer.alloc(stat.size); let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(descriptor, bytes, offset, bytes.length - offset, offset);
      if (!count) throw Error("读取时文档发生变化，请重新读取");
      offset += count;
    }
    if (!sameStamp(fs.fstatSync(descriptor), stat) || !sameStamp(fs.lstatSync(file), pathStat)) throw Error("读取时文档发生变化，请重新读取");
    const contentSha256 = createHash("sha256").update(bytes).digest("hex");
    const assertCurrent = (current: string) => {
      let reopened: number | undefined;
      try {
        if (current === file && sameStamp(fs.lstatSync(file), pathStat)) {
          reopened = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
          const opened = fs.fstatSync(reopened);
          if (sameIdentity(opened, stat)) {
            // Metadata alone can miss an equal-size rewrite within one clock
            // tick, or a restored mtime. Rehash bounded bytes before returning
            // parsed text, including when its parsed-window cache was reused.
            const hash = createHash("sha256"), chunk = Buffer.alloc(Math.min(64 * 1024, stat.size));
            let read = 0;
            while (read < stat.size) {
              const count = fs.readSync(reopened, chunk, 0, Math.min(chunk.length, stat.size - read), read);
              if (!count) break;
              hash.update(chunk.subarray(0, count)); read += count;
            }
            if (read === stat.size && sameStamp(fs.fstatSync(reopened), opened)
              && sameStamp(fs.lstatSync(file), pathStat) && hash.digest("hex") === contentSha256) return;
          }
        }
      } catch { /* Replaced, changed or unreadable sources cannot validate old text. */ }
      finally { if (reopened !== undefined) fs.closeSync(reopened); }
      throw Error("文档路径或内容在解析期间发生变化，请重新读取；未返回旧版本文字");
    };
    const sourceVersion = createHash("sha256").update(`document\0${file}\0${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}\0`).update(bytes).digest("hex");
    return { path: file, bytes, sourceVersion, assertCurrent };
  } finally { fs.closeSync(descriptor); }
}
