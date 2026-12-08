import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { AppError } from "../src/core/errors";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import type { OfficialRuntimeSetup } from "../src/shared/contracts";

let root: string, db: XinyingDatabase;
beforeEach(() => { root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-runtime-setup-")); db = new XinyingDatabase(createAppPaths(root).databasePath); });
afterEach(() => { db.close(); if (!path.basename(root).startsWith("xinying-runtime-setup-")) throw Error("Unexpected fixture"); fs.rmSync(root, { recursive: true, force: true }); });
function harness() {
  const core = new XinyingService(db, createAppPaths(root));
  const runtime = { available: vi.fn(async () => false), install: vi.fn(async (_progress?: (state: OfficialRuntimeSetup) => void) => undefined), upload: vi.fn(), drain: vi.fn(async () => undefined) };
  const oauth = { store: { available: () => true, read: () => null }, connecting: false, connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() };
  const transport = { callTool: vi.fn(), reset: vi.fn() };
  const official = new OfficialMcpService(core, oauth as any, runtime, transport);
  return { official, core, runtime, oauth, transport };
}

describe("non-blocking local-only first-run official Runtime setup", () => {
  it("checks then reuses an existing verified component, even when not logged in", async () => {
    const h = harness(); h.runtime.available.mockResolvedValue(true); await h.official.prepareRuntime();
    expect(await h.official.status()).toMatchObject({ connected: false, runtimeAvailable: true, runtimeSetup: { phase: "ready" }, busy: false });
    expect(h.runtime.install).not.toHaveBeenCalled(); expect(h.transport.callTool).not.toHaveBeenCalled(); expect(h.oauth.connect).not.toHaveBeenCalled();
  });
  it("reports checking/downloading/verifying progress without blocking status, OAuth or touching projects/jobs", async () => {
    const h = harness(), before = db.db.serialize(); let finish!: () => void, progress!: (state: OfficialRuntimeSetup) => void;
    h.runtime.install.mockImplementation(callback => { progress = callback!; return new Promise(resolve => { finish = resolve; }); });
    const pending = h.official.prepareRuntime(); expect(h.official.prepareRuntime()).toBe(pending);
    expect(await h.official.status()).toMatchObject({ busy: false, runtimeAvailable: false, runtimeSetup: { phase: "checking" } });
    progress({ phase: "downloading", downloadedBytes: 25, totalBytes: 100 });
    expect(await h.official.status()).toMatchObject({ runtimeSetup: { phase: "downloading", downloadedBytes: 25, totalBytes: 100 } });
    progress({ phase: "verifying" }); expect(await h.official.status()).toMatchObject({ runtimeSetup: { phase: "verifying" } });
    expect(h.runtime.install).toHaveBeenCalledOnce(); expect(h.runtime.available).toHaveBeenCalledOnce();
    expect(db.db.serialize()).toEqual(before); expect(h.transport.callTool).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
    finish(); await pending; expect(await h.official.status()).toMatchObject({ runtimeAvailable: true, runtimeSetup: { phase: "ready" } });
  });
  it("sanitizes failure, does not loop or claim success, and retries only on a new setup request", async () => {
    const h = harness(); h.runtime.install.mockRejectedValueOnce(Error("private server response token"));
    await expect(h.official.prepareRuntime()).rejects.toMatchObject({ code: "OFFICIAL_RUNTIME_SETUP_FAILED" });
    const status = await h.official.status(); expect(status).toMatchObject({ runtimeAvailable: false, runtimeSetup: { phase: "failed" } });
    expect(JSON.stringify(status)).not.toContain("private server"); await h.official.status(); expect(h.runtime.install).toHaveBeenCalledOnce();
    expect(await h.official.installRuntime()).toMatchObject({ runtimeAvailable: true }); expect(h.runtime.install).toHaveBeenCalledTimes(2);
    expect(h.transport.callTool).not.toHaveBeenCalled(); expect(h.core.listJobs()).toEqual([]);
  });
  it("gives an actionable disk-space failure without echoing arbitrary error details", async () => {
    const h = harness(); h.runtime.install.mockRejectedValueOnce(new AppError("OFFICIAL_RUNTIME_DISK_FULL", "private path"));
    await expect(h.official.prepareRuntime()).rejects.toThrow("4 GiB"); expect((await h.official.status()).runtimeSetup?.message).not.toContain("private path");
  });
  it("keeps the shutdown barrier until download/validation settles", async () => {
    const h = harness(); let finish!: () => void;
    h.runtime.install.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = h.official.prepareRuntime(); await Promise.resolve(); let drained = false;
    const drain = h.official.drain().then(() => { drained = true; }); await Promise.resolve();
    expect(drained).toBe(false); expect(h.runtime.drain).not.toHaveBeenCalled();
    finish(); await pending; await drain; expect(drained).toBe(true); expect(h.runtime.drain).toHaveBeenCalledOnce();
  });
  it("a local upload preflight waits for the SAME active setup rather than declining/restarting it", async () => {
    const h = harness(); let finish!: () => void;
    h.runtime.install.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = h.official.prepareRuntime(); await Promise.resolve();
    let checked = false; const preflight = (h.official as any).uploadRuntimeAvailable().then((ready: boolean) => { checked = true; return ready; });
    await Promise.resolve(); expect(checked).toBe(false); expect(h.runtime.install).toHaveBeenCalledOnce();
    h.runtime.available.mockResolvedValue(true); finish(); await pending; expect(await preflight).toBe(true);
    expect(h.runtime.install).toHaveBeenCalledOnce(); expect(h.transport.callTool).not.toHaveBeenCalled();
  });
});
