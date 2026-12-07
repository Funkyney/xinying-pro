import type { ReadEntry } from "tar";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";

/** Tar iteration can stop at its end marker before consuming gzip's trailer.
 * Drain the complete compressed stream separately, without retaining output,
 * so truncation/CRC failures cannot become successful archive inspections. */
export async function validateGzipIntegrity(bytes: Buffer, maximumBytes: number, check: () => void = () => {}): Promise<void> {
  check();
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return;
  let expanded = 0;
  await pipeline(Readable.from([bytes]), createGunzip(), new Writable({
    write(chunk: Buffer, _encoding, callback) {
      try {
        check(); expanded += chunk.length;
        if (expanded > maximumBytes || expanded > Math.max(1024 * 1024, bytes.length * 1000)) throw Error("Compressed archive expansion limit exceeded");
        callback();
      } catch (error) { callback(error as Error); }
    },
  }));
  check();
}

/** Read only a prevalidated, size-bounded entry; no archive extraction. */
export async function readTarEntry(entry: ReadEntry, check: () => void = () => {}): Promise<Buffer> {
  const reader = entry.body.getReader(), chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      check(); const next = await reader.read(); if (next.done) break;
      size += next.value.byteLength;
      if (size > entry.size) throw Error("Archive entry exceeds its declared size");
      chunks.push(Buffer.from(next.value));
    }
    check(); if (size !== entry.size) throw Error("Truncated archive entry");
    return Buffer.concat(chunks);
  } catch (error) { await reader.cancel(error).catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
}
