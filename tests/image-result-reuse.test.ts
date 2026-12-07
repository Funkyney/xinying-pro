import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import type { ImageBackground, ResultReuseInput } from "../src/shared/contracts";
import { imageResultReuseIssue, resultReferenceReviewKey, resultReuseInput } from "../src/shared/result-reuse";

describe("image-result editing from immutable local source snapshots", () => {
  let root: string, db: XinyingDatabase, core: XinyingService;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-image-reuse-")); const paths = createAppPaths(root); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); });
  afterEach(() => { vi.restoreAllMocks(); db.close(); if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-image-reuse-")) fs.rmSync(root, { recursive: true, force: true }); });
  function source(withReferences = false, catalogBound = true, imageBackground?: ImageBackground, localHistory = false) {
    const project = core.createProject({ name: "原图片项目", prompt: "  原图片提示词。\n", modelName: imageBackground ? "GPT Image 2.5 Flare" : "GPT Image 2 稳定版", imageBackground, mode: "image-generation", aspectRatio: "16:9", resolution: "2K", autoPortraitAudit: true,
      networkEnabled: false, platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote&sessionId=original", platformWorkspaceId: catalogBound ? "space" : "", platformProjectId: catalogBound ? "catalog" : "" });
    if (withReferences) {
      for (const name of ["a.png", "b.png"]) fs.writeFileSync(path.join(root, name), name);
      const refs = core.addReferences(project.id, [path.join(root, "a.png"), path.join(root, "b.png")]);
      core.updateProject(project.id, { materialOrder: refs.map(item => `reference:${item.id}`).reverse() });
    }
    const job = core.submitGeneration(project.id);
    const receipt = localHistory ? { taskId: 201, projectId: "remote", contextSessionId: "original", conversationScope: "pro-local", targetVerification: "task-detail" }
      : { taskId: 201, eventId: 101, projectId: "remote", sessionId: "original" };
    core.recordJobExecutionState(job.id, { executionEngine: "official-mcp" });
    core.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialReceipt: receipt,
      officialAttempt: { state: "accepted", actor: crypto.createHash("sha256").update("fixture-client").digest("hex"), projectId: "remote", sessionId: "original" },
      officialOutputs: [{ url: "https://media.example/original.png", mediaKind: "image" }], officialUploadPending: { old: true },
    }, { status: "completed", platformTaskId: "official:201", outputUrl: "https://media.example/original.png" });
    db.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?").run(JSON.stringify({ ...core.getJob(job.id).parameters, aiApproval: "NEVER COPY" }), job.id);
    const result = core.listResults(project.id)[0];
    const input: ResultReuseInput = { requestId: crypto.randomUUID(), prompt: "  修改后的图片提示词。\n", modelName: project.modelName, mode: "image-generation", aspectRatio: "9:16", resolution: "2K",
      count: 2, duration: 12, audioEnabled: false, videoFormat: "mov", networkEnabled: false };
    return { project, job: core.getJob(job.id), result, input };
  }
  function image(name: string, bytes = 32) {
    const file = path.join(root, name), data = Buffer.alloc(bytes);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(data); fs.writeFileSync(file, data); return file;
  }
  it("requires a fresh explicit association review after every material/order or prompt change", () => {
    const s = source(true), input = { ...s.input, prompt: "@图1 人物，@图2 服装", referenceIds: s.job.references.map(ref => ref.id).reverse() };
    expect(() => core.previewResultReuse(s.result.id, input)).toThrow("确认素材引用");
    const reviewed = { ...input, referenceReview: resultReferenceReviewKey(s.result, input)! };
    expect(core.previewResultReuse(s.result.id, reviewed).detail).toContain(input.prompt);
    expect(() => core.submitResultReuse(s.result.id, { ...reviewed, prompt: `${input.prompt}。` })).toThrow("确认素材引用");
    expect(core.submitResultReuse(s.result.id, reviewed).jobs[0].references.map(ref => ref.id)).toEqual(input.referenceIds);
  });
  it("removes completed MCP tasks from the ledger but preserves exact editable results across restart", () => {
    const s = source(true);
    expect(core.removeJob(s.job.id).removedIds).toEqual([s.job.id]);
    expect(core.listJobs()).toEqual([]); expect(core.listJobSummaries()).toEqual([]);
    expect(core.listJobs(true).map(job => job.id)).toContain(s.job.id);
    const synced = core.syncPlatformResults(s.project.id, [{ ...s.result, id: "remote-alias", jobId: null }]);
    expect(synced.map(result => result.id)).toEqual([s.result.id]);
    expect(core.getResult(s.result.id).jobId).toBe(s.job.id);
    expect(s.job.references.every(ref => fs.existsSync(ref.filePath))).toBe(true);
    db.close(); db = new XinyingDatabase(core.paths.databasePath); core = new XinyingService(db, core.paths);
    expect(core.listJobs()).toEqual([]); expect(imageResultReuseIssue(core.getResult(s.result.id))).toBeNull();
    expect(core.submitResultReuse(s.result.id, s.input).jobs).toHaveLength(2);
  });
  it("prepares result-reuse bytes asynchronously without synchronous copy/read fallback", async () => {
    const s = source(true), copy = vi.spyOn(fs, "copyFileSync"), read = vi.spyOn(fs, "readSync");
    const batch = await core.submitResultReuseAsync(s.result.id, s.input);
    expect(batch.count).toBe(2); expect(copy).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
    expect((await core.submitResultReuseAsync(s.result.id, s.input)).deduplicated).toBe(true);
  });
  it("uses an explicitly selected destination while preserving source assets and rejects stale bindings", () => {
    const s = source(true), target = core.createProject({ name: "新目标", platformUrl: "https://blueaivideo.com/avpAgent?projectId=another&sessionId=new-session" });
    const input = { ...s.input, targetProjectId: target.id, targetPlatformUrl: target.platformUrl };
    const preview = core.previewResultReuse(s.result.id, input);
    expect(preview.detail).toContain("新目标"); expect(preview.detail).toContain("sessionId=new-session");
    const batch = core.submitResultReuse(s.result.id, input, preview.fingerprint);
    expect(batch.jobs.every(job => job.projectId === target.id && job.references.every(ref => ref.projectId === target.id))).toBe(true);
    expect(batch.jobs[0].parameters.platformUrl).toBe(target.platformUrl);
    expect(core.getJob(s.job.id)).toEqual(s.job);
    core.updateProject(target.id, { platformUrl: "https://blueaivideo.com/avpAgent?projectId=another&sessionId=changed" });
    expect(() => core.submitResultReuse(s.result.id, { ...input, requestId: crypto.randomUUID() })).toThrow("目标已变化");
  });
  it("abandons async preparation when the editor is no longer valid", async () => {
    const s = source(true);
    await expect(core.submitResultReuseAsync(s.result.id, s.input, undefined, () => false)).rejects.toThrow("窗口已失效");
    expect(core.listJobs()).toHaveLength(1);
  });
  it("rejects a destination changed during asynchronous media preparation without enqueuing", async () => {
    const s = source(true), target = core.createProject({ name: "异步目标", platformUrl: "https://blueaivideo.com/avpAgent?projectId=other&sessionId=first" });
    const input = { ...s.input, targetProjectId: target.id, targetPlatformUrl: target.platformUrl };
    const copy = fs.promises.copyFile.bind(fs.promises);
    vi.spyOn(fs.promises, "copyFile").mockImplementationOnce(async (...args) => {
      await copy(...args);
      core.updateProject(target.id, { platformUrl: "https://blueaivideo.com/avpAgent?projectId=other&sessionId=second" });
    });
    await expect(core.submitResultReuseAsync(s.result.id, input)).rejects.toThrow("目标已变化");
    expect(core.listJobs()).toHaveLength(1);
  });
  it("uses the same exact original parameters for library and chat editor defaults, not today's workbench", () => {
    const s = source(true, true, "transparent", true), expected = resultReuseInput(s.result);
    expect(expected).toMatchObject({ prompt: "  原图片提示词。\n", mode: "image-generation", modelName: s.project.modelName, aspectRatio: "16:9", resolution: "2K", networkEnabled: false, autoPortraitAudit: true, imageBackground: "transparent", count: 1 });
    core.updateProject(s.project.id, { prompt: "另一个工作台草稿", aspectRatio: "9:16", networkEnabled: true });
    expect(resultReuseInput(core.getResult(s.result.id))).toEqual(expected);
    expect(() => resultReuseInput({ ...s.result, parameters: undefined })).toThrow("快照");
    expect(expected.requestId).toBeUndefined(); expect(expected.referenceIds).toBeUndefined();
    expect(s.result.references!.map(item => item.name)).toEqual(["b.png", "a.png"]);
    expect(s.result.parameters!.materialOrder).toEqual(s.result.references!.map(item => `reference:${item.id}`));
  });
  it("restores editing from a task-only official result using the immutable Pro snapshot", () => {
    const s = source(true, true, undefined, true);
    expect(imageResultReuseIssue(s.result)).toBeNull();
    const before = core.getJob(s.job.id), preview = core.previewImageResultReuse(s.result.id, s.input);
    expect(preview.detail).toContain(s.input.prompt); expect(core.getJob(s.job.id)).toEqual(before);
    expect(core.listJobsByKind("generation")).toHaveLength(1);
  });
  it("imports into a private durable scope, supports mixed original/new order, and gives each new task independent copies", async () => {
    const s = source(true), project = core.getProject(s.project.id), library = core.listSharedMedia();
    const picked = image("new.png"), imported = await core.importResultEditReferences(s.result.id, s.input.requestId!, [picked]);
    expect(imported).toHaveLength(1); expect(imported[0].filePath).not.toBe(picked);
    expect(fs.readFileSync(imported[0].filePath)).toEqual(fs.readFileSync(picked));
    expect(core.getProject(s.project.id)).toEqual(project); expect(core.listSharedMedia()).toEqual(library);
    expect(core.listReferences(s.project.id)).toHaveLength(2); expect(core.listJobsByKind("generation")).toHaveLength(1);
    db.close(); db = new XinyingDatabase(core.paths.databasePath); core = new XinyingService(db, core.paths);
    expect(core.listResultEditReferences(s.result.id, s.input.requestId!)).toEqual(imported);
    const referenceIds = [imported[0].id, s.job.references[1].id];
    const input = { ...s.input, prompt: "原文 @图1 与 @Image2", referenceIds };
    Object.assign(input, { referenceReview: resultReferenceReviewKey(s.result, input) });
    const preview = core.previewImageResultReuse(s.result.id, input);
    expect(preview.detail.indexOf("1. new.png")).toBeLessThan(preview.detail.indexOf(`2. ${s.job.references[1].name}`));
    const batch = core.submitResultReuse(s.result.id, input, preview.fingerprint);
    for (const job of batch.jobs) {
      expect(job.references.map(ref => ref.id)).toEqual(referenceIds);
      expect(job.references.map(ref => ref.position)).toEqual([0, 1]);
      expect(job.parameters.materialOrder).toEqual(referenceIds.map(id => `reference:${id}`));
      expect(job.parameters.autoPortraitAudit).toBe(true);
      expect(job.references.every(ref => path.dirname(ref.filePath) === path.join(core.paths.jobSnapshotsDir, job.id))).toBe(true);
    }
    expect(core.resultReuseBatch(s.result.id, s.input.requestId!)).toMatchObject({ batchId: batch.batchId, deduplicated: true });
    core.discardResultEditReferences(s.result.id, s.input.requestId!);
    expect(core.submitResultReuse(s.result.id, input)).toMatchObject({ batchId: batch.batchId, deduplicated: true });
    expect(() => core.submitResultReuse(s.result.id, { ...input, referenceIds: [] })).toThrow("未重复提交");
    fs.unlinkSync(picked); core.removeJob(s.job.id);
    expect(core.resultReuseBatch(s.result.id, s.input.requestId!)).toMatchObject({ batchId: batch.batchId, deduplicated: true });
    expect(batch.jobs.every(job => job.references.every(ref => fs.existsSync(ref.filePath)))).toBe(true);
    expect(core.getProject(s.project.id)).toEqual(project);
  });
  it("can explicitly remove all references without borrowing the original or workbench", () => {
    const s = source(true), batch = core.submitResultReuse(s.result.id, { ...s.input, referenceIds: [] });
    expect(batch.jobs[0].presentation).toMatchObject({ category: "image", method: "text-to-image", origin: "reuse-edit" });
    expect(batch.jobs.every(job => !job.references.length && !(job.parameters.materialOrder as string[]).length)).toBe(true);
    expect(core.listReferences(s.project.id)).toHaveLength(2);
    expect(() => core.submitResultReuse(s.result.id, { ...s.input, requestId: crypto.randomUUID(), referenceIds: [], prompt: "引用 @图1" })).toThrow("当前选择");
  });
  it("retains the original transparent background, permits explicit changes, and fingerprints that choice", () => {
    const s = source(false, true, "transparent");
    const preview = core.previewImageResultReuse(s.result.id, s.input);
    expect(preview.detail).toContain("透明背景（含透明通道）");
    const batch = core.submitResultReuse(s.result.id, s.input, preview.fingerprint);
    expect(batch.jobs.every(job => job.parameters.imageBackground === "transparent")).toBe(true);
    expect(() => core.submitResultReuse(s.result.id, { ...s.input, imageBackground: "opaque" })).toThrow("未重复提交");
    expect(core.submitResultReuse(s.result.id, { ...s.input, requestId: crypto.randomUUID(), imageBackground: "default" }).jobs.every(job => job.parameters.imageBackground === "default")).toBe(true);
    expect(core.getJob(s.job.id).parameters.imageBackground).toBe("transparent"); expect(core.getProject(s.project.id).imageBackground).toBe("transparent");
    for (const value of [null, "white", false]) expect(() => core.previewImageResultReuse(s.result.id, { ...s.input, requestId: crypto.randomUUID(), imageBackground: value as any })).toThrow("图片背景");
  });
  it("rejects duplicate, arbitrary and foreign-draft reference identities", async () => {
    const s = source(true), imported = await core.importResultEditReferences(s.result.id, crypto.randomUUID(), [image("foreign.png")]);
    for (const referenceIds of [[s.job.references[0].id, s.job.references[0].id], ["C:\\arbitrary\\file.png"], [imported[0].id]]) {
      expect(() => core.submitResultReuse(s.result.id, { ...s.input, referenceIds })).toThrow("参考图选择");
    }
    expect(core.listJobsByKind("generation")).toHaveLength(1);
  });
  it("does not impose a 50MB aggregate transmission limit on native-picked image copies", async () => {
    const s = source(), files = [0, 1, 2].map(index => image(`large-${index}.png`, 18 * 1024 * 1024));
    const imported = await core.importResultEditReferences(s.result.id, s.input.requestId!, files);
    expect(imported.reduce((sum, ref) => sum + ref.fileSize, 0)).toBe(54 * 1024 * 1024);
    expect(imported.map(ref => fs.statSync(ref.filePath).size)).toEqual(files.map(file => fs.statSync(file).size));
  });
  it("rolls back all imports when one picked file is invalid, preserving source files", async () => {
    const s = source(), good = image("good.png"), bad = path.join(root, "fake.png"); fs.writeFileSync(bad, "not an image");
    await expect(core.importResultEditReferences(s.result.id, s.input.requestId!, [good, bad])).rejects.toThrow("格式不符");
    expect(core.listResultEditReferences(s.result.id, s.input.requestId!)).toEqual([]);
    expect(fs.readdirSync(path.join(core.paths.dataDir, "result-edit-imports", s.input.requestId!))).toEqual([]);
    expect(fs.existsSync(good)).toBe(true); expect(fs.existsSync(bad)).toBe(true);
  });
  it("rolls back cached copies when registry insertion fails, without touching previous imports", async () => {
    const s = source(), [previous] = await core.importResultEditReferences(s.result.id, s.input.requestId!, [image("previous.png")]);
    const directory = path.dirname(previous.filePath), before = fs.readdirSync(directory);
    db.db.exec("CREATE TRIGGER fail_edit_import BEFORE INSERT ON result_reuse_imports BEGIN SELECT RAISE(ABORT, 'fixture registry failure'); END");
    await expect(core.importResultEditReferences(s.result.id, s.input.requestId!, [image("new-failure.png")])).rejects.toThrow("fixture registry failure");
    expect(fs.readdirSync(directory)).toEqual(before); expect(core.listResultEditReferences(s.result.id, s.input.requestId!)).toEqual([previous]);
  });
  it("stops an import and drains actual file handles before shutdown completes", async () => {
    const s = source(), pending = core.importResultEditReferences(s.result.id, s.input.requestId!, [image("stop.png", 4 * 1024 * 1024)]);
    const rejected = expect(pending).rejects.toThrow("失效");
    await core.shutdownResultEdits(); await rejected;
    expect(db.db.prepare("SELECT count(*) AS n FROM result_reuse_imports").get()).toEqual({ n: 0 });
    expect(() => core.listResultEditReferences(s.result.id, s.input.requestId!)).toThrow("退出");
  });
  it("detects a changed selected import before creating any new job, and rejects an altered approved selection", async () => {
    const s = source(true), [ref] = await core.importResultEditReferences(s.result.id, s.input.requestId!, [image("selected.png")]);
    const input = { ...s.input, referenceIds: [ref.id] }, preview = core.previewImageResultReuse(s.result.id, input);
    expect(() => core.submitResultReuse(s.result.id, { ...input, referenceIds: [] }, preview.fingerprint)).toThrow("确认期间");
    fs.appendFileSync(ref.filePath, "changed"); expect(() => core.submitResultReuse(s.result.id, input, preview.fingerprint)).toThrow("快照已变化");
    expect(core.listJobsByKind("generation")).toHaveLength(1);
  });
  it("creates a fresh independent batch, preserving exact text/audit/order but no previous receipt or AI state", () => {
    const s = source(true), originalProject = core.getProject(s.project.id);
    core.updateProject(s.project.id, { prompt: "另一份工作台内容", autoPortraitAudit: false });
    const current = core.getProject(s.project.id), batch = core.submitResultReuse(s.result.id, s.input);
    expect(batch.jobs).toHaveLength(2);
    for (const job of batch.jobs) {
      expect(job.promptSnapshot).toBe(s.input.prompt); expect(job.status).toBe("queued"); expect(job.platformTaskId).toBeNull();
      expect(job.parameters).toMatchObject({ modelName: originalProject.modelName, aspectRatio: "9:16", autoPortraitAudit: true, materialOrder: s.job.parameters.materialOrder,
        executionEngine: "official-mcp", reuseSourceOfficialActor: s.job.parameters.officialAttempt && (s.job.parameters.officialAttempt as any).actor });
      for (const key of ["officialReceipt", "officialAttempt", "officialOutputs", "officialUploadPending", "aiApproval", "reuseFromPlatformTaskId", "reuseUnknownMaterials"]) expect(job.parameters).not.toHaveProperty(key);
      expect(job.references.map(ref => ref.id)).toEqual(s.job.references.map(ref => ref.id));
      for (const ref of job.references) { expect(path.dirname(ref.filePath)).toBe(path.join(core.paths.jobSnapshotsDir, job.id)); expect(fs.readFileSync(ref.filePath, "utf8")).toBe(ref.name); }
    }
    expect(batch.jobs[0].references[0].filePath).not.toBe(batch.jobs[1].references[0].filePath);
    core.removeJob(s.job.id);
    expect(batch.jobs.every(job => job.references.every(ref => fs.existsSync(ref.filePath)))).toBe(true);
    expect(core.getProject(s.project.id)).toEqual(current);
  });
  it("deduplicates the same action across restart, and refuses a different plan with the same action ID", () => {
    const s = source(), first = core.submitResultReuse(s.result.id, s.input);
    db.close(); db = new XinyingDatabase(core.paths.databasePath); core = new XinyingService(db, core.paths);
    expect(core.submitResultReuse(s.result.id, s.input)).toMatchObject({ batchId: first.batchId, deduplicated: true });
    expect(() => core.submitResultReuse(s.result.id, { ...s.input, prompt: "不同方案" })).toThrow("未重复提交");
    expect(core.listJobsByKind("generation")).toHaveLength(3);
  });
  it("shows a non-video confirmation preview and detects a changed plan after approval", () => {
    const s = source(true), preview = core.previewImageResultReuse(s.result.id, s.input);
    expect(preview.detail).toContain("独立任务数：2"); expect(preview.detail).toContain("视频人像审核／角色库注册不适用");
    expect(preview.detail.indexOf("1. b.png")).toBeLessThan(preview.detail.indexOf("2. a.png")); expect(preview.detail).not.toMatch(/12 秒|mov|MOV/);
    expect(() => core.submitResultReuse(s.result.id, { ...s.input, count: 3 }, preview.fingerprint)).toThrow("确认期间");
    expect(core.listJobsByKind("generation")).toHaveLength(1);
  });
  it("does not borrow new workbench references or alter a text-only source", () => {
    const s = source(); fs.writeFileSync(path.join(root, "later.png"), "later"); core.addReferences(s.project.id, [path.join(root, "later.png")]);
    const batch = core.submitResultReuse(s.result.id, s.input);
    expect(batch.jobs.every(job => !job.references.length && !(job.parameters.materialOrder as any[]).length)).toBe(true);
    expect(core.listReferences(s.project.id)).toHaveLength(1);
  });
  it("preserves original audit when an optional input property is explicitly undefined", () => {
    const s = source(), batch = core.submitResultReuse(s.result.id, { ...s.input, autoPortraitAudit: undefined });
    expect(batch.jobs.every(job => job.parameters.autoPortraitAudit === true)).toBe(true);
  });
  it("supports a directly bound original session without unrelated catalog IDs", () => {
    const s = source(false, false);
    expect(imageResultReuseIssue(s.result)).toBeNull();
    expect(core.submitResultReuse(s.result.id, s.input).jobs.every(job => job.parameters.platformUrl === s.project.platformUrl)).toBe(true);
  });
  it("refuses rebinding the source result to a later session", () => {
    const s = source(); const current = core.updateProject(s.project.id, { platformUrl: s.project.platformUrl.replace("original", "later"), prompt: "新会话草稿" });
    expect(() => core.submitResultReuse(s.result.id, s.input)).toThrow("选回原图片"); expect(core.getProject(s.project.id)).toEqual(current);
    expect(core.listJobsByKind("generation")).toHaveLength(1);
  });
  it.each(["missing", "changed", "outside"])("refuses %s original references and cleans only newly prepared snapshots", mutation => {
    const s = source(true), ref = s.job.references[1], before = fs.readdirSync(core.paths.jobSnapshotsDir);
    if (mutation === "missing") fs.unlinkSync(ref.filePath);
    if (mutation === "changed") fs.writeFileSync(ref.filePath, "different bytes");
    if (mutation === "outside") { const copy = path.join(root, "outside.png"); fs.copyFileSync(ref.filePath, copy); const refs = s.job.references.map(item => item.id === ref.id ? { ...item, filePath: copy } : item); db.db.prepare("UPDATE jobs SET references_json = ? WHERE id = ?").run(JSON.stringify(refs), s.job.id); }
    expect(() => core.submitResultReuse(s.result.id, s.input)).toThrow();
    expect(core.listJobsByKind("generation")).toHaveLength(1); expect(fs.readdirSync(core.paths.jobSnapshotsDir)).toEqual(before);
  });
  it("rolls back the whole batch and new file copies if the second job cannot be inserted", () => {
    const s = source(true), before = fs.readdirSync(core.paths.jobSnapshotsDir);
    db.db.exec("CREATE TRIGGER fail_second_reuse BEFORE INSERT ON jobs WHEN json_extract(NEW.parameters_json, '$.takeNumber') = 2 BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END");
    expect(() => core.submitResultReuse(s.result.id, s.input)).toThrow("fixture write failure");
    expect(core.listJobsByKind("generation")).toHaveLength(1); expect(fs.readdirSync(core.paths.jobSnapshotsDir)).toEqual(before);
  });
  it.each([
    { requestId: undefined }, { requestId: "bad" }, { count: 0 }, { count: 1.5 }, { count: 21 }, { prompt: "  " },
    { mode: "reference-to-video" }, { modelName: "Seedance 2.5 全能参考" }, { networkEnabled: "false" }, { autoPortraitAudit: "false" },
    { prompt: "缺少的 @图1" }, { prompt: "没有 @Image1" }, { prompt: "没有 @视频1" }, { prompt: "没有 @Audio1" },
  ])("rejects malformed image reuse input without creating jobs: %j", patch => {
    const s = source(); expect(() => core.submitResultReuse(s.result.id, { ...s.input, ...patch } as ResultReuseInput)).toThrow(); expect(core.listJobsByKind("generation")).toHaveLength(1);
  });
  it.each([
    { materialOrder: ["reference:missing"] }, { materialOrder: [] }, { portraitIds: ["portrait"] }, { reuseUnknownMaterials: true },
    { conversationHistorySource: {} }, { officialReceipt: { taskId: 999 } }, { autoPortraitAudit: undefined },
  ])("fails closed on an incomplete/opaque source: %j", patch => {
    const s = source(true); db.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?").run(JSON.stringify({ ...s.job.parameters, ...patch }), s.job.id);
    expect(imageResultReuseIssue(core.getResult(s.result.id))).not.toBeNull();
    expect(() => core.submitResultReuse(s.result.id, s.input)).toThrow(); expect(core.listJobsByKind("generation")).toHaveLength(1);
  });
});
