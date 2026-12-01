import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const require = createRequire(import.meta.url);
const { sources, verifyResources, paths } = require("./bundle.cjs");
const { getFileMatchers, copyFiles } = require("app-builder-lib/out/fileMatcher.js");
const beforePack = require("./before-pack.cjs"), afterPack = require("./after-pack.cjs");
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
if (process.argv.length !== 4 || !process.argv.slice(2).every(value => path.isAbsolute(value))) throw Error("Use two absolute paths: downloaded fixed archives, generated-probe parent");
const [downloads, parent] = process.argv.slice(2).map(value => path.resolve(value));
for (const folder of [downloads, parent]) if (!fs.lstatSync(folder).isDirectory() || path.resolve(fs.realpathSync.native(folder)) !== folder) throw Error("Probe folders must be ordinary, non-redirected directories");
const root = fs.mkdtempSync(path.join(parent, "codex-dual-arch-"));
const inputs = {};
const inputFiles = ["scripts/ai-engine/bundle.cjs", "scripts/ai-engine/prepare.mjs", "scripts/ai-engine/verify.mjs", "scripts/ai-engine/before-pack.cjs", "scripts/ai-engine/after-pack.cjs", "scripts/fixtures/ai-engine-offline.cjs", "src/main/ai/security.ts", "tests/ai-engine-bundle.test.ts", "tests/ai-engine-preparation.test.ts", "tests/ai-packaging-hooks.test.ts", "package.json", "package-lock.json"];
for (const relative of inputFiles) inputs[relative] = createHash("sha256").update(fs.readFileSync(path.join(repo, relative))).digest("hex");
// Only code and public dependency metadata enter this disposable build mirror.
// The real Pro profile, API settings, credentials and browser are never opened.
const mirror = path.join(root, "source"), cache = paths(mirror).downloads;
fs.mkdirSync(path.join(mirror, "scripts/ai-engine"), { recursive: true }); fs.mkdirSync(cache, { recursive: true });
for (const relative of ["package.json", "package-lock.json", "scripts/ai-engine/bundle.cjs", "scripts/ai-engine/prepare.mjs"]) fs.copyFileSync(path.join(repo, relative), path.join(mirror, relative));
const archives = [];
for (const source of sources(repo)) {
  const archive = path.join(downloads, source.archive), stat = fs.lstatSync(archive);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 200 * 1024 * 1024) throw Error("Expected a fixed regular npm archive");
  fs.copyFileSync(archive, path.join(cache, source.archive));
  archives.push({ target: source.target, archiveBytes: stat.size, archiveSha512: createHash("sha512").update(fs.readFileSync(archive)).digest("base64") });
}
const env = { NODE_PATH: path.join(repo, "node_modules") };
for (const key of ["SystemRoot", "WINDIR", "TEMP", "TMP", "LANG", "LC_ALL"]) if (process.env[key]) env[key] = process.env[key];
const run = promisify(execFile);
const prepare = async () => JSON.parse((await run(process.execPath, ["--require", path.join(repo, "scripts/fixtures/ai-engine-offline.cjs"), path.join(mirror, "scripts/ai-engine/prepare.mjs")], { cwd: mirror, env, windowsHide: true, maxBuffer: 64 * 1024 })).stdout);
const first = await prepare();
if (first.executed !== false) throw Error("Unexpected preparation result");
function stamps(base, prefix = "") {
  const values = [];
  for (const name of fs.readdirSync(base).sort()) {
    const file = path.join(base, name), relative = prefix ? `${prefix}/${name}` : name, stat = fs.lstatSync(file, { bigint: true });
    if (stat.isDirectory() && !stat.isSymbolicLink()) values.push(...stamps(file, relative));
    else values.push([relative, ...[stat.dev, stat.ino, stat.size, stat.mtimeNs].map(value => value.toString())]);
  }
  return values;
}
const originalStamps = JSON.stringify(stamps(paths(mirror).output));
const reused = await prepare();
if (JSON.stringify(reused) !== JSON.stringify(first) || JSON.stringify(stamps(paths(mirror).output)) !== originalStamps) throw Error("Existing engine resources were rewritten");
const pkg = JSON.parse(fs.readFileSync(path.join(mirror, "package.json"), "utf8"));
const appOutDir = path.join(root, "packaged-layout"), resources = path.join(appOutDir, `${pkg.build.productName}.app/Contents/Resources`);
const context = { electronPlatformName: "darwin", arch: 4, appOutDir, packager: { projectDir: mirror, appInfo: { productFilename: pkg.build.productName } } };
await beforePack(context);
const engineResource = pkg.build.mac.extraResources.find(item => item.to === "ai-engine");
if (!engineResource) throw Error("Missing configured engine resources");
const matchers = getFileMatchers({}, "extraResources", resources, { defaultSrc: mirror, customBuildOptions: { extraResources: [engineResource] }, macroExpander: value => value, globalOutDir: appOutDir });
await copyFiles(matchers);
await afterPack(context);
const results = (await verifyResources(mirror, path.join(resources, "ai-engine"))).map(value => ({ ...value, ...archives.find(archive => archive.target === value.target) }));
for (const relative of inputFiles) if (createHash("sha256").update(fs.readFileSync(path.join(repo, relative))).digest("hex") !== inputs[relative]) throw Error("Probe inputs changed during verification");
const report = { schema: 2, timestamp: new Date().toISOString(), platform: process.platform, root, results, inputs,
  productionPreparationRuns: 2, reusedWithoutRewrite: true, engineBeforePackPassed: true, engineAfterPackPassed: true, electronBuilderResourceCopy: true,
  scope: "Offline production preparation, exact electron-builder resource copy and engine hooks on the current host; not a Mac app build", macExecuted: false, macAppPackaged: false, signingVerified: false, nativeInstallationVerified: false, externalRequests: false };
fs.writeFileSync(path.join(root, "report.json"), JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
fs.mkdirSync(path.join(repo, "test-results"), { recursive: true });
fs.writeFileSync(path.join(repo, "test-results/ai-engine-mac-static-20261201.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report));
