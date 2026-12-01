import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { AI_MEDIA_RECIPE, AI_MEDIA_RECIPE_HASH, aiMediaBundleFiles, aiMediaBundleTarget, aiMediaPackagingTarget, assertAiMediaArchitecture,
  readAiMediaBundle, resolveAiMediaBinary, verifyAiMediaBundle, type AiMediaBundleManifest } from "../src/main/ai/media-binaries";
let root: string | undefined;
afterEach(() => { if (root && path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-media-binaries-")) fs.rmSync(root, { recursive: true, force: true }); root = undefined; });
function executable(target: string): Buffer {
  const data = Buffer.alloc(128);
  if (target.startsWith("win32-")) { data.write("MZ"); data.writeUInt32LE(64, 60); data.writeUInt32LE(0x4550, 64); data.writeUInt16LE(0x8664, 68); }
  else if (target === "darwin-universal") { data.writeUInt32BE(0xcafebabe); data.writeUInt32BE(2, 4); data.writeUInt32BE(0x01000007, 8); data.writeUInt32BE(0x0100000c, 28); }
  else { Buffer.from([127, 69, 76, 70, 2, 1]).copy(data); data.writeUInt16LE(target === "linux-x64" ? 62 : 183, 18); }
  return data;
}
function setup(target = "win32-x64") {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-media-binaries-")); const resources = path.join(root, "resources");
  const bundles = path.join(resources, "media-tools"); const base = path.join(bundles, target); fs.mkdirSync(base, { recursive: true });
  const files: AiMediaBundleManifest["files"] = {};
  for (const name of aiMediaBundleFiles(target)) {
    const bytes = name.startsWith("ffmpeg.") || name === "ffmpeg" || name.startsWith("ffprobe") ? executable(target)
      : Buffer.from(name === "COPYING.LGPLv2.1" ? "GNU LESSER GENERAL PUBLIC LICENSE"
        : name === "LICENSE.zlib" ? "Copyright Jean-loup Gailly and Mark Adler. This notice may not be removed"
        : name === "build-recipe.json" ? `${JSON.stringify(AI_MEDIA_RECIPE, null, 2)}\n` : "fixture");
    fs.writeFileSync(path.join(base, name), bytes, { mode: 0o755 }); files[name] = { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  }
  const manifest: AiMediaBundleManifest = { schema: 1, target, version: AI_MEDIA_RECIPE.version, recipeSha256: AI_MEDIA_RECIPE_HASH,
    sourceSha256: AI_MEDIA_RECIPE.sourceSha256, license: AI_MEDIA_RECIPE.license, files };
  const save = () => fs.writeFileSync(path.join(base, "manifest.json"), JSON.stringify(manifest)); save();
  return { resources, bundles, base, manifest, save };
}
describe("app-owned portable media dependencies", () => {
  it("pins explicit PNG/zlib support without adding network or autodetected dependencies", () => {
    expect(AI_MEDIA_RECIPE.configure).toContain("--enable-zlib");
    expect(AI_MEDIA_RECIPE.configure).toContain("--enable-encoder=mjpeg,png,pcm_s16le");
    expect(AI_MEDIA_RECIPE.configure).toContain("--disable-autodetect");
    expect(AI_MEDIA_RECIPE.configure).toContain("--disable-network");
    expect(AI_MEDIA_RECIPE.configure).toContain("--enable-protocol=file,pipe");
    expect(AI_MEDIA_RECIPE.zlib).toEqual({ version: "1.4", sourceUrl: "https://zlib.net/zlib-1.4.tar.xz",
      sourceSha256: "4f11c512053d7bab8d9e9b89bde3575add3e4c50a383b42ef6cb837035fc5a7c", license: "Zlib" });
    for (const target of ["win32-x64", "darwin-universal", "linux-x64", "linux-arm64"]) {
      expect(aiMediaBundleFiles(target)).toEqual(expect.arrayContaining(["LICENSE.zlib", "zlib-1.4.tar.xz"]));
    }
  });
  it.each(["win32-x64", "darwin-universal", "linux-x64", "linux-arm64"])("validates both tools and architecture for %s", target => {
    const fixture = setup(target); expect(readAiMediaBundle(fixture.bundles, target)).toMatchObject({ target });
    if (target === "darwin-universal") {
      for (const arch of ["x64", "arm64"]) expect(resolveAiMediaBinary("ffmpeg", { packaged: true, platform: "darwin", arch, resourcesPath: fixture.resources, pathValue: "" })).toBe(path.join(fixture.base, "ffmpeg"));
    }
  });
  it("rejects unsupported architectures, corrupt headers, wrong tools and cross-platform binaries", () => {
    expect(() => aiMediaBundleTarget("win32", "arm64")).toThrow("尚未提供");
    const f = setup(); const file = path.join(f.base, "ffmpeg.exe");
    fs.writeFileSync(file, executable("linux-x64")); expect(() => readAiMediaBundle(f.bundles, "win32-x64")).toThrow("架构");
    fs.writeFileSync(file, Buffer.alloc(3)); expect(() => assertAiMediaArchitecture(file, "win32-x64")).toThrow("有效");
    expect(() => resolveAiMediaBinary("unknown" as any)).toThrow("未知");
  });
  it("requires a matching recipe, complete source/license list and bounded manifest", () => {
    const f = setup(); f.manifest.recipeSha256 = "0".repeat(64); f.save(); expect(() => readAiMediaBundle(f.bundles, "win32-x64")).toThrow("不匹配");
    f.manifest.recipeSha256 = AI_MEDIA_RECIPE_HASH; delete f.manifest.files["NOTICE.txt"]; f.save(); expect(() => readAiMediaBundle(f.bundles, "win32-x64")).toThrow("不匹配");
    fs.writeFileSync(path.join(f.base, "manifest.json"), " ".repeat(33 * 1024)); expect(() => readAiMediaBundle(f.bundles, "win32-x64")).toThrow("大小");
  });
  it("does not treat source/manifest checksums as an OS signature or silently use PATH when an installed bundle is missing", () => {
    const f = setup(); const fakePath = path.join(root!, "fallback"); fs.mkdirSync(fakePath); fs.writeFileSync(path.join(fakePath, "ffmpeg.exe"), executable("win32-x64"));
    fs.unlinkSync(path.join(f.base, "ffprobe.exe"));
    expect(() => resolveAiMediaBinary("ffmpeg", { packaged: true, platform: "win32", arch: "x64", resourcesPath: f.resources, pathValue: fakePath })).toThrow("未使用系统PATH");
    expect(() => resolveAiMediaBinary("ffmpeg", { packaged: true, platform: "win32", arch: "x64", resourcesPath: path.join(root!, "missing"), pathValue: fakePath })).toThrow("修复安装");
    expect(resolveAiMediaBinary("ffmpeg", { packaged: false, platform: "win32", arch: "x64", developmentRoot: path.join(root!, "absent"), pathValue: fakePath })).toBe(fs.realpathSync(path.join(fakePath, "ffmpeg.exe")));
    expect(() => resolveAiMediaBinary("ffmpeg", { packaged: false, platform: "win32", arch: "x64", developmentRoot: f.bundles, pathValue: fakePath })).toThrow("修复安装");
  });
  it("fails integrity checks without executing a mismatched binary", async () => {
    const f = setup(); fs.appendFileSync(path.join(f.base, "ffprobe.exe"), "changed");
    await expect(verifyAiMediaBundle(f.bundles, "win32-x64")).rejects.toThrow("完整性");
  });
  it("requires the explicit dependency source and original notice in installed resources", () => {
    const f = setup(); fs.unlinkSync(path.join(f.base, "LICENSE.zlib"));
    expect(() => readAiMediaBundle(f.bundles, "win32-x64")).toThrow();
    expect(() => resolveAiMediaBinary("ffmpeg", { packaged: true, platform: "win32", arch: "x64", resourcesPath: f.resources, pathValue: "" })).toThrow("修复安装");
  });
  it("rejects a validly hashed substitute source rather than claiming license compliance", async () => {
    const f = setup(); await expect(verifyAiMediaBundle(f.bundles, "win32-x64")).rejects.toThrow("源码");
  });
  it("rejects symlinked bundle and file entries", () => {
    const f = setup(); const original = path.join(f.base, "NOTICE.txt"); const moved = path.join(root!, "notice"); fs.renameSync(original, moved);
    try { fs.symlinkSync(moved, original); } catch (error: any) { if (error.code === "EPERM") return; throw error; }
    expect(() => readAiMediaBundle(f.bundles, "win32-x64")).toThrow("链接");
  });
  it("requires a correct packaging architecture and preserves existing Skill resources", () => {
    expect(() => aiMediaPackagingTarget("win32", 3)).toThrow(); expect(() => aiMediaPackagingTarget("win32", 0)).toThrow();
    for (const arch of [1, 3, 4]) expect(aiMediaPackagingTarget("darwin", arch)).toBe("darwin-universal");
    expect(aiMediaPackagingTarget("win32", 1)).toBe("win32-x64"); expect(aiMediaPackagingTarget("linux", 3)).toBe("linux-arm64");
    const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8"));
    expect(pkg.build.beforePack).toBe("scripts/packaging/before-pack.cjs"); expect(pkg.build.afterPack).toBe("scripts/packaging/after-pack.cjs");
    expect(fs.readFileSync(pkg.build.beforePack, "utf8")).toContain('../media/before-pack.cjs');
    expect(fs.readFileSync(pkg.build.afterPack, "utf8")).toContain('../media/after-pack.cjs');
    // Resource ordering is not an installation contract: the private AI
    // engine and Python bundle may be copied before the media tools.
    expect(pkg.build.win.extraResources.filter((entry: any) => entry.to === "media-tools/win32-x64"))
      .toEqual([{ from: "vendor/media-tools/win32-x64", to: "media-tools/win32-x64" }]);
    expect(pkg.build.mac.extraResources.filter((entry: any) => entry.to === "media-tools/darwin-universal"))
      .toEqual([{ from: "vendor/media-tools/darwin-universal", to: "media-tools/darwin-universal" }]);
    expect(pkg.build.extraResources.some((entry: any) => entry.to === "codex-skills")).toBe(true);
  });
});
