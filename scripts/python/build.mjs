import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import yauzl from "yauzl";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(import.meta.url);
const { AI_PYTHON_RECIPE: recipe, AI_PYTHON_RECIPE_HASH, aiPythonBundleTarget, aiPythonNotice, verifyAiPythonBundle } = require(path.join(repo, "dist-electron/main/ai/python-runtime.js"));
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--target" || args[1] !== "win32-x64")) throw new Error("仅接受 --target win32-x64；不能传入任意下载地址或输出目录");
const target = args[1] ?? aiPythonBundleTarget(process.platform, process.arch);
const source = recipe.targets[target];
if (!source) throw new Error("尚未提供此平台的自管 Python 配方");
const work = path.join(repo, ".python-build"), downloads = path.join(work, "downloads");
const outputRoot = path.join(repo, "vendor/python-runtime"), output = path.join(outputRoot, target);
await fs.promises.mkdir(downloads, { recursive: true });
if (fs.realpathSync(work) !== work || fs.realpathSync(downloads) !== downloads) throw new Error("Python 构建目录不能是链接");
if (fs.existsSync(output)) {
  verifyAiPythonBundle(outputRoot, target);
  console.log("Verified existing " + target + " CPython " + recipe.version);
  process.exit(0);
}
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const archive = path.join(downloads, path.basename(new URL(source.url).pathname));
if (!fs.existsSync(archive)) {
  const response = await fetch(source.url, { signal: AbortSignal.timeout(60_000), redirect: "error" });
  if (!response.ok || !response.body) throw new Error("Python archive download failed: " + response.status);
  const partial = archive + "." + process.pid + ".partial"; let count = 0;
  await pipeline(Readable.fromWeb(response.body), new Transform({ transform(chunk, _encoding, done) {
    count += chunk.length; done(count > source.archiveBytes ? new Error("Python archive exceeds pinned size") : null, chunk);
  } }), fs.createWriteStream(partial, { flags: "wx" }));
  const bytes = fs.readFileSync(partial);
  if (bytes.length !== source.archiveBytes || hash(bytes) !== source.archiveSha256) throw new Error("Python archive checksum mismatch; partial retained for inspection");
  await fs.promises.link(partial, archive); await fs.promises.unlink(partial);
}
const stat = fs.lstatSync(archive);
if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== source.archiveBytes) throw new Error("Invalid cached Python archive");
const bytes = fs.readFileSync(archive);
if (hash(bytes) !== source.archiveSha256) throw new Error("Cached Python archive checksum mismatch; preserved, not replaced");
const stagingRoot = await fs.promises.mkdtemp(path.join(work, "staging-"));
const staging = path.join(stagingRoot, target); await fs.promises.mkdir(staging);
// Only the exact flat upstream inventory can be extracted. No shell, installer,
// executable probe, pip, registry change, or Skill hook is run while staging.
await new Promise((resolve, reject) => yauzl.fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
  if (error || !zip) { reject(error ?? new Error("Invalid Python ZIP")); return; }
  const seen = new Set(); let finished = false;
  const fail = cause => { if (finished) return; finished = true; zip.close(); reject(cause); };
  zip.on("error", fail);
  zip.on("end", () => {
    if (finished) return;
    if (seen.size !== Object.keys(source.files).length) { fail(new Error("Python archive inventory incomplete")); return; }
    finished = true; resolve();
  });
  zip.on("entry", entry => {
    if (finished) return;
    const name = entry.fileName, expected = Object.hasOwn(source.files, name) && source.files[name];
    if (!expected || /[\\/:]/.test(name) || seen.has(name) || entry.uncompressedSize !== expected.bytes
      || ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000) { fail(new Error("Unexpected Python archive entry: " + name)); return; }
    seen.add(name);
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) { fail(error ?? new Error("Cannot read Python entry")); return; }
      let size = 0; const chunks = [];
      stream.on("error", fail);
      stream.on("data", chunk => { size += chunk.length; if (size > expected.bytes) { stream.destroy(); fail(new Error("Python entry exceeds limit")); } else chunks.push(chunk); });
      stream.on("end", () => {
        if (finished) return;
        try {
          const file = Buffer.concat(chunks);
          if (size !== expected.bytes || hash(file) !== expected.sha256) throw new Error("Python entry checksum mismatch: " + name);
          fs.writeFileSync(path.join(staging, name), file, { flag: "wx", mode: 0o644 });
          zip.readEntry();
        } catch (cause) { fail(cause); }
      });
    });
  });
  zip.readEntry();
}));
await fs.promises.writeFile(path.join(staging, "runtime-recipe.json"), JSON.stringify(recipe, null, 2) + "\n", { flag: "wx" });
await fs.promises.writeFile(path.join(staging, "NOTICE.txt"), aiPythonNotice(target), { flag: "wx" });
await fs.promises.writeFile(path.join(staging, "manifest.json"), JSON.stringify({ schema: 1, target, version: recipe.version,
  recipeSha256: AI_PYTHON_RECIPE_HASH, archiveSha256: source.archiveSha256 }, null, 2) + "\n", { flag: "wx" });
verifyAiPythonBundle(stagingRoot, target);
await fs.promises.mkdir(outputRoot, { recursive: true });
if (fs.realpathSync(outputRoot) !== outputRoot || fs.existsSync(output)) throw new Error("Python output appeared or is a link; staging preserved, not overwritten");
await fs.promises.rename(staging, output);
verifyAiPythonBundle(outputRoot, target);
console.log("Staged and verified " + target + " CPython " + recipe.version + "; no global installation, hooks, packages, or production app launched");
