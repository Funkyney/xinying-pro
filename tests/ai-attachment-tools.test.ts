import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiAttachmentService } from "../src/main/ai/attachments";
import { AiAttachmentArchive } from "../src/main/ai/attachment-archive";
import { AiSkillManager } from "../src/main/ai/skills";
import { AI_ATTACHMENT_TOOLS, AiToolServer, type AiToolContext } from "../src/main/ai/tool-server";
import type { AiMessage } from "../src/shared/ai-contracts";

describe("conversation-owned archive tools, not private filesystem access", () => {
  let root: string, content: string, id: string, sequence: number;
  let database: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService, archive: AiAttachmentArchive, server: AiToolServer;
  let active: AiToolContext | null;
  const pixels = { mimeType: "image/jpeg" as const, data: "/9j/2Q==", width: 3, height: 4, originalWidth: 3, originalHeight: 4, warnings: [] };
  const image = vi.fn(), parse = vi.fn(), probe = vi.fn();
  const grant = (cloudAnalysis = true, grantRoot = content) => workspace.grant(id, { root: grantRoot, mode: "workspace-write", cloudAnalysis, platformUpload: false });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-archive-tools-")); content = path.join(root, "content"); fs.mkdirSync(content);
    fs.writeFileSync(path.join(content, "script.txt"), "\ufeff归档原脚本\r\n角色连续性\n");
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    store = new AiStore(database, { available: () => false, encrypt: x => x, decrypt: x => x }); id = store.create().conversation.id;
    workspace = new AiWorkspaceService(store, database); grant();
    image.mockReset().mockResolvedValue(pixels); parse.mockReset().mockResolvedValue({ text: "文档原文", warnings: [], truncated: true });
    probe.mockReset().mockResolvedValue({ kind: "video", format: "fixture", durationSeconds: 4, warnings: [] });
    archive = new AiAttachmentArchive(store, workspace, { parse }, { image, probe, frame: vi.fn() });
    active = { conversationId: id, turnToken: "fixture-turn" }; sequence = 0;
    server = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => active, undefined, undefined, archive);
  });
  afterEach(async () => {
    server.close(); await workspace.drainPending(); database.close(); vi.restoreAllMocks();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-archive-tools-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 });
  });
  const save = async (names = ["script.txt"], conversationId = id) => {
    store.update(conversationId, { draftAttachments: [] });
    const attachments = new AiAttachmentService(store, workspace); attachments.add(conversationId, names);
    const messageId = randomUUID(); const stage = await archive.stage(conversationId, messageId, attachments.forSend(conversationId), new AbortController().signal, () => {});
    const message: AiMessage = { id: messageId, conversationId, role: "user", text: "fixture", status: "completed", createdAt: new Date().toISOString(), attachments: stage.attachments };
    stage.commit(() => store.saveMessage(message)); return message;
  };
  const ids = (message: AiMessage, index = 0) => ({ messageId: message.id, attachmentId: message.attachments![index].id });
  const archivePath = (message: AiMessage, index = 0) => path.join(root, "ai-chat-attachments", message.id, `${message.attachments![index].id}${path.extname(message.attachments![index].name)}`);
  const request = (method: string, params: unknown, signal?: AbortSignal) => server.handle(new Request("http://127.0.0.1/mcp", {
    method: "POST", signal, headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method, params }),
  }));
  const call = async (name: string, args: unknown, signal?: AbortSignal) => {
    const response = await request("tools/call", { name, arguments: args }, signal); expect(response.status).toBe(200);
    return (await response.json() as any).result;
  };
  const value = (result: any) => { expect(result.isError, result.content[0].text).not.toBe(true); return JSON.parse(result.content[0].text); };

  it("discovers only metadata, pages newest-first without duplicate entries, and never reads bytes during listing", async () => {
    const first = await save(), second = await save(), third = await save(); fs.unlinkSync(archivePath(first));
    const initial = value(await call("list_chat_attachments", { limit: 2 }));
    expect(initial.attachments.map((item: any) => item.messageId)).toEqual([third.id, second.id]); expect(initial.nextBefore).toBeGreaterThan(0);
    const next = value(await call("list_chat_attachments", { before: initial.nextBefore, limit: 2 }));
    expect(next.attachments.map((item: any) => item.messageId)).toEqual([first.id]); expect(next.nextBefore).toBeNull();
    expect(JSON.stringify(initial)).not.toContain("归档原脚本"); expect(JSON.stringify(initial)).not.toContain("ai-chat-attachments");
    expect(initial.attachments[0]).toMatchObject({ ...ids(third), sourcePath: path.join(content, "script.txt"), sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(image).not.toHaveBeenCalled(); expect(parse).not.toHaveBeenCalled();
    const catalog = (await (await request("tools/list", {})).json() as any).result.tools;
    for (const name of AI_ATTACHMENT_TOOLS) expect(catalog.find((tool: any) => tool.name === name).annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
  });
  it.each(["deleted", "replaced"])("reads exact paged archive text after the original is %s, never the current same-name file", async change => {
    const text = "\ufeff" + "原镜头\r\n".repeat(8001); fs.writeFileSync(path.join(content, "script.txt"), text); const saved = await save();
    if (change === "deleted") fs.unlinkSync(path.join(content, "script.txt")); else fs.writeFileSync(path.join(content, "script.txt"), "NEW-SAME-NAME-MUST-NOT-READ");
    const first = value(await call("read_chat_attachment", ids(saved)));
    expect(first).toMatchObject({ source: "archive", readyForEdit: false, offset: 0, nextOffset: 20_000, totalCharacters: text.length });
    const next = value(await call("read_chat_attachment", { ...ids(saved), offset: first.nextOffset, maxCharacters: 30_000 }));
    expect(first.text + next.text).toBe(text); expect(next.nextOffset).toBeNull(); expect(first.version).toBeUndefined();
    expect(JSON.stringify(first)).not.toContain("ai-chat-attachments");
    expect((await call("read_chat_attachment", { ...ids(saved), offset: text.length + 1 })).isError).toBe(true);
  });
  it("returns archived pixels as a real MCP image block, never hidden base64 text", async () => {
    fs.writeFileSync(path.join(content, "reference.png"), "fixture-image"); const saved = await save(["reference.png"]); fs.unlinkSync(path.join(content, "reference.png"));
    const result = await call("read_chat_attachment", ids(saved));
    expect(result.content).toHaveLength(2); expect(JSON.parse(result.content[0].text)).toMatchObject({ source: "archive", ...ids(saved), width: 3, height: 4 });
    expect(result.content[0].text).not.toContain(pixels.data); expect(result.content[1]).toEqual({ type: "image", data: pixels.data, mimeType: pixels.mimeType });
    expect(image).toHaveBeenCalledOnce(); expect(image.mock.calls[0][0]).toEqual(Buffer.from("fixture-image"));
  });
  it("can read the final characters of an exact 1MB text through both current-file and archive tools", async () => {
    const text = "x".repeat(1024 * 1024 - 8) + "END-TAIL"; fs.writeFileSync(path.join(content, "script.txt"), text); const saved = await save();
    const file = value(await call("read_file", { path: path.join(content, "script.txt"), offset: 1_040_000 }));
    expect(file.text).toBe(text.slice(1_040_000)); expect(file.nextOffset).toBeNull();
    const copy = value(await call("read_chat_attachment", { ...ids(saved), offset: 1_040_000 }));
    expect(copy.text).toBe(file.text); expect(copy.nextOffset).toBeNull(); expect(copy.readyForEdit).toBe(false);
  });
  it("keeps document parser truncation visible and media specs distinct from full audiovisual understanding", async () => {
    fs.writeFileSync(path.join(content, "notes.pdf"), "fixture-pdf"); fs.writeFileSync(path.join(content, "clip.mp4"), "fixture-media"); const saved = await save(["notes.pdf", "clip.mp4"]);
    expect(value(await call("read_chat_attachment", ids(saved)))).toMatchObject({ text: "文档原文", truncated: true, readyForEdit: false });
    const media = value(await call("read_chat_attachment", ids(saved, 1))); expect(media).toMatchObject({ source: "archive", media: { durationSeconds: 4 } });
    expect(media.note).toContain("未转写"); expect(media.note).toContain("不代表人物审核");
    expect((await call("read_chat_attachment", { ...ids(saved, 1), offset: 1 })).isError).toBe(true);
  });
  it.each(["local-only", "revoked", "different-root"])("denies both model tools after %s but does not turn local preview into cloud permission", async change => {
    const saved = await save();
    if (change === "local-only") grant(false);
    else if (change === "revoked") workspace.revoke(id);
    else { const other = path.join(root, "other"); fs.mkdirSync(other); grant(true, other); }
    const listed = await call("list_chat_attachments", {}), read = await call("read_chat_attachment", ids(saved));
    if (change === "different-root") { expect(value(listed)).toMatchObject({ attachments: [], unavailable: 1 }); }
    else expect(listed.isError).toBe(true);
    expect(read.isError).toBe(true); expect(JSON.stringify(read)).not.toContain("归档原脚本");
    if (change === "local-only") expect((await archive.preview(id, saved.id, saved.attachments![0].id)).file?.text).toContain("归档原脚本");
  });
  it("does not leak inaccessible or corrupted entry identities while paging, and never lists another conversation", async () => {
    const first = await save(); const otherRoot = path.join(root, "other-root"); fs.mkdirSync(otherRoot); fs.writeFileSync(path.join(otherRoot, "hidden-title.txt"), "private");
    grant(true, otherRoot); await save(["hidden-title.txt"]); grant();
    const foreign = store.create().conversation.id; workspace.grant(foreign, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false }); const foreignMessage = await save(["script.txt"], foreign);
    const list = value(await call("list_chat_attachments", {})); expect(list.attachments.map((item: any) => item.messageId)).toEqual([first.id]); expect(list.unavailable).toBe(1);
    expect(JSON.stringify(list)).not.toContain("hidden-title"); expect(JSON.stringify(list)).not.toContain(foreignMessage.id);
    expect((await call("read_chat_attachment", ids(foreignMessage))).isError).toBe(true);
    first.attachments![0].archive!.sha256 = "a".repeat(64); store.saveMessage(first);
    const tampered = value(await call("list_chat_attachments", {})); expect(tampered.attachments).toEqual([]); expect(tampered.unavailable).toBe(2);
  });
  it.each(["corrupt", "missing", "junction"])("fails closed on %s archive without reading the original as a fallback", async change => {
    const saved = await save(), file = archivePath(saved);
    if (change === "corrupt") fs.writeFileSync(file, Buffer.alloc(saved.attachments![0].size, 65));
    else if (change === "missing") fs.unlinkSync(file);
    else { const directory = path.dirname(file), moved = `${directory}-kept`; fs.renameSync(directory, moved); fs.symlinkSync(moved, directory, process.platform === "win32" ? "junction" : "dir"); }
    const result = await call("read_chat_attachment", ids(saved)); expect(result.isError).toBe(true); expect(JSON.stringify(result)).not.toContain("归档原脚本");
    expect(JSON.stringify(result)).not.toContain("ai-chat-attachments");
  });
  it("rejects arbitrary paths, other conversation arguments and unbounded pagination before processing", async () => {
    const saved = await save();
    for (const extra of [{ path: archivePath(saved) }, { conversationId: randomUUID() }, { approved: true }, { maxCharacters: 30_001 }, { offset: -1 }]) {
      expect((await call("read_chat_attachment", { ...ids(saved), ...extra })).isError).toBe(true);
    }
    for (const input of [{ limit: 51 }, { before: 0 }, { path: root }, { before: 1.5 }]) expect((await call("list_chat_attachments", input)).isError).toBe(true);
    expect(image).not.toHaveBeenCalled(); expect(parse).not.toHaveBeenCalled();
  });
  it("enforces cloud permission for an empty index and active-turn ownership before discovery", async () => {
    grant(false); expect((await call("list_chat_attachments", {})).isError).toBe(true);
    grant(); expect(value(await call("list_chat_attachments", {}))).toMatchObject({ attachments: [], nextBefore: null });
    active = null; const denied = await call("list_chat_attachments", {}); expect(denied.isError).toBe(true); expect(denied.content[0].text).toContain("活动 AI 对话");
  });
  it("does not echo corrupted registry text into model errors", async () => {
    const saved = await save(); database.db.prepare("UPDATE ai_attachment_archives SET data_json = ?").run('broken registry contains private-path-marker');
    const denied = await call("read_chat_attachment", ids(saved)); expect(denied.isError).toBe(true);
    expect(denied.content[0].text).toContain("记录损坏"); expect(denied.content[0].text).not.toContain("private-path-marker");
    expect(value(await call("list_chat_attachments", {}))).toMatchObject({ attachments: [], unavailable: 1 });
  });
  it("never treats a complete archived script read as current-file read or execution approval", async () => {
    fs.writeFileSync(path.join(content, "helper.cjs"), 'console.log("fixture");'); const saved = await save(["helper.cjs"]);
    const archived = value(await call("read_chat_attachment", ids(saved))); expect(archived.readyForEdit).toBe(false);
    const version = workspace.read(id, path.join(content, "helper.cjs")).version; const confirm = vi.fn(async () => true); workspace.setTextConfirmation(confirm);
    expect((await call("edit_text", { path: path.join(content, "helper.cjs"), text: "replacement", expectedVersion: version })).isError).toBe(true);
    expect((await call("run_script", { requestId: randomUUID(), path: path.join(content, "helper.cjs"), expectedVersion: version, args: [], timeoutMs: 5000 })).isError).toBe(true);
    expect(confirm).not.toHaveBeenCalled(); expect(fs.readFileSync(path.join(content, "helper.cjs"), "utf8")).toContain("console.log");
  });
  it.each(["turn", "cloud"])("withholds delayed pixels after %s ownership changes and waits for the actual decoder to drain", async change => {
    fs.writeFileSync(path.join(content, "reference.png"), "fixture-image"); const saved = await save(["reference.png"]);
    let release!: (value: typeof pixels) => void; image.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const pending = call("read_chat_attachment", ids(saved)); await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    if (change === "turn") active = { ...active!, turnToken: "next-turn" }; else grant(false);
    let drained = false; const drain = change === "cloud" ? workspace.drainPending().then(() => { drained = true; }) : undefined; await Promise.resolve(); expect(drained).toBe(false);
    release(pixels); const result = await pending; await drain;
    expect(result.isError).toBe(true); expect(JSON.stringify(result)).not.toContain(pixels.data);
    if (change === "cloud") expect(drained).toBe(true); else expect(result.content[0].text).toContain("原 AI 对话已结束");
  });
  it("cancels an aborted model request's archive decoder without affecting later reads", async () => {
    fs.writeFileSync(path.join(content, "reference.png"), "fixture-image"); const saved = await save(["reference.png"]);
    let decoderSignal: AbortSignal | undefined;
    image.mockImplementationOnce((_bytes, signal: AbortSignal) => new Promise((_resolve, reject) => { decoderSignal = signal; signal.addEventListener("abort", () => reject(new Error("fixture abort")), { once: true }); }));
    const abort = new AbortController(); const pending = request("tools/call", { name: "read_chat_attachment", arguments: ids(saved) }, abort.signal);
    await vi.waitFor(() => expect(decoderSignal).toBeDefined()); abort.abort(); expect((await pending).status).toBe(499);
    await workspace.drainPending(); expect(decoderSignal!.aborted).toBe(true);
    expect((await call("read_chat_attachment", ids(saved))).isError).not.toBe(true);
    expect(workspace.audit(id)).toEqual(expect.arrayContaining([expect.objectContaining({ operation: "attachment-archive-model", allowed: false })]));
  });
});
