import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiDocumentParser, type AiDocumentReader } from "../src/main/ai/documents";
import { aiReadDocumentInputSchema, resolveAiDocumentWindow, validateAiDocumentWindowResult } from "../src/main/ai/document-window";
import type { AiDocumentWindow } from "../src/shared/ai-contracts";
import { pdfFixture, wordFixture, workbookFixture } from "./fixtures/ai-documents";

const workerCode = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/document-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const parser = () => new AiDocumentParser({ createWorker: options => new Worker(workerCode, { ...options, eval: true }) });
const windowResult = (text = "隔离文字"): AiDocumentWindow => ({ format: "docx", text, truncated: false, warnings: [], selection: { kind: "docx" }, offset: 0, nextOffset: null, nextSelection: null });

describe("bounded document selections in the actual worker", () => {
  it("reads PDF pages beyond 100 and returns the next exact range, never the first-page prefix", async () => {
    const result = await parser().read(pdfFixture(105), ".pdf", { selection: { kind: "pdf", startPage: 101, pageCount: 2 } });
    expect(result).toMatchObject({ totalPages: 105, selection: { kind: "pdf", startPage: 101, pageCount: 2 }, nextOffset: null,
      nextSelection: { kind: "pdf", startPage: 103, pageCount: 2 }, truncated: true });
    expect(result.text).toContain("Director script page 101"); expect(result.text).toContain("Director script page 102");
    expect(result.text).not.toContain("Director script page 100"); expect(result.text).not.toContain("Director script page 103");
    const last = await parser().read(pdfFixture(105), ".pdf", { selection: { kind: "pdf", startPage: 105, pageCount: 2 } });
    expect(last).toMatchObject({ selection: { kind: "pdf", startPage: 105, pageCount: 1 }, nextSelection: null, nextOffset: null, truncated: true });
    expect(last.text).toContain("Director script page 105");
  });
  it("continues text within a PDF range before moving to the next range", async () => {
    const bytes = pdfFixture(3), subject = parser(), selection = { kind: "pdf" as const, startPage: 1, pageCount: 2 };
    const complete = await subject.read(bytes, ".pdf", { selection });
    let offset = 0, text = ""; let last!: AiDocumentWindow;
    do {
      last = await subject.read(bytes, ".pdf", { selection, offset, maxCharacters: 29 }); text += last.text;
      if (last.nextOffset !== null) { expect(last.nextSelection).toBeNull(); expect(last.nextOffset).toBe(offset + last.text.length); }
      offset = last.nextOffset ?? 0;
    } while (last.nextOffset !== null);
    expect(text).toBe(complete.text); expect(last.nextSelection).toEqual({ kind: "pdf", startPage: 3, pageCount: 1 });
  });
  it("reads DOCX characters after the old 120000-character ceiling without changing legacy parse", async () => {
    const bytes = wordFixture("镜".repeat(120_000) + "最后一段真实脚本"), subject = parser();
    const old = await subject.parse(bytes, ".docx"); expect(old.text).toHaveLength(120_000); expect(old.truncated).toBe(true);
    const tail = await subject.read(bytes, ".docx", { offset: 120_000, maxCharacters: 1000 });
    expect(tail.text).toContain("最后一段真实脚本"); expect(tail.text).toContain("宣传片资料");
    expect(tail).toMatchObject({ offset: 120_000, nextOffset: null, nextSelection: null, truncated: true, selection: { kind: "docx" } });
  });
  it("reads a late hidden Excel sheet even when the first sheet fills the legacy extraction", async () => {
    const bytes = workbookFixture(false, "长".repeat(120_010)), subject = parser();
    const old = await subject.parse(bytes, ".xlsx"); expect(old.truncated).toBe(true); expect(old.sheets).toEqual(["分镜"]);
    const first = await subject.read(bytes, ".xlsx", { maxCharacters: 20 }); expect(first.nextOffset).toBe(20); expect(first.nextSelection).toBeNull();
    const second = await subject.read(bytes, ".xlsx", { selection: { kind: "xlsx", startSheet: 2, sheetCount: 1 } });
    expect(second).toMatchObject({ totalSheets: 2, sheets: ["预算"], nextOffset: null, nextSelection: null, truncated: true });
    expect(second.text).toContain("隐藏表"); expect(second.text).toContain("500 [公式：=SUM(B1:B4)；未执行]"); expect(second.text).not.toContain("长");
  });
  it("returns the next workbook sheet and does not claim a skipped prefix was read", async () => {
    const first = await parser().read(workbookFixture(), ".xlsx");
    expect(first).toMatchObject({ totalSheets: 2, nextOffset: null, nextSelection: { kind: "xlsx", startSheet: 2, sheetCount: 1 }, truncated: true, sheets: ["分镜"] });
    expect(first.text).not.toContain("预算");
    const word = await parser().read(wordFixture(), ".docx"); expect(word.truncated).toBe(false);
  });
  it("rejects invalid ranges, mismatched formats, excessive windows and out-of-range offsets", async () => {
    const subject = parser();
    await expect(subject.read(pdfFixture(2), ".pdf", { selection: { kind: "pdf", startPage: 3, pageCount: 1 } })).rejects.toThrow("超出");
    await expect(subject.read(workbookFixture(), ".xlsx", { selection: { kind: "xlsx", startSheet: 3, sheetCount: 1 } })).rejects.toThrow("超出");
    await expect(subject.read(wordFixture(), ".docx", { offset: 1000 })).rejects.toThrow("偏移超出");
    await expect(subject.read(pdfFixture(), ".pdf", { offset: 1000 })).rejects.toThrow("偏移超出");
    await expect(subject.read(wordFixture(), ".docx", { selection: { kind: "pdf", startPage: 1, pageCount: 1 } })).rejects.toThrow("不一致");
    await expect(subject.read(wordFixture(), ".docx", { maxCharacters: 30_001 })).rejects.toThrow();
    await expect(subject.read(pdfFixture(), ".pdf", { selection: { kind: "pdf", startPage: 1, pageCount: 26 } })).rejects.toThrow();
    expect(aiReadDocumentInputSchema.safeParse({ path: "brief.docx", offset: 1 }).success).toBe(false);
    expect(aiReadDocumentInputSchema.safeParse({ path: "brief.docx", approved: true }).success).toBe(false);
  });
  it("rejects invalid worker continuation metadata rather than fabricating an editable version", () => {
    const options = resolveAiDocumentWindow(".docx", {});
    expect(validateAiDocumentWindowResult(windowResult(), options).nextOffset).toBeNull();
    for (const result of [{ ...windowResult(), version: "a".repeat(64) }, { ...windowResult(), nextOffset: 100, truncated: true }, { ...windowResult(), selection: { kind: "pdf", startPage: 1, pageCount: 1 } }]) {
      expect(() => validateAiDocumentWindowResult(result, options)).toThrow("无效");
    }
  });
  it("cancels a window worker and actually releases its process slot", async () => {
    let worker!: Worker; const subject = new AiDocumentParser({ createWorker: options => worker = new Worker("setInterval(() => {},1000)", { ...options, eval: true }) });
    const abort = new AbortController(), pending = subject.read(wordFixture(), ".docx", {}, abort.signal);
    const rejected = expect(pending).rejects.toThrow("已停止"); abort.abort(); await rejected; expect(worker.threadId).toBe(-1);
  });
});

describe("version-bound workspace document continuation", () => {
  let root: string, content: string, id: string, database: XinyingDatabase, store: AiStore, workspace: AiWorkspaceService;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-document-window-")); content = path.join(root, "content"); fs.mkdirSync(content);
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value }); id = store.create().conversation.id;
    workspace = new AiWorkspaceService(store, database, parser());
    workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: true, platformUpload: false });
  });
  afterEach(async () => {
    await workspace.drainPending(); database.close();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-document-window-")) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  it("follows genuine document text windows with a stable source-only version and no write/upload grant", async () => {
    fs.writeFileSync(path.join(content, "brief.docx"), wordFixture());
    const first = await workspace.readDocument(id, "brief.docx", { maxCharacters: 7 }, true);
    const second = await workspace.readDocument(id, "brief.docx", { selection: first.selection, offset: first.nextOffset!, sourceVersion: first.sourceVersion }, true);
    const legacy = await workspace.readContent(id, "brief.docx", true);
    expect(first.sourceVersion).toMatch(/^[a-f0-9]{64}$/); expect(second.sourceVersion).toBe(first.sourceVersion);
    expect(first.text + second.text).toBe(legacy.text); expect(second.nextOffset).toBeNull();
    expect(first).not.toHaveProperty("version"); expect(legacy).not.toHaveProperty("sourceVersion"); expect(legacy).not.toHaveProperty("version");
    expect(store.getConversation(id).workspace).toMatchObject({ mode: "read-only", platformUpload: false });
  });
  it("refuses missing continuation versions and changed files even after restoring mtime", async () => {
    const file = path.join(content, "brief.docx"); fs.writeFileSync(file, wordFixture("first"));
    const first = await workspace.readDocument(id, file, { maxCharacters: 3 }, true), stat = fs.statSync(file);
    await expect(workspace.readDocument(id, file, { offset: 3 }, true)).rejects.toThrow("sourceVersion");
    fs.writeFileSync(file, wordFixture("other")); fs.utimesSync(file, stat.atime, stat.mtime);
    await expect(workspace.readDocument(id, file, { offset: 3, sourceVersion: first.sourceVersion }, true)).rejects.toThrow("版本已变化");
    const changed = await workspace.readDocument(id, file, {}, true); expect(changed.sourceVersion).not.toBe(first.sourceVersion); expect(changed.text).toContain("other");
  });
  it("does not reuse a document version for a different path or allow an unrelated format", async () => {
    fs.writeFileSync(path.join(content, "one.docx"), wordFixture()); fs.copyFileSync(path.join(content, "one.docx"), path.join(content, "two.docx"));
    const first = await workspace.readDocument(id, "one.docx", {}, true);
    await expect(workspace.readDocument(id, "two.docx", { sourceVersion: first.sourceVersion }, true)).rejects.toThrow("版本已变化");
    fs.writeFileSync(path.join(content, "script.cjs"), "console.log('never execute')");
    await expect(workspace.readDocument(id, "script.cjs", {}, true)).rejects.toThrow("仅支持");
  });
  it("caches only identical source/selection/offset windows and rechecks current permissions", async () => {
    const read = vi.fn(async (_bytes: Uint8Array, _extension: string, options: { offset: number }) => ({ ...windowResult(), offset: options.offset, truncated: options.offset > 0 }));
    workspace = new AiWorkspaceService(store, database, { parse: vi.fn(), read }); fs.writeFileSync(path.join(content, "brief.docx"), "fixture");
    const first = await workspace.readDocument(id, "brief.docx", {}, true); await workspace.readDocument(id, "brief.docx", {}, true); expect(read).toHaveBeenCalledTimes(1);
    await workspace.readDocument(id, "brief.docx", { maxCharacters: 100 }, true); expect(read).toHaveBeenCalledTimes(2);
    await workspace.readDocument(id, "brief.docx", { offset: 1, sourceVersion: first.sourceVersion }, true); expect(read).toHaveBeenCalledTimes(3);
    workspace.grant(id, { root: content, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    await expect(workspace.readDocument(id, "brief.docx", {}, true)).rejects.toThrow("云端"); expect(read).toHaveBeenCalledTimes(3);
    expect((await workspace.readDocument(id, "brief.docx")).text).toBe("隔离文字"); expect(read).toHaveBeenCalledTimes(4);
  });
  it.each(["legacy", "window"] as const)("rejects a source changed during asynchronous %s parsing", async kind => {
    let finish!: (result: AiDocumentWindow) => void;
    const parse = vi.fn(() => new Promise<AiDocumentWindow>(resolve => { finish = resolve; }));
    workspace = new AiWorkspaceService(store, database, { parse, read: parse });
    const file = path.join(content, "brief.docx"); fs.writeFileSync(file, "first");
    const pending = kind === "legacy" ? workspace.readContent(id, file, true) : workspace.readDocument(id, file, {}, true);
    fs.writeFileSync(file, "other"); finish(windowResult("must-not-return-old-text"));
    await expect(pending).rejects.toThrow("解析期间发生变化");
    expect(workspace.audit(id)[0]).toMatchObject({ operation: "document-parse", allowed: false });
  });
  it("cancels and drains a pending window after permission revocation", async () => {
    let finish!: (result: AiDocumentWindow) => void; let signal: AbortSignal | undefined;
    const read: NonNullable<AiDocumentReader["read"]> = (_bytes, _extension, _options, active) => { signal = active; return new Promise(resolve => { finish = resolve; }); };
    workspace = new AiWorkspaceService(store, database, { parse: vi.fn(), read }); fs.writeFileSync(path.join(content, "brief.docx"), "fixture");
    const pending = workspace.readDocument(id, "brief.docx", {}, true); workspace.revoke(id); expect(signal?.aborted).toBe(true);
    let drained = false; const draining = workspace.drainPending().then(() => { drained = true; }); await Promise.resolve(); expect(drained).toBe(false);
    finish(windowResult("must-not-leak")); await expect(pending).rejects.toThrow("先选择"); await draining; expect(drained).toBe(true);
  });
  it("does not silently fall back to a prefix-only reader", async () => {
    workspace = new AiWorkspaceService(store, database, { parse: vi.fn() }); fs.writeFileSync(path.join(content, "brief.docx"), "fixture");
    await expect(workspace.readDocument(id, "brief.docx", {}, true)).rejects.toThrow("未用前缀解析冒充");
  });
});
