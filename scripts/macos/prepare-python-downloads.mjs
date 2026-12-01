// Build-host transport only. The immutable release's own bundle builder still
// verifies the original sizes/digests/notices before including any resource.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

assert.equal(process.platform, "darwin"); assert.equal(process.argv.length, 2);
const root = fs.realpathSync(process.cwd()), require = createRequire(path.join(root, "package.json"));
const { DARWIN_PYTHON_SOURCES, inspectDarwinSourceCatalog } = require(path.join(root, "dist-electron/main/ai/darwin-python-provenance.js"));
const recipe = JSON.parse(fs.readFileSync(path.join(root, "src/shared/python-runtime-darwin.json"), "utf8"));
const work = path.join(root, ".python-build"), downloads = path.join(work, "downloads");
fs.mkdirSync(downloads, { recursive: true });
for (const directory of [work, downloads]) {
  assert.ok(fs.lstatSync(directory).isDirectory()); assert.equal(fs.realpathSync(directory), directory);
}
async function verify(file, source) {
  const stat = fs.lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
  assert.equal(stat.size, source.archiveBytes, `Original size: ${path.basename(file)}`);
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  assert.equal(hash.digest("hex"), source.archiveSha256, `Original digest: ${path.basename(file)}`);
}
async function ensure(name, source) {
  assert.equal(path.basename(name), name); assert.equal(new URL(source.url).protocol, "https:");
  assert.ok(Number.isSafeInteger(source.archiveBytes) && source.archiveBytes > 0);
  assert.match(source.archiveSha256, /^[a-f0-9]{64}$/);
  const file = path.join(downloads, name);
  if (!fs.existsSync(file)) {
    const temporary = fs.mkdtempSync(path.join(downloads, "transport-")), partial = path.join(temporary, name);
    console.log(`Fetching pinned original: ${name}`);
    await promisify(execFile)("/usr/bin/curl", ["--disable", "--fail", "--silent", "--show-error", "--location",
      "--proto", "=https", "--proto-redir", "=https", "--retry", "3", "--connect-timeout", "30", "--max-time", "240",
      "--max-filesize", String(source.archiveBytes), "--output", partial, source.url],
    { cwd: root, timeout: 300_000, env: { PATH: "/usr/bin:/bin" }, maxBuffer: 1024 * 1024 });
    await verify(partial, source);
    fs.linkSync(partial, file); fs.unlinkSync(partial); fs.rmdirSync(temporary);
  }
  await verify(file, source);
}
await ensure("darwin-builder.tar.gz", DARWIN_PYTHON_SOURCES.builder);
await ensure("darwin-source-downloads.json", DARWIN_PYTHON_SOURCES.catalog);
const sources = inspectDarwinSourceCatalog(fs.readFileSync(path.join(downloads, "darwin-source-downloads.json")));
const queue = sources.map(source => ({ name: `darwin-source-${source.key}.archive`, source }));
for (const [target, source] of Object.entries(recipe.targets)) {
  queue.push({ name: `${target}-${recipe.releaseTag}.tar.gz`, source });
  queue.push({ name: `${target}-${recipe.releaseTag}-full.tar.zst`, source: source.fullBuild });
}
const failures = [];
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let item; (item = queue.shift());) {
    try { await ensure(item.name, item.source); }
    catch (error) { failures.push(`${item.name}: ${error.message}`); }
  }
}));
if (failures.length) throw Error(failures.join("\n"));
console.log(JSON.stringify({ ok: true, transport: "system-curl", pinnedOriginalsVerified: true,
  releaseRuntimeModified: false, networkCredentialsUsed: false }));
