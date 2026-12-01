import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiPythonCache } from "../src/main/ai/python-cache";

describe("bounded Pro-private Python cache inspection and recoverable recycling", () => {
  let root: string, directory: string, cache: AiPythonCache;
  const active = () => new AbortController().signal;
  const populate = (name = "20261124/darwin-arm64/python/bin", text = "fixture, never execute") => {
    const target = path.join(directory, name); fs.mkdirSync(target, { recursive: true, mode: 0o700 });
    const file = path.join(target, "fixture.bin"); fs.writeFileSync(file, text); return file;
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-python-cache-")); fs.chmodSync(root, 0o700);
    directory = path.join(root, "python-runtime-cache"); cache = new AiPythonCache(root);
  });
  afterEach(async () => {
    vi.restoreAllMocks(); expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir())); expect(path.basename(root)).toMatch(/^xinying-python-cache-/);
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 60 });
  });
  const preview = async () => (await cache.inspect()).token!;
  it("does no constructor IO, does not create missing state/cache, and never accepts a root or relative base", async () => {
    expect(fs.readdirSync(root)).toEqual([]); expect(await cache.inspect()).toMatchObject({ supported: true, exists: false, token: null, bytes: 0 });
    expect(await new AiPythonCache(path.join(root, "not-created")).inspect()).toMatchObject({ exists: false });
    expect(fs.readdirSync(root)).toEqual([]);
    expect(() => new AiPythonCache("relative")).toThrow("私有绝对目录"); expect(() => new AiPythonCache(path.parse(root).root)).toThrow();
  });
  it("counts complete and incomplete environments across fixed-layout releases without reading payloads", async () => {
    populate(undefined, "123"); populate("20261124/.darwin-x64-staging-abc123/python/lib", "12345"); populate("20261001/darwin-x64/python/bin", "1");
    const read = vi.spyOn(fs, "readFileSync");
    const before = await cache.inspect(); expect(before).toMatchObject({ path: directory, exists: true, bytes: 9, files: 3, environments: 2, staging: 1 });
    expect(before.token).toMatch(/^[a-f0-9]{64}$/); expect((await cache.inspect()).token).toBe(before.token); expect(read).not.toHaveBeenCalled();
  });
  it("cancel leaves all files unchanged and never calls a native recycle operation", async () => {
    const file = populate(), token = await preview(), trash = vi.fn();
    await expect(cache.recycle(token, active(), async () => false, trash)).rejects.toThrow("已取消");
    expect(trash).not.toHaveBeenCalled(); expect(fs.readFileSync(file, "utf8")).toContain("never execute"); expect(await preview()).toBe(token);
  });
  it.each(["before", "during"])("rejects a changed snapshot %s native confirmation", async moment => {
    const file = populate(), token = await preview(), trash = vi.fn(), confirm = vi.fn(async () => { if (moment === "during") fs.appendFileSync(file, "changed"); return true; });
    if (moment === "before") fs.appendFileSync(file, "changed");
    await expect(cache.recycle(token, active(), confirm, trash)).rejects.toThrow("变化");
    expect(trash).not.toHaveBeenCalled(); expect(confirm).toHaveBeenCalledTimes(moment === "before" ? 0 : 1);
  });
  it("recycles only the exact cache path and reports missing, not reclaimed disk space", async () => {
    populate(); const token = await preview(), recycle = path.join(root, "fixture-recycle");
    // Creating a sibling changes the parent identity token: refresh explicitly.
    fs.mkdirSync(recycle); const next = await preview(); expect(next).not.toBe(token);
    const sentinel = path.join(root, "keep.txt"); fs.writeFileSync(sentinel, "unchanged"); const current = await preview();
    const trash = vi.fn(async (file: string) => { expect(file).toBe(directory); fs.renameSync(file, path.join(recycle, "environment")); });
    const result = await cache.recycle(current, active(), async () => true, trash);
    expect(result).toMatchObject({ exists: false, token: null, files: 0, bytes: 0 }); expect(trash).toHaveBeenCalledOnce();
    expect(fs.readFileSync(sentinel, "utf8")).toBe("unchanged"); expect(fs.existsSync(path.join(recycle, "environment/20261124/darwin-arm64/python/bin/fixture.bin"))).toBe(true);
  });
  it.each(["reject", "false-success", "moved-then-rejected"])("never retries or permanently deletes after %s native outcome", async outcome => {
    const file = populate(), token = await preview();
    const trash = vi.fn(async (target: string) => {
      if (outcome === "moved-then-rejected") fs.renameSync(target, path.join(root, "fixture-recycled"));
      if (outcome !== "false-success") throw Error("fixture native outcome");
    });
    await expect(cache.recycle(token, active(), async () => true, trash)).rejects.toThrow("核对"); expect(trash).toHaveBeenCalledOnce();
    expect(fs.existsSync(file)).toBe(outcome !== "moved-then-rejected");
  });
  it("late approval after cancellation cannot recycle", async () => {
    populate(); const token = await preview(), controller = new AbortController(), trash = vi.fn();
    await expect(cache.recycle(token, controller.signal, async () => { controller.abort(); return true; }, trash)).rejects.toThrow("停止");
    expect(trash).not.toHaveBeenCalled(); expect(fs.existsSync(directory)).toBe(true);
  });
  it.each(["unknown-release", "unknown-target", "target-file"])("fails closed for %s without treating arbitrary private files as disposable", async kind => {
    populate();
    if (kind === "unknown-release") fs.mkdirSync(path.join(directory, "my-important-files"));
    if (kind === "unknown-target") fs.mkdirSync(path.join(directory, "20261124", "other-data"));
    if (kind === "target-file") fs.writeFileSync(path.join(directory, "20261124", "notes.txt"), "keep");
    await expect(cache.inspect()).rejects.toThrow("未识别");
  });
  it("rejects hardlinks even if their target is also inside the cache", async () => {
    const file = populate(); fs.linkSync(file, path.join(path.dirname(file), "alias.bin"));
    await expect(cache.inspect()).rejects.toThrow("硬链接");
  });
  it.each(["root", "child"])("does not follow a %s junction or symbolic directory", async kind => {
    const outside = path.join(root, "fixture-outside"); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, "keep.txt"), "never follow");
    if (kind === "root") fs.symlinkSync(outside, directory, process.platform === "win32" ? "junction" : "dir");
    else { populate(); fs.symlinkSync(outside, path.join(directory, "20261124/darwin-arm64/python/linked"), process.platform === "win32" ? "junction" : "dir"); }
    await expect(cache.inspect()).rejects.toThrow("链接"); expect(fs.readFileSync(path.join(outside, "keep.txt"), "utf8")).toBe("never follow");
  });
  it("does not accept a replaced directory during native approval", async () => {
    populate(); const token = await preview(), trash = vi.fn();
    await expect(cache.recycle(token, active(), async () => { fs.renameSync(directory, path.join(root, "original-cache")); populate(); return true; }, trash)).rejects.toThrow("变化");
    expect(trash).not.toHaveBeenCalled(); expect(fs.existsSync(path.join(root, "original-cache"))).toBe(true);
  });
});
