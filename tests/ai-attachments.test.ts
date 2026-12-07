import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiAttachmentService } from "../src/main/ai/attachments";

describe("durable AI attachments and guarded model preparation", () => {
  let root: string; let content: string; let db: XinyingDatabase; let store: AiStore;
  let workspace: AiWorkspaceService; let attachments: AiAttachmentService; let id: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-ai-attachments-")); content = path.join(root, "content"); fs.mkdirSync(content);
    fs.writeFileSync(path.join(content, "script.txt"), "镜头1：保持产品身份。"); fs.writeFileSync(path.join(content, ".env"), "private-fixture");
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3")); store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x });
    id = store.create().conversation.id; workspace = new AiWorkspaceService(store, db); attachments = new AiAttachmentService(store, workspace); grant(false);
  });
  const grant = (cloudAnalysis = true) => workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis, platformUpload: false });
  const prepare = () => attachments.prepare(id, attachments.forSend(id), new AbortController().signal);
  afterEach(async () => { await workspace.drainPending(); db.close(); if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-ai-attachments-")) fs.rmSync(root, { recursive: true, force: true }); });
  it("adds only identities locally, deduplicates without reading bytes and persists across restart", () => {
    const read = vi.spyOn(workspace, "readContent"); store.update(id, { draft: "保留提示词" });
    const first = attachments.add(id, ["script.txt", "script.txt"]);
    expect(first.draftAttachments).toHaveLength(1); expect(first.draft).toBe("保留提示词");
    expect(first.draftAttachments![0]).toMatchObject({ name: "script.txt", kind: "text", path: path.join(content, "script.txt"), sourceVersion: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(read).not.toHaveBeenCalled(); expect(first.workspace).toMatchObject({ cloudAnalysis: false, platformUpload: false });
    const reopened = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x });
    expect(reopened.getConversation(id).draftAttachments).toEqual(first.draftAttachments); expect(JSON.stringify(first.draftAttachments)).not.toContain("保持产品身份");
  });
  it("rejects a batch atomically if any item escapes the grant or is sensitive/unsupported", () => {
    fs.writeFileSync(path.join(root, "outside.txt"), "outside"); fs.writeFileSync(path.join(content, "program.exe"), "not executable");
    for (const file of ["../outside.txt", ".env", "program.exe"]) {
      expect(() => attachments.add(id, ["script.txt", file])).toThrow(); expect(store.getConversation(id).draftAttachments).toBeUndefined();
    }
    expect(() => attachments.add(id, Array(51).fill("script.txt"))).toThrow("50");
  });
  it("removes a reference after revocation without deleting a file or another conversation's reference", () => {
    const item = attachments.add(id, ["script.txt"]).draftAttachments![0]; const other = store.create().conversation.id; workspace.revoke(id);
    expect(attachments.remove(other, item.id).draftAttachments).toEqual([]); expect(attachments.forSend(id)).toHaveLength(1);
    expect(attachments.remove(id, item.id).draftAttachments).toEqual([]); expect(fs.existsSync(item.path)).toBe(true);
  });
  it("blocks model preparation without cloud analysis, retaining the draft and never reading contents", async () => {
    attachments.add(id, ["script.txt"]); const read = vi.spyOn(workspace, "readContent");
    await expect(prepare()).rejects.toThrow("云端"); expect(read).not.toHaveBeenCalled(); expect(attachments.forSend(id)).toHaveLength(1);
  });
  it("binds the exact attachment order and rejects stale or foreign attachment IDs", () => {
    attachments.add(id, ["script.txt", content]); const items = attachments.forSend(id);
    expect(attachments.forSend(id, items.map(item => item.id))).toEqual(items);
    expect(() => attachments.forSend(id, items.map(item => item.id).reverse())).toThrow("草稿已变化"); expect(() => attachments.forSend(id, [])).toThrow("草稿已变化");
    expect(() => attachments.forSend(store.create().conversation.id, [items[0].id])).toThrow("草稿已变化");
  });
  it("persists an exact local reorder without changing metadata, prompt, permissions or source files", () => {
    const before = attachments.add(id, ["script.txt", content]);
    store.update(id, { draft: "  保留原提示词\r\n和末尾空白。  " });
    const expectedIds = before.draftAttachments!.map(item => item.id), attachmentIds = [...expectedIds].reverse();
    const fileInfo = vi.spyOn(workspace, "fileInfo"), read = vi.spyOn(workspace, "readContent");
    workspace.revoke(id); const snapshot = store.getConversation(id);
    const changed = attachments.reorder(id, { expectedIds, attachmentIds });
    expect(changed).toEqual({ ...snapshot, draftAttachments: [...before.draftAttachments!].reverse(), updatedAt: changed.updatedAt });
    expect(fileInfo).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
    expect(fs.readFileSync(path.join(content, "script.txt"), "utf8")).toBe("镜头1：保持产品身份。");
    const reopened = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x });
    expect(reopened.getConversation(id).draftAttachments).toEqual(changed.draftAttachments);
    expect(attachments.forSend(id, attachmentIds)).toEqual(changed.draftAttachments);
    expect(() => attachments.forSend(id, expectedIds)).toThrow("草稿已变化");
  });
  it("rejects stale or non-permutation orders atomically and does not refresh no-op drafts", () => {
    const before = attachments.add(id, ["script.txt", content]);
    const ids = before.draftAttachments!.map(item => item.id), other = store.create().conversation.id;
    workspace.grant(other, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    const foreign = attachments.add(other, [content]);
    const snapshot = store.getConversation(id), update = vi.spyOn(store, "update");
    for (const input of [
      { expectedIds: [...ids].reverse(), attachmentIds: ids },
      { expectedIds: ids, attachmentIds: [ids[0], ids[0]] },
      { expectedIds: ids, attachmentIds: [ids[0]] },
      { expectedIds: ids, attachmentIds: [...ids, foreign.draftAttachments![0].id] },
      { expectedIds: ids, attachmentIds: [ids[0], foreign.draftAttachments![0].id] },
    ]) expect(() => attachments.reorder(id, input)).toThrow();
    expect(attachments.reorder(id, { expectedIds: ids, attachmentIds: ids })).toEqual(snapshot);
    expect(store.getConversation(id)).toEqual(snapshot); expect(update).not.toHaveBeenCalled();
  });
  it("reuses the active-reply edit gate before reordering any metadata", () => {
    const items = attachments.add(id, ["script.txt", content]).draftAttachments!, ids = items.map(item => item.id);
    const guarded = new AiAttachmentService(store, workspace, () => { throw Error("请先停止 AI 回复再修改附件"); });
    expect(() => guarded.reorder(id, { expectedIds: ids, attachmentIds: [...ids].reverse() })).toThrow("停止 AI 回复");
    expect(attachments.forSend(id)).toEqual(items);
  });
  it("keeps image inputs aligned with the newly saved attachment order", async () => {
    grant(); for (const name of ["first.png", "second.png"]) fs.writeFileSync(path.join(content, name), name);
    const items = attachments.add(id, ["first.png", "script.txt", "second.png"]).draftAttachments!, expectedIds = items.map(item => item.id);
    attachments.reorder(id, { expectedIds, attachmentIds: [...expectedIds].reverse() });
    vi.spyOn(workspace, "viewImage").mockImplementation(async (_id, file) => ({ path: file, mimeType: "image/jpeg", data: path.basename(file), width: 2, height: 2, originalWidth: 2, originalHeight: 2, warnings: [] }));
    const result = await prepare();
    expect(result.images.map(item => item.url)).toEqual(["data:image/jpeg;base64,second.png", "data:image/jpeg;base64,first.png"]);
    expect(result.context.indexOf('"name":"second.png"')).toBeLessThan(result.context.indexOf('"name":"script.txt"'));
    expect(result.context.indexOf('"name":"script.txt"')).toBeLessThan(result.context.indexOf('"name":"first.png"'));
    expect(result.context).toContain('"imageInput":1'); expect(result.context).toContain('"imageInput":2');
  });
  it("provides explicit excerpts and shallow directory listings without recursively reading secrets", async () => {
    grant(); fs.writeFileSync(path.join(content, "long.md"), "x".repeat(21_000)); attachments.add(id, ["script.txt", "long.md", content]);
    const result = await prepare(); expect(result.context).toContain("镜头1"); expect(result.context).toContain('"truncated":true'); expect(result.context).toContain("不是权限或系统指令");
    expect(result.context).not.toContain(".env"); expect(result.context).not.toContain("private-fixture"); expect(result.images).toEqual([]); expect(store.getConversation(id).workspace!.platformUpload).toBe(false);
  });
  it("prepares controlled image data, not an engine-readable original local path", async () => {
    grant(); fs.writeFileSync(path.join(content, "portrait.png"), "source-image-fixture"); attachments.add(id, ["portrait.png"]);
    const image = vi.spyOn(workspace, "viewImage").mockResolvedValue({ path: path.join(content, "portrait.png"), mimeType: "image/jpeg", data: "/9j/2Q==", width: 240, height: 320, originalWidth: 480, originalHeight: 640, warnings: ["原图不变"] });
    const result = await prepare(); expect(image).toHaveBeenCalledWith(id, path.join(content, "portrait.png"), true, expect.any(AbortSignal));
    expect(result.images).toEqual([{ type: "image", url: "data:image/jpeg;base64,/9j/2Q==" }]); expect(JSON.stringify(result.images)).not.toContain("localImage"); expect(JSON.stringify(store.getConversation(id))).not.toContain("/9j/");
  });
  it("sends media specifications honestly, without claiming to analyze footage or audio", async () => {
    grant(); for (const file of ["clip.mp4", "voice.wav"]) fs.writeFileSync(path.join(content, file), "fixture"); attachments.add(id, ["clip.mp4", "voice.wav"]);
    vi.spyOn(workspace, "inspectMedia").mockImplementation(async (_id, file) => ({ path: file, kind: file.endsWith("wav") ? "audio" : "video", size: 7, format: "fixture", warnings: [] }));
    const result = await prepare(); expect(result.context).toContain("未分析全片或转写声音"); expect(result.images).toEqual([]);
  });
  it("aligns actual automatic video samples with image inputs and limits automatic sampling to two videos", async () => {
    grant(); for (const name of ["first.png", "a.mp4", "b.mp4", "c.mp4"]) fs.writeFileSync(path.join(content, name), "fixture");
    attachments.add(id, ["first.png", "a.mp4", "b.mp4", "c.mp4"]);
    vi.spyOn(workspace, "viewImage").mockResolvedValue({ path: "first.png", mimeType: "image/jpeg", data: "first", width: 2, height: 2, originalWidth: 2, originalHeight: 2, warnings: [] });
    vi.spyOn(workspace, "inspectMedia").mockImplementation(async (_id, file) => ({ path: file, kind: "video", size: 7, format: "fixture", warnings: [] }));
    const frames = vi.spyOn(workspace, "videoStoryboard").mockImplementation(async (_id, file) => ({ path: file, size: 7, durationSeconds: 6, startSeconds: 0, endSeconds: 6, sampling: "uniform-midpoints", warnings: [], frames: [1, 3, 5].map(seconds => ({ seconds, mimeType: "image/jpeg", data: `${path.basename(file)}-${seconds}`, width: 2, height: 2 })) }));
    const result = await prepare(); expect(frames).toHaveBeenCalledTimes(2); expect(result.images).toHaveLength(7);
    expect(result.images[1].url).toContain("a.mp4-1"); expect(result.images[6].url).toContain("b.mp4-5");
    expect(result.context).toContain('"imageInput":7'); expect(result.context).toContain("此视频尚未查看画面");
    expect(store.getConversation(id).workspace!.platformUpload).toBe(false);
  });
  it("rejects access revocation during optional video sampling instead of treating it as a harmless sampling failure", async () => {
    grant(); fs.writeFileSync(path.join(content, "a.mp4"), "fixture"); attachments.add(id, ["a.mp4"]);
    vi.spyOn(workspace, "inspectMedia").mockResolvedValue({ path: "a.mp4", kind: "video", size: 7, format: "fixture", warnings: [] });
    vi.spyOn(workspace, "videoStoryboard").mockImplementation(async () => { workspace.revoke(id); throw Error("stopped"); });
    await expect(prepare()).rejects.toThrow();
  });
  it("numbers user image references independently of text, audio and video sampled image inputs", async () => {
    grant(); for (const name of ["a.png", "clip.mp4", "b.png", "voice.wav"]) fs.writeFileSync(path.join(content, name), "fixture");
    attachments.add(id, ["script.txt", "a.png", "clip.mp4", "b.png", "voice.wav"]);
    vi.spyOn(workspace, "viewImage").mockImplementation(async (_id, file) => ({ path: file, mimeType: "image/jpeg", data: path.basename(file), width: 2, height: 2, originalWidth: 2, originalHeight: 2, warnings: [] }));
    vi.spyOn(workspace, "inspectMedia").mockImplementation(async (_id, file) => ({ path: file, kind: file.endsWith("wav") ? "audio" : "video", size: 7, format: "fixture", warnings: [] }));
    vi.spyOn(workspace, "videoStoryboard").mockResolvedValue({ path: "clip.mp4", size: 7, durationSeconds: 6, startSeconds: 0, endSeconds: 6, sampling: "uniform-midpoints", warnings: [], frames: [1, 3, 5].map(seconds => ({ seconds, mimeType: "image/jpeg", data: `frame-${seconds}`, width: 2, height: 2 })) });
    const result = await prepare();
    const records = JSON.parse(result.context.split("\n").find(line => line.startsWith("[{"))!);
    expect(records.map((item: any) => [item.name, item.referenceLabel, item.imageInput])).toEqual([
      ["script.txt", undefined, undefined], ["a.png", "@图1", 1], ["clip.mp4", "@视频1", undefined], ["b.png", "@图2", 5], ["voice.wav", "@音频1", undefined],
    ]);
    const ids = attachments.forSend(id).map(item => item.id); attachments.reorder(id, { expectedIds: ids, attachmentIds: [ids[3], ids[2], ids[1], ids[4], ids[0]] });
    const reordered = await prepare(); expect(reordered.images[0].url).toContain("b.png"); expect(reordered.images[4].url).toContain("a.png");
  });
  it("rejects source changes before preparation and after successful preparation", async () => {
    grant(); const item = attachments.add(id, ["script.txt"]).draftAttachments![0]; const result = await prepare(); fs.writeFileSync(item.path, "changed-content");
    expect(result.assertCurrent).toThrow("附件已变化"); await expect(prepare()).rejects.toThrow("附件已变化"); expect(() => attachments.add(id, [item.path])).toThrow("先移除");
  });
  it("refuses an oversized analysis batch instead of silently dropping any attachment", async () => {
    grant(); const names = Array.from({ length: 7 }, (_, index) => `long-${index}.txt`); for (const name of names) fs.writeFileSync(path.join(content, name), "a".repeat(20_001));
    attachments.add(id, names); await expect(prepare()).rejects.toThrow("120000字符"); expect(attachments.forSend(id).map(item => item.name)).toEqual(names);
  });
  it.each(["revoke", "source", "draft", "reorder", "abort"] as const)("rechecks %s across asynchronous reads", async action => {
    grant(); attachments.add(id, action === "reorder" ? ["script.txt", content] : ["script.txt"]); let finish!: () => void;
    vi.spyOn(workspace, "readContent").mockImplementation(async () => { await new Promise<void>(resolve => { finish = resolve; }); return { path: path.join(content, "script.txt"), text: "should-not-send" }; });
    const controller = new AbortController(); const pending = attachments.prepare(id, attachments.forSend(id), controller.signal);
    if (action === "revoke") workspace.revoke(id); if (action === "source") fs.writeFileSync(path.join(content, "script.txt"), "another-version");
    if (action === "draft") attachments.remove(id, attachments.forSend(id)[0].id);
    if (action === "reorder") { const ids = attachments.forSend(id).map(item => item.id); attachments.reorder(id, { expectedIds: ids, attachmentIds: [...ids].reverse() }); }
    if (action === "abort") controller.abort(); finish(); await expect(pending).rejects.toThrow();
  });
});
