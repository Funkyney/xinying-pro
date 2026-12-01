import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readAiDocumentSnapshot } from "../src/main/ai/document-snapshot";

afterEach(() => vi.restoreAllMocks());
function source(bytes: string | Buffer = "first") {
  // Every fixture is fresh and retained; no old or user files are removed.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-document-snapshot-")), file = path.join(root, "source.docx");
  fs.writeFileSync(file, bytes); return { root, file };
}
function fixedMetadata() {
  const lstat = fs.lstatSync.bind(fs), fstat = fs.fstatSync.bind(fs);
  const fixed = (stat: fs.Stats) => Object.assign(stat, { mtimeMs: 123456000, ctimeMs: 456789000 });
  vi.spyOn(fs, "lstatSync").mockImplementation(((...args: Parameters<typeof fs.lstatSync>) => fixed(lstat(...args) as fs.Stats)) as typeof fs.lstatSync);
  vi.spyOn(fs, "fstatSync").mockImplementation(((...args: Parameters<typeof fs.fstatSync>) => fixed(fstat(...args) as fs.Stats)) as typeof fs.fstatSync);
}
describe("document snapshot content validation after asynchronous parsing", () => {
  it("keeps an unchanged source and stable source-only version readable", () => {
    const { file } = source(), snapshot = readAiDocumentSnapshot(file);
    expect(snapshot.bytes.toString()).toBe("first"); expect(snapshot.sourceVersion).toMatch(/^[a-f0-9]{64}$/);
    expect(() => snapshot.assertCurrent(file)).not.toThrow();
    expect(readAiDocumentSnapshot(file).sourceVersion).toBe(snapshot.sourceVersion);
  });
  it("rejects an equal-size rewrite even when all observable timestamps are unchanged", () => {
    const { file } = source(); fixedMetadata(); const snapshot = readAiDocumentSnapshot(file);
    fs.writeFileSync(file, "other");
    expect(() => snapshot.assertCurrent(file)).toThrow("解析期间发生变化");
    expect(readAiDocumentSnapshot(file).sourceVersion).not.toBe(snapshot.sourceVersion);
    expect(snapshot.bytes.toString()).toBe("first");
  });
  it("does not mistake a consistent Windows path/handle ctime difference for source mutation", () => {
    const { file } = source(), fstat = fs.fstatSync.bind(fs);
    vi.spyOn(fs, "fstatSync").mockImplementation(((...args: Parameters<typeof fs.fstatSync>) => {
      const stat = fstat(...args) as fs.Stats; stat.ctimeMs += 1000; return stat;
    }) as typeof fs.fstatSync);
    const snapshot = readAiDocumentSnapshot(file); expect(() => snapshot.assertCurrent(file)).not.toThrow();
  });
  it("rejects a different inode despite identical bytes, size and frozen timestamps", () => {
    const { file } = source(); fixedMetadata(); const snapshot = readAiDocumentSnapshot(file);
    fs.renameSync(file, file + ".retained"); fs.writeFileSync(file, "first");
    expect(() => snapshot.assertCurrent(file)).toThrow("解析期间发生变化");
  });
  it("never reads a different path supplied to the assertion", () => {
    const { root, file } = source(), snapshot = readAiDocumentSnapshot(file), open = vi.spyOn(fs, "openSync");
    expect(() => snapshot.assertCurrent(path.join(root, "not-created.docx"))).toThrow("解析期间发生变化");
    expect(open).not.toHaveBeenCalled();
  });
  it("rehashes in bounded chunks and closes its extra descriptor on a truncated read", () => {
    const { file } = source(Buffer.alloc(150_000, 65)), snapshot = readAiDocumentSnapshot(file);
    const read = fs.readSync.bind(fs), sizes: number[] = [], close = vi.spyOn(fs, "closeSync");
    vi.spyOn(fs, "readSync").mockImplementation(((...args: any[]) => { sizes.push(args[3]); return sizes.length === 2 ? 0 : (read as any)(...args); }) as typeof fs.readSync);
    expect(() => snapshot.assertCurrent(file)).toThrow("解析期间发生变化");
    expect(sizes).toEqual([65_536, 65_536]); expect(close).toHaveBeenCalledOnce();
  });
});
