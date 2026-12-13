import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compareRuntimeInventories, validateRuntimeMetadata, indexRuntimeFiles, hashIndexedRuntime, assertOrdinaryAncestors, runtimeMetadataUnchanged, selectRuntimeAuditPaths } from "../scripts/packaging/audit-models-covers-runtime.mjs";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const file = (name: string, value = name) => ({ path: name, bytes: Buffer.byteLength(value), sha256: sha(value) });
const fixture = () => {
  const source = [file("心影Pro.exe", "new-exe"), file("resources/app.asar", "new-asar"), file("resources/app.asar.unpacked/native.node"), file("locales/zh-CN.pak"), file("resources/media-tools/win32-x64/ffmpeg.exe")];
  const installed = source.map(item => ({ ...item })); installed[0] = file("心影Pro.exe", "old-exe"); installed[1] = file("resources/app.asar", "old-asar");
  const manifest = { files: source, exeSha256: source[0].sha256, asarSha256: source[1].sha256 };
  return { source, installed, manifest };
};
let temporary: string | undefined;
afterEach(() => { vi.restoreAllMocks(); if (temporary && path.dirname(temporary) === fs.realpathSync(os.tmpdir()) && path.basename(temporary).startsWith("models-covers-runtime-test-") && fs.realpathSync(temporary) === temporary) fs.rmSync(temporary, { recursive: true, force: true }); temporary = undefined; });
describe("fresh two-file-only local runtime comparison", () => {
  it("selects only the explicit reviewed adaptation candidate while keeping the production target and legacy candidate unchanged", () => {
    const original = selectRuntimeAuditPaths([]), adaptation = selectRuntimeAuditPaths(["--verify", "--models-adaptation"]);
    expect(original.sourceRoot).toContain("local-models-covers-replacement-20261214");
    expect(adaptation.sourceRoot).toContain("local-models-adaptation-replacement-20261214");
    expect(adaptation.manifestPath).toContain("local-models-adaptation-replacement-20261214");
    expect(adaptation.evidenceRoot).toContain("local-models-adaptation-replacement-20261214");
    expect(adaptation.installRoot).toBe(original.installRoot);
    expect(() => selectRuntimeAuditPaths(["--models-adaptation", "--models-adaptation"])).toThrow();
    expect(adaptation.sourceRoot).not.toContain("win-unpacked/../");
  });
  it("allows only exe/archive differences while native unpacked files and media runtime hashes must match", () => {
    const { source, installed, manifest } = fixture(); const result = compareRuntimeInventories(source, installed, manifest);
    expect(result.allOtherRuntimeFilesIdentical).toBe(true); expect(result.allowedDeploymentDifferences.map((item: any) => item.path)).toEqual(["心影Pro.exe", "resources/app.asar"]); expect(result.matchedRuntimeFiles).toBe(3);
    installed[2].sha256 = sha("unexpected native ABI"); expect(() => compareRuntimeInventories(source, installed, manifest)).toThrow(/Non-deployment/);
  });
  it("rejects missing/extra source or installed entries before reading any contents", () => {
    const { source, installed, manifest } = fixture(); expect(() => validateRuntimeMetadata(source.slice(1), installed, manifest)).toThrow(/Candidate inventory/);
    expect(() => validateRuntimeMetadata(source, installed.slice(1), manifest)).toThrow(/Both deployment/);
    expect(() => validateRuntimeMetadata(source, [...installed, file("unknown-secret.txt")], manifest)).toThrow(/before reading content/);
  });
  it("keeps only exact installer extras and release markers; never broadly exempts native/resources directories", () => {
    const { source, installed, manifest } = fixture();
    installed.push(file("Uninstall 心影Pro.exe"), file("resources/app-update.yml"), file("resources/elevate.exe"), { path: "debug.log", bytes: 100, sha256: null } as any);
    source.push(file("version", "43.4.1")); manifest.files = source;
    expect(compareRuntimeInventories(source, installed, manifest).preservedInstalledOnly).toContain("debug.log");
    installed.push(file("resources/nested/elevate.exe")); expect(() => compareRuntimeInventories(source, installed, manifest)).toThrow(/installed-only/);
  });
  it.each(["resources/Cookies", "resources/PROFILE/account.json", "resources/auth.json", "resources/xinying.sqlite3", "resources/../secret", "C:/private", "resources/file:stream"])('rejects sensitive/ambiguous path %s without content reads', name => {
    const { source, installed, manifest } = fixture(); expect(() => validateRuntimeMetadata(source, [...installed, file(name)], manifest)).toThrow();
  });
  it("never reads installed debug bytes, and hashes only ordinary indexed files", async () => {
    temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "models-covers-runtime-test-")));
    fs.writeFileSync(path.join(temporary, "runtime.dll"), "safe-runtime"); fs.writeFileSync(path.join(temporary, "debug.log"), "must-not-be-read");
    const indexed = indexRuntimeFiles(temporary), original = fs.promises.open.bind(fs.promises), opened: string[] = [];
    vi.spyOn(fs.promises, "open").mockImplementation(((target: any, ...args: any[]) => { opened.push(String(target)); if (String(target).endsWith("debug.log")) throw Error("Private log opened"); return original(target, ...args as [any]); }) as any);
    const result = await hashIndexedRuntime(indexed, { installed: true }); expect(opened).toEqual([path.join(temporary, "runtime.dll")]);
    expect(result.find((item: any) => item.path === "debug.log")).toMatchObject({ sha256: null, contentRead: false });
  });
  it("rejects ancestor junctions before descent and post-index file mutation before hashing", async () => {
    temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "models-covers-runtime-test-")));
    const outside = path.join(temporary, "outside"), alias = path.join(temporary, "alias"); fs.mkdirSync(outside);
    fs.symlinkSync(outside, alias, process.platform === "win32" ? "junction" : "dir"); expect(() => assertOrdinaryAncestors(alias)).toThrow(/ordinary|link/);
    const input = path.join(outside, "runtime.dll"); fs.writeFileSync(input, "before"); const indexed = indexRuntimeFiles(outside); fs.writeFileSync(input, "after-changed");
    await expect(hashIndexedRuntime(indexed)).rejects.toThrow(/changed after/);
  });
  it("does not label an inventory unchanged if runtime files appear or mutate after the hash pass", () => {
    const before = [{ path: "runtime.dll", bytes: 10, dev: 1, ino: 2, mtimeMs: 100 }];
    expect(runtimeMetadataUnchanged(before, [...before])).toBe(true);
    expect(runtimeMetadataUnchanged(before, [...before, { path: "new.dll", bytes: 1, dev: 1, ino: 3, mtimeMs: 100 }])).toBe(false);
    expect(runtimeMetadataUnchanged(before, [{ ...before[0], mtimeMs: 200 }])).toBe(false);
  });
});
