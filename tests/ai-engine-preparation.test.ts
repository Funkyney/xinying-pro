import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Header } from "tar";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
const require = createRequire(import.meta.url);
const beforePack = require("../scripts/ai-engine/before-pack.cjs"), afterPack = require("../scripts/ai-engine/after-pack.cjs");
const { getNodeModuleFileMatcher } = require("app-builder-lib/out/fileMatcher.js");
const run = promisify(execFile), repo = process.cwd();
function archive(target: string) {
  const triple = target === "darwin-x64" ? "x86_64-apple-darwin" : "aarch64-apple-darwin";
  const binary = Buffer.alloc(64); binary.writeUInt32LE(0xfeedfacf, 0); binary.writeUInt32LE(target === "darwin-x64" ? 0x01000007 : 0x0100000c, 4);
  const entries = [
    { file: "package.json", bytes: Buffer.from(JSON.stringify({ name: "@openai/codex", version: `0.172.0-${target}` })), mode: 0o644 },
    { file: "README.md", bytes: Buffer.from("synthetic engine preparation fixture, not an executable"), mode: 0o644 },
    ...["bin/codex", "bin/codex-code-mode-host", "codex-path/rg"].map(file => ({ file: `vendor/${triple}/${file}`, bytes: binary, mode: 0o755 })),
  ];
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const header = Buffer.alloc(512); new Header({ path: `package/${entry.file}`, type: "File", size: entry.bytes.length, mode: entry.mode }).encode(header);
    blocks.push(header, entry.bytes, Buffer.alloc((512 - entry.bytes.length % 512) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}
describe("production Mac engine preparation command and packaging handoff, offline fixtures", () => {
  let root: string;
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  const output = () => path.join(root, "vendor/ai-engine/darwin-universal");
  const env = () => {
    const value: NodeJS.ProcessEnv = { NODE_PATH: path.join(repo, "node_modules") };
    for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP", "LANG", "LC_ALL"]) if (process.env[key]) value[key] = process.env[key];
    return value;
  };
  const prepare = () => run(process.execPath, ["--require", path.join(repo, "scripts/fixtures/ai-engine-offline.cjs"), path.join(root, "scripts/ai-engine/prepare.mjs")], { cwd: root, env: env(), windowsHide: true, maxBuffer: 64 * 1024 });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-engine-prepare-"));
    fs.mkdirSync(path.join(root, "scripts/ai-engine"), { recursive: true }); fs.mkdirSync(path.join(root, ".ai-engine-build/downloads"), { recursive: true });
    for (const name of ["prepare.mjs", "bundle.cjs"]) fs.copyFileSync(path.join(repo, "scripts/ai-engine", name), path.join(root, "scripts/ai-engine", name));
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify(pkg));
    const lock: any = { packages: { "node_modules/@openai/codex": { version: "0.172.0" } } };
    for (const target of ["darwin-x64", "darwin-arm64"]) {
      const bytes = archive(target), name = `codex-0.172.0-${target}.tgz`;
      fs.writeFileSync(path.join(root, ".ai-engine-build/downloads", name), bytes);
      lock.packages[`node_modules/@openai/codex-${target}`] = { version: `0.172.0-${target}`, resolved: `https://registry.npmjs.org/@openai/codex/-/${name}`, integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}` };
    }
    fs.writeFileSync(path.join(root, "package-lock.json"), JSON.stringify(lock));
  });
  afterEach(() => {
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-engine-prepare-/);
    fs.rmSync(root, { recursive: true, force: true });
  });
  it("runs the unchanged preparation entry twice without npm, network, execution, overwrite or re-extraction", async () => {
    const first = JSON.parse((await prepare()).stdout);
    expect(first).toEqual({ verified: [{ target: "darwin-x64", files: 5, bytes: expect.any(Number) }, { target: "darwin-arm64", files: 5, bytes: expect.any(Number) }], executed: false });
    const file = path.join(output(), "darwin-arm64/vendor/aarch64-apple-darwin/bin/codex"), before = fs.statSync(file, { bigint: true });
    expect(JSON.parse((await prepare()).stdout)).toEqual(first);
    const after = fs.statSync(file, { bigint: true });
    expect([after.ino, after.size, after.mtimeNs]).toEqual([before.ino, before.size, before.mtimeNs]);
    expect(fs.readdirSync(path.dirname(output()))).toEqual(["darwin-universal"]);
  });
  it("refuses missing cached archives without access to the network or publishing partial output", async () => {
    fs.unlinkSync(path.join(root, ".ai-engine-build/downloads/codex-0.172.0-darwin-arm64.tgz"));
    await expect(prepare()).rejects.toThrow("Offline engine probe refused"); expect(fs.existsSync(output())).toBe(false);
  });
  it("refuses corrupted existing output rather than replacing it", async () => {
    await prepare(); const file = path.join(output(), "darwin-x64/README.md"); fs.writeFileSync(file, "keep for investigation");
    await expect(prepare()).rejects.toThrow("mismatch"); expect(fs.readFileSync(file, "utf8")).toBe("keep for investigation");
  });
  it("copies real configured extraResources with electron-builder and executes both production engine gates", async () => {
    await prepare();
    const appOutDir = path.join(root, "out/mac-universal"), resources = path.join(appOutDir, "心影Pro.app/Contents/Resources");
    const context = { electronPlatformName: "darwin", arch: 4, appOutDir, packager: { projectDir: root, appInfo: { productFilename: "心影Pro" } } };
    await beforePack(context);
    const engineResource = pkg.build.mac.extraResources.find((item: any) => item.to === "ai-engine");
    // builder-util implicitly enables hardlinks under VITEST on POSIX, unlike
    // the real packaging command. Use a clean offline child to exercise the
    // unchanged production copy, not a transformer or weaker integrity gate.
    await run(process.execPath, ["--require", path.join(repo, "scripts/fixtures/ai-engine-offline.cjs"), "-e", `
      const path = require('node:path');
      const [modulePath, root, resources, resource] = process.argv.slice(1);
      if (process.env.VITEST || process.env.USE_HARD_LINKS) throw Error('Unexpected test copy policy');
      const { getFileMatchers, copyFiles } = require(modulePath);
      const matchers = getFileMatchers({}, 'extraResources', resources, {
        defaultSrc: root, customBuildOptions: { extraResources: [JSON.parse(resource)] },
        macroExpander: value => value, globalOutDir: path.join(root, 'out')
      });
      copyFiles(matchers).catch(error => { console.error(error); process.exitCode = 1; });
    `, require.resolve("app-builder-lib/out/fileMatcher.js"), root, resources, JSON.stringify(engineResource)],
    { cwd: root, env: env(), windowsHide: true, maxBuffer: 64 * 1024 });
    await afterPack(context);
    fs.writeFileSync(path.join(resources, "ai-engine/darwin-arm64/README.md"), "corrupt copied resource");
    await expect(afterPack(context)).rejects.toThrow("mismatch");
    expect(fs.readFileSync(path.join(output(), "darwin-arm64/README.md"), "utf8")).toContain("synthetic");
  });
  it("uses the actual dependency collector exclusion for both optional Mac packages, while preserving Windows", () => {
    const matcher = getNodeModuleFileMatcher(root, path.join(root, "dest"), (value: string) => value, pkg.build.mac, { config: pkg.build, debugLogger: { isEnabled: false } });
    const filter = matcher.createFilter(), stat = { isDirectory: () => false };
    for (const arch of ["x64", "arm64"]) expect(filter(path.join(root, `node_modules/@openai/codex-darwin-${arch}/package.json`), stat)).toBe(false);
    expect(filter(path.join(root, "node_modules/@openai/codex-win32-x64/package.json"), stat)).toBe(true);
  });
  it("leaves Windows and other platforms untouched by Mac-only gates", async () => {
    for (const electronPlatformName of ["win32", "linux"]) {
      await expect(beforePack({ electronPlatformName })).resolves.toBeUndefined(); await expect(afterPack({ electronPlatformName })).resolves.toBeUndefined();
    }
    expect(fs.existsSync(output())).toBe(false);
  });
});
