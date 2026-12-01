import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as tar from "tar";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url), digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const packageDirectory = process.argv[2] ? path.resolve(process.argv[2]) : null;
let executable = require("electron"), productRoot = root, packageIdentity;
if (packageDirectory) {
  assert.ok(packageDirectory.toLowerCase().startsWith("d:\\xinyingpro-localbuilds\\"));
  executable = path.join(packageDirectory, "win-unpacked/心影Pro.exe");
  productRoot = path.join(packageDirectory, "win-unpacked/resources/app.asar");
  const asar = require("@electron/asar"), pkg = JSON.parse(asar.extractFile(productRoot, "package.json"));
  assert.match(pkg.version, /^0\.5\.0-local\.ai-client\.\d+$/);
  packageIdentity = { version: pkg.version, executableSha256: digest(fs.readFileSync(executable)), asarSha256: digest(fs.readFileSync(productRoot)) };
  for (const name of ["runtime", "runtime-process", "runtime-host", "runtime-native", "runtime-native-command", "runtime-installation", "transport"]) {
    const relative = `dist-electron/main/official-mcp/${name}.js`;
    assert.equal(digest(asar.extractFile(productRoot, relative)), digest(fs.readFileSync(path.join(root, relative))));
  }
  assert.equal(digest(asar.extractFile(productRoot, "dist-electron/shared/official-runtime.json")), digest(fs.readFileSync(path.join(root, "dist-electron/shared/official-runtime.json"))));
}
const inputs = ["src/shared/official-runtime.json", "src/main/official-mcp/runtime.ts", "src/main/official-mcp/runtime-process.ts",
  "src/main/official-mcp/runtime-host.ts", "src/main/official-mcp/runtime-native.ts", "src/main/official-mcp/runtime-native-command.ts",
  "src/main/official-mcp/runtime-installation.ts", "src/main/official-mcp/service.ts", "src/main/ipc-handlers.ts", "src/renderer/OfficialMcpSettings.tsx",
  "tests/official-runtime-installation.test.ts", "tests/official-runtime-native-command.test.ts", "tests/official-runtime-isolation.test.ts",
  "tests/official-mcp-runtime.test.ts", "tests/official-runtime-process.test.ts", "scripts/fixtures/ai-preview-content.cjs",
  "scripts/fixtures/official-runtime-managed.cjs", "scripts/verify-official-runtime-managed.mjs",
  "dist-electron/shared/official-runtime.json", ...["runtime", "runtime-process", "runtime-host", "runtime-native", "runtime-native-command", "runtime-installation"].map(name => `dist-electron/main/official-mcp/${name}.js`)];
const snapshot = () => Object.fromEntries(inputs.map(name => [name, digest(fs.readFileSync(path.join(root, name)))]));
const before = snapshot(), attempt = crypto.randomUUID(), evidence = path.join(root, "test-results", `official-runtime-managed-${attempt}`);
fs.mkdirSync(evidence);
const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-official-managed-"));
const record = (name, value) => fs.writeFileSync(path.join(evidence, name), JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
record("attempt.json", { attempt, at: new Date().toISOString(), evidence, temporary, before });
try {
  assert.equal(process.platform, "win32"); assert.equal(process.arch, "x64");
  const capacity = fs.statfsSync(temporary, { bigint: true }); assert.ok(capacity.bavail * capacity.bsize > 4n * 1024n ** 3n + 64n * 1024n ** 2n);
  const recipe = JSON.parse(fs.readFileSync(path.join(root, "src/shared/official-runtime.json"), "utf8"));
  // Public registry only: no npm client/config/login, hooks or extraction. Pin
  // the complete published manifest, not a locally edited installation record.
  async function publicBytes(url, maximum) {
    const response = await fetch(url, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(30_000) });
    assert.equal(response.status, 200); const chunks = []; let bytes = 0;
    for await (const chunk of response.body) { bytes += chunk.length; assert.ok(bytes <= maximum); chunks.push(Buffer.from(chunk)); }
    return Buffer.concat(chunks);
  }
  const metadataBytes = await publicBytes(`https://registry.npmjs.org/@ideaswork%2fcli/${recipe.version}`, 256 * 1024);
  const metadata = JSON.parse(metadataBytes);
  assert.equal(metadata.name, recipe.package); assert.equal(metadata.version, recipe.version);
  assert.equal(metadata.dist.tarball, `https://registry.npmjs.org/@ideaswork/cli/-/cli-${recipe.version}.tgz`);
  assert.match(metadata.dist.integrity, /^sha512-[A-Za-z0-9+/]+={0,2}$/);
  const archive = await publicBytes(metadata.dist.tarball, 4 * 1024 * 1024);
  assert.equal("sha512-" + crypto.createHash("sha512").update(archive).digest("base64"), metadata.dist.integrity);
  let manifestBytes;
  await pipeline(Readable.from([archive]), tar.t({ onentry(entry) {
    if (entry.path === "package/artifacts.json") {
      assert.equal(manifestBytes, undefined); assert.ok(entry.size < 256 * 1024); const chunks = [];
      entry.on("data", chunk => chunks.push(chunk)); entry.on("end", () => { manifestBytes = Buffer.concat(chunks); });
    }
  } }));
  assert.ok(manifestBytes); assert.equal(digest(manifestBytes), recipe.sourceManifestSha256);
  const manifest = JSON.parse(manifestBytes); assert.deepEqual(manifest.platforms, recipe.platforms);
  assert.equal(manifest.version, recipe.version); assert.equal(manifest.channel, recipe.channel);
  record("published-source.json", { registryMetadataSha256: digest(metadataBytes), archiveBytes: archive.length,
    archiveSha512: metadata.dist.integrity, upstreamManifestSha256: digest(manifestBytes), allSixPinnedArtifactsMatched: true });
  const env = { SystemRoot: process.env.SystemRoot, TEMP: os.tmpdir(), TMP: os.tmpdir(), PATH: "", ELECTRON_RUN_AS_NODE: "1" };
  const { stdout, stderr } = await promisify(execFile)(executable, [path.join(root, "scripts/fixtures/official-runtime-managed.cjs"), root, temporary, productRoot], {
    env, cwd: root, windowsHide: true, timeout: 180_000, maxBuffer: 4 * 1024 * 1024,
  });
  fs.writeFileSync(path.join(evidence, "stdout.json"), stdout, { flag: "wx" });
  fs.writeFileSync(path.join(evidence, "stderr.log"), stderr, { flag: "wx" });
  const result = JSON.parse(stdout); assert.equal(result.ok, true); assert.equal(stderr, "");
  assert.deepEqual(snapshot(), before);
  record("report.json", { ...result, attempt, temporary, packageIdentity, sourceAndCompiledHashes: before, publishedManifestVerified: true, childExitCode: 0 });
  record("completion.json", { ok: true, at: new Date().toISOString(), inputHashesStillMatch: true });
  console.log(JSON.stringify({ ok: true, evidence, officialArtifactSha256: result.officialArtifactSha256, downloads: result.downloads, childExitCode: 0 }));
} catch (error) {
  record("failure.json", { ok: false, message: error.message, at: new Date().toISOString() });
  if (error.stdout) fs.writeFileSync(path.join(evidence, "failed-stdout.log"), error.stdout, { flag: "wx" });
  if (error.stderr) fs.writeFileSync(path.join(evidence, "failed-stderr.log"), error.stderr, { flag: "wx" });
  console.error(JSON.stringify({ ok: false, evidence, message: error.message })); process.exitCode = 1;
}
