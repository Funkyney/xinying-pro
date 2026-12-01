import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { Header } from "tar";
import { minimatch } from "minimatch";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bundledCodexBinary } from "../src/main/ai/security";
const require = createRequire(import.meta.url);
const { sources, inspectArchive, writeBundle, verifyBundle, verifyResources } = require("../scripts/ai-engine/bundle.cjs");
type Entry = { name: string; bytes?: Buffer; type?: "File" | "SymbolicLink" | "Directory"; mode?: number; linkpath?: string };
function tar(entries: Entry[]) {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const bytes = entry.bytes ?? Buffer.alloc(0), header = new Header({ path: entry.name, size: bytes.length, type: entry.type ?? "File", mode: entry.mode ?? 0o644, linkpath: entry.linkpath });
    const encoded = Buffer.alloc(512); header.encode(encoded); blocks.push(encoded, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}
function fixture(target = "darwin-arm64", edit: (entries: Entry[]) => void = () => {}) {
  const triple = target === "darwin-x64" ? "x86_64-apple-darwin" : "aarch64-apple-darwin";
  const binary = Buffer.alloc(64); binary.writeUInt32LE(0xfeedfacf, 0); binary.writeUInt32LE(target === "darwin-x64" ? 0x01000007 : 0x0100000c, 4);
  const entries: Entry[] = [
    { name: "package/package.json", bytes: Buffer.from(JSON.stringify({ name: "@openai/codex", version: `0.172.0-${target}` })) },
    { name: "package/README.md", bytes: Buffer.from("fixture license retained") },
    ...["bin/codex", "bin/codex-code-mode-host", "codex-path/rg"].map(file => ({ name: `package/vendor/${triple}/${file}`, bytes: binary, mode: 0o755 })),
  ];
  edit(entries); const bytes = tar(entries);
  return { bytes, source: { target, triple, version: "0.172.0", integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}` } };
}
describe("dual-architecture private Codex resource delivery", () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-engine-bundle-")); });
  afterEach(() => {
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-engine-bundle-/);
    fs.rmSync(root, { recursive: true, force: true });
  });
  it("pins both architecture downloads to the existing exact npm lock, not the host CPU or latest", () => {
    const pinned = sources(path.resolve(".")); expect(pinned.map((item: any) => item.target)).toEqual(["darwin-x64", "darwin-arm64"]);
    expect(pinned.every((item: any) => item.url.startsWith("https://registry.npmjs.org/@openai/codex/-/") && item.version === "0.172.0")).toBe(true);
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8")), lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
    delete lock.packages["node_modules/@openai/codex-darwin-arm64"];
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify(pkg)); fs.writeFileSync(path.join(root, "package-lock.json"), JSON.stringify(lock));
    expect(() => sources(root)).toThrow("pinned");
  });
  it.each(["darwin-x64", "darwin-arm64"])("preserves all %s files/resources and verifies actual content without executing them", async target => {
    const { bytes, source } = fixture(target), plan = await inspectArchive(bytes, source), output = path.join(root, target);
    expect(writeBundle(output, plan)).toMatchObject({ target, files: 5 });
    expect(verifyBundle(output, plan)).toMatchObject({ target, files: 5 });
    expect(fs.readFileSync(path.join(output, "README.md"), "utf8")).toContain("license retained");
    expect(() => writeBundle(output, plan)).toThrow();
    expect(() => verifyBundle(output, { ...plan })).toThrow("verified original");
  });
  it("rejects tampered archives before extraction", async () => {
    const { bytes, source } = fixture(); bytes[0] ^= 1;
    await expect(inspectArchive(bytes, source)).rejects.toThrow("integrity"); expect(fs.readdirSync(root)).toEqual([]);
  });
  it.each([
    ["parent traversal", (items: Entry[]) => { items.push({ name: "package/../outside" }); }],
    ["absolute path", (items: Entry[]) => { items.push({ name: "/outside" }); }],
    ["backslash", (items: Entry[]) => { items.push({ name: "package\\outside" }); }],
    ["case collision", (items: Entry[]) => { items.push({ name: "package/README.MD" }); }],
    ["symlink", (items: Entry[]) => { items.push({ name: "package/link", type: "SymbolicLink", linkpath: "README.md" }); }],
    ["file parent", (items: Entry[]) => { items.push({ name: "package/README.md/child" }); }],
    ["unexpected content", (items: Entry[]) => { items.push({ name: "package/private-key.txt" }); }],
    ["wrong package", (items: Entry[]) => { items[0].bytes = Buffer.from('{"name":"wrong"}'); }],
    ["wrong architecture", (items: Entry[]) => { const binary = Buffer.alloc(64); items[2].bytes = binary; }],
    ["missing executable", (items: Entry[]) => { items.splice(2, 1); }],
    ["nonexecutable binary", (items: Entry[]) => { items[2].mode = 0o644; }],
    ["setuid", (items: Entry[]) => { items[2].mode = 0o4755; }],
  ] as const)("rejects %s even if an archive has a matching test digest", async (_label, edit) => {
    const { bytes, source } = fixture("darwin-arm64", edit); await expect(inspectArchive(bytes, source)).rejects.toThrow();
    expect(fs.readdirSync(root)).toEqual([]);
  });
  it.each(["missing", "changed", "extra", "hardlink", "extra-directory"])("rejects a %s staged resource instead of trusting its own manifest", async variant => {
    const { bytes, source } = fixture(), plan = await inspectArchive(bytes, source), output = path.join(root, "engine"); writeBundle(output, plan);
    const readme = path.join(output, "README.md");
    if (variant === "missing") fs.unlinkSync(readme);
    if (variant === "changed") fs.writeFileSync(readme, "changed");
    if (variant === "extra") fs.writeFileSync(path.join(output, "extra"), "extra");
    if (variant === "hardlink") fs.linkSync(readme, path.join(root, "alias"));
    if (variant === "extra-directory") fs.mkdirSync(path.join(output, "empty"));
    expect(() => verifyBundle(output, plan)).toThrow();
  });
  it("rejects incomplete universal resources before reading downloads", async () => {
    fs.mkdirSync(path.join(root, "darwin-x64")); await expect(verifyResources(path.resolve("."), root)).rejects.toThrow("exactly both");
  });
  it.each(["x64", "arm64"])("resolves installed Mac %s only to Pro resources, never another installation or PATH", arch => {
    const resources = path.join(root, "Resources"), triple = arch === "x64" ? "x86_64-apple-darwin" : "aarch64-apple-darwin";
    expect(bundledCodexBinary("darwin", arch as NodeJS.Architecture, { packaged: true, resourcesPath: resources })).toBe(path.join(resources, "ai-engine", `darwin-${arch}`, "vendor", triple, "bin/codex"));
    expect(() => bundledCodexBinary("darwin", arch as NodeJS.Architecture, { packaged: true, resourcesPath: "relative" })).toThrow("安装资源");
  });
  it("does not broaden the universal merger exception outside explicit per-architecture resources", () => {
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8")), rule = pkg.build.mac.x64ArchFiles;
    for (const arch of ["x64", "arm64"]) expect(minimatch(`Contents/Resources/ai-engine/darwin-${arch}/vendor/triple/bin/codex`, rule)).toBe(true);
    expect(minimatch("Contents/Resources/app.asar.unpacked/node_modules/better-sqlite3/prebuilds/darwin-x64/a.node", rule)).toBe(true);
    expect(minimatch("Contents/Resources/random/bin/unsigned", rule)).toBe(false);
    // npm installs only the host optional binary. Cross-platform routing above
    // uses explicit synthetic Resources, not an uninstalled Windows dependency.
    const binary = bundledCodexBinary(process.platform, process.arch, { packaged: false });
    expect(binary).toContain(`codex-${process.platform}-${process.arch}`);
    expect(binary.endsWith(path.join("bin", process.platform === "win32" ? "codex.exe" : "codex"))).toBe(true);
  });
});
