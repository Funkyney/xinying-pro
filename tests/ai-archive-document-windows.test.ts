import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiAttachmentService } from "../src/main/ai/attachments";
import { AiAttachmentArchive } from "../src/main/ai/attachment-archive";
import { AiDocumentParser, type AiDocumentReader } from "../src/main/ai/documents";
import { AiToolServer, type AiToolContext } from "../src/main/ai/tool-server";
import { AiSkillManager } from "../src/main/ai/skills";
import type { AiDocumentReadOptions, AiDocumentWindow, AiMessage } from "../src/shared/ai-contracts";
import { pdfFixture, wordFixture, workbookFixture } from "./fixtures/ai-documents";

const workerCode = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/document-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const parser = () => new AiDocumentParser({ createWorker: options => new Worker(workerCode, { ...options, eval: true }) });
const syntheticWindow = (): AiDocumentWindow => ({ format: "docx", text: "受控旧文档文字", selection: { kind: "docx" }, offset: 0, nextOffset: null, nextSelection: null, truncated: false, warnings: [] });

describe("immutable historical document windows through archive IDs", () => {
  let root: string, content: string, id: string, sequence: number;
  let database: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService, archive: AiAttachmentArchive, server: AiToolServer;
  let active: AiToolContext | null;
  const grant = (cloudAnalysis = true) => workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis, platformUpload: false });
  const configure = (documents: AiDocumentReader = parser()) => {
    server?.close(); archive = new AiAttachmentArchive(store, workspace, documents);
    server = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => active, undefined, undefined, archive);
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-archive-document-")); content = path.join(root, "content"); fs.mkdirSync(content);
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value }); id = store.create().conversation.id;
    workspace = new AiWorkspaceService(store, database, parser()); grant(); active = { conversationId: id, turnToken: "document-window-turn" }; sequence = 0;
    configure();
  });
  afterEach(async () => {
    server.close(); await workspace.drainPending(); database.close(); vi.restoreAllMocks();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-archive-document-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 });
  });
  const save = async (name = "brief.docx", bytes = wordFixture()) => {
    fs.writeFileSync(path.join(content, name), bytes); store.update(id, { draftAttachments: [] });
    const attachments = new AiAttachmentService(store, workspace); attachments.add(id, [name]); const messageId = randomUUID();
    const stage = await archive.stage(id, messageId, attachments.forSend(id), new AbortController().signal, () => {});
    const message: AiMessage = { id: messageId, conversationId: id, role: "user", text: "synthetic document", status: "completed", attachments: stage.attachments, createdAt: new Date().toISOString() };
    stage.commit(() => store.saveMessage(message)); store.update(id, { draftAttachments: [] }); return message;
  };
  const ids = (message: AiMessage) => ({ messageId: message.id, attachmentId: message.attachments![0].id });
  const file = (message: AiMessage) => path.join(root, "ai-chat-attachments", message.id, `${message.attachments![0].id}${path.extname(message.attachments![0].name)}`);
  const read = (message: AiMessage, options: AiDocumentReadOptions = {}, cloud = true) => archive.readDocument(id, message.id, message.attachments![0].id, options, { cloud });
  const call = async (name: string, input: unknown, signal?: AbortSignal) => {
    const response = await server.handle(new Request("http://127.0.0.1/mcp", { method: "POST", signal,
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method: "tools/call", params: { name, arguments: input } }) }));
    if (response.status !== 200) return { httpStatus: response.status };
    return (await response.json() as any).result;
  };
  const value = (result: any) => { expect(result.isError, result.content[0].text).not.toBe(true); return JSON.parse(result.content[0].text); };

  it("continues the saved Word after 120000 characters when the source has been replaced", async () => {
    const saved = await save("brief.docx", wordFixture("镜".repeat(120_000) + "ORIGINAL_ARCHIVE_TAIL"));
    fs.writeFileSync(path.join(content, "brief.docx"), wordFixture("NEW_SAME_NAME_MUST_NOT_READ"));
    const first = await read(saved, { maxCharacters: 5 });
    const tail = await read(saved, { offset: 120_000, selection: first.selection, sourceVersion: first.sourceVersion });
    expect(tail).toMatchObject({ source: "archive", ...ids(saved), nextOffset: null, sourceVersion: first.sourceVersion, sha256: saved.attachments![0].archive!.sha256 });
    expect(tail.text).toContain("ORIGINAL_ARCHIVE_TAIL"); expect(JSON.stringify(tail)).not.toContain("NEW_SAME_NAME");
    expect(JSON.stringify(tail)).not.toContain("ai-chat-attachments"); expect(tail).not.toHaveProperty("version");
    expect(store.getConversation(id).workspace).toMatchObject({ mode: "read-only", platformUpload: false });
  });
  it("selects PDF101–105 and the hidden second workbook sheet after deleting the originals", async () => {
    const pdf = await save("story.pdf", pdfFixture(105)), book = await save("budget.xlsx", workbookFixture(false, "长".repeat(120_010)));
    fs.unlinkSync(path.join(content, "story.pdf")); fs.unlinkSync(path.join(content, "budget.xlsx"));
    const pages = await read(pdf, { selection: { kind: "pdf", startPage: 101, pageCount: 5 } });
    expect(pages.totalPages).toBe(105); expect(pages.text).toContain("Director script page 105"); expect(pages.text).not.toContain("Director script page 100");
    const sheet = await read(book, { selection: { kind: "xlsx", startSheet: 2, sheetCount: 1 } });
    expect(sheet.sheets).toEqual(["预算"]); expect(sheet.totalSheets).toBe(2); expect(sheet.text).toContain("500 [公式：=SUM(B1:B4)；未执行]");
    expect(pages.truncated).toBe(true); expect(sheet.truncated).toBe(true);
  });
  it("reconstructs the same selected document and retains old prefix preview behavior", async () => {
    const saved = await save(), first = await read(saved, { maxCharacters: 7 });
    const second = await read(saved, { selection: first.selection, offset: first.nextOffset!, sourceVersion: first.sourceVersion });
    const old = await archive.preview(id, saved.id, saved.attachments![0].id);
    expect(first.text + second.text).toBe(old.file!.text); expect(old.file).not.toHaveProperty("sourceVersion");
    const reopened = new AiAttachmentArchive(new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value }), workspace, parser());
    expect((await reopened.readDocument(id, saved.id, saved.attachments![0].id, {}, { cloud: true })).sourceVersion).toBe(first.sourceVersion);
  });
  it("binds versions to message/attachment identity and rejects current-file document versions", async () => {
    const first = await save(), second = await save(), initial = await read(first);
    const current = await workspace.readDocument(id, "brief.docx", {}, true);
    for (const sourceVersion of [initial.sourceVersion, current.sourceVersion, "a".repeat(64)]) {
      await expect(read(second, { sourceVersion })).rejects.toThrow("版本不一致");
    }
    await expect(read(first, { offset: 1 })).rejects.toThrow("sourceVersion");
    expect((await read(second)).sourceVersion).not.toBe(initial.sourceVersion);
  });
  it("rechecks byte integrity even on a cached window and never falls back to the still-readable source", async () => {
    const saved = await save(); const first = await read(saved); fs.writeFileSync(file(saved), Buffer.alloc(saved.attachments![0].size, 65));
    await expect(read(saved, { sourceVersion: first.sourceVersion })).rejects.toThrow("校验失败");
    expect(fs.existsSync(path.join(content, "brief.docx"))).toBe(true);
  });
  it("isolates foreign conversations, missing IDs and non-document attachments", async () => {
    const saved = await save(); const other = store.create().conversation.id;
    workspace.grant(other, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    await expect(archive.readDocument(other, saved.id, saved.attachments![0].id)).rejects.toThrow();
    await expect(archive.readDocument(id, randomUUID(), saved.attachments![0].id)).rejects.toThrow();
    const text = await save("script.txt", Buffer.from("text only")); await expect(read(text)).rejects.toThrow("只有PDF");
  });
  it("does not convert local read permission to model permission or borrow a different workspace", async () => {
    const saved = await save(); grant(false);
    await expect(read(saved)).rejects.toThrow("云端"); expect((await read(saved, {}, false)).text).toContain("导演脚本");
    const other = path.join(root, "other"); fs.mkdirSync(other); workspace.grant(id, { root: other, mode: "read-only", cloudAnalysis: true, platformUpload: false });
    await expect(read(saved)).rejects.toThrow("超出");
  });
  it("caches only the exact selection window and returns detached metadata", async () => {
    const reader = parser(), windowRead = vi.spyOn(reader, "read"); configure(reader); const saved = await save();
    const first = await read(saved); (first.selection as any).kind = "pdf";
    const same = await read(saved); expect(same.selection).toEqual({ kind: "docx" }); expect(windowRead).toHaveBeenCalledTimes(1);
    await read(saved, { maxCharacters: 5 }); expect(windowRead).toHaveBeenCalledTimes(2);
    grant(false); await expect(read(saved)).rejects.toThrow("云端"); expect(windowRead).toHaveBeenCalledTimes(2);
  });
  it("rejects a changed saved identity after a delayed parser, even when registry and message agree with each other", async () => {
    let finish!: (result: AiDocumentWindow) => void;
    const windowRead = vi.fn(() => new Promise<AiDocumentWindow>(resolve => { finish = resolve; })); configure({ parse: vi.fn(), read: windowRead });
    const saved = await save(), pending = read(saved); await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    const row = database.db.prepare("SELECT data_json FROM ai_attachment_archives WHERE message_id = ?").get(saved.id) as { data_json: string };
    const changed = JSON.parse(row.data_json); changed.attachment.path = path.join(content, "different-source.docx");
    database.db.prepare("UPDATE ai_attachment_archives SET data_json = ? WHERE message_id = ?").run(JSON.stringify(changed), saved.id);
    saved.attachments![0].path = changed.attachment.path; store.saveMessage(saved); finish(syntheticWindow());
    await expect(pending).rejects.toThrow("身份在解析期间发生变化");
  });
  it("holds archive maintenance and drains delayed window work after cloud revocation", async () => {
    let finish!: (result: AiDocumentWindow) => void; let signal: AbortSignal | undefined;
    const windowRead = vi.fn<NonNullable<AiDocumentReader["read"]>>((_bytes, _extension, _options, activeSignal) => { signal = activeSignal; return new Promise(resolve => { finish = resolve; }); });
    configure({ parse: vi.fn(), read: windowRead }); const saved = await save(), pending = read(saved);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function")); expect(() => archive.withStorageMaintenance(async () => {})).toThrow("正在保存");
    grant(false); expect(signal?.aborted).toBe(true); let drained = false; const drain = workspace.drainPending().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    finish(syntheticWindow()); await expect(pending).rejects.toThrow(); await drain; expect(drained).toBe(true);
  });
  it("does not silently use a prefix-only parser for requested document windows", async () => {
    const parse = vi.fn(); configure({ parse }); const saved = await save(); await expect(read(saved)).rejects.toThrow("未用前缀冒充"); expect(parse).not.toHaveBeenCalled();
  });
  it("uses the existing actual MCP tool for nested document windows without edit or upload authority", async () => {
    const saved = await save("brief.docx", wordFixture("镜".repeat(120_000) + "MCP_ARCHIVE_TAIL"));
    const first = value(await call("read_chat_attachment", { ...ids(saved), document: { maxCharacters: 5 } }));
    const tail = value(await call("read_chat_attachment", { ...ids(saved), document: { selection: first.selection, offset: 120_000, sourceVersion: first.sourceVersion } }));
    expect(tail).toMatchObject({ source: "archive", readyForEdit: false, nextOffset: null }); expect(tail.text).toContain("MCP_ARCHIVE_TAIL");
    expect(tail).not.toHaveProperty("version"); expect(JSON.stringify(tail)).not.toContain("ai-chat-attachments");
    const confirm = vi.fn(async () => true); workspace.setTextConfirmation(confirm);
    expect((await call("edit_text", { path: saved.attachments![0].path, text: "do not change", expectedVersion: tail.sourceVersion })).isError).toBe(true);
    expect(confirm).not.toHaveBeenCalled(); expect(store.getConversation(id).workspace?.platformUpload).toBe(false);
  });
  it("rejects mixed/unknown window arguments and hides private paths on a missing archive", async () => {
    const saved = await save();
    for (const extra of [{ document: {}, offset: 0 }, { document: {}, maxCharacters: 2 }, { document: { path: file(saved) } }, { document: { approved: true } }, { document: { offset: 1 } }, { document: { maxCharacters: 30_001 } }]) {
      expect((await call("read_chat_attachment", { ...ids(saved), ...extra })).isError).toBe(true);
    }
    fs.unlinkSync(file(saved)); const missing = await call("read_chat_attachment", { ...ids(saved), document: {} });
    expect(missing.isError).toBe(true); expect(JSON.stringify(missing)).not.toContain("ai-chat-attachments"); expect(missing.content[0].text).toContain("未回退");
  });
  it("does not return delayed document text to the next AI turn", async () => {
    let finish!: (result: AiDocumentWindow) => void;
    configure({ parse: vi.fn(), read: () => new Promise(resolve => { finish = resolve; }) }); const saved = await save();
    const pending = call("read_chat_attachment", { ...ids(saved), document: {} }); await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    active = { ...active!, turnToken: "later-turn" }; finish(syntheticWindow());
    const result = await pending; expect(result.isError).toBe(true); expect(JSON.stringify(result)).not.toContain("受控旧文档文字");
  });
});
