import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import type { PlatformResult } from "../src/shared/contracts";

const original = "https://test.bluemediacdn.com/original.mp4?signature=exact";
const video = Buffer.from("\x00\x00\x00\x18ftypisomORIGINAL VIDEO");
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);

describe("result-library and job downloads publish only verified originals", () => {
  let directory: string, db: XinyingDatabase, core: XinyingService, jobId: string, resultId: string, destination: string;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-download-integrity-"));
    const paths = createAppPaths(directory); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "原件验收", prompt: "测试", mode: "text-to-video", platformProjectId: "remote", platformWorkspaceId: "team",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" });
    const job = core.submitGeneration(project.id); jobId = job.id;
    core.recordJobExecutionState(jobId, { executionEngine: "official-mcp" });
    core.updateJob(jobId, { status: "completed", outputUrl: original, completedAt: new Date().toISOString() });
    resultId = "official-library-original";
    core.syncPlatformResults(project.id, [{ id: resultId, projectId: project.id, platformProjectId: project.platformProjectId, jobId: null,
      platformTaskId: "material:remote:12", officialMaterial: { materialId: 12, remoteProjectId: "remote" }, source: "project", mediaKind: "video",
      name: "original.mp4", prompt: "", outputUrl: original, previewUrl: "https://test.bluemediacdn.com/cover.png", outputPath: null,
      marked: true, available: true, createdAt: "2026-12-02T01:00:00Z", lastSeenAt: "2026-12-02T01:00:00Z" }] satisfies PlatformResult[], "project", { exactOriginalUrls: true });
    destination = path.join(directory, "已有导出.mp4"); fs.writeFileSync(destination, "USER FILE");
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const download = (entry: string) => entry === "job" ? core.downloadJob(jobId, destination) : core.exportResult(resultId, destination);
  const target = (entry: string) => entry === "job" ? core.getJob(jobId) : core.getResult(resultId);

  it.each(["job", "library"])("streams exact bytes through %s without buffering the whole response", async entry => {
    const response = new Response(video, { headers: { "content-type": "video/mp4", "content-length": String(video.length) } });
    const arrayBuffer = vi.spyOn(response, "arrayBuffer"), fetcher = vi.fn(async () => response); vi.stubGlobal("fetch", fetcher);
    await download(entry);
    expect(fs.readFileSync(destination)).toEqual(video); expect(arrayBuffer).not.toHaveBeenCalled();
    expect(target(entry).outputUrl).toBe(original);
    expect(fs.readFileSync(target(entry).outputPath!)).toEqual(video);
    expect(fetcher).toHaveBeenCalledWith(new URL(original), expect.objectContaining({ redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer" }));
  });
  it.each(["job", "library"].flatMap(entry => ["html", "partial", "truncated", "image", "redirect"].map(fault => ({ entry, fault }))))("keeps cache, markers and destination untouched for $entry/$fault", async ({ entry, fault }) => {
    const before = target(entry), other = target(entry === "job" ? "library" : "job"), files = fs.readdirSync(core.paths.outputsDir);
    const response = fault === "html" ? new Response("<html>expired login</html>", { headers: { "content-type": "text/html" } })
      : fault === "partial" ? new Response(video, { status: 206 })
      : fault === "truncated" ? new Response(video, { headers: { "content-length": String(video.length + 5) } })
      : fault === "image" ? new Response(png, { headers: { "content-type": "image/png" } })
      : new Response(null, { status: 302, headers: { location: "https://127.0.0.1/private" } });
    const fetcher = vi.fn(async () => response); vi.stubGlobal("fetch", fetcher);
    await expect(download(entry)).rejects.toThrow();
    expect(target(entry)).toEqual(before); expect(target(entry === "job" ? "library" : "job")).toEqual(other);
    expect(fs.readFileSync(destination, "utf8")).toBe("USER FILE"); expect(fs.readdirSync(core.paths.outputsDir)).toEqual(files);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each(["job", "library"])("does not attach or export stale %s bytes after the original changes during download", async entry => {
    const fetcher = vi.fn(async () => {
      if (entry === "job") core.updateJob(jobId, { outputUrl: original.replace("original", "new-original") });
      else db.db.prepare("UPDATE platform_results SET output_url=? WHERE id=?").run(original.replace("original", "new-original"), resultId);
      return new Response(video);
    }); vi.stubGlobal("fetch", fetcher);
    await expect(download(entry)).rejects.toThrow();
    expect(target(entry).outputPath).toBeNull(); expect(target(entry).outputUrl).toContain("new-original");
    expect(fs.readdirSync(core.paths.outputsDir)).toEqual([]); expect(fs.readFileSync(destination, "utf8")).toBe("USER FILE");
  });
  it.each(["job", "library"])("preserves the exact signed %s original instead of deriving a higher-quality name", async entry => {
    const signed = "https://test.bluemediacdn.com/vlc-toc/task/img2video/small_720p.mp4?x-tos-process=image/resize,w_100&signature=untouched";
    if (entry === "job") core.updateJob(jobId, { outputUrl: signed });
    else db.db.prepare("UPDATE platform_results SET output_url=? WHERE id=?").run(signed, resultId);
    const fetcher = vi.fn(async () => new Response(video)); vi.stubGlobal("fetch", fetcher);
    await download(entry); expect(fetcher.mock.calls[0][0].href).toBe(signed); expect(fs.readFileSync(destination)).toEqual(video);
  });
  it.each(["job", "library"].flatMap(entry => [true, false].map(succeeds => ({ entry, succeeds }))))("does not export an invalid old cache for $entry, refetch=$succeeds", async ({ entry, succeeds }) => {
    const oldCache = path.join(core.paths.outputsDir, "old-error.mp4"); fs.writeFileSync(oldCache, "<html>expired</html>");
    if (entry === "job") core.updateJob(jobId, { outputPath: oldCache });
    else db.db.prepare("UPDATE platform_results SET output_path=? WHERE id=?").run(oldCache, resultId);
    const before = target(entry);
    vi.stubGlobal("fetch", vi.fn(async () => succeeds ? new Response(video) : new Response("expired", { status: 403 })));
    if (succeeds) {
      await download(entry); expect(fs.readFileSync(destination)).toEqual(video); expect(target(entry).outputPath).not.toBe(oldCache);
    } else {
      await expect(download(entry)).rejects.toThrow("HTTP 403"); expect(target(entry)).toEqual(before);
      expect(fs.readFileSync(destination, "utf8")).toBe("USER FILE");
    }
    expect(fs.readFileSync(oldCache, "utf8")).toBe("<html>expired</html>");
    expect(fs.readdirSync(core.paths.outputsDir).some(name => name.endsWith(".part"))).toBe(false);
  });
  it.each(["job", "library"])("rechecks the %s source after staging an export, preserving a previous user file", async entry => {
    const cache = path.join(core.paths.outputsDir, "cached-original.mp4"); fs.writeFileSync(cache, video);
    if (entry === "job") core.updateJob(jobId, { outputPath: cache });
    else db.db.prepare("UPDATE platform_results SET output_path=? WHERE id=?").run(cache, resultId);
    const copyFile = fs.promises.copyFile.bind(fs.promises);
    vi.spyOn(fs.promises, "copyFile").mockImplementation(async (...args) => {
      await copyFile(...args);
      if (entry === "job") core.updateJob(jobId, { outputUrl: original.replace("original", "new-original") });
      else db.db.prepare("UPDATE platform_results SET output_url=? WHERE id=?").run(original.replace("original", "new-original"), resultId);
    });
    await expect(download(entry)).rejects.toThrow("下载期间");
    expect(fs.readFileSync(destination, "utf8")).toBe("USER FILE"); expect(fs.readFileSync(cache)).toEqual(video);
    expect(fs.readdirSync(directory).some(name => name.startsWith(".xinying-export-"))).toBe(false);
  });
  it("permits a legacy primary result's own canonical URL upgrade without accepting a different source", async () => {
    const preview = "https://test.bluemediacdn.com/vlc-toc/task/img2video/legacy_720p.mp4";
    core.recordJobExecutionState(jobId, { executionEngine: "web" }, { outputUrl: preview });
    const fetcher = vi.fn(async () => new Response(video)); vi.stubGlobal("fetch", fetcher);
    await core.exportResult(`job:${jobId}`, destination);
    expect(fetcher.mock.calls[0][0].href).toBe(preview.replace("_720p", ""));
    expect(fs.readFileSync(destination)).toEqual(video);
    expect(core.getResult(`job:${jobId}`).outputUrl).toBe(preview.replace("_720p", ""));
  });
  it("uses lightweight PK rechecks during chunked streaming instead of re-running full getResult scans", async () => {
    const getResultSpy = vi.spyOn(core, "getResult");
    const chunks = [video, Buffer.alloc(16 * 1024, 1), Buffer.alloc(16 * 1024, 2), Buffer.alloc(16 * 1024, 3)];
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(chunk);
          await new Promise(resolve => setTimeout(resolve, 220));
        }
        controller.close();
      },
    });
    const totalLength = chunks.reduce((sum, item) => sum + item.length, 0);
    const fetcher = vi.fn(async () => new Response(stream, { headers: { "content-type": "video/mp4", "content-length": String(totalLength) } }));
    vi.stubGlobal("fetch", fetcher);
    await core.exportResult(resultId, destination);
    // Initial lookup + final post-download refresh only; never once per 200ms chunk.
    expect(getResultSpy.mock.calls.length).toBeLessThanOrEqual(2);
    expect(fs.statSync(destination).size).toBe(totalLength);
  });
});
