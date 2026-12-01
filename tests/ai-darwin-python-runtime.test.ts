import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiDarwinPythonRuntime } from "../src/main/ai/darwin-python-runtime";
import { DARWIN_PYTHON_RECIPE, type DarwinPythonTarget } from "../src/main/ai/darwin-python-archive";
import { AiDirectorService } from "../src/main/ai/service";
import type { AiRuntime } from "../src/main/ai/runtime";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { randomUUID } from "node:crypto";

describe("managed Mac Python worker lifecycle, never native execution", () => {
  let root: string; const managers: AiDarwinPythonRuntime[] = [];
  beforeEach(() => { root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-darwin-worker-")); fs.chmodSync(root, 0o700); });
  afterEach(async () => {
    await Promise.all(managers.splice(0).map(manager => manager.shutdown())); vi.unstubAllEnvs();
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-darwin-worker-/);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 });
  });
  const manager = (workerPath = path.resolve("tests/fixtures/darwin-python-worker.cjs"), target: DarwinPythonTarget = "darwin-arm64") => {
    const runtime = new AiDarwinPythonRuntime(root, { arch: target.slice(7), workerPath, archiveRoot: path.resolve(".python-build/downloads") });
    managers.push(runtime); return runtime;
  };
  const mode = (value: string) => fs.writeFileSync(path.join(root, "fixture-mode.txt"), value);
  const exists = (name: string) => fs.existsSync(path.join(root, name));
  const starts = () => fs.readFileSync(path.join(root, "fixture-starts.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  const waitFor = async (name: string) => vi.waitFor(() => expect(exists(name)).toBe(true));

  it("does no constructor IO and never resolves an unverified or foreign-platform runtime", () => {
    const runtime = manager(); expect(fs.readdirSync(root)).toEqual([]);
    expect(() => runtime.resolve()).toThrow("尚未准备");
    expect(() => new AiDarwinPythonRuntime(root, { arch: "universal" })).toThrow("架构");
  });
  it("waits for actual exit after a success message and starts with no inherited credentials/options", async () => {
    vi.stubEnv("XINYING_FIXTURE_PRIVATE", "never-inherit-this-fixture"); mode("success-linger");
    let settled = false;
    const pending = manager().prepare(new AbortController().signal).then(() => { settled = true; });
    await waitFor("fixture-message"); expect(settled).toBe(false); expect(exists("fixture-exit")).toBe(false);
    await pending; expect(exists("fixture-exit")).toBe(true); expect(starts()[0]).toEqual({ env: {}, argv: [] });
  });
  it.each(["bad-exit", "double", "no-message", "error", "rejected"])("does not accept %s as successful preparation", async value => {
    mode(value); const runtime = manager();
    await expect(runtime.prepare(new AbortController().signal)).rejects.toThrow();
    expect(() => runtime.resolve()).toThrow("尚未准备"); expect(starts()).toHaveLength(1);
  });
  it("does not launch already cancelled requests or accept success received before a late cancellation/exit", async () => {
    mode("success-linger"); const runtime = manager(), already = new AbortController(); already.abort();
    await expect(runtime.prepare(already.signal)).rejects.toThrow("已停止"); expect(exists("fixture-starts.jsonl")).toBe(false);
    const late = new AbortController(), pending = runtime.prepare(late.signal).catch(error => error as Error);
    await waitFor("fixture-message"); late.abort(); expect(exists("fixture-exit")).toBe(false);
    expect(await pending).toBeInstanceOf(Error); expect(exists("fixture-exit")).toBe(true); expect(() => runtime.resolve()).toThrow("尚未准备");
  });
  it("rejects a missing worker as a closed failed attempt, never a prepared interpreter", async () => {
    const runtime = manager(path.join(root, "missing-worker.js"));
    await expect(runtime.prepare(new AbortController().signal)).rejects.toThrow(); expect(() => runtime.resolve()).toThrow("尚未准备");
  });
  it("maintenance excludes new preparation/resolution and shutdown waits for the real native completion", async () => {
    mode("success-linger"); const runtime = manager();
    let complete!: () => void, entered = false;
    const pending = runtime.maintain(async signal => { entered = true; await new Promise<void>(resolve => { complete = resolve; }); expect(signal.aborted).toBe(true); });
    await vi.waitFor(() => expect(entered).toBe(true));
    await expect(runtime.prepare(new AbortController().signal)).rejects.toThrow("维护"); expect(() => runtime.resolve()).toThrow("维护");
    await expect(runtime.maintain(async () => {})).rejects.toThrow("维护");
    let closed = false; const stopping = runtime.shutdown().then(() => { closed = true; }); await Promise.resolve(); expect(closed).toBe(false);
    complete(); await pending; await stopping; expect(closed).toBe(true); expect(exists("fixture-starts.jsonl")).toBe(false);
  });
  it("does not begin maintenance until actual worker exit, including after cancellation", async () => {
    mode("wait-cancel"); const runtime = manager(), cancel = new AbortController();
    const preparation = runtime.prepare(cancel.signal).catch(error => error);
    await waitFor("fixture-starts.jsonl"); cancel.abort(); await waitFor("fixture-cancel-observed");
    const action = vi.fn(async () => {}); await expect(runtime.maintain(action)).rejects.toThrow("实际退出"); expect(action).not.toHaveBeenCalled();
    await preparation; await runtime.maintain(action); expect(action).toHaveBeenCalledOnce();
  });
  it("cooperatively cancels and drains actual workers; queued cancelled operations never start", async () => {
    mode("wait-cancel"); const runtime = manager(), first = new AbortController(), second = new AbortController();
    let settled = false;
    const pending = runtime.prepare(first.signal).catch(error => { settled = true; return error as Error; });
    const queued = runtime.prepare(second.signal).catch(error => error as Error); second.abort();
    await waitFor("fixture-starts.jsonl"); first.abort(); await waitFor("fixture-cancel-observed");
    expect(settled).toBe(false); expect(exists("fixture-exit")).toBe(false);
    expect(await pending).toBeInstanceOf(Error); expect(await queued).toBeInstanceOf(Error);
    expect(exists("fixture-exit")).toBe(true); expect(starts()).toHaveLength(1);
    // A normal logical close is reusable; permanent shutdown is not.
    mode("success-linger"); await runtime.prepare(new AbortController().signal);
    await runtime.shutdown(); await expect(runtime.prepare(new AbortController().signal)).rejects.toThrow("已关闭");
  });
  it("service shutdown cancels script preparation, waits for worker exit, and never requests execution approval", async () => {
    mode("wait-cancel"); const runtime = manager(); const database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    const store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    const service = new AiDirectorService(store, { root: () => root } as AiRuntime, undefined, undefined, runtime);
    try {
      const project = path.join(root, "project"); fs.mkdirSync(project); const script = path.join(project, "fixture.py"); fs.writeFileSync(script, "raise Exception('NEVER')");
      const id = store.create().conversation.id; const confirm = vi.fn(async () => true); service.workspace.setScriptConfirmation(confirm);
      service.workspace.grant(id, { root: project, mode: "full-access", cloudAnalysis: false, platformUpload: false });
      const pending = service.workspace.runScript(id, { path: script, requestId: randomUUID(), args: [], timeoutMs: 1000, expectedVersion: service.workspace.read(id, script).version! }, false);
      await waitFor("fixture-starts.jsonl"); expect(service.workspace.scriptRuns(id)[0].status).toBe("preparing-runtime");
      let closed = false; const shutdown = service.shutdown().then(() => { closed = true; });
      await waitFor("fixture-cancel-observed"); expect(closed).toBe(false); expect(confirm).not.toHaveBeenCalled();
      await shutdown; expect(exists("fixture-exit")).toBe(true); expect((await pending).status).toBe("cancelled");
      expect(fs.readdirSync(project)).toEqual(["fixture.py"]);
    } finally { await service.shutdown(); database.close(); }
  });

  const actualWorker = path.resolve("dist-electron/main/ai/darwin-python-worker.js");
  it("missing packaged archives fail without creating a cache or discovering a PATH interpreter", async () => {
    const runtime = new AiDarwinPythonRuntime(root, { arch: "arm64", workerPath: actualWorker, archiveRoot: path.join(root, "missing-archives") }); managers.push(runtime);
    await expect(runtime.prepare(new AbortController().signal)).rejects.toThrow("缺少固定的 Mac Python 原始归档");
    expect(fs.readdirSync(root)).toEqual([]); expect(() => runtime.resolve()).toThrow("尚未准备");
  });
  it("development uses only its fixed vendor bundle; missing packaged resources never fall back to it", async () => {
    const vendor = path.join(root, "vendor"), archives = path.join(vendor, "darwin-universal/archives"); fs.mkdirSync(archives, { recursive: true });
    fs.writeFileSync(path.join(archives, "darwin-arm64-20261124.tar.gz"), "invalid original, never execute");
    const development = new AiDarwinPythonRuntime(root, { arch: "arm64", packaged: false, developmentRoot: vendor, workerPath: actualWorker }); managers.push(development);
    await expect(development.prepare(new AbortController().signal)).rejects.toThrow("大小");
    const installed = new AiDarwinPythonRuntime(root, { arch: "arm64", packaged: true, developmentRoot: vendor, resourcesPath: path.join(root, "missing-resources"), workerPath: actualWorker }); managers.push(installed);
    await expect(installed.prepare(new AbortController().signal)).rejects.toThrow("缺少固定的 Mac Python 原始归档");
    expect(fs.existsSync(path.join(root, "python-runtime-cache"))).toBe(false);
  });
  for (const target of Object.keys(DARWIN_PYTHON_RECIPE.targets) as DarwinPythonTarget[]) {
    const original = path.resolve(`.python-build/downloads/${target}-${DARWIN_PYTHON_RECIPE.releaseTag}.tar.gz`);
    it.skipIf(!fs.existsSync(original))(`prepares and re-verifies actual pinned ${target} bytes in a worker, rejecting changed stdlib without repair`, async () => {
      expect(fs.existsSync(actualWorker)).toBe(true);
      const runtime = manager(actualWorker, target); await runtime.prepare(new AbortController().signal);
      const resolved = runtime.resolve(); expect(resolved).toMatchObject({ source: "managed-cache", version: "3.14.10" });
      expect(resolved.executable).toBe(path.join(root, "python-runtime-cache", DARWIN_PYTHON_RECIPE.releaseTag, target, "python/bin/python3.14"));
      await runtime.prepare(new AbortController().signal);
      const license = path.join(root, "python-runtime-cache", DARWIN_PYTHON_RECIPE.releaseTag, target, "python/lib/python3.14/LICENSE.txt");
      fs.chmodSync(license, 0o600); fs.writeFileSync(license, "fixture modified stdlib notice");
      await expect(runtime.prepare(new AbortController().signal)).rejects.toThrow("完整性");
      expect(() => runtime.resolve()).toThrow("尚未准备"); expect(fs.readFileSync(license, "utf8")).toBe("fixture modified stdlib notice");
    }, 45000);
  }
});
