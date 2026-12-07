// Build-time provenance inspection only. No extraction or executable is run.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { list } from "tar";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const recipe = JSON.parse(fs.readFileSync(path.join(root, "src/shared/python-runtime-darwin.json"), "utf8"));
if (process.argv.length !== 2) throw Error("This fixed-source inspection takes no arguments");
const work = path.join(root, ".python-build"), downloads = path.join(work, "downloads");
fs.mkdirSync(downloads, { recursive: true });
if (fs.realpathSync(work) !== work || fs.realpathSync(downloads) !== downloads) throw Error("Build directories cannot be links");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const reports = [];
for (const [target, source] of Object.entries(recipe.targets)) {
  const file = path.join(downloads, `${target}-${recipe.releaseTag}.tar.gz`);
  if (!fs.existsSync(file)) {
    const response = await fetch(source.url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok || !response.body || new URL(response.url).protocol !== "https:") throw Error("Pinned Python archive unavailable");
    const partial = `${file}.${process.pid}.partial`; let size = 0;
    await pipeline(Readable.fromWeb(response.body), new Transform({ transform(chunk, _encoding, done) {
      size += chunk.length; done(size > source.archiveBytes ? Error("Archive size exceeded") : null, chunk);
    } }), fs.createWriteStream(partial, { flags: "wx" }));
    const bytes = fs.readFileSync(partial);
    if (bytes.length !== source.archiveBytes || digest(bytes) !== source.archiveSha256) throw Error("Archive hash mismatch; partial retained");
    fs.linkSync(partial, file); fs.unlinkSync(partial);
  }
  const stat = fs.lstatSync(file), bytes = fs.readFileSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== source.archiveBytes || digest(bytes) !== source.archiveSha256) throw Error("Cached Python archive is invalid");
  const entries = [], licenses = []; let expanded = 0;
  await list({ file, strict: true, maxMetaEntrySize: 4096, maxDecompressionRatio: 1000, async onEntry(entry) {
    expanded += entry.size;
    entries.push({ path: entry.path, type: entry.type, mode: entry.mode, size: entry.size, link: entry.linkpath });
    if (expanded > recipe.maximumExpandedBytes || entries.length > recipe.maximumEntries) throw Error("Expanded archive exceeds fixed limits");
    if (/licen[sc]e|copying|copyright|notice/i.test(entry.path) && entry.type === "File") {
      if (entry.size > 8 * 1024 * 1024) throw Error("License entry too large");
      licenses.push({ path: entry.path, text: Buffer.from(await entry.bytes()).toString("utf8") });
    }
  } });
  if (expanded > recipe.maximumExpandedBytes || entries.length > recipe.maximumEntries) throw Error("Expanded archive exceeds fixed limits");
  const report = { target, archiveSha256: source.archiveSha256, expanded, entries, licenses };
  fs.writeFileSync(path.join(work, `inspection-${target}.json`), JSON.stringify(report, null, 2));
  reports.push({ target, archiveVerified: true, entryCount: entries.length, expanded, types: [...new Set(entries.map(entry => entry.type))],
    links: entries.filter(entry => entry.type.includes("Link")), licenses: licenses.map(entry => entry.path), pythonExecuted: false });
}
console.log(JSON.stringify(reports, null, 2));
