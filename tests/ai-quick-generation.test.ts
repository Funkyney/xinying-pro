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
import { AiAttachmentService } from "../src/main/ai/attachments";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";
import { AiQuickGeneration, aiQuickGenerationSchema } from "../src/main/ai/quick-generation";
import { defaultQuickOptions, quickOptionsIssue, quickPlanInput, type AiQuickGenerationInput } from "../src/shared/ai-quick-generation";
import type { AiGenerationSubmission } from "../src/shared/ai-contracts";
import { SEEDANCE_25_EDITIONS, XINYING_IMAGE_PROFILES } from "../src/shared/model-profiles";

describe("quick chat → the existing official MCP plan/confirmation (no model or network)", () => {
  let root: string, db: XinyingDatabase, core: XinyingService, store: AiStore, workspace: AiWorkspaceService, attachments: AiAttachmentService;
  let plans: AiGenerationPlanService, submissions: AiGenerationSubmissionService, quick: AiQuickGeneration, conversationId: string, projectId: string;
  const event = vi.fn();
  const input = (patch: Partial<AiQuickGenerationInput> = {}): AiQuickGenerationInput => ({ conversationId, requestId: randomUUID(), text: "  @图1 保留人物；@图2 参考配色。\n原文不改写  ", attachmentIds: [], expectedRevision: 0, options: defaultQuickOptions("text-image"), ...patch });
  const run = (value: AiQuickGenerationInput, guard = () => {}) => quick.run(value, new AbortController().signal, guard);
  const add = (name: string) => { const file = path.join(root, name); fs.writeFileSync(file, name); return attachments.add(conversationId, [file]).draftAttachments!.at(-1)!; };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-quick-"));
    const paths = createAppPaths(path.join(root, "data")); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "快捷生成夹具", prompt: "原草稿", smartBalance: true, networkEnabled: true, draftMode: true,
      platformWorkspaceId: "team", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=official-session" }).id;
    store = new AiStore(db, { available: () => false, encrypt() { throw Error("No credentials"); }, decrypt() { throw Error("No credentials"); } });
    conversationId = store.create(projectId).conversation.id; workspace = new AiWorkspaceService(store, db);
    workspace.grant(conversationId, { root, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    attachments = new AiAttachmentService(store, workspace); plans = new AiGenerationPlanService(store, workspace, core);
    submissions = new AiGenerationSubmissionService(store, workspace, plans, core, { ensureAppReady: async () => { throw Error("No platform"); } });
    submissions.setConfirmation(async () => false);
    event.mockClear(); quick = new AiQuickGeneration(store, workspace, attachments, plans, submissions, event);
  });
  afterEach(async () => {
    await submissions.shutdown(); await workspace.drainPending(); vi.restoreAllMocks(); db.close();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-quick-")) fs.rmSync(root, { recursive: true, force: true });
  });
  it.each(XINYING_IMAGE_PROFILES)("offers a valid explicit image menu for $name", profile => {
    const options = { ...defaultQuickOptions("text-image"), modelName: profile.name, aspectRatio: profile.aspectRatios[0], resolution: profile.resolutions[0] };
    expect(quickOptionsIssue(options)).toBeNull(); expect(quickPlanInput("一朵花", options, []).settings?.mode).toBe("image-generation");
  });
  it.each(SEEDANCE_25_EDITIONS)("keeps $label, video fields and explicit toggles without project inheritance", edition => {
    const options = { ...defaultQuickOptions("video"), modelName: edition.modelName };
    const value = quickPlanInput("文生视频", options, []);
    expect(value.settings).toMatchObject({ modelName: edition.modelName, mode: "text-to-video", smartBalance: false, promptOptimizer: false, draftMode: false, networkEnabled: false, autoPortraitAudit: true });
  });
  it("archives ordered original references without cloud analysis; cancellation retains drafts and creates no jobs", async () => {
    const a = add("second.png"), b = add("first.png"), value = input({ attachmentIds: [a.id, b.id], options: defaultQuickOptions("reference-image") });
    store.update(conversationId, { draft: value.text });
    const before = core.getProject(projectId), confirm = vi.fn(async () => false); submissions.setConfirmation(confirm);
    const result = await run(value);
    expect(result.status).toBe("cancelled"); expect(result.message).toContain("取消"); expect(confirm).toHaveBeenCalledTimes(1);
    expect(result.plan!.manifest.prompt).toBe(value.text); expect(result.plan!.manifest.materials.map(item => item.kind === "file" && item.path)).toEqual([a.path, b.path]);
    // Native image references retain their own official content review; do
    // not inject a Seedance-only video portrait-audit toggle into image tools.
    expect(result.plan!.manifest.settings).toMatchObject({ mode: "image-generation", modelName: value.options.modelName, autoPortraitAudit: false, smartBalance: false, networkEnabled: false, draftMode: false });
    expect(store.message(conversationId, value.requestId).attachments?.every(item => Boolean(item.archive?.sha256))).toBe(true);
    expect(store.getConversation(conversationId)).toMatchObject({ draft: value.text, draftAttachments: [a, b] });
    expect(core.getProject(projectId)).toEqual(before); expect(core.listJobs()).toEqual([]);
    expect(await run(value)).toMatchObject({ requestId: value.requestId, status: "cancelled" }); expect(confirm).toHaveBeenCalledTimes(1);
  });
  it("binds a successful request to one persisted submission and consumes only the submitted draft", async () => {
    const value = input({ text: "生成一张海报" }); store.update(conversationId, { draft: value.text });
    const request = vi.spyOn(submissions, "request").mockImplementation(async (id, revision, _signal, guard) => {
      guard?.(); const plan = plans.assertCurrent(id, revision), now = new Date().toISOString();
      const submission: AiGenerationSubmission = { id: randomUUID(), conversationId: id, planId: plan.id, planRevision: revision, requestId: randomUUID(), target: plan.target,
        count: 1, status: "running", stage: "preparing", authorizationJobIds: [], generationJobIds: [], jobs: [], authorizedAt: now, updatedAt: now, successBoundary: null, error: null };
      store.createSubmission(submission, plan); return submission;
    });
    const result = await run(value); expect(result.submission).not.toBeNull(); expect(result.status).toBe("submitted");
    expect(store.getConversation(conversationId).draft).toBe(""); expect(await run(value)).toEqual(result); expect(request).toHaveBeenCalledTimes(1);
    await expect(run({ ...value, text: "changed" })).rejects.toThrow("其他内容");
  });
  it("preserves a newer text edit during the confirmation dialog", async () => {
    const value = input({ text: "先前提示词" }); store.update(conversationId, { draft: value.text });
    submissions.setConfirmation(async () => { store.update(conversationId, { draft: "下一条，不得丢失" }); return false; });
    await run(value); expect(store.getConversation(conversationId).draft).toBe("下一条，不得丢失");
  });
  it("rechecks permission and target changes after native confirmation before any upload/job", async () => {
    const value = input();
    submissions.setConfirmation(async () => { store.update(conversationId, { targetRevision: 99 }); return true; });
    const result = await run(value); expect(result.submission).toBeNull(); expect(result.message).toContain("目标"); expect(core.listJobs()).toEqual([]);
  });
  it("replays a journal safely from an independent SQLite connection without native approval again", async () => {
    const value = input(), confirm = vi.fn(async () => false); submissions.setConfirmation(confirm);
    await run(value);
    const independent = new XinyingDatabase(core.paths.databasePath);
    try {
      const reopenedStore = new AiStore(independent, { available: () => false, encrypt: text => text, decrypt: text => text });
      const recovered = new AiQuickGeneration(reopenedStore, workspace, attachments, plans, submissions, event);
      expect((await recovered.run(value, new AbortController().signal, () => {})).status).toBe("cancelled"); expect(confirm).toHaveBeenCalledTimes(1);
    } finally { independent.close(); }
    expect(core.listJobs()).toEqual([]);
  });
  it("stops changed permissions or owner scope after saving, without requesting a paid submission", async () => {
    const value = input(), request = vi.spyOn(submissions, "request"); let changed = false;
    event.mockImplementationOnce(() => { changed = true; });
    const result = await run(value, () => { if (changed) throw Error("window changed"); });
    expect(result.message).toContain("window changed"); expect(result.submission).toBeNull(); expect(request).not.toHaveBeenCalled();
    event.mockReset();
  });
  it("rejects stale revisions, incompatible models and unexpected privileges before messages or jobs", async () => {
    await expect(run(input({ expectedRevision: 8 }))).rejects.toThrow("方案已变化");
    await expect(run(input({ options: { ...defaultQuickOptions("text-image"), modelName: "Seedance 2.5 全能参考" } }))).rejects.toThrow("对应");
    expect(aiQuickGenerationSchema.safeParse({ ...input(), confirm: true }).success).toBe(false);
    expect(aiQuickGenerationSchema.safeParse({ ...input(), target: { sessionId: "other" } }).success).toBe(false);
    expect(store.get(conversationId).messages).toEqual([]); expect(core.listJobs()).toEqual([]);
  });
  it("rejects silent attachment omission, documents as references, and uninspected video", async () => {
    const a = add("a.png"); await expect(run(input({ attachmentIds: [a.id] }))).rejects.toThrow("不使用附件");
    attachments.remove(conversationId, a.id); const document = add("notes.txt");
    await expect(run(input({ attachmentIds: [document.id], options: defaultQuickOptions("reference-image") }))).rejects.toThrow("只接受");
    attachments.remove(conversationId, document.id); const video = add("clip.mp4");
    expect(() => quickPlanInput("视频参考", defaultQuickOptions("video"), [video])).toThrow("人物情况");
    expect(quickPlanInput("视频参考", defaultQuickOptions("video"), [video], [{ attachmentId: video.id, containsPerson: true }]).materials).toEqual([{ kind: "file", path: video.path, containsPerson: true }]);
  });
  it("rejects unsupported draft/network settings instead of silently dropping them", () => {
    const options = defaultQuickOptions("video");
    expect(quickOptionsIssue({ ...options, draftMode: true } as typeof options)).toContain("480P");
    expect(quickOptionsIssue({ ...defaultQuickOptions("text-image"), networkEnabled: true })).toContain("联网");
  });
});
