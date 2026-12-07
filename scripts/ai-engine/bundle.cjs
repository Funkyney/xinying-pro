const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { entries: tarEntries } = require("tar");
const { Readable, Writable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createGunzip } = require("node:zlib");

const targets = { "darwin-x64": "x86_64-apple-darwin", "darwin-arm64": "aarch64-apple-darwin" };
const digest = (bytes, algorithm = "sha256", encoding = "hex") => createHash(algorithm).update(bytes).digest(encoding);
const plans = new WeakMap();
function sources(repo) {
  const pkg = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8"));
  const lock = JSON.parse(fs.readFileSync(path.join(repo, "package-lock.json"), "utf8"));
  const version = pkg.dependencies["@openai/codex"];
  if (!/^\d+\.\d+\.\d+$/.test(version) || lock.packages["node_modules/@openai/codex"]?.version !== version) throw Error("Codex engine must use an exact, matching package-lock version");
  return Object.entries(targets).map(([target, triple]) => {
    const source = lock.packages[`node_modules/@openai/codex-${target}`];
    const url = `https://registry.npmjs.org/@openai/codex/-/codex-${version}-${target}.tgz`;
    if (source?.version !== `${version}-${target}` || source.resolved !== url || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(source.integrity)) throw Error("Missing pinned Mac Codex archive");
    return { target, triple, version, url, integrity: source.integrity, archive: `codex-${version}-${target}.tgz` };
  });
}
function safeName(raw, directory) {
  const name = directory ? raw.replace(/\/$/, "") : raw;
  if (name.length > 1024 || !name.startsWith("package/") && name !== "package" || /[\\:\x00-\x1f\x7f]/.test(name)
    || name.split("/").some(part => !part || part === "." || part === ".." || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw Error("Unsafe Codex archive path");
  return name;
}
/** No generic tar extraction, npm lifecycle scripts, PATH or installed modules.
 * Only bytes from the exact locked npm archive can authorize bundle writes. */
async function inspectArchive(bytes, source) {
  if (bytes.length > 200 * 1024 * 1024 || `sha512-${digest(bytes, "sha512", "base64")}` !== source.integrity) throw Error("Codex archive integrity mismatch");
  // Tar's end marker alone does not validate the complete gzip trailer.
  let expanded = 0;
  await pipeline(Readable.from([bytes]), createGunzip(), new Writable({ write(chunk, _encoding, done) {
    expanded += chunk.length;
    done(expanded > 700 * 1024 * 1024 + 4096 * 2048 + 1024 || expanded > Math.max(1024 * 1024, bytes.length * 1000)
      ? Error("Codex archive expansion limit") : null);
  } }));
  const entries = new Map(), folded = new Set(); let total = 0;
  for await (const entry of tarEntries(bytes, { strict: true, maxMetaEntrySize: 4096, maxDecompressionRatio: 1000 })) {
        if (!["File", "Directory"].includes(entry.type) || entry.invalid || entry.unsupported || (entry.mode ?? 0) & 0o7000 || entry.linkpath) throw Error("Unsupported Codex archive entry");
        const name = safeName(entry.path, entry.type === "Directory");
        if (name !== safeName(entry.header.path ?? "", entry.type === "Directory") || folded.has(name.toLowerCase()) || entries.size >= 4096) throw Error("Ambiguous Codex archive entry");
        if (!Number.isSafeInteger(entry.size) || entry.size < 0 || entry.type === "Directory" && entry.size) throw Error("Invalid Codex archive size");
        total += entry.size; if (total > 700 * 1024 * 1024) throw Error("Codex archive expansion limit");
        const item = { name, directory: entry.type === "Directory", mode: (entry.mode ?? 0) & 0o111 ? 0o755 : 0o644, bytes: Buffer.alloc(0) };
        entries.set(name, item); folded.add(name.toLowerCase());
        item.bytes = Buffer.from(await entry.bytes());
        if (item.bytes.length !== entry.size) throw Error("Truncated Codex entry");
  }
  const files = new Map();
  for (const item of entries.values()) {
    for (let parent = path.posix.dirname(item.name); parent !== "."; parent = path.posix.dirname(parent)) if (entries.has(parent) && !entries.get(parent).directory) throw Error("Codex archive file used as parent");
    if (item.directory) continue;
    const relative = item.name.slice("package/".length);
    if (!["package.json", "README.md", "LICENSE", "LICENSE.txt", "NOTICE", "NOTICE.txt"].includes(relative) && !relative.startsWith(`vendor/${source.triple}/`)) throw Error("Unexpected Codex archive file");
    files.set(relative, { ...item, name: relative, sha256: digest(item.bytes) });
  }
  const manifest = JSON.parse(files.get("package.json")?.bytes.toString("utf8") ?? "null");
  if (manifest?.name !== "@openai/codex" || manifest.version !== `${source.version}-${source.target}`) throw Error("Codex package identity mismatch");
  for (const binary of ["bin/codex", "bin/codex-code-mode-host", "codex-path/rg"]) {
    const file = files.get(`vendor/${source.triple}/${binary}`);
    const cpu = source.target === "darwin-x64" ? 0x01000007 : 0x0100000c;
    if (!file || file.mode !== 0o755 || file.bytes.length < 32 || file.bytes.readUInt32LE(0) !== 0xfeedfacf || file.bytes.readUInt32LE(4) !== cpu) throw Error("Codex executable architecture mismatch");
  }
  const plan = Object.freeze({ target: source.target, version: source.version, files: files.size });
  plans.set(plan, files); return plan;
}
function ordinary(file, directory) {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
    || path.resolve(fs.realpathSync.native(file)) !== path.resolve(file)) throw Error("Codex bundle paths must be ordinary, non-redirected files/directories");
  return stat;
}
function verifyBundle(root, plan) {
  const expected = plans.get(plan); if (!expected) throw Error("Codex bundle requires a verified original archive");
  const rootStat = ordinary(root, true);
  if (process.platform !== "win32" && (rootStat.mode & 0o777) !== 0o755) throw Error("Codex bundle directories must be shared-readable");
  const found = new Set();
  function visit(base, prefix = "") {
    for (const name of fs.readdirSync(base)) {
      const relative = prefix ? `${prefix}/${name}` : name, file = path.join(base, name);
      const stat = fs.lstatSync(file);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        ordinary(file, true);
        if (process.platform !== "win32" && (stat.mode & 0o777) !== 0o755) throw Error("Codex bundle directories must be shared-readable");
        if (![...expected.keys()].some(key => key.startsWith(`${relative}/`))) throw Error("Unexpected Codex bundle directory");
        visit(file, relative);
      } else {
        ordinary(file, false); const wanted = expected.get(relative);
        if (!wanted || stat.size !== wanted.bytes.length || digest(fs.readFileSync(file)) !== wanted.sha256
          || process.platform !== "win32" && (stat.mode & 0o777) !== wanted.mode) throw Error("Codex bundle content/permissions mismatch");
        found.add(relative);
      }
    }
  }
  visit(root); if (found.size !== expected.size) throw Error("Incomplete Codex engine bundle");
  return { target: plan.target, files: found.size, bytes: [...expected.values()].reduce((sum, item) => sum + item.bytes.length, 0) };
}
function writeBundle(root, plan) {
  const expected = plans.get(plan); if (!expected) throw Error("Codex bundle requires a verified original archive");
  ordinary(path.dirname(root), true);
  fs.mkdirSync(root, { mode: 0o755 }); fs.chmodSync(root, 0o755); ordinary(root, true);
  for (const item of expected.values()) {
    const file = path.join(root, item.name); fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
    for (let parent = path.dirname(file); parent !== root; parent = path.dirname(parent)) fs.chmodSync(parent, 0o755);
    fs.writeFileSync(file, item.bytes, { flag: "wx", mode: item.mode }); fs.chmodSync(file, item.mode);
  }
  return verifyBundle(root, plan);
}
function paths(repo) {
  return { downloads: path.join(repo, ".ai-engine-build/downloads"), output: path.join(repo, "vendor/ai-engine/darwin-universal") };
}
async function verifyResources(repo, resources) {
  ordinary(resources, true);
  if (fs.readdirSync(resources).sort().join("|") !== Object.keys(targets).sort().join("|")) throw Error("Mac bundle must include exactly both Codex architectures");
  const result = [];
  for (const source of sources(repo)) {
    const archive = path.join(paths(repo).downloads, source.archive); ordinary(archive, false);
    const plan = await inspectArchive(fs.readFileSync(archive), source);
    result.push(verifyBundle(path.join(resources, source.target), plan));
  }
  return result;
}
module.exports = { sources, inspectArchive, writeBundle, verifyBundle, verifyResources, paths };
