import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inspectDarwinMachO, inspectDarwinSourceCatalog, readPinnedDarwinBuild, inspectDarwinPythonProvenance,
  DARWIN_PYTHON_SOURCES } from "../src/main/ai/darwin-python-provenance";
import { readDarwinSourceDelivery, stageDarwinSourceDelivery, verifyDarwinSourceDelivery,
  type DarwinSourceDelivery } from "../src/main/ai/darwin-python-source-delivery";

// These are synthetic headers, not runnable Mach-O executables.
function macho(commands: Array<{ type: number; text: string }> = []) {
  const body = commands.map(({ type, text }) => {
    const start = type === 0x8000001c ? 12 : 24;
    const command = Buffer.alloc(Math.ceil((start + Buffer.byteLength(text) + 1) / 8) * 8);
    command.writeUInt32LE(type, 0); command.writeUInt32LE(command.length, 4);
    command.writeUInt32LE(start, 8); command.write(text, start); return command;
  });
  const header = Buffer.alloc(32); header.writeUInt32LE(0xfeedfacf, 0); header.writeUInt32LE(0x0100000c, 4);
  header.writeUInt32LE(commands.length, 16); header.writeUInt32LE(body.reduce((sum, command) => sum + command.length, 0), 20);
  return Buffer.concat([header, ...body]);
}
let temporary: string | undefined;
const root = () => temporary ??= fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-python-source-test-"));
afterEach(async () => {
  if (temporary) {
    expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(temporary)).toMatch(/^xinying-python-source-test-/);
    expect(fs.realpathSync(temporary)).toBe(temporary);
    await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  }
  temporary = undefined;
});

describe("Mac static provenance and source delivery — never execute Python", () => {
  it("does not treat ordinary source data as a native executable", () => {
    expect(inspectDarwinMachO(Buffer.from("plain source"))).toBeNull();
    expect(inspectDarwinMachO(Buffer.alloc(0))).toBeNull();
  });
  it("reads actual dependency commands, weak links and rpaths, not module names or ID_DYLIB", () => {
    expect(inspectDarwinMachO(macho([
      { type: 0xc, text: "/usr/lib/libedit.3.dylib" },
      { type: 0x80000018, text: "/System/Library/Frameworks/Foundation.framework/Foundation" },
      { type: 0x8000001c, text: "@loader_path/../.." }, { type: 0xd, text: "ignored identity" },
    ]))).toEqual({ cpu: 0x0100000c, dependencies: ["/usr/lib/libedit.3.dylib", "/System/Library/Frameworks/Foundation.framework/Foundation"], rpaths: ["@loader_path/../.."] });
  });
  const malformed: Array<[string, (bytes: Buffer) => Buffer]> = [
    ["truncated header", bytes => bytes.subarray(0, 20)],
    ["too many commands", bytes => { bytes.writeUInt32LE(5000, 16); return bytes; }],
    ["table past EOF", bytes => { bytes.writeUInt32LE(bytes.length, 20); return bytes; }],
    ["short command", bytes => { bytes.writeUInt32LE(4, 36); return bytes; }],
    ["unaligned command", bytes => { bytes.writeUInt32LE(25, 36); return bytes; }],
    ["command past table", bytes => { bytes.writeUInt32LE(1024, 36); return bytes; }],
    ["offset in header", bytes => { bytes.writeUInt32LE(8, 40); return bytes; }],
    ["offset after command", bytes => { bytes.writeUInt32LE(1024, 40); return bytes; }],
    ["no string terminator", bytes => { bytes.fill(65, 56); return bytes; }],
    ["control character", bytes => { bytes[56] = 1; return bytes; }],
    ["table count mismatch", bytes => { bytes.writeUInt32LE(0, 16); return bytes; }],
  ];
  for (const [name, change] of malformed) it("rejects " + name, () => {
    expect(() => inspectDarwinMachO(change(macho([{ type: 0xc, text: "/usr/lib/libedit.3.dylib" }])))).toThrow();
  });
  it("rejects a caller-authored source URL/hash catalog", () => {
    expect(() => inspectDarwinSourceCatalog(Buffer.from(JSON.stringify({ "cpython-3.14": { url: "https://example.invalid/payload" } })))).toThrow("catalog digest");
    expect(DARWIN_PYTHON_SOURCES.sourceKeys).toContain("cpython-3.14");
    expect(DARWIN_PYTHON_SOURCES.staticLibrarySources).not.toHaveProperty("readline");
    expect(DARWIN_PYTHON_SOURCES.bundledDynamicSources).toEqual({ "tcl9.0": "tcl", "tcl9tk9.0": "tk" });
  });
  it("cannot stage or verify using a fabricated / serialized source manifest", () => {
    const fake = { files: [], targets: ["darwin-arm64"] } as DarwinSourceDelivery;
    expect(() => stageDarwinSourceDelivery(root(), fake)).toThrow("verified originals");
    expect(() => verifyDarwinSourceDelivery(root(), fake)).toThrow("verified originals");
    expect(fs.readdirSync(root())).toEqual([]);
  });
  it("rejects unpinned full-build bytes before interpreting metadata", async () => {
    const file = path.join(root(), "full.tar.zst"); fs.writeFileSync(file, "not a build");
    await expect(readPinnedDarwinBuild(file, "darwin-arm64")).rejects.toThrow("identity");
  });
  for (const target of ["darwin-arm64", "darwin-x64"] as const) {
    const full = path.resolve(`.python-build/downloads/${target}-20261124-full.tar.zst`);
    const install = path.resolve(`.python-build/downloads/${target}-20261124.tar.gz`);
    it.skipIf(!fs.existsSync(full) || !fs.existsSync(install))(`verifies actual ${target} metadata and libedit load commands`, async () => {
      const build = await readPinnedDarwinBuild(full, target);
      const result = await inspectDarwinPythonProvenance(install, build);
      expect(result.binaries).toHaveLength(10);
      expect(result.systemReadlineImplementation).toBe("libedit");
      expect(result.links.find(link => link.name === "edit")).toMatchObject({ linkage: "system", source: null, modules: ["readline"] });
      expect(result.links.find(link => link.name === "tcl9.0")).toMatchObject({ linkage: "bundled-dynamic", source: "tcl", metadataSystem: true });
      expect(result.links.find(link => link.name === "crypto")).toMatchObject({ linkage: "static", source: "openssl-3.5" });
      expect(result.binaries.flatMap(file => file.dependencies).some(name => /readline/i.test(name))).toBe(false);
      expect(result.runtimeNotices.some(notice => notice.name.includes("certifi/LICENSE"))).toBe(true);
      expect(build.notices.some(notice => notice.name === "licenses/LICENSE.openssl-3.txt")).toBe(true);
      expect(result.pythonExecuted).toBe(false); expect(result.macDeviceVerified).toBe(false);
      build.metadata.python_version = "changed";
      await expect(inspectDarwinPythonProvenance(install, build)).rejects.toThrow("changed after verification");
    }, 20_000);
  }
  const cache = path.resolve(".python-build/downloads");
  const candidate = path.resolve(".python-build/darwin-source-candidate");
  it.skipIf(!fs.existsSync(candidate))("derives real delivery bytes anew, rejects tampering/hardlinks/extra files and never repairs", async () => {
    const delivery = await readDarwinSourceDelivery(cache);
    expect(Object.isFrozen(delivery)).toBe(true); expect(Object.isFrozen(delivery.files)).toBe(true);
    expect(delivery.files.some(file => file.name === "notices/sources/openssl-3.5/openssl-3.5.9/LICENSE.txt")).toBe(true);
    expect(delivery.files.some(file => file.name.endsWith("tcl9.0.4/pkgs/thread3.0.6/license.terms"))).toBe(true);
    expect(delivery.files.some(file => file.name.endsWith("tcl9.0.4/pkgs/itcl4.3.8/license.terms"))).toBe(true);
    verifyDarwinSourceDelivery(candidate, delivery);
    const output = stageDarwinSourceDelivery(root(), delivery);
    expect(() => stageDarwinSourceDelivery(root(), { ...delivery })).toThrow("verified originals");
    const extra = path.join(output, "extra"); fs.writeFileSync(extra, "unexpected");
    expect(() => verifyDarwinSourceDelivery(output, delivery)).toThrow("integrity"); fs.unlinkSync(extra);
    const alias = path.join(root(), "alias"); fs.linkSync(path.join(output, "NOTICE.txt"), alias);
    expect(() => verifyDarwinSourceDelivery(output, delivery)).toThrow("integrity"); fs.unlinkSync(alias);
    const redirect = path.join(root(), "redirect"); fs.symlinkSync(output, redirect, process.platform === "win32" ? "junction" : "dir");
    expect(() => verifyDarwinSourceDelivery(redirect, delivery)).toThrow("link");
    const notice = path.join(output, "NOTICE.txt"); fs.chmodSync(notice, 0o600); fs.writeFileSync(notice, "tampered notice");
    const receipt = path.join(output, "SOURCE-INDEX.json"); fs.chmodSync(receipt, 0o600);
    fs.writeFileSync(receipt, JSON.stringify({ sourceBytesVerified: true, noticesPreserved: true, claimedNotice: "tampered notice" }));
    expect(() => stageDarwinSourceDelivery(root(), delivery)).toThrow("integrity");
    expect(fs.readFileSync(notice, "utf8")).toBe("tampered notice");
  }, 30_000);
});
