import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { AiDocumentParser } from "../src/main/ai/documents";
import { documentZip, wordFixture, workbookFixture, pdfFixture } from "./fixtures/ai-documents";

const code = ts.transpileModule(fs.readFileSync(path.resolve("src/main/ai/document-worker.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText;
const parser = () => new AiDocumentParser({ createWorker: options => new Worker(code, { ...options, eval: true }) });
function presentation(external = false) {
  return documentZip({
    "ppt/presentation.xml": '<p:presentation xmlns:p="p" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId r:id="nine"/><p:sldId r:id="one"/></p:sldIdLst></p:presentation>',
    "ppt/_rels/presentation.xml.rels": `<Relationships><Relationship Id="nine" Type="x/slide" Target="${external ? "https://never.invalid/slide.xml" : "slides/slide9.xml"}"${external ? ' TargetMode="External"' : ""}/><Relationship Id="one" Type="x/slide" Target="slides/slide1.xml"/></Relationships>`,
    "ppt/slides/slide9.xml": '<sld><p><t>第一张：黄昏</t></p><p><t>镜头预算</t></p></sld>',
    "ppt/slides/slide1.xml": '<sld><p><t>第二张：海岸</t></p></sld>',
    "ppt/slides/_rels/slide9.xml.rels": '<Relationships><Relationship Id="note" Type="x/notesSlide" Target="../notesSlides/notesSlide7.xml"/></Relationships>',
    "ppt/notesSlides/notesSlide7.xml": '<notes><p><t>演讲者的拍摄备注</t></p></notes>',
  });
}
describe("attachment PPTX and ZIP isolated content analysis", () => {
  it("continues readable ZIP entries when one embedded document is damaged", async () => {
    const value = await parser().parse(documentZip({ "broken.docx": "not an Office archive", "readable.txt": "保留这个可读正文" }), ".zip");
    expect(value.text).toContain("无法解析"); expect(value.text).toContain("保留这个可读正文");
    expect(value.text).not.toContain("not an Office archive");
  });
  it("reads real presentation order, text and notes, not slide filename order", async () => {
    const value = await parser().parse(presentation(), ".pptx");
    expect(value.format).toBe("pptx"); expect(value.text.indexOf("第一张")).toBeLessThan(value.text.indexOf("第二张"));
    expect(value.text).toContain("演讲者的拍摄备注"); expect(value.totalPages).toBe(2); expect(value.truncated).toBe(false);
    expect(value.warnings.join()).toContain("未渲染图片");
  });
  it("paginates exact slides and text offsets", async () => {
    const subject = parser(), bytes = presentation();
    const first = await subject.read(bytes, ".pptx", { selection: { kind: "pptx", startSlide: 1, slideCount: 1 } });
    expect(first.text).not.toContain("第二张"); expect(first.nextSelection).toEqual({ kind: "pptx", startSlide: 2, slideCount: 1 });
    const second = await subject.read(bytes, ".pptx", { selection: first.nextSelection! });
    expect(second.text).toContain("第二张"); expect(second.text).not.toContain("第一张"); expect(second.nextSelection).toBeNull();
    await expect(subject.read(bytes, ".pptx", { selection: { kind: "pptx", startSlide: 3, slideCount: 1 } })).rejects.toThrow("超出");
    await expect(subject.parse(presentation(true), ".pptx")).rejects.toThrow("外部");
  });
  it("reads actual ZIP text and nested Office/PDF contents without extracting or executing", async () => {
    const value = await parser().parse(documentZip({ "brief.txt": "写一个春日故事", "资料.docx": wordFixture(), "预算.xlsx": workbookFixture(), "方案.pptx": presentation(), "说明.pdf": pdfFixture(), "run.exe": "never execute", "photo.png": "not decoded", ".env": "must not disclose" }), ".zip");
    for (const text of ["春日故事", "导演脚本", "镜头一", "第一张", "Director script page 1"]) expect(value.text).toContain(text);
    expect(value.text).not.toContain("never execute"); expect(value.text).not.toContain("must not disclose");
    expect(value.text).toContain("未读取内容"); expect(value.warnings.join()).toContain("不解压");
  });
  it("paginates ZIP entries and continues text without silently omitting later files", async () => {
    const subject = parser(), bytes = documentZip(Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`${index + 1}.txt`, `文件内容${index + 1}`])));
    const first = await subject.read(bytes, ".zip", { selection: { kind: "zip", startEntry: 1, entryCount: 10 } });
    expect(first.nextSelection).toEqual({ kind: "zip", startEntry: 11, entryCount: 10 }); expect(first.text).not.toContain("文件内容11");
    const last = await subject.read(bytes, ".zip", { selection: first.nextSelection! }); expect(last.text).toContain("文件内容12"); expect(last.nextSelection).toBeNull();
    const selection = { kind: "zip" as const, startEntry: 1, entryCount: 1 };
    const head = await subject.read(bytes, ".zip", { selection, maxCharacters: 5 });
    expect(head.nextOffset).toBe(5);
    const tail = await subject.read(bytes, ".zip", { selection, offset: 5 });
    expect(head.text + tail.text).toBe((await subject.read(bytes, ".zip", { selection })).text);
  });
  it("rejects unsafe paths, encrypted/broken archives and corrupted entry data", async () => {
    await expect(parser().parse(documentZip({ "../escape.txt": "unsafe" }), ".zip")).rejects.toThrow();
    await expect(parser().parse(documentZip({ "C:/escape.txt": "unsafe" }), ".zip")).rejects.toThrow();
    const corrupted = documentZip({ "safe.txt": "original" }); corrupted[30 + Buffer.byteLength("safe.txt")] ^= 1;
    await expect(parser().parse(corrupted, ".zip")).rejects.toThrow("安全解析上限");
    const encrypted = documentZip({ "safe.txt": "secret" }); encrypted.writeUInt16LE(1, 6); const central = encrypted.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); encrypted.writeUInt16LE(1, central + 8);
    await expect(parser().parse(encrypted, ".zip")).rejects.toThrow("加密");
  });
});
