// Install only the exact prebuilt image/document packages already locked by the
// release. Do not run npm lifecycle scripts or alter package.json/the lockfile.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

assert.equal(process.platform, "darwin"); assert.equal(process.argv.length, 2);
const root = fs.realpathSync(process.cwd()), require = createRequire(path.join(root, "package.json"));
const tar = require("tar"), lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
const packages = ["@img/sharp-darwin-x64", "@img/sharp-darwin-arm64", "@img/sharp-libvips-darwin-x64", "@img/sharp-libvips-darwin-arm64",
  "@napi-rs/canvas-darwin-x64", "@napi-rs/canvas-darwin-arm64"];
const declared = Object.entries(lock.packages).filter(([, value]) => !value.dev && value.os?.includes("darwin"))
  .map(([name]) => name.replace(/^node_modules\//, "")).sort();
assert.deepEqual(declared, [...packages, "@openai/codex-darwin-x64", "@openai/codex-darwin-arm64"].sort(),
  "Declared native Mac package set changed; add explicit preparation/merge/runtime verification");
const hash = bytes => createHash("sha512").update(bytes).digest("base64");
function inventory(base) {
  const files = {};
  function visit(directory) {
    for (const name of fs.readdirSync(directory).sort()) {
      const file = path.join(directory, name), stat = fs.lstatSync(file);
      assert.equal(stat.isSymbolicLink(), false);
      if (stat.isDirectory()) visit(file);
      else { assert.ok(stat.isFile()); files[path.relative(base, file)] = hash(fs.readFileSync(file)); }
    }
  }
  visit(base); return files;
}
for (const packageName of packages) {
  const [scope, name] = packageName.split("/"), parent = path.join(root, "node_modules", scope);
  fs.mkdirSync(parent, { recursive: true }); assert.equal(fs.realpathSync(parent), parent);
  const source = lock.packages[`node_modules/${packageName}`];
  assert.match(source.version, /^\d+\.\d+\.\d+$/);
  assert.equal(source.resolved, `https://registry.npmjs.org/${packageName}/-/${name}-${source.version}.tgz`);
  assert.match(source.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
  const temporary = fs.mkdtempSync(path.join(parent, ".xinying-native-"));
  const archive = path.join(temporary, "original.tgz"), stage = path.join(temporary, "package"); fs.mkdirSync(stage);
  await promisify(execFile)("/usr/bin/curl", ["--disable", "--fail", "--silent", "--show-error", "--location",
    "--proto", "=https", "--proto-redir", "=https", "--retry", "3", "--max-time", "120", "--max-filesize", "104857600",
    "--output", archive, source.resolved], { env: { PATH: "/usr/bin:/bin" }, timeout: 180_000 });
  const bytes = fs.readFileSync(archive); assert.ok(bytes.length <= 100 * 1024 * 1024);
  assert.equal(`sha512-${hash(bytes)}`, source.integrity, name);
  let expanded = 0;
  await tar.x({ file: archive, cwd: stage, strip: 1, strict: true, preservePaths: false, filter(entryPath, entry) {
    assert.ok(entryPath === "package" || entryPath.startsWith("package/"));
    assert.ok(!/[\\:\x00-\x1f]/.test(entryPath) && !entryPath.split("/").includes(".."));
    assert.ok(["File", "Directory"].includes(entry.type));
    expanded += entry.size ?? 0; assert.ok(expanded < 200 * 1024 * 1024); return true;
  } });
  const manifest = JSON.parse(fs.readFileSync(path.join(stage, "package.json"), "utf8"));
  assert.equal(manifest.name, packageName); assert.equal(manifest.version, source.version);
  const expected = inventory(stage), target = path.join(parent, name);
  const binaries = Object.keys(expected).filter(file => /\.(?:node|dylib)$/.test(file)); assert.ok(binaries.length > 0);
  for (const binary of binaries) {
    const header = fs.readFileSync(path.join(stage, binary));
    assert.equal(header.readUInt32LE(0), 0xfeedfacf);
    assert.equal(header.readUInt32LE(4), name.endsWith("arm64") ? 0x0100000c : 0x01000007);
  }
  if (fs.existsSync(target)) assert.deepEqual(inventory(target), expected, `Installed original differs: ${name}`);
  else fs.renameSync(stage, target);
  console.log(JSON.stringify({ name, version: source.version, archiveIntegrityVerified: true, nativeArchitectureVerified: true }));
  // Only remove this exact, newly created staging directory after publication.
  assert.equal(path.dirname(temporary), parent); assert.ok(path.basename(temporary).startsWith(".xinying-native-"));
  fs.rmSync(temporary, { recursive: true });
}
