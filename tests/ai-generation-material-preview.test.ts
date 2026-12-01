import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import type { AiGenerationPlan, AiGenerationPlanInput } from "../src/shared/ai-contracts";
import type { AiMediaReader } from "../src/main/ai/media";

describe("saved generation material local preview", () => {
  let root: string, content: string, id: string, projectId: string;
  let db: XinyingDatabase, core: XinyingService, store: AiStore, workspace: AiWorkspaceService, plans: AiGenerationPlanService;
  let input: AiGenerationPlanInput, plan: AiGenerationPlan, media: AiMediaReader;
  const decoded = { mimeType: "image/jpeg" as const, data: "bG9jYWwtcHJldmlldy1vbmx5", width: 180, height: 320, originalWidth: 720, originalHeight: 1280, warnings: [] };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-plan-material-")); content = path.join(root, "content"); fs.mkdirSync(content);
    const paths = createAppPaths(path.join(root, "data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "本地方案预览", modelName: "Seedance 2.5 全能参考", platformWorkspaceId: "space", platformProjectId: "catalog",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" }); projectId = project.id;
    store = new AiStore(db, { available: () => false, encrypt: text => text, decrypt: text => text }); id = store.create(project.id).conversation.id;
    media = { image: vi.fn().mockResolvedValue(decoded), probe: vi.fn().mockResolvedValue({ kind: "audio", format: "wav", durationSeconds: 2, warnings: [] }),
      frame: vi.fn(), endpoint: vi.fn().mockResolvedValue({ ...decoded, endpoint: "first", extraction: "first-decoded-frame" }) };
    workspace = new AiWorkspaceService(store, db, undefined, media); workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    plans = new AiGenerationPlanService(store, workspace, core);
    const files = ["参考.png", "动作.mp4", "声音.wav"].map(name => { const file = path.join(content, name); fs.writeFileSync(file, `synthetic ${name}`); return file; });
    input = { prompt: "  @图1 @视频1 @音频1\r\n保持原文", count: 3, materials: files.map(file => ({ kind: "file", path: file, containsPerson: false })) };
    plan = plans.save(id, input, 0);
  });
  afterEach(async () => { await workspace.drainPending(); db.close(); vi.restoreAllMocks(); /* Retain synthetic profiles for diagnosis. */ });
  const preview = (index = 0, signal?: AbortSignal, owner?: () => void) => plans.previewMaterial(id, { requestId: randomUUID(), revision: plan.revision, materialIndex: index }, signal, owner);
  it("reads only the selected saved image without cloud/upload permission or mutating the workbench", async () => {
    const before = core.getProject(projectId), grant = store.getConversation(id).workspace;
    expect(media.image).not.toHaveBeenCalled();
    const result = await preview();
    expect(result).toMatchObject({ planId: plan.id, revision: 1, materialIndex: 0, label: "@图1", path: plan.sources[0].path, kind: "image", image: decoded });
    expect(media.image).toHaveBeenCalledOnce(); expect(media.probe).not.toHaveBeenCalled(); expect(media.endpoint).not.toHaveBeenCalled();
    expect(core.getProject(projectId)).toEqual(before); expect(core.listReferences(projectId)).toEqual([]); expect(core.listJobs()).toEqual([]);
    expect(store.getConversation(id).workspace).toEqual(grant); expect(store.generationPlan(id)).toEqual(plan);
  });
  it("previews a video's first decoded frame, not all frames, a cloud call or a portrait audit", async () => {
    const result = await preview(1);
    expect(result).toMatchObject({ label: "@视频1", kind: "video", image: { endpoint: "first", extraction: "first-decoded-frame" } });
    expect(media.endpoint).toHaveBeenCalledWith(expect.any(String), "first", expect.any(AbortSignal));
    expect(media.image).not.toHaveBeenCalled(); expect(media.frame).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("only probes an audio reference and never transcribes or decodes a picture", async () => {
    const result = await preview(2); expect(result).toMatchObject({ label: "@音频1", kind: "audio", media: { format: "wav", durationSeconds: 2 } });
    expect(result.image).toBeUndefined(); expect(media.probe).toHaveBeenCalledOnce(); expect(media.image).not.toHaveBeenCalled();
  });
  it("can locally preview before selecting a heart session without creating one", async () => {
    const project = core.getProject(projectId), url = new URL(project.platformUrl); url.searchParams.delete("sessionId"); core.updateProject(projectId, { platformUrl: url.href });
    store.update(id, { generationTarget: { ...plan.target, platformUrl: url.href, sessionId: "" } });
    plan = plans.save(id, input, plan.revision); expect((await preview()).image).toBeDefined(); expect(core.listJobs()).toEqual([]);
  });
  it.each(["path", "cloudAnalysis", "approved", "projectId"])("rejects a renderer-provided %s field before decoding", async field => {
    await expect(plans.previewMaterial(id, { requestId: randomUUID(), revision: 1, materialIndex: 0, [field]: "not-accepted" } as any)).rejects.toThrow();
    expect(media.image).not.toHaveBeenCalled();
  });
  it.each([-1, 3, 50, 0.5])("rejects absent or invalid material index %s without media reads", async index => {
    await expect(preview(index)).rejects.toThrow(); expect(media.image).not.toHaveBeenCalled(); expect(media.probe).not.toHaveBeenCalled();
  });
  it("refuses stale revisions, missing source records, changed files and revoked access", async () => {
    await expect(plans.previewMaterial(id, { requestId: randomUUID(), revision: 2, materialIndex: 0 })).rejects.toThrow("已更新");
    const actual = vi.spyOn(store, "generationPlan").mockReturnValue({ ...plan, sources: [] }); await expect(preview()).rejects.toThrow("来源记录"); actual.mockRestore();
    fs.appendFileSync(plan.sources[0].path, "changed"); await expect(preview()).rejects.toThrow("源素材已变化");
    workspace.revoke(id); await expect(preview()).rejects.toThrow(); expect(media.image).not.toHaveBeenCalled();
  });
  it("does not download an authorized platform portrait or accept it as a local path", async () => {
    vi.spyOn(store, "generationPlan").mockReturnValue({ ...plan, manifest: { ...plan.manifest, materials: [{ kind: "platform-portrait", portraitId: "official" }] } });
    await expect(preview()).rejects.toThrow("平台人像引用不会自动下载"); expect(media.image).not.toHaveBeenCalled();
  });
  it.each(["source", "revision", "target", "grant", "owner", "cancel"] as const)("does not release a decoded picture after %s changes during the read", async changed => {
    let finish!: () => void; let entered!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(media.image).mockImplementation(async () => { entered(); await new Promise<void>(resolve => { finish = resolve; }); return decoded; });
    let owner = true; const controller = new AbortController();
    const running = preview(0, controller.signal, () => { if (!owner) throw Error("原页面已变化"); });
    const rejected = expect(running).rejects.toThrow(); await waiting;
    if (changed === "source") fs.appendFileSync(plan.sources[0].path, "changed while decoding");
    if (changed === "revision") plans.save(id, { ...input, prompt: "新方案" }, plan.revision);
    if (changed === "target") store.update(id, { targetRevision: 1 });
    if (changed === "grant") workspace.revoke(id);
    if (changed === "owner") owner = false;
    if (changed === "cancel") controller.abort();
    finish(); await rejected; expect(core.listJobs()).toEqual([]);
  });
  it("does not start a worker when already cancelled or the owner is invalid", async () => {
    const cancelled = new AbortController(); cancelled.abort(); await expect(preview(0, cancelled.signal)).rejects.toThrow("已停止");
    await expect(preview(0, undefined, () => { throw Error("页面已关闭"); })).rejects.toThrow("已关闭"); expect(media.image).not.toHaveBeenCalled();
  });
  it("waits for actual decoder settlement on shutdown instead of treating abort as completion", async () => {
    let finish!: () => void, entered!: () => void;
    const waiting = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(media.image).mockImplementation(async () => { entered(); await new Promise<void>(resolve => { finish = resolve; }); return decoded; });
    const running = preview(), rejected = expect(running).rejects.toThrow(); await waiting;
    let drained = false; const drain = workspace.drainPending().then(() => { drained = true; });
    await Promise.resolve(); expect(drained).toBe(false); finish(); await rejected; await drain; expect(drained).toBe(true);
  });
});
