import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiRuntime } from "../src/main/ai/runtime";
import { AiDirectorService } from "../src/main/ai/service";
import { attachmentReferenceLabels, parseChatImageReference } from "../src/shared/ai-chat-references";
import { canonicalizePromptMaterialReferences } from "../src/shared/media";

describe("chat generated image → original reference attachment", () => {
  let root: string, content: string, db: XinyingDatabase, core: XinyingService, store: AiStore, ai: AiDirectorService;
  let id: string, submissionId: string, results: string[], image: Buffer, secondImage: Buffer;
  const expected = () => (store.getConversation(id).draftAttachments ?? []).map(item => item.id);
  const bytesFor = (resultId: string) => core.getResult(resultId).outputUrl.includes("reference-2.png") ? secondImage : image;
  const reference = (index = 0, check = () => {}) => ai.referenceChatImage(id, submissionId, results[index], expected(), check);
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-chat-reference-")); content = path.join(root, "content"); fs.mkdirSync(content);
    const paths = createAppPaths(path.join(root, "app")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "原图引用", platformProjectId: "catalog", platformWorkspaceId: "team", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" });
    store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }); id = store.create(project.id).conversation.id;
    const runtime = new AiRuntime(path.join(root, "private-engine")); runtime.launch = vi.fn(() => { throw Error("No model"); });
    ai = new AiDirectorService(store, runtime, undefined, core, null);
    ai.workspace.grant(id, { root: content, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    store.update(id, { draft: "把图一的场景与图二的色彩结合，保留此草稿" });
    ai.configureGenerationExecution(core, { ensureAppReady: async () => ({ ready: true }), timeoutMs: 1000, sleep: async () => {
      for (const job of core.listJobsByKind("generation")) core.recordJobExecutionState(job.id,
        { executionEngine: "official-mcp", officialReceipt: { taskId: 1, projectId: "remote", contextSessionId: "session", conversationScope: "pro-local" } }, { status: "running", platformTaskId: "official:1" });
    } });
    const plan = ai.generationPlans!.save(id, { prompt: "隔离测试", count: 1, materials: [], settings: { mode: "image-generation", modelName: "GPT Image 2.5 Sunburst", resolution: "2K", networkEnabled: false, smartBalance: false } }, 0);
    submissionId = ai.generationSubmissions!.start(id, plan.revision, true).id; await ai.generationSubmissions!.drain();
    const job = core.listJobsByKind("generation")[0];
    core.recordJobExecutionState(job.id, { officialOutputs: [1, 2].map(index => ({ url: `https://media.bluemediacdn.com/reference-${index}.png`, mediaKind: "image" })) });
    core.updateJob(job.id, { status: "completed", outputUrl: "https://media.bluemediacdn.com/reference-1.png", completedAt: new Date().toISOString() });
    await Promise.resolve();
    results = store.message(id, submissionId).generationDelivery!.results.map(item => item.id);
    image = await sharp({ create: { width: 32, height: 24, channels: 3, background: "#6599aa" } }).png().toBuffer();
    secondImage = await sharp({ create: { width: 32, height: 24, channels: 3, background: "#bb7755" } }).png().toBuffer();
    vi.stubGlobal("fetch", vi.fn(async value => {
      const bytes = String(value).includes("reference-2.png") ? secondImage : image;
      return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png", "content-length": String(bytes.length) } });
    }));
  });
  afterEach(async () => { await ai.shutdown(); db.close(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    if (path.dirname(root) === fs.realpathSync(os.tmpdir()) && path.basename(root).startsWith("xinying-chat-reference-")) fs.rmSync(root, { recursive: true, force: true }); });

  it("imports exact originals, persists their IDs, analyses both by label, and keeps generation material order", async () => {
    const before = store.getConversation(id), count = core.listJobs().length;
    await reference(1); const changed = (await reference(0))!;
    expect(changed.draftAttachments!.map(item => item.generatedResult?.resultId)).toEqual([results[1], results[0]]);
    for (const item of changed.draftAttachments!) { expect(fs.readFileSync(item.path)).toEqual(bytesFor(item.generatedResult!.resultId)); expect(path.dirname(item.path)).toBe(path.join(content, "心影参考图")); }
    expect(attachmentReferenceLabels(changed.draftAttachments!)).toEqual(["@图1", "@图2"]);
    // Unit runner has no compiled worker beside TS sources. Actual isolated
    // Electron coverage below exercises the production worker; decode real
    // imported bytes with sharp here rather than substituting file metadata.
    vi.spyOn(ai.workspace, "viewImage").mockImplementation(async (_id, file) => {
      const decoded = await sharp(fs.readFileSync(file)).jpeg().toBuffer({ resolveWithObject: true });
      return { path: file, data: decoded.data.toString("base64"), mimeType: "image/jpeg", width: 32, height: 24, originalWidth: 32, originalHeight: 24, warnings: [] };
    });
    const prepared = await ai.attachments.prepare(id, ai.attachments.forSend(id), new AbortController().signal);
    expect(prepared.images).toHaveLength(2); expect(prepared.context).toContain('"referenceLabel":"@图1"'); expect(prepared.context).toContain("图1/图一");
    const next = ai.generationPlans!.save(id, { prompt: "参考图一的场景与参考图二的色彩", count: 1, materials: changed.draftAttachments!.map(item => ({ kind: "file", path: item.path, role: "other" })), settings: { mode: "image-generation", modelName: "GPT Image 2.5 Sunburst", resolution: "2K" } }, 1);
    expect(next.manifest.materials.map(item => item.kind === "file" ? item.path : "")).toEqual(changed.draftAttachments!.map(item => item.path));
    expect(next.materialLabels).toEqual(["@图1", "@图2"]); expect(canonicalizePromptMaterialReferences(next.manifest.prompt)).toContain("参考@图1");
    expect(store.getConversation(id).draft).toBe(before.draft); expect(store.getConversation(id).workspace).toEqual(before.workspace);
    expect(core.listJobs()).toHaveLength(count); expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("deduplicates repeat drops and renumbers after reorder/remove without changing original bytes", async () => {
    await reference(); const one = store.getConversation(id); await reference(); expect(store.getConversation(id).draftAttachments).toEqual(one.draftAttachments);
    expect(fetch).toHaveBeenCalledOnce(); await reference(1);
    const ids = expected(); ai.attachments.reorder(id, { expectedIds: ids, attachmentIds: [...ids].reverse() });
    expect(ai.attachments.forSend(id).map(item => item.generatedResult?.resultId)).toEqual([results[1], results[0]]);
    ai.attachments.remove(id, ids[0]); expect(attachmentReferenceLabels(ai.attachments.forSend(id))).toEqual(["@图1"]);
    for (const item of one.draftAttachments!) expect(fs.readFileSync(item.path)).toEqual(bytesFor(item.generatedResult!.resultId));
  });
  it("reuses an available local original instead of downloading a preview or requesting the network", async () => {
    const original = path.join(core.paths.outputsDir, "original.png"); fs.writeFileSync(original, image);
    db.db.prepare("UPDATE platform_results SET output_path = ? WHERE id = ?").run(original, results[0]);
    const changed = await reference(); expect(fs.readFileSync(changed!.draftAttachments![0].path)).toEqual(image); expect(fetch).not.toHaveBeenCalled();
  });
  it("references this chat's older source project without changing its current project binding", async () => {
    const before = store.getConversation(id), target = core.createProject({ name: "后来选的项目" });
    store.update(id, { projectId: target.id });
    const changed = await ai.referenceChatMedia(id, submissionId, results[0], [], () => {});
    expect(changed!.projectId).toBe(target.id); expect(store.getConversation(id).projectId).toBe(target.id);
    expect(changed!.draft).toBe(before.draft); expect(changed!.workspace).toEqual(before.workspace);
    expect(changed!.draftAttachments![0].generatedResult).toMatchObject({ submissionId, resultId: results[0] });
    expect(fs.readFileSync(changed!.draftAttachments![0].path)).toEqual(bytesFor(results[0]));
    expect(path.dirname(changed!.draftAttachments![0].path)).toBe(path.join(content, "心影对话素材"));
    const foreign = store.create(target.id).conversation.id;
    await expect(ai.referenceChatMedia(foreign, submissionId, results[0], [], () => {})).rejects.toThrow("不属于");
  });
  it("copies owned generated video as an attachment without treating it as an image or asserting person review", async () => {
    const plan = ai.generationPlans!.save(id, { prompt: "隔离视频", count: 1, materials: [], settings: { mode: "text-to-video", modelName: "Seedance 2.5 全能参考", duration: 5, resolution: "720p" } }, 1);
    submissionId = ai.generationSubmissions!.start(id, plan.revision, true).id; await ai.generationSubmissions!.drain();
    const job = core.generationBatchForRequest(ai.generationSubmissions!.latest(id)!.requestId)!.jobs[0];
    core.recordJobExecutionState(job.id, { officialOutputs: [{ url: "https://media.bluemediacdn.com/owned.mp4", mediaKind: "video" }] }, { status: "completed", outputUrl: "https://media.bluemediacdn.com/owned.mp4" });
    await Promise.resolve();
    const delivery = store.message(id, submissionId).generationDelivery!, video = delivery.results.find(item => item.mediaKind === "video")!;
    expect(video).toBeDefined();
    // Byte-copy fixture only. The import is not an audio/video analysis or a
    // no-person verdict; inspection/authorization remains on the later send.
    const bytes = Buffer.from("owned container copy fixture"), file = path.join(core.paths.outputsDir, "owned.mp4"); fs.writeFileSync(file, bytes);
    db.db.prepare("UPDATE platform_results SET output_path = ? WHERE id = ?").run(file, video.id);
    await expect(ai.referenceChatImage(id, submissionId, video.id, [], () => {})).rejects.toThrow("只有原图");
    const changed = await ai.referenceChatMedia(id, submissionId, video.id, [], () => {}), attachment = changed!.draftAttachments![0];
    expect(attachment.kind).toBe("video"); expect(attachment.generatedResult?.resultId).toBe(video.id);
    expect(attachment).not.toHaveProperty("containsPerson"); expect(fs.readFileSync(attachment.path)).toEqual(bytes); expect(fetch).not.toHaveBeenCalled();
  });
  it("requires existing write permission, rejects stale drafts and does not widen grants", async () => {
    const before = store.getConversation(id); ai.workspace.grant(id, { ...before.workspace!, mode: "read-only" });
    await expect(reference()).rejects.toThrow("读写"); expect(fetch).not.toHaveBeenCalled(); expect(fs.existsSync(path.join(content, "心影参考图"))).toBe(false);
    await expect(ai.referenceChatImage(id, submissionId, results[0], ["foreign"], () => {})).rejects.toThrow("草稿已变化");
    expect(store.getConversation(id).draftAttachments).toBeUndefined();
  });
  it("rejects foreign chat/submission/result IDs and arbitrary URLs before writing or downloading", async () => {
    const other = store.create(store.getConversation(id).projectId).conversation.id;
    await expect(ai.referenceChatImage(other, submissionId, results[0], [], () => {})).rejects.toThrow("不属于");
    await expect(ai.referenceChatImage(id, submissionId, "https://evil.invalid/preview.png", [], () => {})).rejects.toThrow("不存在");
    expect(fetch).not.toHaveBeenCalled(); expect(fs.existsSync(path.join(content, "心影参考图"))).toBe(false);
  });
  it.each(["draft", "grant", "window", "cancel"])("stops an in-flight import on %s changes and leaves no partial attachment", async action => {
    let enter!: () => void, finish!: (response: Response) => void, trusted = true;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    vi.mocked(fetch).mockImplementation(() => { enter(); return new Promise(resolve => { finish = resolve; }); });
    const pending = reference(0, () => { if (!trusted) throw Error("window changed"); }); await entered;
    await expect(reference(1)).rejects.toThrow("等待");
    if (action === "draft") store.update(id, { draftAttachments: [] });
    // A genuinely changed identity/order, not a no-op empty snapshot.
    if (action === "draft") { const text = path.join(content, "late.txt"); fs.writeFileSync(text, "new"); store.update(id, { draftAttachments: [{ id: "late", path: text, name: "late.txt", kind: "text", sourceVersion: "changed", size: 3 }] }); }
    if (action === "grant") ai.workspace.revoke(id);
    if (action === "window") trusted = false;
    if (action === "cancel") ai.cancelProjectMedia(id);
    finish(new Response(new Uint8Array(image), { headers: { "content-type": "image/png" } })); await expect(pending).rejects.toThrow();
    expect((store.getConversation(id).draftAttachments ?? []).every(item => !item.generatedResult)).toBe(true);
    const files = fs.readdirSync(path.join(content, "心影参考图")); expect(files).toEqual([]); expect(fetch).toHaveBeenCalledOnce();
  });
  it("rejects a symlinked reference directory rather than writing through it", async () => {
    fs.symlinkSync(core.paths.outputsDir, path.join(content, "心影参考图"), process.platform === "win32" ? "junction" : "dir");
    await expect(reference()).rejects.toThrow("跳转"); expect(fetch).not.toHaveBeenCalled();
  });
  it("accepts only bounded ID-only native drag payloads", () => {
    const value = { conversationId: id, submissionId, resultId: results[0] };
    expect(parseChatImageReference(JSON.stringify(value))).toEqual(value);
    for (const invalid of [{ ...value, url: "https://evil.invalid" }, { ...value, conversationId: "other" }, [], null]) expect(() => parseChatImageReference(JSON.stringify(invalid))).toThrow();
    expect(() => parseChatImageReference("x".repeat(1001))).toThrow();
  });
});
