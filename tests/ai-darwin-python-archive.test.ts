import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { DARWIN_PYTHON_RECIPE, darwinPythonSource, inspectDarwinPythonTar, readPinnedDarwinPythonArchive,
  stageDarwinPythonCandidate, verifyDarwinPythonCandidate, type DarwinPythonArchive } from "../src/main/ai/darwin-python-archive";

// Tiny USTAR fixtures, never native binaries. Building the bytes directly lets
// traversal/special-entry tests bypass tar writers' helpful path sanitization.
interface Entry { name: string; text?: string; link?: string; type?: string; mode?: number; size?: number }
function archive(entries: Entry[]) {
  const result: Buffer[] = [];
  for (const entry of entries) {
    const data = Buffer.from(entry.text || ""), header = Buffer.alloc(512);
    header.write(entry.name, 0, 100, "utf8");
    const octal = (offset: number, length: number, value: number) => header.write(value.toString(8).padStart(length - 1, "0") + "\0", offset, length, "ascii");
    octal(100, 8, entry.mode ?? 0o644); octal(108, 8, 0); octal(116, 8, 0);
    octal(124, 12, entry.size ?? data.length); octal(136, 12, 0);
    header.fill(32, 148, 156); header.write(entry.type || "0", 156, 1, "ascii");
    if (entry.link) header.write(entry.link, 157, 100, "utf8");
    header.write("ustar\0", 257, 6, "ascii"); header.write("00", 263, 2, "ascii");
    header.write([...header].reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
    result.push(header, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  return gzipSync(Buffer.concat([...result, Buffer.alloc(1024)]));
}
let temporary: string | undefined;
function root() { return temporary ??= fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-darwin-python-test-")); }
afterEach(async () => {
  if (temporary) {
    expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(temporary)).toMatch(/^xinying-darwin-python-test-/);
    await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  }
  temporary = undefined;
});

describe("Mac Python fixed provenance and safe private preparation (no native execution)", () => {
  it("pins both real CPU distributions separately without changing the Windows recipe", () => {
    expect(darwinPythonSource("darwin-arm64").archiveSha256).toBe("81fca81fcc8a715288fd12286b66bbdaaf4a0db6818bc91826ddbcffae2ac2cf");
    expect(darwinPythonSource("darwin-x64").archiveSha256).toBe("8198777467d9d3900417dc1cfd9d512956deaebabe293d08aea5cfa5c70d6957");
    for (const target of ["win32-x64", "darwin-universal", "../darwin-arm64"]) expect(() => darwinPythonSource(target)).toThrow();
    expect(DARWIN_PYTHON_RECIPE.version).toBe("3.14.10");
  });
  it("derives parents and materializes only same-directory regular file aliases", async () => {
    const result = await inspectDarwinPythonTar(archive([{ name: "python/bin/python3.14", text: "fixture", mode: 0o755 },
      { name: "python/bin/python3", type: "2", link: "python3.14" }, { name: "python/empty/", type: "5" }]));
    expect(result.directories).toEqual(["python", "python/bin", "python/empty"]);
    expect(result.files.map(file => [file.name, file.mode, file.bytes.toString(), file.materializedFrom])).toEqual([
      ["python/bin/python3", 0o500, "fixture", "python/bin/python3.14"], ["python/bin/python3.14", 0o500, "fixture", null],
    ]);
  });
  const unsafe: Array<[string, Entry[]]> = [
    ["traversal", [{ name: "python/../outside", text: "bad" }]],
    ["absolute", [{ name: "/python/outside", text: "bad" }]],
    ["Windows separators", [{ name: "python/dir\\outside", text: "bad" }]],
    ["drive or alternate stream", [{ name: "python/C:outside", text: "bad" }]],
    ["repeated separator", [{ name: "python//outside", text: "bad" }]],
    ["reserved device", [{ name: "python/NUL.txt", text: "bad" }]],
    ["special device", [{ name: "python/device", type: "3" }]],
    ["hard link", [{ name: "python/hard", type: "1", link: "other" }]],
    ["setuid", [{ name: "python/run", mode: 0o4755 }]],
    ["absolute symlink", [{ name: "python/alias", type: "2", link: "/etc/passwd" }]],
    ["escaping symlink", [{ name: "python/alias", type: "2", link: "../escape" }]],
    ["dangling symlink", [{ name: "python/alias", type: "2", link: "missing" }]],
    ["directory symlink", [{ name: "python/dir/", type: "5" }, { name: "python/alias", type: "2", link: "dir" }]],
    ["link chain", [{ name: "python/file", text: "original" }, { name: "python/alias", type: "2", link: "file" }, { name: "python/chain", type: "2", link: "alias" }]],
    ["file as parent", [{ name: "python/file", text: "bad" }, { name: "python/file/child", text: "bad" }]],
    ["explicit duplicate", [{ name: "python/file" }, { name: "python/file" }]],
    ["case collision", [{ name: "python/file" }, { name: "python/FILE" }]],
    ["implicit directory collision", [{ name: "python/lib/file" }, { name: "python/Lib/other" }]],
    ["expanded size", [{ name: "python/big", size: DARWIN_PYTHON_RECIPE.maximumExpandedBytes + 1 }]],
  ];
  for (const [name, entries] of unsafe) it(`rejects ${name} without any extraction`, async () => {
    await expect(inspectDarwinPythonTar(archive(entries))).rejects.toThrow();
  });
  it("cannot turn a caller-authored or serialized manifest into extraction authority", () => {
    const directory = root(), forged = { target: "darwin-arm64", archiveSha256: "0".repeat(64), files: [], directories: [] } as unknown as DarwinPythonArchive;
    expect(() => stageDarwinPythonCandidate(directory, forged)).toThrow("固定原始归档");
    expect(() => verifyDarwinPythonCandidate(directory, forged)).toThrow("固定原始归档");
    expect(fs.readdirSync(directory)).toEqual([]);
  });
  it("rejects foreign/unpinned archive bytes before parsing or writing", async () => {
    const file = path.join(root(), "candidate.tar.gz"); fs.writeFileSync(file, archive([{ name: "python/file" }]));
    await expect(readPinnedDarwinPythonArchive(file, "darwin-arm64")).rejects.toThrow("大小");
    expect(fs.readdirSync(root())).toEqual(["candidate.tar.gz"]);
  });
  it("rejects corrupt gzip and tar headers during non-mutating inspection", async () => {
    const bytes = archive([{ name: "python/file", text: "reference" }]);
    await expect(inspectDarwinPythonTar(bytes.subarray(0, bytes.length - 8))).rejects.toThrow();
    const corrupt = Buffer.from(bytes); corrupt[corrupt.length - 8] ^= 1;
    await expect(inspectDarwinPythonTar(corrupt)).rejects.toThrow();
  });
  it("honors cooperative cancellation during archive entry parsing before any filesystem extraction", async () => {
    const bytes = archive([{ name: "python/file1", text: "first" }, { name: "python/file2", text: "second" }]);
    let checks = 0;
    await expect(inspectDarwinPythonTar(bytes, () => { if (++checks >= 3) throw Error("fixture cancelled"); })).rejects.toThrow("fixture cancelled");
    expect(checks).toBeGreaterThanOrEqual(3);
  });
  const original = path.resolve(".python-build/downloads/darwin-arm64-20261124.tar.gz");
  it.skipIf(!fs.existsSync(original))("prepares real original bytes without executing Python, rejects changed cache and never repairs it", async () => {
    const pinned = await readPinnedDarwinPythonArchive(original, "darwin-arm64");
    expect(Object.isFrozen(pinned)).toBe(true); expect(Object.isFrozen(pinned.files)).toBe(true);
    const parent = root(), directory = stageDarwinPythonCandidate(parent, pinned);
    expect(stageDarwinPythonCandidate(parent, pinned)).toBe(directory);
    expect(() => stageDarwinPythonCandidate(parent, { ...pinned })).toThrow("固定原始归档");
    const extra = path.join(directory, "unexpected.txt"); fs.writeFileSync(extra, "not approved");
    expect(() => verifyDarwinPythonCandidate(directory, pinned)).toThrow("完整性"); fs.unlinkSync(extra);
    const extraFolder = path.join(directory, "unexpected-folder"); fs.mkdirSync(extraFolder);
    expect(() => verifyDarwinPythonCandidate(directory, pinned)).toThrow("未声明"); fs.rmdirSync(extraFolder);
    const hardlink = path.join(parent, "unexpected-hardlink"); fs.linkSync(path.join(directory, "python/bin/python3.14"), hardlink);
    expect(() => verifyDarwinPythonCandidate(directory, pinned)).toThrow("完整性"); fs.unlinkSync(hardlink);
    const redirect = path.join(parent, "redirect"); fs.symlinkSync(directory, redirect, process.platform === "win32" ? "junction" : "dir");
    expect(() => verifyDarwinPythonCandidate(redirect, pinned)).toThrow("实际文件夹");
    const file = path.join(directory, "python/lib/python3.14/LICENSE.txt"); fs.chmodSync(file, 0o600);
    const modified = Buffer.from("modified cache"); fs.writeFileSync(file, modified);
    expect(() => verifyDarwinPythonCandidate(directory, pinned)).toThrow("完整性");
    expect(() => stageDarwinPythonCandidate(parent, pinned)).toThrow("完整性");
    expect(fs.readFileSync(file)).toEqual(modified);
  }, 20000);
});
