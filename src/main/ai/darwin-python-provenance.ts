import fs from "node:fs";
import { createHash } from "node:crypto";
import { Parser } from "tar";
import sources from "../../shared/python-runtime-darwin-sources.json";
import { DARWIN_PYTHON_RECIPE as recipe, darwinPythonSource, inspectDarwinPythonTar, type DarwinPythonTarget } from "./darwin-python-archive";

export const DARWIN_PYTHON_SOURCES = sources;
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export interface DarwinMachO { cpu: number; dependencies: string[]; rpaths: string[] }
/** Static inspection only; neither otool nor any binary from the archive runs. */
export function inspectDarwinMachO(bytes: Buffer): DarwinMachO | null {
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0xfeedfacf) return null;
  if (bytes.length < 32) throw Error("Truncated Mach-O header");
  const count = bytes.readUInt32LE(16), length = bytes.readUInt32LE(20);
  if (count > 4096 || length > bytes.length - 32 || count * 8 > length) throw Error("Invalid Mach-O load command table");
  const dependencies: string[] = [], rpaths: string[] = [];
  let offset = 32;
  for (let index = 0; index < count; index++) {
    if (offset + 8 > 32 + length) throw Error("Truncated Mach-O command");
    const command = bytes.readUInt32LE(offset), size = bytes.readUInt32LE(offset + 4);
    if (size < 8 || size % 8 || offset + size > 32 + length) throw Error("Invalid Mach-O command size");
    const dylib = [0xc, 0x80000018, 0x8000001f, 0x20, 0x80000023].includes(command);
    if (dylib || command === 0x8000001c) {
      const minimum = dylib ? 24 : 12;
      if (size < minimum) throw Error("Truncated Mach-O dependency");
      const start = bytes.readUInt32LE(offset + 8);
      if (start < minimum || start >= size) throw Error("Invalid Mach-O dependency offset");
      const end = bytes.indexOf(0, offset + start);
      if (end < offset + start || end >= offset + size) throw Error("Unterminated Mach-O dependency");
      const text = bytes.subarray(offset + start, end);
      if (!text.length || [...text].some(byte => byte < 32 || byte > 126)) throw Error("Invalid Mach-O dependency name");
      (dylib ? dependencies : rpaths).push(text.toString("ascii"));
    }
    offset += size;
  }
  if (offset !== 32 + length) throw Error("Mach-O load command size mismatch");
  return { cpu: bytes.readUInt32LE(4), dependencies, rpaths };
}

export interface DarwinSource {
  key: string; url: string; archiveBytes: number; archiveSha256: string;
  version: string; licenses: string[]; licenseFile: string | null;
}
/** The URL and dependency hashes are taken only from the immutable builder's
 * exact catalog bytes, never from a generated report or caller-authored list. */
export function inspectDarwinSourceCatalog(bytes: Buffer): DarwinSource[] {
  if (bytes.length !== sources.catalog.archiveBytes || hash(bytes) !== sources.catalog.archiveSha256) throw Error("Mac Python source catalog digest mismatch");
  const catalog = JSON.parse(bytes.toString("utf8"));
  return sources.sourceKeys.map(key => {
    const item = catalog[key];
    if (!item || typeof item.url !== "string" || new URL(item.url).protocol !== "https:"
      || !Number.isSafeInteger(item.size) || item.size < 1 || item.size > 128 * 1024 * 1024
      || !/^[a-f0-9]{64}$/.test(item.sha256) || typeof item.version !== "string") throw Error("Invalid pinned source catalog entry: " + key);
    return { key, url: item.url, archiveBytes: item.size, archiveSha256: item.sha256, version: item.version,
      licenses: item.licenses ?? [], licenseFile: item.license_file ?? null };
  });
}

const ordinaryBytes = (file: string, expected: { archiveBytes: number; archiveSha256: string }) => {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size !== expected.archiveBytes) throw Error("Mac Python provenance file identity mismatch");
  const bytes = fs.readFileSync(file);
  if (bytes.length !== expected.archiveBytes || hash(bytes) !== expected.archiveSha256) throw Error("Mac Python provenance digest mismatch");
  return bytes;
};
export interface DarwinPythonBuild {
  target: DarwinPythonTarget; metadataBytes: Buffer; metadata: Record<string, any>;
  notices: Array<{ name: string; bytes: Buffer }>;
}
export async function readPinnedDarwinBuild(file: string, target: DarwinPythonTarget): Promise<DarwinPythonBuild> {
  const source = darwinPythonSource(target).fullBuild, archive = ordinaryBytes(file, source);
  const selected = new Map<string, Buffer>(); let expanded = 0, entries = 0;
  await new Promise<void>((resolve, reject) => {
    const parser = new Parser({ strict: true, maxMetaEntrySize: 4096, maxDecompressionRatio: 1000, onReadEntry(entry) {
      try {
        expanded += entry.size; entries++;
        if (!Number.isSafeInteger(expanded) || expanded > 1024 * 1024 * 1024 || entries > 100_000) throw Error("Full build inspection limit exceeded");
        if (!(entry.path === "python/PYTHON.json" || /^python\/licenses\/LICENSE\.[a-zA-Z0-9-]+\.txt$/.test(entry.path))) { entry.resume(); return; }
        if (entry.type !== "File" || entry.header.path !== entry.path || selected.has(entry.path) || entry.size > 4 * 1024 * 1024) throw Error("Invalid full build metadata entry");
        selected.set(entry.path, Buffer.alloc(0));
        const chunks: Buffer[] = []; let size = 0;
        entry.on("data", (chunk: Buffer) => { size += chunk.length; if (size > entry.size) parser.abort(Error("Build metadata size exceeded")); else chunks.push(chunk); });
        entry.on("end", () => {
          if (size !== entry.size) { parser.abort(Error("Truncated build metadata")); return; }
          selected.set(entry.path, Buffer.concat(chunks));
        });
        entry.resume();
      } catch (error) { parser.abort(error instanceof Error ? error : Error(String(error))); }
    } });
    parser.once("error", reject); parser.once("end", resolve); parser.end(archive);
  });
  const metadataBytes = selected.get("python/PYTHON.json");
  if (!metadataBytes || hash(metadataBytes) !== source.metadataSha256) throw Error("Pinned PYTHON.json digest mismatch");
  const metadata = JSON.parse(metadataBytes.toString("utf8"));
  if (metadata.version !== "8" || metadata.python_version !== recipe.version
    || metadata.target_triple !== (target === "darwin-arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin")) throw Error("Unexpected Python build metadata identity");
  const noticeNames = new Set([metadata.license_path]);
  for (const variants of Object.values(metadata.build_info.extensions) as any[][]) {
    for (const variant of variants) for (const name of variant.license_paths ?? []) noticeNames.add(name);
  }
  for (const name of noticeNames) if (!selected.has("python/" + name)) throw Error("Build metadata references a missing license: " + name);
  return { target, metadataBytes, metadata, notices: [...selected].filter(([name]) => name !== "python/PYTHON.json")
    .map(([name, bytes]) => ({ name: name.slice("python/".length), bytes })) };
}

/** Evidence of actual links, not an assertion that all generic upstream
 * license files represent code included in this selected architecture. */
export async function inspectDarwinPythonProvenance(installArchive: string, build: DarwinPythonBuild) {
  const source = darwinPythonSource(build.target);
  const originalMetadata = JSON.parse(build.metadataBytes.toString("utf8"));
  if (hash(build.metadataBytes) !== source.fullBuild.metadataSha256
    || JSON.stringify(build.metadata) !== JSON.stringify(originalMetadata)) {
    throw Error("Build metadata changed after verification");
  }
  const inspected = await inspectDarwinPythonTar(ordinaryBytes(installArchive, source));
  const linked = new Map<string, { name: string; source: string | null; linkage: string; metadataSystem: boolean; modules: string[] }>();
  for (const [module, variants] of Object.entries(build.metadata.build_info.extensions) as [string, any[]][]) {
    for (const variant of variants) for (const link of variant.links) {
      const staticSource = sources.staticLibrarySources[link.name as keyof typeof sources.staticLibrarySources];
      const system = link.system === true || link.framework === true;
      if (link.path_static) {
        if (system || !staticSource || link.path_static !== `build/lib/lib${link.name}.a`) throw Error("Unmapped static library: " + link.name);
      } else if (!(link.framework === true ? sources.frameworks.includes(link.name) : sources.systemLibraries.includes(link.name)) || !system) throw Error("Unmapped system library: " + link.name);
      // Upstream calls Tcl/Tk "system" because its linker searches by name;
      // actual LC_LOAD_DYLIB entries below resolve to bundled @rpath files.
      const dynamicSource = sources.bundledDynamicSources[link.name as keyof typeof sources.bundledDynamicSources];
      const linkage = dynamicSource ? "bundled-dynamic" : system ? "system" : "static";
      const key = linkage + ":" + link.name;
      const item: { name: string; source: string | null; linkage: string; metadataSystem: boolean; modules: string[] } = linked.get(key)
        ?? { name: link.name, source: dynamicSource ?? (system ? null : staticSource), linkage, metadataSystem: system, modules: [] };
      item.modules.push(module); linked.set(key, item);
    }
  }
  const binaries = inspected.files.filter(file => !file.materializedFrom).flatMap(file => {
    const binary = inspectDarwinMachO(file.bytes); if (!binary) return [];
    if (binary.cpu !== (build.target === "darwin-arm64" ? 0x0100000c : 0x01000007)) throw Error("Mixed Mach-O CPU in pinned Python archive");
    for (const dependency of binary.dependencies) {
      if (dependency.startsWith("/usr/lib/") || dependency.startsWith("/System/Library/Frameworks/")) {
        if (dependency.split("/").includes("..") || /readline/i.test(dependency)) throw Error("Unexpected system dependency: " + dependency);
        continue;
      }
      if (!dependency.startsWith("@rpath/") || !sources.bundledDynamicNames.includes(dependency.slice(7))
        || !inspected.files.some(entry => entry.name === "python/lib/" + dependency.slice(7))) throw Error("Unexpected bundled dependency: " + dependency);
    }
    if (binary.rpaths.some(value => value !== "@executable_path/../lib" && value !== "@loader_path/../..")) throw Error("Unexpected Python runtime search path");
    return [{ name: file.name, sha256: file.sha256, ...binary }];
  });
  const executable = binaries.find(binary => binary.name === source.executable);
  if (!executable || !executable.dependencies.includes("/usr/lib/libedit.3.dylib")) throw Error("Expected actual system libedit dependency is missing");
  const readline = build.metadata.build_info.extensions.readline;
  if (JSON.stringify(readline[0].links) !== JSON.stringify([{ name: "edit", system: true }])
    || JSON.stringify(readline[0].licenses) !== JSON.stringify(["BSD-3-Clause"])) throw Error("Readline module provenance changed");
  const runtimeNotices = inspected.files.filter(file => /\/(?:LICENSE(?:\.[^/]+)?|COPYING|AUTHORS\.txt)$/.test(file.name))
    .map(file => ({ name: file.name, bytes: file.bytes }));
  return { target: build.target, installArchiveSha256: source.archiveSha256, fullArchiveSha256: source.fullBuild.archiveSha256,
    metadataSha256: source.fullBuild.metadataSha256, links: [...linked.values()], binaries, runtimeNotices,
    systemReadlineImplementation: "libedit", pythonExecuted: false as const, macDeviceVerified: false as const };
}
