// Fixed-source offline-delivery preparation; never runs an archive executable.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const verifyOnly = process.argv.length === 3 && process.argv[2] === "--verify-only";
if (process.argv.length !== 2 && !verifyOnly) throw Error("Only --verify-only is supported; sources and output paths are fixed");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const { DARWIN_PYTHON_SOURCES: sourceRecipe, inspectDarwinSourceCatalog } = require(path.join(root, "dist-electron/main/ai/darwin-python-provenance.js"));
const { readDarwinSourceDelivery, stageDarwinSourceDelivery, verifyDarwinSourceDelivery } = require(path.join(root, "dist-electron/main/ai/darwin-python-source-delivery.js"));
const binaryRecipe = JSON.parse(fs.readFileSync(path.join(root, "src/shared/python-runtime-darwin.json"), "utf8"));
const sourceRecipeFile = JSON.parse(fs.readFileSync(path.join(root, "src/shared/python-runtime-darwin-sources.json"), "utf8"));
if (JSON.stringify(sourceRecipe) !== JSON.stringify(sourceRecipeFile)) throw Error("Compiled source recipe is stale; build:main first");
const work = path.join(root, ".python-build"), downloads = path.join(work, "downloads");
if (!verifyOnly) fs.mkdirSync(downloads, { recursive: true });
for (const directory of [work, downloads]) {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== directory) throw Error("Build directories cannot be links");
}
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function read(file, source) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size !== source.archiveBytes) throw Error("Pinned source identity mismatch: " + path.basename(file));
  const bytes = fs.readFileSync(file);
  if (bytes.length !== source.archiveBytes || hash(bytes) !== source.archiveSha256) throw Error("Pinned source digest mismatch: " + path.basename(file));
  return bytes;
}
async function ensure(name, source) {
  const file = path.join(downloads, name);
  if (!fs.existsSync(file) && !verifyOnly) {
    console.log("Downloading pinned " + name);
    const response = await fetch(source.url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok || !response.body || new URL(response.url).protocol !== "https:") throw Error("Pinned source unavailable: " + name);
    const partial = `${file}.${process.pid}.partial`; let received = 0;
    await pipeline(Readable.fromWeb(response.body), new Transform({ transform(chunk, _encoding, done) {
      received += chunk.length; done(received > source.archiveBytes ? Error("Source download size exceeded") : null, chunk);
    } }), fs.createWriteStream(partial, { flags: "wx" }));
    read(partial, source);
    fs.linkSync(partial, file); fs.unlinkSync(partial);
  }
  return read(file, source);
}
await ensure("darwin-builder.tar.gz", sourceRecipe.builder);
const catalog = await ensure("darwin-source-downloads.json", sourceRecipe.catalog);
const sources = inspectDarwinSourceCatalog(catalog);
const queue = sources.map(source => ({ name: `darwin-source-${source.key}.archive`, source }));
for (const [target, source] of Object.entries(binaryRecipe.targets)) {
  queue.push({ name: `${target}-${binaryRecipe.releaseTag}.tar.gz`, source });
  queue.push({ name: `${target}-${binaryRecipe.releaseTag}-full.tar.zst`, source: source.fullBuild });
}
const failures = [];
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let item; (item = queue.shift());) {
    try { await ensure(item.name, item.source); }
    catch (error) { failures.push(`${item.name}: ${error.message}${error.cause?.code ? " (" + error.cause.code + ")" : ""}`); console.error(failures.at(-1)); }
  }
}));
if (failures.length) throw Error("Not all source bytes verified; no candidate prepared:\n" + failures.join("\n"));
const delivery = await readDarwinSourceDelivery(downloads);
const candidate = path.join(work, "darwin-source-candidate");
if (!verifyOnly) stageDarwinSourceDelivery(work, delivery);
verifyDarwinSourceDelivery(candidate, delivery);
const report = { sourceBytesVerified: true, noticesPreserved: true, originalArchivesRechecked: true, verifyOnly,
  candidate, targets: delivery.targets, files: delivery.files, pythonExecuted: false, macDeviceVerified: false,
  runtimeIntegrated: false, distributionReady: false };
const reportRoot = path.join(root, "test-results"); fs.mkdirSync(reportRoot, { recursive: true });
if (fs.lstatSync(reportRoot).isSymbolicLink() || fs.realpathSync(reportRoot) !== reportRoot) throw Error("Report directory cannot be a link");
const reportFile = path.join(reportRoot, "ai-darwin-python-sources.json");
if (fs.existsSync(reportFile)) {
  const stat = fs.lstatSync(reportFile); if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw Error("Report file cannot be a link");
}
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, files: delivery.files.length, bytes: delivery.files.reduce((sum, file) => sum + file.bytes, 0), reportFile }, null, 2));
