import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { AI_DOCUMENT_MAX_BYTES, AiDocumentParser } from "../src/main/ai/documents";
import { documentZip, pdfFixture, wordFixture, workbookFixture } from "./fixtures/ai-documents";

const workerCode = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/document-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const parser = () => new AiDocumentParser({ createWorker: options => new Worker(workerCode, { ...options, eval: true }) });
describe("isolated offline document extraction", () => {
  it("extracts real Chinese DOCX paragraphs, table cells and headers without formatting execution", async () => {
    const result = await parser().parse(wordFixture(), ".docx");
    expect(result).toMatchObject({ format: "docx", truncated: false });
    expect(result.text).toContain("导演脚本 & 素材顺序\n"); expect(result.text).toContain("参考图一\n\t人物全景"); expect(result.text).toContain("宣传片资料");
    expect(result.warnings.join()).toContain("不执行");
  });
  it("extracts workbook order, rich shared strings, sparse coordinates, hidden sheets and cached formulas", async () => {
    const result = await parser().parse(workbookFixture(), ".xlsx");
    expect(result.sheets).toEqual(["分镜", "预算"]); expect(result.text).toContain("A1=海边日出\tC1=镜头一\tH1=TRUE");
    expect(result.text).toContain("工作表：预算；隐藏表"); expect(result.text).toContain("C4=500 [公式：=SUM(B1:B4)；未执行]");
    expect(result.warnings.join()).toContain("缓存值可能过期");
  });
  it("reads a real PDF text layer in the worker", async () => {
    const result = await parser().parse(pdfFixture(2), ".pdf");
    expect(result).toMatchObject({ format: "pdf", totalPages: 2, truncated: false });
    expect(result.text).toContain("Director script page 1"); expect(result.text).toContain("第 2 页"); expect(result.text).toContain("Director script page 2");
  });
  it("reports PDF page truncation instead of claiming the whole document was read", async () => {
    const result = await parser().parse(pdfFixture(101), ".pdf");
    expect(result.totalPages).toBe(101); expect(result.truncated).toBe(true);
    expect(result.text).toContain("Director script page 100"); expect(result.text).not.toContain("Director script page 101");
  });
  it("reports the exact text limit", async () => {
    const result = await parser().parse(wordFixture("镜".repeat(120_001)), ".docx");
    expect(result.text.length).toBe(120_000); expect(result.truncated).toBe(true);
  });
  it("rejects entity declarations and never resolves external sheet relationships", async () => {
    const entity = documentZip({ "word/document.xml": '<!DOCTYPE x [<!ENTITY leak SYSTEM "file:///fixture-sensitive">]><w:document xmlns:w="w"><w:t>&leak;</w:t></w:document>' });
    await expect(parser().parse(entity, ".docx")).rejects.toThrow("实体");
    await expect(parser().parse(workbookFixture(true), ".xlsx")).rejects.toThrow("外部");
  });
  it("rejects corrupt, legacy, oversized and empty inputs", async () => {
    await expect(parser().parse(Buffer.from("not a pdf"), ".pdf")).rejects.toThrow("PDF");
    await expect(parser().parse(Buffer.from("not a docx"), ".docx")).rejects.toThrow("损坏或加密");
    await expect(parser().parse(wordFixture(), ".doc")).rejects.toThrow("格式");
    await expect(parser().parse(Buffer.alloc(0), ".pdf")).rejects.toThrow("为空");
    await expect(parser().parse(Buffer.alloc(AI_DOCUMENT_MAX_BYTES + 1), ".pdf")).rejects.toThrow("32 MB");
  });
  it("bounds the uncompressed OOXML size and rejects traversal entries", async () => {
    await expect(parser().parse(documentZip({ "../outside.xml": "never extracted", "word/document.xml": "<document/>" }), ".docx")).rejects.toThrow();
    await expect(parser().parse(documentZip({ "word/document.xml": " ".repeat(12 * 1024 * 1024 + 1) }), ".docx")).rejects.toThrow("安全解析上限");
  });
  it("terminates a stuck worker and permits a later operation", async () => {
    let stuck = true;
    const subject = new AiDocumentParser({ timeoutMs: 1500, createWorker: options => new Worker(stuck ? "setInterval(() => {}, 1000)" : workerCode, { ...options, eval: true }) });
    await expect(subject.parse(wordFixture(), ".docx")).rejects.toThrow("超时");
    stuck = false; expect((await subject.parse(wordFixture(), ".docx")).text).toContain("导演脚本");
  });
  it("aborts the actual document worker immediately and releases its concurrency slot", async () => {
    let worker!: Worker; let stuck = true;
    const subject = new AiDocumentParser({ timeoutMs: 30_000, createWorker: options => worker = new Worker(stuck ? "setInterval(() => {},1000)" : workerCode, { ...options, eval: true }) });
    const abort = new AbortController();
    const pending = subject.parse(wordFixture(), ".docx", abort.signal);
    const rejected = expect(pending).rejects.toThrow("已停止"); abort.abort(); await rejected;
    expect(worker.threadId).toBe(-1);
    await expect(subject.parse(wordFixture(), ".docx", abort.signal)).rejects.toThrow("已停止");
    stuck = false; expect((await subject.parse(wordFixture(), ".docx")).text).toContain("导演脚本");
  });
});
