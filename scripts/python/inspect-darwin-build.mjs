// Build-time metadata inspection. No extraction, Python or build hook runs.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { list } from "tar";

if (process.argv.length !== 2) throw Error("Fixed-source build inspection takes no arguments");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const recipe = JSON.parse(fs.readFileSync(path.join(root, "src/shared/python-runtime-darwin.json"), "utf8"));
const work = path.join(root, ".python-build"), downloads = path.join(work, "downloads");
fs.mkdirSync(downloads, { recursive: true });
for (const directory of [work, downloads]) {
  if (!fs.lstatSync(directory).isDirectory() || fs.lstatSync(directory).isSymbolicLink()
    || fs.realpathSync(directory) !== directory) throw Error("Build directories cannot be links");
}
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const readPinned = (file, source) => {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size !== source.archiveBytes) throw Error("Full build file identity mismatch");
  const bytes = fs.readFileSync(file);
  if (bytes.length !== source.archiveBytes || hash(bytes) !== source.archiveSha256) throw Error("Full build digest mismatch");
  return bytes;
};
for (const [target, { fullBuild: source }] of Object.entries(recipe.targets)) {
  const file = path.join(downloads, `${target}-${recipe.releaseTag}-full.tar.zst`);
  if (!fs.existsSync(file)) {
    console.log(`Downloading pinned ${target} build metadata archive`);
    const response = await fetch(source.url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok || !response.body || new URL(response.url).protocol !== "https:") throw Error("Pinned full build unavailable");
    const partial = `${file}.${process.pid}.partial`; let received = 0;
    await pipeline(Readable.fromWeb(response.body), new Transform({ transform(chunk, _encoding, done) {
      received += chunk.length; done(received > source.archiveBytes ? Error("Full build size exceeded") : null, chunk);
    } }), fs.createWriteStream(partial, { flags: "wx" }));
    readPinned(partial, source);
    fs.linkSync(partial, file); fs.unlinkSync(partial);
  }
  readPinned(file, source);
  const selected = new Map(); let expanded = 0, entries = 0;
  await list({ file, strict: true, maxDecompressionRatio: 1000, onReadEntry(entry) {
    expanded += entry.size; entries++;
    if (expanded > 1024 * 1024 * 1024 || entries > 100_000) throw Error("Full build inspection limits exceeded");
    if (entry.type !== "File" || !(entry.path === "python/PYTHON.json" || /^python\/licenses\/[^/]+$/.test(entry.path))) return;
    if (selected.has(entry.path) || entry.size > 4 * 1024 * 1024) throw Error("Invalid build metadata entry");
    selected.set(entry.path, null);
    const chunks = []; let size = 0;
    entry.on("data", chunk => { size += chunk.length; chunks.push(chunk); });
    entry.on("end", () => {
      if (size !== entry.size) throw Error("Incomplete build metadata");
      selected.set(entry.path, Buffer.concat(chunks));
    });
  } });
  const metadataBytes = selected.get("python/PYTHON.json");
  if (!metadataBytes) throw Error("Full build lacks PYTHON.json");
  const metadata = JSON.parse(metadataBytes.toString("utf8"));
  const licenses = [...selected].filter(([name]) => name !== "python/PYTHON.json")
    .map(([name, bytes]) => ({ name, sha256: hash(bytes), text: bytes.toString("utf8") }));
  const report = { target, source, metadataSha256: hash(metadataBytes), metadata, licenses, entries, expanded,
    pythonExecuted: false, macDeviceVerified: false, distributionReady: false };
  const output = path.join(work, `inspection-full-${target}.json`);
  if (fs.existsSync(output)) {
    const stat = fs.lstatSync(output);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw Error("Report cannot be a link");
  }
  fs.writeFileSync(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ target, entries, expanded, metadataKeys: Object.keys(metadata), licenseFiles: licenses.map(item => item.name), report: output }));
}
