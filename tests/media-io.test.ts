import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyMediaFile, hashMediaFile, withPreparedMedia } from "../src/core/media-io";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";

describe("asynchronous media preparation with synchronous atomic commits", () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-media-io-")); });
  afterEach(() => { vi.restoreAllMocks(); if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith("xinying-media-io-")) throw Error("Unsafe cleanup"); fs.rmSync(root, { recursive: true, force: true }); });
  const file = (root: string, name = "reference.png") => { const target = path.join(root, name); fs.writeFileSync(target, crypto.randomBytes(32)); return target; };
  it("publishes byte-exact independent copies with no synchronous copy/read during commit", async () => {
    const source = file(root), target = path.join(root, "published.png"); let yielded = false;
    setImmediate(() => { yielded = true; });
    await withPreparedMedia(root, [{ path: source, copies: 1 }], () => {
      expect(yielded).toBe(true);
      const copy = vi.spyOn(fs, "copyFileSync"), read = vi.spyOn(fs, "readSync");
      copyMediaFile(source, target, fs.constants.COPYFILE_EXCL);
      expect(hashMediaFile(target)).toBe(hashMediaFile(source)); expect(copy).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
    });
    expect(fs.readFileSync(target)).toEqual(fs.readFileSync(source));
    fs.writeFileSync(source, "changed source"); expect(fs.readFileSync(target).length).toBe(32);
    expect(fs.readdirSync(root).some(name => name.startsWith(".media-prepare-"))).toBe(false);
  });
  it("does not overwrite an EXCL target and cleans up only its private staging files", async () => {
    const source = file(root), target = path.join(root, "existing.png"); fs.writeFileSync(target, "keep");
    await expect(withPreparedMedia(root, [{ path: source, copies: 1 }], () => copyMediaFile(source, target, fs.constants.COPYFILE_EXCL))).rejects.toMatchObject({ code: "EEXIST" });
    expect(fs.readFileSync(target, "utf8")).toBe("keep"); expect(fs.readFileSync(source).length).toBe(32);
    expect(fs.readdirSync(root)).toHaveLength(2);
  });
  it("rechecks permission before publishing and preserves the original on cancellation", async () => {
    const source = file(root); const commit = vi.fn(); let allowed = true;
    const pending = withPreparedMedia(root, [{ path: source, copies: 1 }], commit, () => { if (!allowed) throw Error("revoked"); });
    allowed = false; await expect(pending).rejects.toThrow("revoked"); expect(commit).not.toHaveBeenCalled(); expect(fs.readdirSync(root)).toEqual(["reference.png"]);
  });
  it("keeps the event loop available while preparing a 64 MB file and reuses staged bytes through actual imports and job snapshots", async () => {
    const source = file(root); const fd = fs.openSync(source, "r+"); fs.ftruncateSync(fd, 64 * 1024 * 1024); fs.closeSync(fd);
    const paths = createAppPaths(path.join(root, "data")), db = new XinyingDatabase(paths.databasePath), service = new XinyingService(db, paths);
    let ticks = 0; const timer = setInterval(() => { ticks++; }, 1);
    try {
      const project = service.createProject({ name: "fixture", prompt: "@图1 测试", platformUrl: "https://blueaivideo.com/agentlab?projectId=fixture&sessionId=fixture" });
      const refs = await service.prepareMedia([source], 2, () => {
        const copy = vi.spyOn(fs, "copyFileSync");
        const result = service.addReferences(project.id, [source]); expect(copy).not.toHaveBeenCalled(); copy.mockRestore(); return result;
      });
      expect(ticks).toBeGreaterThan(0);
      await service.prepareMedia(refs.map(item => item.filePath), 2, () => {
        const copy = vi.spyOn(fs, "copyFileSync"), read = vi.spyOn(fs, "readSync");
        const jobs = service.submitGenerationBatch(project.id, 2).jobs;
        expect(jobs).toHaveLength(2); expect(copy).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
        for (const job of jobs) expect(job.references[0].sha256).toBe(refs[0].sha256);
      });
    } finally { clearInterval(timer); db.close(); }
  });
});
