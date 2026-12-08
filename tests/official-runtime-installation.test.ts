import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// Exercise the complete byte/integrity/lock logic with explicitly synthetic
// bytes. Actual published Windows bytes are verified by the compiled probe.
vi.mock("../src/shared/official-runtime.json", async () => {
  const crypto = await import("node:crypto");
  const version = "2026.1125.151229", bytes = Buffer.from("synthetic-official-runtime\n");
  const platforms = Object.fromEntries(["windows-amd64", "windows-arm64", "darwin-amd64", "darwin-arm64", "linux-amd64", "linux-arm64"].map(key => [key, {
    url: `https://blueai-avp-agent-skills.tos-cn-beijing.volces.com/plugin-center/ideaswork-cli/native/release/${version}/ideaswork-${key}${key.startsWith("windows") ? ".exe" : ""}`,
    size: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
  }]));
  return { default: { schema: 1, package: "@ideaswork/cli", version, channel: "release", sourceManifestSha256: "a".repeat(64), platforms } };
});
import { downloadOfficialRuntime, officialRuntimeArtifact, OfficialRuntimeInstallation, openOfficialRuntimeDownload, verifyOfficialRuntimeBinary } from "../src/main/official-mcp/runtime-installation";

const bytes = Buffer.from("synthetic-official-runtime\n"), roots: string[] = [];
function fixture() {
  // Installation cases exercise synthetic byte/lock behavior, independently
  // of the developer's real disk capacity. The reserve-specific case below
  // overrides this to prove low disk still blocks all network/execution.
  vi.spyOn(fs, "statfsSync").mockReturnValue({ bavail: 10n * 1024n * 1024n, bsize: 4096n } as fs.BigIntStatsFs);
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-official-install-test-")); roots.push(root);
  const installation = new OfficialRuntimeInstallation(root);
  return { root, installation, destination: path.join(root, "download.exe") };
}
function network(body = bytes, status = 200, location?: string) {
  const request = new EventEmitter();
  const get = vi.spyOn(https, "get").mockImplementation(((_url: URL, _options: unknown, callback: (response: Readable) => void) => {
    const response = Object.assign(Readable.from([body]), { statusCode: status, headers: { location } });
    queueMicrotask(() => callback(response)); return request;
  }) as typeof https.get);
  return get;
}
afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllEnvs();
  for (const root of roots.splice(0)) {
    if (!path.basename(root).startsWith("xinying-official-install-test-")) throw Error("Not an owned fixture");
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("pinned official Runtime artifacts", () => {
  it.each(["win32", "darwin", "linux"] as const)("has distinct official x64 and arm64 artifacts for %s", system => {
    const x64 = officialRuntimeArtifact(system, "x64"), arm = officialRuntimeArtifact(system, "arm64");
    expect(x64.url).not.toBe(arm.url); expect(x64.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(x64.url).toMatch(/^https:\/\/blueai-avp-agent-skills\.tos-cn-beijing\.volces\.com\//);
  });
  it.each([["win32", "ia32"], ["darwin", "universal"], ["freebsd", "x64"]])("does not substitute an unsupported %s/%s", (system, arch) => {
    expect(() => officialRuntimeArtifact(system as NodeJS.Platform, arch)).toThrowError(expect.objectContaining({ code: "OFFICIAL_RUNTIME_UNSUPPORTED" }));
  });
  it("rejects relative managed data paths", () => { expect(() => new OfficialRuntimeInstallation("relative-profile")).toThrow(); });
});

describe("bounded exclusive upstream download", () => {
  it("reports real transferred bytes with a fixed total, followed by validation", async () => {
    const h = fixture(), progress = vi.fn(); network();
    await h.installation.install(async () => undefined, progress);
    expect(progress.mock.calls[0][0]).toEqual({ phase: "downloading", downloadedBytes: 0, totalBytes: bytes.length });
    expect(progress.mock.calls.at(-1)?.[0]).toEqual({ phase: "verifying", downloadedBytes: bytes.length, totalBytes: bytes.length });
  });
  it("writes exact declared bytes and verifies SHA-256 before success", async () => {
    const h = fixture(), open = vi.fn(async () => Readable.from([bytes.subarray(0, 5), bytes.subarray(5)]));
    await downloadOfficialRuntime(h.installation.artifact, h.destination, open);
    expect(fs.readFileSync(h.destination)).toEqual(bytes); expect(open).toHaveBeenCalledOnce();
    verifyOfficialRuntimeBinary(h.destination, h.installation.artifact);
  });
  it.each([Buffer.from("short"), Buffer.alloc(bytes.length, 9), Buffer.concat([bytes, bytes])])("rejects incomplete, altered and oversized data and removes only its incomplete file", async body => {
    const h = fixture(); await expect(downloadOfficialRuntime(h.installation.artifact, h.destination, async () => Readable.from([body])))
      .rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_DOWNLOAD_FAILED" });
    expect(fs.existsSync(h.destination)).toBe(false);
  });
  it("never overwrites or removes an existing transfer owned by someone else", async () => {
    const h = fixture(), open = vi.fn(); fs.writeFileSync(h.destination, "keep-existing");
    await expect(downloadOfficialRuntime(h.installation.artifact, h.destination, open)).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_DOWNLOAD_FAILED" });
    expect(fs.readFileSync(h.destination, "utf8")).toBe("keep-existing"); expect(open).not.toHaveBeenCalled();
  });
  it("sanitizes network details and does not retry", async () => {
    const h = fixture(), open = vi.fn(async () => { throw Error("private-network-detail"); });
    await expect(downloadOfficialRuntime(h.installation.artifact, h.destination, open)).rejects.toSatisfy((error: Error) => !error.message.includes("private-network-detail"));
    expect(open).toHaveBeenCalledOnce(); expect(fs.existsSync(h.destination)).toBe(false);
  });
  it("aborts an unfinished stream without replay or leaving a partial file", async () => {
    const h = fixture(), open = vi.fn(async () => new Readable({ read() { /* held until abort */ } }));
    await expect(downloadOfficialRuntime(h.installation.artifact, h.destination, open, 20)).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_DOWNLOAD_FAILED" });
    expect(open).toHaveBeenCalledOnce(); expect(fs.existsSync(h.destination)).toBe(false);
  });
  it.each(["http://blueai-avp-agent-skills.tos-cn-beijing.volces.com/x", "https://example.invalid/x",
    "https://user:pass@blueai-avp-agent-skills.tos-cn-beijing.volces.com/x", "https://blueai-avp-agent-skills.tos-cn-beijing.volces.com/wrong"])("rejects an unapproved download origin/path before requesting: %s", async url => {
    const get = network(); await expect(openOfficialRuntimeDownload(url, new AbortController().signal)).rejects.toBeInstanceOf(Error); expect(get).not.toHaveBeenCalled();
  });
  it("refuses cross-origin redirects without contacting the redirected server", async () => {
    const get = network(bytes, 302, "https://example.invalid/payload");
    await expect(openOfficialRuntimeDownload(officialRuntimeArtifact().url, new AbortController().signal)).rejects.toBeInstanceOf(Error);
    expect(get).toHaveBeenCalledOnce();
    expect(get.mock.calls[0][1]).toMatchObject({ headers: { "User-Agent": "XinyingPro-managed-runtime" } });
    expect(JSON.stringify(get.mock.calls)).not.toMatch(/authorization|cookie/i);
  });
  it.each([403, 404, 500])("does not execute or retry HTTP %s", async status => {
    const get = network(bytes, status); await expect(openOfficialRuntimeDownload(officialRuntimeArtifact().url, new AbortController().signal)).rejects.toBeInstanceOf(Error);
    expect(get).toHaveBeenCalledOnce();
  });
});

describe("Pro-private installation, identity and publication", () => {
  it("installs without Node/npm, publishes only after a successful probe, and reuses exact bytes", async () => {
    const h = fixture(), get = network(); vi.stubEnv("PATH", "");
    const probe = vi.fn(async (binary: string) => { expect(fs.readFileSync(binary)).toEqual(bytes); expect(fs.existsSync(h.installation.binary)).toBe(false); });
    await h.installation.install(probe);
    expect(h.installation.binary.startsWith(path.join(h.root, "official-runtime") + path.sep)).toBe(true);
    expect(h.installation.verify()).toBe(h.installation.binary); expect(get).toHaveBeenCalledOnce(); expect(probe).toHaveBeenCalledOnce();
    expect(fs.readdirSync(h.installation.directory)).toEqual([path.basename(h.installation.binary)]);
    const stat = fs.statSync(h.installation.binary), reuseProbe = vi.fn(async () => undefined);
    await h.installation.install(reuseProbe);
    expect(get).toHaveBeenCalledOnce(); expect(reuseProbe).toHaveBeenCalledWith(h.installation.binary);
    expect(fs.statSync(h.installation.binary).mtimeMs).toBe(stat.mtimeMs);
  });
  it("does not overwrite, execute or download over a corrupt existing Runtime", async () => {
    const h = fixture(), get = network(), probe = vi.fn(); fs.mkdirSync(h.installation.directory, { recursive: true }); fs.writeFileSync(h.installation.binary, "preserve-corrupt");
    await expect(h.installation.install(probe)).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_INVALID" });
    expect(get).not.toHaveBeenCalled(); expect(probe).not.toHaveBeenCalled(); expect(fs.readFileSync(h.installation.binary, "utf8")).toBe("preserve-corrupt");
    expect(fs.readdirSync(h.installation.directory)).toEqual([path.basename(h.installation.binary)]);
  });
  it("preserves an existing lock rather than deleting another run's state", async () => {
    const h = fixture(), get = network(); fs.mkdirSync(h.installation.directory, { recursive: true });
    const lock = path.join(h.installation.directory, "install.lock"); fs.writeFileSync(lock, "owned-elsewhere");
    await expect(h.installation.install(vi.fn())).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_INSTALL_BUSY" });
    expect(get).not.toHaveBeenCalled(); expect(fs.readFileSync(lock, "utf8")).toBe("owned-elsewhere");
  });
  it("checks disk reserve before any network or executable probe", async () => {
    const h = fixture(), get = network(), probe = vi.fn(); vi.spyOn(fs, "statfsSync").mockReturnValue({ bavail: 1n, bsize: 4096n } as fs.BigIntStatsFs);
    await expect(h.installation.install(probe)).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_DISK_FULL" });
    expect(get).not.toHaveBeenCalled(); expect(probe).not.toHaveBeenCalled(); expect(fs.readdirSync(h.installation.directory)).toEqual([]);
  });
  it("does not publish after a failed executable probe and clears only its temporary file/lock", async () => {
    const h = fixture(); network(); await expect(h.installation.install(async () => { throw Error("probe failed"); })).rejects.toThrow("probe failed");
    expect(fs.existsSync(h.installation.binary)).toBe(false); expect(fs.readdirSync(h.installation.directory)).toEqual([]);
  });
  it("rechecks bytes after the probe and refuses a modified executable", async () => {
    const h = fixture(); network(); await expect(h.installation.install(async binary => { fs.writeFileSync(binary, "changed-by-probe"); })).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_INVALID" });
    expect(fs.existsSync(h.installation.binary)).toBe(false); expect(fs.readdirSync(h.installation.directory)).toEqual([]);
  });
  it("does not overwrite a destination appearing during the probe", async () => {
    const h = fixture(); network(); await expect(h.installation.install(async () => { fs.writeFileSync(h.installation.binary, "new-other-file"); })).rejects.toMatchObject({ code: "EEXIST" });
    expect(fs.readFileSync(h.installation.binary, "utf8")).toBe("new-other-file"); expect(fs.readdirSync(h.installation.directory)).toEqual([path.basename(h.installation.binary)]);
  });
  it("never follows a junction out of the Pro-owned directory", async () => {
    const h = fixture(), outside = fixture(), get = network(), probe = vi.fn();
    fs.symlinkSync(outside.root, path.join(h.root, "official-runtime"), process.platform === "win32" ? "junction" : "dir");
    await expect(h.installation.install(probe)).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_INVALID" });
    expect(get).not.toHaveBeenCalled(); expect(probe).not.toHaveBeenCalled(); expect(fs.readdirSync(outside.root)).toEqual([]);
  });
  it("rejects matching bytes behind a binary symlink", () => {
    const h = fixture(), original = path.join(h.root, "matching-original.exe"); fs.writeFileSync(original, bytes);
    // Windows file symlinks need developer mode/admin; a directory junction
    // still proves lstat rejects a non-regular binary without privilege.
    const link = path.join(h.root, "linked.exe");
    if (process.platform === "win32") fs.symlinkSync(h.root, link, "junction"); else fs.symlinkSync(original, link);
    expect(() => verifyOfficialRuntimeBinary(link, h.installation.artifact)).toThrowError(expect.objectContaining({ code: "OFFICIAL_RUNTIME_INVALID" }));
  });
});
