import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:child_process", () => ({ execFile: vi.fn((_file, _args, _options, callback) => callback(null, "", "")) }));
import { curlMediaArchiveTransport, mediaDownloadMaximumAttempts, prepareMediaDownloads } from "../scripts/media/prepare-downloads.mjs";

const repository = path.resolve(import.meta.dirname, "..");
const recipeBytes = fs.readFileSync(path.join(repository, "src/shared/media-toolchain.json"));
const buildBytes = fs.readFileSync(path.join(repository, "scripts/media/build.mjs"));
const recipe = JSON.parse(recipeBytes.toString("utf8"));
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const names = [`ffmpeg-${recipe.version}.tar.xz`, `zlib-${recipe.zlib.version}.tar.xz`];
const bodies = new Map(names.map((name, index) => [name, Buffer.from(`isolated-public-archive-${index}`)]));

describe("strict build-only pinned media original download preparation", () => {
  let root: string;
  const downloads = () => path.join(root, ".media-build/downloads");
  const finalFile = (name = names[0]) => path.join(downloads(), name);
  const partials = () => fs.readdirSync(downloads(), { withFileTypes: true }).filter(entry => entry.isDirectory() && entry.name.startsWith("transport-"))
    .flatMap(entry => fs.readdirSync(path.join(downloads(), entry.name)).map(name => path.join(downloads(), entry.name, name)));
  const seed = (name: string, bytes = bodies.get(name)!) => { fs.mkdirSync(downloads(), { recursive: true }); fs.writeFileSync(finalFile(name), bytes, { flag: "wx" }); };
  const goodTransport = () => vi.fn(async ({ name, outputPath }: { name: string; outputPath: string }) => { fs.writeFileSync(outputPath, bodies.get(name)!); });
  beforeEach(() => {
    vi.clearAllMocks(); vi.stubGlobal("fetch", vi.fn(() => { throw Error("No HTTP/model/upload calls in transport unit tests"); }));
    root = fs.realpathSync(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-media-download-")));
    fs.mkdirSync(path.join(root, "src/shared"), { recursive: true });
    // Tiny synthetic public archives exercise the real size/hash checks using
    // an isolated recipe copy, never the repository's pinned official recipe.
    fs.writeFileSync(path.join(root, "src/shared/media-toolchain.json"), JSON.stringify({ ...recipe, sourceSha256: sha(bodies.get(names[0])!),
      zlib: { ...recipe.zlib, sourceSha256: sha(bodies.get(names[1])!) } }));
  });
  afterEach(() => {
    expect(fetch).not.toHaveBeenCalled();
    expect(fs.readFileSync(path.join(repository, "src/shared/media-toolchain.json")).equals(recipeBytes)).toBe(true);
    expect(fs.readFileSync(path.join(repository, "scripts/media/build.mjs")).equals(buildBytes)).toBe(true);
    vi.unstubAllGlobals();
    if (path.dirname(root) !== fs.realpathSync(os.tmpdir()) || !path.basename(root).startsWith("xinying-media-download-")) throw Error("Unexpected transport fixture cleanup target");
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("downloads only both declared originals, verifies bytes/digests and publishes exclusive final files", async () => {
    const transport = goodTransport(), report = await prepareMediaDownloads({ root, transport });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport.mock.calls.map(([input]: any[]) => input.url)).toEqual([recipe.sourceUrl, recipe.zlib.sourceUrl]);
    expect(transport.mock.calls.map(([input]: any[]) => input.maxBytes)).toEqual([40 * 1024 * 1024, 4 * 1024 * 1024]);
    expect(report).toMatchObject({ ok: true, maximumFreshAttemptsPerArchive: 3, originalsOnly: true, fixedSizeLimitsAndDigestsVerified: true,
      recipeModified: false, mediaBuilderModified: false, archivesExtractedOrExecuted: false, runtimeOrInstallationModified: false, cloudGenerationOrUploadPerformed: false });
    expect(report.sources.map((source: any) => [source.status, source.attempts])).toEqual([["downloaded-and-verified", 1], ["downloaded-and-verified", 1]]);
    for (const name of names) { expect(fs.readFileSync(finalFile(name)).equals(bodies.get(name)!)).toBe(true); expect(fs.lstatSync(finalFile(name)).nlink).toBe(1); }
    expect(partials()).toEqual([]); expect(execFile).not.toHaveBeenCalled();
  });

  it("accepts an already valid cache without any transport request", async () => {
    names.forEach(name => seed(name)); const transport = goodTransport();
    const report = await prepareMediaDownloads({ root, transport });
    expect(transport).not.toHaveBeenCalled();
    expect(report.sources.map((source: any) => [source.status, source.attempts])).toEqual([["verified-cache", 0], ["verified-cache", 0]]);
  });

  it("fails on an old bad zlib cache before fetching a missing FFmpeg and preserves that evidence", async () => {
    seed(names[1], Buffer.from("incorrect cached zlib")); const transport = goodTransport();
    await expect(prepareMediaDownloads({ root, transport })).rejects.toThrow(/Cached pinned archive checksum mismatch/);
    expect(transport).not.toHaveBeenCalled(); expect(fs.existsSync(finalFile(names[0]))).toBe(false);
    expect(fs.readFileSync(finalFile(names[1]), "utf8")).toBe("incorrect cached zlib");
  });

  it.each(["empty", "oversized", "hardlink"])("never retries or replaces an old unsafe cache: %s", kind => {
    seed(names[0]);
    if (kind === "empty") fs.truncateSync(finalFile(), 0);
    if (kind === "oversized") fs.truncateSync(finalFile(), 40 * 1024 * 1024 + 1);
    if (kind === "hardlink") fs.linkSync(finalFile(), path.join(downloads(), "old-cache-hardlink"));
    const transport = goodTransport();
    return expect(prepareMediaDownloads({ root, transport })).rejects.toThrow().then(() => {
      expect(transport).not.toHaveBeenCalled(); expect(fs.existsSync(finalFile())).toBe(true);
    });
  });

  it("uses at most three fresh requests and leaves every failed partial untouched", async () => {
    const paths: string[] = [], transport = vi.fn(async ({ outputPath, attempt }: any) => {
      paths.push(outputPath); fs.writeFileSync(outputPath, `interrupted-${attempt}`); throw Error("Synthetic connection reset");
    });
    await expect(prepareMediaDownloads({ root, transport })).rejects.toThrow(/failed after 3 fresh attempts/);
    expect(mediaDownloadMaximumAttempts).toBe(3); expect(transport).toHaveBeenCalledTimes(3); expect(new Set(paths).size).toBe(3);
    expect(partials().sort()).toEqual([...paths].sort());
    paths.forEach((file, index) => expect(fs.readFileSync(file, "utf8")).toBe(`interrupted-${index + 1}`));
    expect(fs.existsSync(finalFile())).toBe(false);
  });

  it("recovers a transient transport failure on the third fresh attempt without resuming older partials", async () => {
    const failed: string[] = [], transport = vi.fn(async ({ name, outputPath, attempt }: any) => {
      if (name === names[0] && attempt < 3) { failed.push(outputPath); fs.writeFileSync(outputPath, `old-${attempt}`); throw Error("Synthetic network retry"); }
      fs.writeFileSync(outputPath, bodies.get(name)!);
    });
    const report = await prepareMediaDownloads({ root, transport });
    expect(transport).toHaveBeenCalledTimes(4); expect(report.sources[0].attempts).toBe(3);
    expect(partials().sort()).toEqual([...failed].sort());
    expect(failed.map(file => fs.readFileSync(file, "utf8"))).toEqual(["old-1", "old-2"]);
  });

  it("never publishes wrong-hash responses or weakens the pinned digest during retries", async () => {
    const transport = vi.fn(async ({ outputPath }: any) => { fs.writeFileSync(outputPath, Buffer.alloc(bodies.get(names[0])!.length, 120)); });
    await expect(prepareMediaDownloads({ root, transport })).rejects.toThrow(/checksum mismatch/);
    expect(transport).toHaveBeenCalledTimes(3); expect(partials()).toHaveLength(3); expect(fs.existsSync(finalFile())).toBe(false);
  });

  it("can retry a new wrong-hash response but accepts only the same exact pinned original", async () => {
    const transport = vi.fn(async ({ name, outputPath, attempt }: any) => { fs.writeFileSync(outputPath, name === names[0] && attempt < 3 ? Buffer.from("corrupt") : bodies.get(name)!); });
    const report = await prepareMediaDownloads({ root, transport });
    expect(report.sources[0].attempts).toBe(3); expect(report.sources[0].sha256).toBe(sha(bodies.get(names[0])!));
    expect(partials()).toHaveLength(2); expect(fs.readFileSync(finalFile()).equals(bodies.get(names[0])!)).toBe(true);
  });

  it.each(["empty", "oversized"])("rejects new %s files before publication and preserves all diagnostic partials", async kind => {
    const transport = vi.fn(async ({ outputPath, maxBytes }: any) => { if (kind === "oversized") fs.truncateSync(outputPath, maxBytes + 1); });
    await expect(prepareMediaDownloads({ root, transport })).rejects.toThrow(/size is outside its fixed limit/);
    expect(transport).toHaveBeenCalledTimes(3); expect(partials()).toHaveLength(3); expect(fs.existsSync(finalFile())).toBe(false);
  });

  it("leaves previous build partials in place even when new downloads succeed", async () => {
    fs.mkdirSync(downloads(), { recursive: true });
    const old = path.join(downloads(), `${names[0]}.previous.partial`); fs.writeFileSync(old, "previous interrupted download", { flag: "wx" });
    await prepareMediaDownloads({ root, transport: goodTransport() });
    expect(fs.readFileSync(old, "utf8")).toBe("previous interrupted download");
  });

  it("does not replace a destination that appears after verification and preserves the new verified partial", async () => {
    const transport = vi.fn(async ({ name, outputPath }: any) => {
      fs.writeFileSync(outputPath, bodies.get(name)!); fs.writeFileSync(finalFile(name), "competing cache", { flag: "wx" });
    });
    await expect(prepareMediaDownloads({ root, transport })).rejects.toThrow(/could not be published exclusively/);
    expect(transport).toHaveBeenCalledTimes(1); expect(fs.readFileSync(finalFile(), "utf8")).toBe("competing cache");
    expect(partials()).toHaveLength(1); expect(fs.readFileSync(partials()[0]).equals(bodies.get(names[0])!)).toBe(true);
  });

  it.each(["http", "foreign-host", "credential", "query", "bad-hash", "bad-version"])("rejects an altered recipe locator before any request: %s", mutation => {
    const file = path.join(root, "src/shared/media-toolchain.json"), changed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (mutation === "http") changed.sourceUrl = changed.sourceUrl.replace("https:", "http:");
    if (mutation === "foreign-host") changed.sourceUrl = changed.sourceUrl.replace("ffmpeg.org", "foreign.invalid");
    if (mutation === "credential") changed.sourceUrl = changed.sourceUrl.replace("https://", "https://secret:password@");
    if (mutation === "query") changed.sourceUrl += "?token=forbidden";
    if (mutation === "bad-hash") changed.sourceSha256 = "not-a-sha256";
    if (mutation === "bad-version") changed.version = "../untrusted";
    fs.writeFileSync(file, JSON.stringify(changed)); const transport = goodTransport();
    return expect(prepareMediaDownloads({ root, transport })).rejects.toThrow().then(() => { expect(transport).not.toHaveBeenCalled(); expect(fs.existsSync(downloads())).toBe(false); });
  });

  it("executes only system curl with HTTPS-only redirects, no inherited credentials and no nested retry", async () => {
    await curlMediaArchiveTransport({ root, url: recipe.sourceUrl, outputPath: path.join(root, "synthetic.partial"), maxBytes: 40 * 1024 * 1024 });
    expect(execFile).toHaveBeenCalledOnce();
    const [file, args, options] = vi.mocked(execFile).mock.calls[0] as any;
    expect(file).toBe("/usr/bin/curl"); expect(args[0]).toBe("--disable");
    for (const [flag, value] of [["--proto", "=https"], ["--proto-redir", "=https"], ["--retry", "0"], ["--max-redirs", "5"],
      ["--max-filesize", String(40 * 1024 * 1024)], ["--max-time", "180"]]) expect(args[args.indexOf(flag) + 1]).toBe(value);
    expect(args).toContain("--location"); expect(args).toContain("--fail"); expect(args).not.toContain("--insecure");
    expect(options.env).toEqual({ PATH: "/usr/bin:/bin" }); expect(options.cwd).toBe(root); expect(options.timeout).toBe(210_000);
    assert.equal(options.shell, undefined);
  });

  it("keeps the executable interface Linux-only, without arbitrary URL/path/retry or extraction arguments", () => {
    const source = fs.readFileSync(path.join(repository, "scripts/media/prepare-downloads.mjs"), "utf8");
    expect(source).toContain('assert.equal(process.platform, "linux"');
    expect(source).toContain('assert.equal(process.argv.length, 2');
    expect(source).not.toMatch(/process\.argv\[(?:2|3)\]|\.extract\(|spawn\(|execFile\)\("(?:tar|sh|bash)"/);
    expect(source).not.toContain("OfficialMcpService"); expect(source).not.toContain("accessToken");
  });
});
