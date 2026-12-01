import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { Parser } from "tar";
import { DARWIN_PYTHON_RECIPE, type DarwinPythonTarget } from "./darwin-python-archive";
import { DARWIN_PYTHON_SOURCES, inspectDarwinSourceCatalog, inspectDarwinPythonProvenance, readPinnedDarwinBuild } from "./darwin-python-provenance";

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export interface DarwinSourceDelivery {
  readonly files: readonly { readonly name: string; readonly bytes: number; readonly sha256: string }[];
  readonly targets: readonly string[];
}
const deliveries = new WeakMap<DarwinSourceDelivery, Map<string, Buffer>>();
const json = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
function directory(file: string) {
  const stat = fs.lstatSync(file);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(file) !== file) throw Error("Source delivery directory cannot be a link");
}
function pinned(file: string, source: { archiveBytes: number; archiveSha256: string }) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size !== source.archiveBytes) throw Error("Source archive identity mismatch: " + path.basename(file));
  const bytes = fs.readFileSync(file);
  if (bytes.length !== source.archiveBytes || digest(bytes) !== source.archiveSha256) throw Error("Source archive digest mismatch: " + path.basename(file));
  return bytes;
}
async function sourceNotices(bytes: Buffer): Promise<{ names: string[]; notices: Array<{ name: string; bytes: Buffer }> }> {
  const names: string[] = [], notices: Array<{ name: string; bytes: Buffer }> = [];
  let expanded = 0, selectedBytes = 0;
  await new Promise<void>((resolve, reject) => {
    const parser = new Parser({ strict: true, maxMetaEntrySize: 4096, maxDecompressionRatio: 1000, onReadEntry(entry) {
      try {
        expanded += entry.size;
        if (expanded > 512 * 1024 * 1024 || names.length >= 100_000) throw Error("Source notice inspection limits exceeded");
        names.push(entry.path);
        if (!/\/(?:LICEN[CS]E(?:\.[^/]+)?|COPYING(?:\.[^/]+)?|NOTICE(?:\.[^/]+)?|copyright)$/i.test(entry.path)
          || entry.type !== "File") { entry.resume(); return; }
        if (entry.path !== entry.header.path || entry.size > 8 * 1024 * 1024) throw Error("Invalid source notice");
        selectedBytes += entry.size;
        if (selectedBytes > 32 * 1024 * 1024) throw Error("Source notice total exceeded");
        const chunks: Buffer[] = []; let received = 0;
        entry.on("data", (chunk: Buffer) => { received += chunk.length; chunks.push(chunk); });
        entry.on("end", () => {
          if (received !== entry.size) { parser.abort(Error("Truncated source notice")); return; }
          notices.push({ name: entry.path, bytes: Buffer.concat(chunks) });
        });
        entry.resume();
      } catch (error) { parser.abort(error instanceof Error ? error : Error(String(error))); }
    } });
    parser.once("error", reject); parser.once("end", resolve); parser.end(bytes);
  });
  return { names, notices };
}
/** All delivery bytes derive from immutable upstream originals, not a
 * generated manifest. Archives stay opaque: no configure/pip/hook executes. */
export async function readDarwinSourceDelivery(downloads: string): Promise<DarwinSourceDelivery> {
  directory(downloads);
  const files = new Map<string, Buffer>(), folded = new Set<string>();
  const add = (name: string, bytes: Buffer) => {
    if (name.split("/").some(part => !part || part === "." || part === ".." || /[\\:\x00-\x1f]/.test(part))
      || folded.has(name.toLowerCase())) throw Error("Unsafe or duplicate source delivery name");
    folded.add(name.toLowerCase());
    files.set(name, Buffer.from(bytes));
  };
  const builder = pinned(path.join(downloads, "darwin-builder.tar.gz"), DARWIN_PYTHON_SOURCES.builder);
  const catalog = pinned(path.join(downloads, "darwin-source-downloads.json"), DARWIN_PYTHON_SOURCES.catalog);
  const sourceList = inspectDarwinSourceCatalog(catalog);
  add("builder/python-build-standalone.tar.gz", builder);
  for (const notice of (await sourceNotices(builder)).notices) add("notices/builder/" + notice.name, notice.bytes);
  add("builder/downloads.json", catalog);
  add("builder/provenance-recipe.json", json(DARWIN_PYTHON_SOURCES));
  for (const source of sourceList) {
    const basename = path.posix.basename(new URL(source.url).pathname);
    if (!/^[a-zA-Z0-9_.+-]+$/.test(basename)) throw Error("Unsafe pinned source archive filename");
    const bytes = pinned(path.join(downloads, `darwin-source-${source.key}.archive`), source);
    add(`sources/${source.key}/${basename}`, bytes);
    if (basename.endsWith(".tar.gz")) {
      const inspected = await sourceNotices(bytes);
      for (const notice of inspected.notices) add(`notices/sources/${source.key}/${notice.name}`, notice.bytes);
      // This exact OpenSSL release has LICENSE.txt, not a separate NOTICE.
      // Preserve what exists; never invent a required upstream document.
      if (source.key === "openssl-3.5" && !inspected.notices.some(notice => notice.name === "openssl-3.5.9/LICENSE.txt")) throw Error("OpenSSL source license is missing");
      if (source.key === "tcl" && ["itcl4.3.8", "thread3.0.6"].some(name => !inspected.names.some(entry => entry.includes("/" + name + "/")))) throw Error("Sources for actual bundled Tcl extensions are missing");
      add(`metadata/sources/${source.key}.json`, json({ archiveSha256: source.archiveSha256, archiveEntryCount: inspected.names.length,
        notices: inspected.notices.map(notice => ({ name: notice.name, sha256: digest(notice.bytes), bytes: notice.bytes.length })) }));
    }
  }
  const targets: string[] = [];
  for (const target of Object.keys(DARWIN_PYTHON_RECIPE.targets) as DarwinPythonTarget[]) {
    const prefix = `${target}-${DARWIN_PYTHON_RECIPE.releaseTag}`;
    const build = await readPinnedDarwinBuild(path.join(downloads, `${prefix}-full.tar.zst`), target);
    const provenance = await inspectDarwinPythonProvenance(path.join(downloads, `${prefix}.tar.gz`), build);
    for (const link of provenance.links) if (link.source && !sourceList.some(source => source.key === link.source)) throw Error("Source missing for actual linked component");
    add(`metadata/${target}/PYTHON.json`, build.metadataBytes);
    for (const notice of build.notices) add(`notices/${target}/build/${notice.name}`, notice.bytes);
    for (const notice of provenance.runtimeNotices) add(`notices/${target}/runtime/${notice.name}`, notice.bytes);
    add(`metadata/${target}/actual-links.json`, json({ ...provenance,
      runtimeNotices: provenance.runtimeNotices.map(notice => ({ name: notice.name, bytes: notice.bytes.length, sha256: digest(notice.bytes) })) }));
    targets.push(target);
  }
  add("SOURCE-INDEX.json", json({ schema: 1, release: DARWIN_PYTHON_RECIPE.releaseUrl, builder: DARWIN_PYTHON_SOURCES.builder,
    sourceCommit: DARWIN_PYTHON_RECIPE.sourceCommit, sources: sourceList, targets,
    sourceBytesVerified: true, noticesPreserved: true, pythonExecuted: false, macDeviceVerified: false, distributionReady: false }));
  add("NOTICE.txt", Buffer.from([
    "CPython 3.14.10 / Astral python-build-standalone 20261124 — Mac candidate source delivery",
    "Binary archives remain unmodified. This directory contains original dependency archives and original build scripts/patches.",
    "builder/python-build-standalone.tar.gz contains the pinned MPL-2.0 builder source, license texts and patches; no builder code was run.",
    "metadata/*/PYTHON.json is copied byte-for-byte from the exact hash-pinned full build.",
    "metadata/*/actual-links.json records actual Mach-O load commands and linked component/source mapping.",
    "The Python module named readline uses macOS system libedit (/usr/lib/libedit.3.dylib); LOCALMODLIBS alone is not linkage evidence.",
    "Tcl/Tk are bundled @rpath libraries even though upstream linker metadata labels their lookup as system.",
    "The complete upstream notice set is preserved, not asserted to be the actual dependency set for this target.",
    "The original pip wheel contains Python source and vendored data/notices; the unchanged runtime also retains these sources and notices.",
    "No pip, network dependency install, package hook, Python process or Mac executable has run.",
    "SOURCE-INDEX.json is a receipt, not a trust root; verification reopens every pinned original and derives every expected delivery byte.",
    "Static provenance/source delivery is not Mac execution, signing, notarization, a legal opinion or release acceptance.",
    "Do not distribute this candidate as a finished runtime; background lifecycle, integration and Mac device acceptance remain required.", "",
  ].join("\n")));
  const delivery = Object.freeze({ files: Object.freeze([...files].map(([name, bytes]) => Object.freeze({ name, bytes: bytes.length, sha256: digest(bytes) }))), targets: Object.freeze(targets) });
  deliveries.set(delivery, files); return delivery;
}
function trusted(delivery: DarwinSourceDelivery) {
  const files = deliveries.get(delivery);
  if (!files) throw Error("Source delivery must derive from in-process verified originals");
  return files;
}
export function verifyDarwinSourceDelivery(root: string, delivery: DarwinSourceDelivery): void {
  const expected = trusted(delivery); directory(root); let count = 0;
  const visit = (relative = "") => {
    for (const name of fs.readdirSync(path.join(root, relative))) {
      const entry = relative ? relative + "/" + name : name, file = path.join(root, ...entry.split("/"));
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) throw Error("Source delivery cannot contain links");
      if (stat.isDirectory()) {
        if (![...expected.keys()].some(name => name.startsWith(entry + "/"))) throw Error("Unexpected source directory");
        visit(entry); continue;
      }
      const bytes = expected.get(entry);
      if (!bytes || !stat.isFile() || stat.nlink !== 1 || stat.size !== bytes.length
        || digest(fs.readFileSync(file)) !== digest(bytes)) throw Error("Source delivery integrity mismatch: " + entry);
      count++;
    }
  };
  visit();
  if (count !== expected.size) throw Error("Source delivery files are missing");
}
export function stageDarwinSourceDelivery(parent: string, delivery: DarwinSourceDelivery,
  options: { name?: "darwin-source-candidate" | "source-delivery"; sharedRead?: boolean } = {}): string {
  const files = trusted(delivery); directory(parent);
  const name = options.name ?? "darwin-source-candidate";
  if (name !== "darwin-source-candidate" && name !== "source-delivery") throw Error("Invalid fixed source delivery directory name");
  const shared = options.sharedRead === true;
  const destination = path.join(parent, name);
  if (fs.existsSync(destination)) { verifyDarwinSourceDelivery(destination, delivery); return destination; }
  const staging = fs.mkdtempSync(path.join(parent, ".darwin-sources-staging-")); fs.chmodSync(staging, 0o700);
  const created = new Set([staging]);
  for (const [name, bytes] of files) {
    let current = staging;
    for (const part of name.split("/").slice(0, -1)) {
      current = path.join(current, part);
      if (!created.has(current)) { directory(path.dirname(current)); fs.mkdirSync(current, { mode: shared ? 0o755 : 0o700 }); if (shared) fs.chmodSync(current, 0o755); created.add(current); }
      directory(current);
    }
    fs.writeFileSync(path.join(staging, ...name.split("/")), bytes, { flag: "wx", mode: shared ? 0o444 : 0o400 });
    if (shared) fs.chmodSync(path.join(staging, ...name.split("/")), 0o444);
  }
  if (shared) fs.chmodSync(staging, 0o755);
  verifyDarwinSourceDelivery(staging, delivery);
  if (fs.existsSync(destination)) throw Error("Source delivery destination appeared; staging retained, not overwritten");
  fs.renameSync(staging, destination); verifyDarwinSourceDelivery(destination, delivery); return destination;
}
