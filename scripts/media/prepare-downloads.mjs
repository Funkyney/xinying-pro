// Build-host transport only. The unchanged media builder independently checks
// the recipe digests again before unpacking/building the original archives.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const mediaDownloadMaximumAttempts = 3;
const archiveLimits = Object.freeze({ ffmpeg: 40 * 1024 * 1024, zlib: 4 * 1024 * 1024 });

function ordinary(file, directory = false) {
  const stat = fs.lstatSync(file);
  assert(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile())
    && fs.realpathSync(file) === file, `Pinned media transport rejects links or nonordinary paths: ${file}`);
  if (!directory) assert.equal(stat.nlink, 1, `Pinned media archive must have one link: ${path.basename(file)}`);
  return stat;
}

function ensureDirectory(directory) {
  try { fs.mkdirSync(directory, { mode: 0o700 }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  ordinary(directory, true);
}

function recipeSources(root) {
  ordinary(path.join(root, "src"), true); ordinary(path.join(root, "src/shared"), true);
  const file = path.join(root, "src/shared/media-toolchain.json"); ordinary(file);
  const recipe = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(recipe.schema, 1, "Pinned media recipe schema required");
  return [["ffmpeg", recipe], ["zlib", recipe.zlib]].map(([kind, source]) => {
    assert(source && typeof source.version === "string" && /^\d+\.\d+(?:\.\d+)?$/.test(source.version), `Pinned ${kind} version required`);
    assert(typeof source.sourceSha256 === "string" && /^[a-f0-9]{64}$/.test(source.sourceSha256), `Pinned ${kind} SHA-256 required`);
    const name = `${kind}-${source.version}.tar.xz`, expected = kind === "ffmpeg"
      ? `https://ffmpeg.org/releases/${name}` : `https://zlib.net/${name}`;
    assert.equal(source.sourceUrl, expected, `Only the recipe's original official ${kind} archive URL is allowed`);
    const url = new URL(source.sourceUrl);
    assert(url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash && !url.search,
      `Pinned ${kind} archive must use an ordinary credential-free HTTPS URL`);
    return Object.freeze({ name, url: source.sourceUrl, sha256: source.sourceSha256, maxBytes: archiveLimits[kind] });
  });
}

async function verifyArchive(file, source, cached = false) {
  const prefix = cached ? "Cached pinned archive" : "Downloaded pinned archive", before = ordinary(file);
  assert(before.size > 0 && before.size <= source.maxBytes, `${prefix} size is outside its fixed limit: ${source.name}; preserved for inspection`);
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  assert.equal(hash.digest("hex"), source.sha256, `${prefix} checksum mismatch: ${source.name}; preserved for inspection`);
  const after = ordinary(file);
  assert(before.dev === after.dev && before.ino === after.ino && before.size === after.size && before.mtimeMs === after.mtimeMs,
    `${prefix} changed during verification: ${source.name}; preserved for inspection`);
  return after.size;
}

/** One curl invocation is ONE attempt: curl's own retry is disabled so the
 * outer three-fresh-request limit cannot accidentally multiply. */
export async function curlMediaArchiveTransport({ url, outputPath, maxBytes, root }) {
  await promisify(execFile)("/usr/bin/curl", ["--disable", "--fail", "--silent", "--show-error", "--location",
    "--proto", "=https", "--proto-redir", "=https", "--max-redirs", "5", "--retry", "0",
    "--connect-timeout", "30", "--max-time", "180", "--max-filesize", String(maxBytes), "--output", outputPath, url],
  { cwd: root, timeout: 210_000, env: { PATH: "/usr/bin:/bin" }, windowsHide: true, maxBuffer: 1024 * 1024 });
}

/** root/transport injection is for isolated build tests only; the executable
 * entry below accepts NO URL, output path, target, retry or recipe arguments. */
export async function prepareMediaDownloads({ root = repository, transport = curlMediaArchiveTransport } = {}) {
  root = path.resolve(root); ordinary(root, true);
  const sources = recipeSources(root), work = path.join(root, ".media-build"), downloads = path.join(work, "downloads");
  ensureDirectory(work); ensureDirectory(downloads);
  const results = new Map();
  // Inspect ALL existing final cache files before making any fresh request.
  // A bad old cache is evidence, never a reason to overwrite or redownload it.
  for (const source of sources) {
    const destination = path.join(downloads, source.name);
    let present = true;
    try { fs.lstatSync(destination); } catch (error) { if (error.code !== "ENOENT") throw error; present = false; }
    if (present) results.set(source.name, { name: source.name, status: "verified-cache", attempts: 0,
      bytes: await verifyArchive(destination, source, true), sha256: source.sha256, maxBytes: source.maxBytes });
  }
  for (const source of sources) {
    if (results.has(source.name)) continue;
    const destination = path.join(downloads, source.name), failures = [];
    let verified;
    for (let attempt = 1; attempt <= mediaDownloadMaximumAttempts; attempt++) {
      // Never resume, truncate or reuse a prior partial, even from this run.
      const temporary = fs.mkdtempSync(path.join(downloads, `transport-${source.name}-`)); ordinary(temporary, true);
      const partial = path.join(temporary, `${source.name}.partial`);
      fs.closeSync(fs.openSync(partial, "wx", 0o600));
      try {
        await transport({ root, url: source.url, outputPath: partial, maxBytes: source.maxBytes, attempt, name: source.name });
        const bytes = await verifyArchive(partial, source);
        verified = { temporary, partial, bytes, attempt }; break;
      } catch (error) {
        failures.push(`attempt ${attempt}: ${error.message}`);
        // The unique partial and directory intentionally remain diagnostic data.
      }
    }
    if (!verified) throw new Error(`Pinned media download failed after ${mediaDownloadMaximumAttempts} fresh attempts: ${source.name}; all partials preserved\n${failures.join("\n")}`);
    // Exclusive same-volume publication: never overwrite a competing cache.
    try { fs.linkSync(verified.partial, destination); }
    catch (error) { throw new Error(`Pinned archive could not be published exclusively: ${source.name}; verified partial preserved (${error.code || "unknown"})`); }
    fs.unlinkSync(verified.partial); fs.rmdirSync(verified.temporary);
    const bytes = await verifyArchive(destination, source, true);
    results.set(source.name, { name: source.name, status: "downloaded-and-verified", attempts: verified.attempt,
      bytes, sha256: source.sha256, maxBytes: source.maxBytes });
  }
  return { ok: true, transport: transport === curlMediaArchiveTransport ? "system-curl" : "injected-test-transport",
    maximumFreshAttemptsPerArchive: mediaDownloadMaximumAttempts, originalsOnly: true, fixedSizeLimitsAndDigestsVerified: true,
    sources: sources.map(source => results.get(source.name)), recipeModified: false, mediaBuilderModified: false,
    archivesExtractedOrExecuted: false, runtimeOrInstallationModified: false, cloudGenerationOrUploadPerformed: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.equal(process.platform, "linux", "Pinned media download preparation is build-host Linux CI only");
    assert.equal(process.argv.length, 2, "Media download preparation accepts no URL, path or other arguments");
    console.log(JSON.stringify(await prepareMediaDownloads(), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
