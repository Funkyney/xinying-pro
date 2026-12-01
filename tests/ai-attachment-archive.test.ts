import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService, isSensitiveAiPath } from "../src/main/ai/workspace";
import { AiAttachmentService } from "../src/main/ai/attachments";
import { AiAttachmentArchive } from "../src/main/ai/attachment-archive";
import type { AiAttachment, AiMessage } from "../src/shared/ai-contracts";

describe("private chat attachment originals, not arbitrary filesystem grants", () => {
  let root: string, content: string, id: string; let db: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService, attachments: AiAttachmentService, archive: AiAttachmentArchive;
  const image = vi.fn(), parse = vi.fn(), probe = vi.fn();
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-attachment-archive-")); content = path.join(root, "content"); fs.mkdirSync(content);
    fs.writeFileSync(path.join(content, "script.txt"), "\ufeff镜头1：保留原件\r\n镜头2\n");
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3")); store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x });
    id = store.create().conversation.id; workspace = new AiWorkspaceService(store, db); attachments = new AiAttachmentService(store, workspace);
    image.mockReset().mockResolvedValue({ mimeType: "image/jpeg", data: "/9j/2Q==", width: 3, height: 4, originalWidth: 3, originalHeight: 4, warnings: [] });
    parse.mockReset().mockResolvedValue({ text: "归档文档正文", truncated: false, warnings: [] }); probe.mockReset().mockResolvedValue({ kind: "video", format: "fixture", warnings: [] });
    archive = new AiAttachmentArchive(store, workspace, { parse }, { image, probe, frame: vi.fn() }); grant();
  });
  const grant = (mode: "read-only" | "workspace-write" | "full-access" = "read-only") => workspace.grant(id, { root: content, mode, cloudAnalysis: false, platformUpload: false });
  afterEach(async () => { await workspace.drainPending(); db.close(); vi.restoreAllMocks(); if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-attachment-archive-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 }); });
  const draft = (names = ["script.txt"]) => { attachments.add(id, names); return attachments.forSend(id); };
  const current = (items: AiAttachment[]) => () => {
    if (JSON.stringify(attachments.forSend(id)) !== JSON.stringify(items)) throw Error("draft changed");
    for (const item of items) if (workspace.fileInfo(id, item.path).version !== item.sourceVersion) throw Error("source changed");
  };
  const save = async (names = ["script.txt"]) => {
    const items = draft(names), messageId = randomUUID(); const stage = await archive.stage(id, messageId, items, new AbortController().signal, current(items));
    const message: AiMessage = { id: messageId, conversationId: id, role: "user", text: "fixture", attachments: stage.attachments, status: "completed", createdAt: new Date().toISOString() };
    stage.commit(() => store.saveMessage(message)); stage.discard(); return message;
  };
  const archivedPath = (message: AiMessage, index = 0) => path.join(root, "ai-chat-attachments", message.id, `${message.attachments![index].id}${path.extname(message.attachments![index].name)}`);
  const preview = (message: AiMessage, index = 0) => archive.preview(id, message.id, message.attachments![index].id);
  it("archives exact originals on disk with message-bound hashes, without cloud/upload or blobs in SQLite", async () => {
    const message = await save(), item = message.attachments![0]; const bytes = fs.readFileSync(item.path);
    expect(fs.readFileSync(archivedPath(message))).toEqual(bytes); expect(item.archive).toMatchObject({ messageId: message.id, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(fs.readFileSync(item.path)).toEqual(bytes); expect(store.getConversation(id).workspace).toMatchObject({ cloudAnalysis: false, platformUpload: false });
    expect(JSON.stringify(db.db.prepare("SELECT data_json FROM ai_attachment_archives").all())).not.toContain("保留原件");
    expect((await preview(message)).file?.text).toBe(bytes.toString("utf8")); expect(isSensitiveAiPath(archivedPath(message))).toBe(true);
    expect(() => workspace.read(id, archivedPath(message))).toThrow("凭据");
  });
  it.each(["missing", "replaced"])("previews the archived original when source is %s, never the current same-name file", async action => {
    const message = await save(); if (action === "missing") fs.unlinkSync(message.attachments![0].path); else fs.writeFileSync(message.attachments![0].path, "new unrelated file");
    const restarted = new AiAttachmentArchive(new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }), workspace);
    expect((await restarted.preview(id, message.id, message.attachments![0].id)).file?.text).toContain("保留原件");
  });
  it("keeps directory attachments as references, without recursively copying or creating an empty archive", async () => {
    const message = await save([content]); expect(message.attachments![0].archive).toBeUndefined(); expect(fs.existsSync(path.join(root, "ai-chat-attachments"))).toBe(false);
    await expect(preview(message)).rejects.toThrow("没有可用归档");
  });
  it("commits the archive registry and original message atomically; failed persistence preserves drafts and originals", async () => {
    const items = draft(), messageId = randomUUID(); const stage = await archive.stage(id, messageId, items, new AbortController().signal, current(items));
    expect(() => stage.commit(() => { throw Error("fixture transaction failure"); })).toThrow("transaction"); stage.discard();
    expect(db.db.prepare("SELECT * FROM ai_attachment_archives").all()).toEqual([]); expect(fs.existsSync(path.join(root, "ai-chat-attachments", messageId))).toBe(false);
    expect(attachments.forSend(id)).toEqual(items); expect(fs.existsSync(items[0].path)).toBe(true);
  });
  it("does not replace a previously saved message directory on a duplicate stage", async () => {
    const message = await save(), items = attachments.forSend(id), bytes = fs.readFileSync(archivedPath(message));
    await expect(archive.stage(id, message.id, items, new AbortController().signal, current(items))).rejects.toThrow();
    expect(fs.readFileSync(archivedPath(message))).toEqual(bytes); expect((await preview(message)).file?.text).toContain("保留原件");
  });
  it("rejects unknown, foreign and tampered message/attachment identities before reading files", async () => {
    const message = await save(); const other = store.create().conversation.id;
    await expect(archive.preview(other, message.id, message.attachments![0].id)).rejects.toThrow();
    await expect(archive.preview(id, randomUUID(), message.attachments![0].id)).rejects.toThrow();
    await expect(archive.preview(id, message.id, randomUUID())).rejects.toThrow();
    message.attachments![0].archive!.sha256 = "a".repeat(64); store.saveMessage(message); await expect(preview(message)).rejects.toThrow("身份不一致");
  });
  it.each(["revoke", "different-root"])("applies current source permissions after %s without requiring the original file to exist", async action => {
    const message = await save(); fs.unlinkSync(message.attachments![0].path);
    if (action === "revoke") workspace.revoke(id); else workspace.grant(id, { root: fs.mkdtempSync(path.join(root, "other-")), mode: "read-only", cloudAnalysis: false, platformUpload: false });
    await expect(preview(message)).rejects.toThrow(); grant(); expect((await preview(message)).file?.text).toContain("保留原件");
  });
  it.each(["corrupt", "missing"])("fails closed on %s archive without falling back to source", async action => {
    const message = await save(); if (action === "corrupt") fs.writeFileSync(archivedPath(message), Buffer.alloc(message.attachments![0].size, 65)); else fs.unlinkSync(archivedPath(message));
    await expect(preview(message)).rejects.toThrow(); expect(fs.readFileSync(message.attachments![0].path, "utf8")).toContain("保留原件");
  });
  it("refuses an archive-root junction, not following it into another location", async () => {
    const message = await save(), archiveRoot = path.join(root, "ai-chat-attachments"); const moved = `${archiveRoot}-kept`;
    fs.renameSync(archiveRoot, moved); fs.symlinkSync(moved, archiveRoot, process.platform === "win32" ? "junction" : "dir"); await expect(preview(message)).rejects.toThrow("归档目录身份异常");
  });
  it.each(["revoke", "abort", "source"])("cleans only this unsaved copy when %s interrupts staging", async action => {
    const items = draft(), messageId = randomUUID(), controller = new AbortController(); let calls = 0;
    const check = () => {
      calls++;
      if (calls === 3) { if (action === "revoke") workspace.revoke(id); if (action === "abort") controller.abort(); if (action === "source") fs.writeFileSync(items[0].path, "changed"); }
      current(items)();
    };
    await expect(archive.stage(id, messageId, items, controller.signal, check)).rejects.toThrow();
    expect(fs.existsSync(path.join(root, "ai-chat-attachments", messageId))).toBe(false); expect(attachments.forSend(id)).toEqual(items); expect(db.db.prepare("SELECT * FROM ai_attachment_archives").all()).toEqual([]);
  });
  it("rejects a >1GB batch before copying, without truncation or automatic compression", async () => {
    const item = draft()[0]; const items = Array.from({ length: 3 }, () => ({ ...item, id: randomUUID(), name: "clip.mp4", kind: "video" as const, size: 512 * 1024 * 1024 }));
    await expect(archive.stage(id, randomUUID(), items, new AbortController().signal, () => {})).rejects.toThrow("1GB"); expect(fs.existsSync(path.join(root, "ai-chat-attachments"))).toBe(false);
  });
  it("exports original bytes without changing the archive and refuses overwrite or out-of-scope destinations", async () => {
    const message = await save(), item = message.attachments![0], target = path.join(content, "restored.txt"); fs.unlinkSync(item.path);
    await expect(archive.export(id, message.id, item.id, target)).rejects.toThrow("只读"); expect(fs.existsSync(target)).toBe(false); grant("workspace-write");
    await expect(archive.export(id, message.id, item.id, path.join(root, "outside.txt"))).rejects.toThrow("超出");
    expect(await archive.export(id, message.id, item.id, target)).toEqual({ path: target }); expect(fs.readFileSync(target)).toEqual(fs.readFileSync(archivedPath(message)));
    fs.writeFileSync(target, "keep this"); await expect(archive.export(id, message.id, item.id, target)).rejects.toThrow(); expect(fs.readFileSync(target, "utf8")).toBe("keep this");
  });
  it("removes its incomplete exclusive export when integrity fails, never exporting corrupt bytes as success", async () => {
    const message = await save(); grant("workspace-write"); fs.writeFileSync(archivedPath(message), Buffer.alloc(message.attachments![0].size, 65)); const target = path.join(content, "restored.txt");
    await expect(archive.export(id, message.id, message.attachments![0].id, target)).rejects.toThrow("校验失败"); expect(fs.existsSync(target)).toBe(false);
    expect(fs.readdirSync(content).some(name => name.startsWith(".xinying-file-archive-"))).toBe(false);
  });
  it("does not overwrite a concurrently created export target at exclusive publication", async () => {
    const message = await save(); grant("workspace-write"); const target = path.join(content, "restored.txt"), link = fs.promises.link.bind(fs.promises);
    vi.spyOn(fs.promises, "link").mockImplementation(async (source, destination) => { fs.writeFileSync(target, "concurrent owner"); return link(source, destination); });
    await expect(archive.export(id, message.id, message.attachments![0].id, target)).rejects.toThrow(); expect(fs.readFileSync(target, "utf8")).toBe("concurrent owner");
    expect(fs.readdirSync(content).some(name => name.startsWith(".xinying-file-archive-"))).toBe(false);
  });
  it("archives and exports a >50MB original as bounded disk streams rather than IPC/model blobs", async () => {
    const source = path.join(content, "large.mp4"); fs.closeSync(fs.openSync(source, "wx")); fs.truncateSync(source, 54 * 1024 * 1024);
    const message = await save(["large.mp4"]); const item = message.attachments![0]; expect(fs.statSync(archivedPath(message)).size).toBe(54 * 1024 * 1024);
    expect(JSON.stringify(store.get(id)).length).toBeLessThan(5000); fs.unlinkSync(source); grant("workspace-write");
    const target = path.join(content, "restored.mp4"); await archive.export(id, message.id, item.id, target); expect(fs.statSync(target).size).toBe(54 * 1024 * 1024);
    expect((await preview(message)).media?.size).toBe(54 * 1024 * 1024);
  }, 15000);
  it.each(["image", "document", "video"] as const)("previews archived %s with the existing bounded parser, without exposing a private path", async kind => {
    const name = kind === "image" ? "frame.png" : kind === "document" ? "brief.pdf" : "clip.mp4"; fs.writeFileSync(path.join(content, name), "fixture archived source");
    const message = await save([name]); fs.unlinkSync(message.attachments![0].path); const result = await preview(message);
    expect(result.source).toBe("archive"); expect(JSON.stringify(result)).not.toContain("ai-chat-attachments");
    if (kind === "image") expect(image).toHaveBeenCalledWith(Buffer.from("fixture archived source"), expect.any(AbortSignal));
    if (kind === "document") expect(parse).toHaveBeenCalledWith(Buffer.from("fixture archived source"), ".pdf", expect.any(AbortSignal));
    if (kind === "video") expect(probe).toHaveBeenCalledWith(archivedPath(message), expect.any(AbortSignal));
  });
  it("revocation blocks an in-flight preview and shutdown drain waits actual parser cleanup", async () => {
    fs.writeFileSync(path.join(content, "brief.pdf"), "fixture"); const message = await save(["brief.pdf"]); let finish!: () => void;
    parse.mockImplementation(() => new Promise(resolve => { finish = () => resolve({ text: "not returned", truncated: false, warnings: [] }); }));
    const pending = preview(message); const rejected = expect(pending).rejects.toThrow(); await vi.waitFor(() => expect(parse).toHaveBeenCalledOnce()); workspace.revoke(id);
    let drained = false; const drain = workspace.drainPending().then(() => { drained = true; }); await new Promise(resolve => setTimeout(resolve, 15)); expect(drained).toBe(false);
    finish(); await rejected; await drain; expect(drained).toBe(true);
  });
  it("bounds concurrent archive parsing/export work and releases slots only when readers finish", async () => {
    fs.writeFileSync(path.join(content, "brief.pdf"), "fixture"); const message = await save(["brief.pdf"]); const finish: Array<() => void> = [];
    parse.mockImplementation(() => new Promise(resolve => finish.push(() => resolve({ text: "fixture", truncated: false, warnings: [] }))));
    const first = preview(message), second = preview(message); await vi.waitFor(() => expect(parse).toHaveBeenCalledTimes(2));
    await expect(preview(message)).rejects.toThrow("已有两个附件"); expect(parse).toHaveBeenCalledTimes(2);
    finish.forEach(resolve => resolve()); await Promise.all([first, second]); parse.mockResolvedValue({ text: "next", truncated: false, warnings: [] });
    expect((await preview(message)).file?.text).toBe("next");
  });
});
