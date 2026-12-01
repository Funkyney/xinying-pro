import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OfficialRuntime } from "../src/main/official-mcp/runtime";
import { OfficialRuntimeInstallation, OFFICIAL_RUNTIME_VERSION } from "../src/main/official-mcp/runtime-installation";

afterEach(() => vi.restoreAllMocks());

describe("Pro-owned official Runtime discovery", () => {
  it("only inspects the explicit Pro data directory, never the shared IdeasWork installation", async () => {
    const profile = path.join(os.tmpdir(), "xinying-managed-runtime-isolation-fixture");
    const reads: string[] = [];
    vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor) => {
      reads.push(String(file)); throw Object.assign(new Error("fixture: absent"), { code: "ENOENT" });
    }) as typeof fs.readFileSync);
    const runtime = new OfficialRuntime(profile);
    expect(await runtime.available()).toBe(false);
    expect(reads.every(file => !file.includes(".ideaswork"))).toBe(true);
  });
});

describe("managed Runtime install lifecycle", () => {
  it("coalesces installation, blocks availability until completion and keeps the drain barrier", async () => {
    let complete!: () => void;
    const pending = new Promise<void>(resolve => { complete = resolve; });
    const install = vi.spyOn(OfficialRuntimeInstallation.prototype, "install").mockImplementation(async () => pending);
    const runtime = new OfficialRuntime(path.resolve("fixture-profile"));
    const first = runtime.install(), second = runtime.install(); expect(second).toBe(first);
    let availableFinished = false, drained = false;
    const available = runtime.available().then(result => { availableFinished = true; return result; });
    const drain = runtime.drain().then(() => { drained = true; });
    await Promise.resolve(); expect(install).toHaveBeenCalledOnce(); expect(availableFinished).toBe(false); expect(drained).toBe(false);
    complete(); await first; expect(await available).toBe(true); await drain; expect(drained).toBe(true);
  });
  it("only uses the owned native wrapper for version and lease-capability probes", async () => {
    const runtime = new OfficialRuntime(path.resolve("fixture-profile"));
    vi.spyOn(OfficialRuntimeInstallation.prototype, "install").mockImplementation(async probe => probe(path.resolve("fixture-native.exe")));
    const run = vi.spyOn(runtime as any, "run").mockResolvedValueOnce(JSON.stringify({ version: OFFICIAL_RUNTIME_VERSION, runtime: "native-go", auth_mode: "oauth_or_runtime_lease", build_channel: "release" }))
      .mockResolvedValueOnce("--runtime-endpoint --runtime-lease-stdin");
    await runtime.install(); expect(await runtime.available()).toBe(true); expect(run).toHaveBeenCalledTimes(2);
    expect(path.basename(run.mock.calls[0][0] as string)).toBe("runtime-native.js");
    expect(run.mock.calls.map(([, args]) => (args as string[]).slice(1))).toEqual([["version", "--json"], ["material", "upload", "--help"]]);
    expect(run.mock.calls.every(([, , stdin]) => stdin === "")).toBe(true);
  });
  it.each(["private-invalid-json", JSON.stringify({ version: OFFICIAL_RUNTIME_VERSION, runtime: "other", auth_mode: "oauth_or_runtime_lease", build_channel: "release" }),
    JSON.stringify({ version: "other", runtime: "native-go", auth_mode: "oauth_or_runtime_lease", build_channel: "release" })])("rejects invalid version identity without leaking its text: %s", async output => {
    const runtime = new OfficialRuntime(path.resolve("fixture-profile"));
    vi.spyOn(OfficialRuntimeInstallation.prototype, "install").mockImplementation(async probe => probe(path.resolve("fixture-native.exe")));
    const run = vi.spyOn(runtime as any, "run").mockResolvedValue(output);
    await expect(runtime.install()).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_INVALID" });
    expect(run).toHaveBeenCalledOnce(); await runtime.drain();
  });
  it("rejects an executable that does not declare stdin lease upload", async () => {
    const runtime = new OfficialRuntime(path.resolve("fixture-profile"));
    vi.spyOn(OfficialRuntimeInstallation.prototype, "install").mockImplementation(async probe => probe(path.resolve("fixture-native.exe")));
    vi.spyOn(runtime as any, "run").mockResolvedValueOnce(JSON.stringify({ version: OFFICIAL_RUNTIME_VERSION, runtime: "native-go", auth_mode: "oauth_or_runtime_lease", build_channel: "release" })).mockResolvedValueOnce("CLI upload only");
    await expect(runtime.install()).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_INVALID" }); await runtime.drain();
  });
  it("does not retain readiness or expose OS error details after installation fails", async () => {
    const runtime = new OfficialRuntime(path.resolve("fixture-profile"));
    vi.spyOn(OfficialRuntimeInstallation.prototype, "install").mockRejectedValue(Error("private-installer-detail"));
    vi.spyOn(OfficialRuntimeInstallation.prototype, "verify").mockImplementation(() => { throw Error("not installed"); });
    await expect(runtime.install()).rejects.toSatisfy((error: Error & { code: string }) => error.code === "OFFICIAL_RUNTIME_INVALID" && !error.message.includes("private-installer-detail"));
    expect(await runtime.available()).toBe(false); await runtime.drain();
  });
});
