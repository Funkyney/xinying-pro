import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { resultReferenceReviewKey, resultReuseIssue } from "../src/shared/result-reuse";
import type { ResultReuseInput } from "../src/shared/contracts";

describe("official video result reuse uses private immutable snapshots, never a chat/web handle", () => {
  let temp: string, db: XinyingDatabase, core: XinyingService;
  beforeEach(() => { temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-video-reuse-")); const paths = createAppPaths(temp); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); });
  afterEach(() => { vi.restoreAllMocks(); db.close(); if (path.dirname(temp) === os.tmpdir() && path.basename(temp).startsWith("xinying-video-reuse-")) fs.rmSync(temp, { recursive: true, force: true }); });
  function file(name: string) {
    const target = path.join(temp, name), bytes = Buffer.alloc(32);
    if (name.endsWith(".png")) Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);
    else if (name.endsWith(".wav")) { bytes.write("RIFF"); bytes.write("WAVE",8); }
    else if (name.endsWith(".mp3")) bytes.write("ID3");
    else bytes.write("ftyp",4);
    bytes.write(name,16);
    fs.writeFileSync(target, bytes); return target;
  }
  function source() {
    const project = core.createProject({ name: "原视频项目", prompt: "原文 @图1 @图2", modelName: "Seedance 2.5 全能参考", mode: "reference-to-video", aspectRatio: "16:9", resolution: "720p", duration: 5,
      videoFormat: "mp4", networkEnabled: false, autoPortraitAudit: true, smartBalance: false, platformWorkspaceId: "team", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=original" });
    const references = core.addReferences(project.id, [file("a.png"),file("b.png")]);
    core.updateProject(project.id, { materialOrder: references.map(ref => `reference:${ref.id}`).reverse() });
    const source = core.submitGeneration(project.id);
    core.recordJobExecutionState(source.id, { executionEngine: "official-mcp" });
    core.recordJobExecutionState(source.id, { executionEngine: "official-mcp", officialReceipt: { taskId: 601, contextSessionId: "original", projectId: "remote", conversationScope: "pro-local", targetVerification: "task-detail" },
      officialAttempt: { state: "accepted", actor: "original-actor", projectId: "remote", sessionId: "original" }, officialUploadPending: { doNotCopy: true },
      officialOutputs: [{ url: "https://media.example/original.mp4", mediaKind: "video" }] }, { status: "completed", platformTaskId: "official:601", outputUrl: "https://media.example/original.mp4" });
    const result = core.listResults(project.id)[0];
    const input: ResultReuseInput = { requestId: crypto.randomUUID(), prompt: "  新提示词 @图1\n", modelName: project.modelName, mode: "reference-to-video", aspectRatio: "9:16", resolution: "1080p", duration: 8,
      videoFormat: "mov", audioEnabled: false, networkEnabled: false, count: 2, autoPortraitAudit: true, smartBalance: false, promptOptimizer: false, draftMode: false, inspiration: {} };
    return { project, source: core.getJob(source.id), result, input };
  }
  it("restores exact task-only original scope and creates independent official batches with reordered/replaced mixed references", async () => {
    const s = source(), before = core.getProject(s.project.id);
    expect(resultReuseIssue(s.result)).toBeNull();
    const imported = await core.importResultEditReferences(s.result.id,s.input.requestId!,[file("new.png"),file("sound.wav"),file("motion.mp4")]);
    const input = { ...s.input, prompt: " 原文 @图1 @视频1 @音频1\n", referenceIds: [imported[1].id,s.source.references[1].id,imported[2].id] };
    Object.assign(input, { referenceReview: resultReferenceReviewKey(s.result, input) });
    const preview = core.previewResultReuse(s.result.id,input), batch = core.submitResultReuse(s.result.id,input,preview.fingerprint);
    expect(preview.detail).toContain("8 秒 · MOV · 无声");
    for (const job of batch.jobs) {
      expect(job.presentation).toMatchObject({ category: "video", method: "reference-to-video", origin: "reuse-edit" });
      expect(job.promptSnapshot).toBe(input.prompt); expect(job.parameters).toMatchObject({ executionEngine:"official-mcp", duration:8, videoFormat:"mov", audioEnabled:false, autoPortraitAudit:true, reuseSourceOfficialActor:"original-actor" });
      expect(job.references.map(ref=>ref.id)).toEqual(input.referenceIds);
      expect(job.parameters.materialOrder).toEqual(input.referenceIds.map(id=>`reference:${id}`));
      expect(job.references.every(ref=>path.dirname(ref.filePath)===path.join(core.paths.jobSnapshotsDir,job.id))).toBe(true);
      for (const key of ["officialReceipt","officialAttempt","officialOutputs","officialUploadPending","reuseFromPlatformTaskId","reuseUnknownMaterials"]) expect(job.parameters).not.toHaveProperty(key);
    }
    core.discardResultEditReferences(s.result.id,s.input.requestId!); core.removeJob(s.source.id);
    expect(core.resultReuseBatch(s.result.id,s.input.requestId!)).toMatchObject({ batchId:batch.batchId,deduplicated:true });
    expect(batch.jobs.every(job=>job.references.every(ref=>fs.existsSync(ref.filePath)))).toBe(true);
    expect(core.getProject(s.project.id)).toEqual(before);
  });
  it("deduplicates after restart and includes video-only options in stable input identity", () => {
    const s=source(), batch=core.submitResultReuse(s.result.id,s.input);
    db.close(); db=new XinyingDatabase(core.paths.databasePath); core=new XinyingService(db,core.paths);
    expect(core.submitResultReuse(s.result.id,s.input)).toMatchObject({batchId:batch.batchId,deduplicated:true});
    for(const patch of [{duration:9},{videoFormat:"mp4" as const},{audioEnabled:true},{referenceIds:[]}]) expect(()=>core.submitResultReuse(s.result.id,{...s.input,...patch})).toThrow("未重复提交");
    expect(core.listJobsByKind("generation")).toHaveLength(3);
  });
  it.each(["one", "all"])("does not recreate a result-edit request after %s batch members are deleted", damage => {
    const s = source(), batch = core.submitResultReuse(s.result.id, s.input);
    for (const job of damage === "one" ? batch.jobs.slice(0, 1) : batch.jobs) db.db.prepare("DELETE FROM jobs WHERE id=?").run(job.id);
    db.close(); db = new XinyingDatabase(core.paths.databasePath); core = new XinyingService(db, core.paths);
    const count = core.listJobsByKind("generation").length;
    expect(() => core.resultReuseBatch(s.result.id, s.input.requestId!)).toThrow(/原生成批次记录不完整/);
    expect(() => core.submitResultReuse(s.result.id, s.input)).toThrow(/原生成批次记录不完整/);
    expect(core.listJobsByKind("generation")).toHaveLength(count);
  });
  it("recovers another process's result-edit batch committed while copying without duplicate snapshots", () => {
    const s = source(), paths = core.paths, otherDb = new XinyingDatabase(paths.databasePath), other = new XinyingService(otherDb, paths), copy = fs.copyFileSync;
    let won = false, winner: ReturnType<XinyingService["submitResultReuse"]>;
    try {
      vi.spyOn(fs, "copyFileSync").mockImplementation((...args) => { copy(...args); if (!won) { won = true; winner = other.submitResultReuse(s.result.id, s.input); } });
      const batch = core.submitResultReuse(s.result.id, s.input);
      expect(batch).toMatchObject({ batchId: winner!.batchId, deduplicated: true }); expect(core.listJobsByKind("generation")).toHaveLength(3);
      expect(fs.readdirSync(paths.jobSnapshotsDir).sort()).toEqual([s.source.id, ...winner!.jobs.map(job => job.id)].sort());
    } finally { otherDb.close(); }
  });
  it("does not rebind to another conversation or copy changed source bytes", () => {
    const s=source(), preview=core.previewResultReuse(s.result.id,s.input);
    expect(()=>core.submitResultReuse(s.result.id,{...s.input,duration:9},preview.fingerprint)).toThrow("确认期间");
    core.updateProject(s.project.id,{platformUrl:s.project.platformUrl.replace("original","later")});
    expect(()=>core.submitResultReuse(s.result.id,s.input)).toThrow("选回原视频");
    core.updateProject(s.project.id,{platformUrl:s.project.platformUrl});
    fs.appendFileSync(s.source.references[0].filePath,"changed");
    expect(()=>core.submitResultReuse(s.result.id,s.input)).toThrow("快照已变化"); expect(core.listJobsByKind("generation")).toHaveLength(1);
  });
  it("can explicitly remove every reference for a text-only new take without borrowing workbench material", () => {
    const s=source(), batch=core.submitResultReuse(s.result.id,{...s.input,mode:"text-to-video",prompt:"  全新文生视频\n",referenceIds:[]});
    expect(batch.jobs.every(job=>!job.references.length && !(job.parameters.materialOrder as string[]).length)).toBe(true);
    expect(core.listReferences(s.project.id)).toHaveLength(2);
  });
  it.each([{mode:"text-to-video"},{mode:"image-to-video"},{mode:"image-generation"},{modelName:"GPT Image 2 稳定版"},{prompt:"缺少 @视频1"},{audioEnabled:"false"},{requestId:undefined}])("rejects incompatible or incomplete video edits: %j",patch=>{
    const s=source(); expect(()=>core.submitResultReuse(s.result.id,{...s.input,...patch} as ResultReuseInput)).toThrow(); expect(core.listJobsByKind("generation")).toHaveLength(1);
  });
  it("does not treat legacy webpage output or an opaque portrait binding as a restorable local snapshot", () => {
    const s=source();
    for(const patch of [{executionEngine:"web"},{portraitIds:["p"]},{reuseFromPlatformTaskId:"chat:remote:original:1"},{autoPortraitAudit:undefined}]) {
      db.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?").run(JSON.stringify({...s.source.parameters,...patch}),s.source.id);
      expect(resultReuseIssue(core.getResult(s.result.id))).not.toBeNull(); expect(()=>core.submitResultReuse(s.result.id,s.input)).toThrow();
    }
  });
  it("accepts MP3/WAV/MP4/MOV only in video scopes and rejects disguised bytes atomically", async()=>{
    const s=source(); expect(await core.importResultEditReferences(s.result.id,s.input.requestId!,[file("sound.mp3"),file("clip.mov")])).toHaveLength(2);
    const bad=path.join(temp,"bad.mp4"); fs.writeFileSync(bad,"not video");
    await expect(core.importResultEditReferences(s.result.id,s.input.requestId!,[file("good.png"),bad])).rejects.toThrow("格式不符");
    expect(core.listResultEditReferences(s.result.id,s.input.requestId!)).toHaveLength(2);
  });
});
