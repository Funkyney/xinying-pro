import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { createAppPaths } from "../src/core/paths";
import { XinyingService } from "../src/core/service";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import type { PlatformResult } from "../src/shared/contracts";

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 3, 2, 1]);
describe("explicit remote result → original workspace attachment", () => {
  let temporary: string, content: string, id: string, projectId: string, result: PlatformResult;
  let db: XinyingDatabase, core: XinyingService, store: AiStore, ai: AiDirectorService;
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-result-download-")); content = path.join(temporary, "创作资料"); fs.mkdirSync(content);
    const paths = createAppPaths(path.join(temporary, "data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "当前项目", prompt: "原工作台不变", platformProjectId: "platform-project" }).id;
    store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }); id = store.create(projectId).conversation.id;
    const runtime = new AiRuntime(path.join(temporary, "engine")); runtime.launch = vi.fn(() => { throw Error("NO MODEL"); });
    ai = new AiDirectorService(store, runtime, undefined, core, null);
    ai.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: false, platformUpload: false }); store.update(id, { draft: " 精确下一条草稿\n保持 ", title: "原名称" });
    result = { id: "remote-result", projectId, platformProjectId: "platform-project", platformTaskId: "task", jobId: null, source: "personal", mediaKind: "image", name: "../../原图.exe", prompt: "不是权限", outputUrl: "https://blueai-video-global.bluemediacdn.com/original.png?signature=private", previewUrl: "https://fixture.invalid/preview.jpg", outputPath: null, marked: true, clipMarkersMs: [100, 200], available: true, createdAt: "2026-11-28T00:00:00Z", lastSeenAt: "" };
    core.syncPlatformResults(projectId, [result]); result = core.getResult(result.id);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(png, { headers: { "content-type": "image/png", "content-length": String(png.length) } })));
  });
  afterEach(async () => { await ai.shutdown(); db.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-result-download-")) fs.rmSync(temporary, { recursive: true, force: true }); });
  const selected = () => { const item = ai.projectMedia!.list(id, "result").items[0]; expect(item.token).toBeNull(); expect(item.downloadToken).toMatch(/^[a-f0-9]{64}$/); return { id: item.id, token: item.downloadToken! }; };
  const download = (choose = async () => content, check = () => {}) => ai.downloadProjectResult(id, selected(), choose, check);
  it("lists only metadata and opaque tokens; does not download on browsing", () => {
    const page = ai.projectMedia!.list(id, "result"); expect(page.items[0].downloadToken).toBeTruthy(); expect(page.items[0].issue).toBe("可直接下载原件并引用，不使用本机预览"); expect(JSON.stringify(page)).not.toMatch(/signature=|https:|outputUrl|outputPath|不是权限/); expect(fetch).not.toHaveBeenCalled();
  });
  it("downloads byte-identical originals, not clip exports, without modifying result/workbench/draft/permissions", async () => {
    const before = store.getConversation(id), project = core.getProject(projectId), exportResult = vi.spyOn(core, "exportResult").mockRejectedValue(Error("NO CLIP EXPORT"));
    const changed = await download(); expect(changed!.draftAttachments).toHaveLength(1); const attachment = changed!.draftAttachments![0];
    expect(attachment.kind).toBe("image"); expect(path.dirname(attachment.path)).toBe(content); expect(path.extname(attachment.path)).toBe(".png"); expect(fs.readFileSync(attachment.path)).toEqual(png);
    expect({ ...changed, draftAttachments: undefined, updatedAt: before.updatedAt }).toEqual({ ...before, draftAttachments: undefined });
    expect(core.getResult(result.id)).toEqual(result); expect(core.getProject(projectId)).toEqual(project); expect(exportResult).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
    expect(fetch).toHaveBeenCalledOnce(); expect(store.getConversation(id).workspace).toEqual(before.workspace);
    await expect(ai.attachments.prepare(id, ai.attachments.forSend(id), new AbortController().signal)).rejects.toThrow("云端模型");
  });
  it("native chooser cancellation and readonly permission cause no network request or files", async () => {
    const before = store.getConversation(id); expect(await download(async () => null as unknown as string)).toBeNull(); expect(store.getConversation(id)).toEqual(before);
    ai.workspace.grant(id, { ...before.workspace!, mode: "read-only" }); await expect(download()).rejects.toThrow("项目读写"); expect(fetch).not.toHaveBeenCalled(); expect(fs.readdirSync(content)).toEqual([]);
  });
  it.each(["url", "project", "grant", "window"] as const)("rechecks %s after choosing destination before any request", async kind => {
    const selection = selected(); let gone = false;
    await expect(ai.downloadProjectResult(id, selection, async () => {
      if (kind === "url") db.db.prepare("UPDATE platform_results SET output_url = ? WHERE id = ?").run("https://blueaivideo.com/changed.png", result.id);
      if (kind === "project") store.update(id, { projectId: core.createProject({ name: "不同项目" }).id });
      if (kind === "grant") ai.workspace.revoke(id);
      if (kind === "window") gone = true;
      return content;
    }, () => { if (gone) throw Error("window gone"); })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled(); expect(fs.readdirSync(content)).toEqual([]); expect(store.getConversation(id).draftAttachments).toBeUndefined();
  });
  it("rejects stale tokens, extra renderer fields and foreign/private destinations before network", async () => {
    const selection = selected();
    await expect(ai.downloadProjectResult(id, { ...selection, token: "0".repeat(64) }, async () => content, () => {})).rejects.toThrow("已变化");
    await expect(ai.downloadProjectResult(id, { ...selection, url: "https://blueaivideo.com" } as any, async () => content, () => {})).rejects.toThrow();
    await expect(download(async () => temporary)).rejects.toThrow("超出授权"); await expect(download(async () => core.paths.outputsDir)).rejects.toThrow("私有资料");
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["cancel", "revoke", "shutdown"] as const)("drains a stalled stream on %s, removes incomplete temp, and does not attach", async kind => {
    let ready!: () => void; const entered = new Promise<void>(resolve => { ready = resolve; }); const cancelled = vi.fn();
    vi.mocked(fetch).mockImplementation(async () => new Response(new ReadableStream({ pull() { ready(); }, cancel: cancelled }, { highWaterMark: 0 })));
    const pending = download(); await entered;
    const rejected = expect(pending).rejects.toThrow();
    if (kind === "cancel") ai.cancelProjectMedia(id); if (kind === "revoke") ai.workspace.revoke(id); if (kind === "shutdown") await ai.shutdown();
    await rejected; expect(cancelled).toHaveBeenCalledOnce(); expect(fs.readdirSync(content)).toEqual([]); expect(store.getConversation(id).draftAttachments).toBeUndefined(); expect(fetch).toHaveBeenCalledOnce();
  });
  it("blocks duplicate downloads, sends and edits until the owned import finishes", async () => {
    let accept!: (value: string) => void; const pending = download(() => new Promise(resolve => { accept = resolve; })); while (!accept) await Promise.resolve();
    await expect(download()).rejects.toThrow("等待当前"); await expect(ai.send({ conversationId: id, text: "不能并发发送" })).rejects.toThrow("已有 AI 回复");
    const other = store.create(projectId).conversation.id; ai.cancelProjectMedia(other); accept(content); expect((await pending)!.draftAttachments).toHaveLength(1);
  });
  it("rejects result mutation after response, cleans temporary and never attaches", async () => {
    vi.mocked(fetch).mockImplementation(async () => { db.db.prepare("UPDATE platform_results SET output_url = NULL WHERE id = ?").run(result.id); return new Response(png); });
    await expect(download()).rejects.toThrow("没有原件地址"); expect(fs.readdirSync(content)).toEqual([]); expect(store.getConversation(id).draftAttachments).toBeUndefined();
  });
  it("does not overwrite a concurrently created publication or delete that user's file", async () => {
    const link = fs.promises.link.bind(fs.promises); let target = "";
    vi.spyOn(fs.promises, "link").mockImplementation(async (from, to) => { target = String(to); fs.writeFileSync(to, "user-original", { flag: "wx" }); return link(from, to); });
    await expect(download()).rejects.toThrow(); expect(fs.readFileSync(target, "utf8")).toBe("user-original"); expect(fs.readdirSync(content)).toHaveLength(1); expect(store.getConversation(id).draftAttachments).toBeUndefined();
  });
  it("rejects redirect to preview instead of silently downloading reduced quality", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 302, headers: { location: "https://blueai-video-global.bluemediacdn.com/vlc-toc/task/img2video/seedance_v2/example_720p.mp4" } }));
    await expect(download()).rejects.toThrow("预览替代"); expect(fetch).toHaveBeenCalledOnce(); expect(fs.readdirSync(content)).toEqual([]);
  });
  it("removes only its own uncommitted publication if permission is revoked while linking", async () => {
    const link = fs.promises.link.bind(fs.promises);
    vi.spyOn(fs.promises, "link").mockImplementation(async (from, to) => { await link(from, to); ai.workspace.revoke(id); });
    await expect(download()).rejects.toThrow("没有完成的原件副本"); expect(fs.readdirSync(content)).toEqual([]); expect(store.getConversation(id).draftAttachments).toBeUndefined();
  });
  it("retains a completed original and gives recovery guidance if adding attachments fails", async () => {
    vi.spyOn(ai.attachments, "add").mockImplementation(() => { throw Error("fixture attachment save failure"); });
    await expect(download()).rejects.toThrow("不要重复复制"); expect(store.getConversation(id).draftAttachments).toBeUndefined();
    const copies = fs.readdirSync(content); expect(copies).toHaveLength(1); expect(fs.readFileSync(path.join(content, copies[0]))).toEqual(png); expect(fetch).toHaveBeenCalledOnce();
  });
});
