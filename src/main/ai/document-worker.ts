import { parentPort, workerData } from "node:worker_threads";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import yauzl from "yauzl";
import type { AiDocumentSelection, AiDocumentText, AiDocumentWindow, AiDocumentWindowOptions } from "../../shared/ai-contracts";

const MAX_TEXT = 120_000;
const MAX_XML = 12 * 1024 * 1024;
const MAX_INFLATED = 48 * 1024 * 1024;
class Output {
  text = "";
  truncated = false;
  private skip: number;
  constructor(private readonly window?: AiDocumentWindowOptions) { this.skip = window?.offset ?? 0; }
  append(text: string): void {
    if (this.skip) { const skipped = Math.min(this.skip, text.length); this.skip -= skipped; text = text.slice(skipped); }
    const remaining = (this.window?.maxCharacters ?? MAX_TEXT) - this.text.length;
    this.text += text.slice(0, remaining);
    this.truncated ||= text.length > remaining;
  }
  finish(result: Omit<AiDocumentText, "text" | "truncated">, selection?: AiDocumentSelection, nextSelection: AiDocumentSelection | null = null, totalSheets?: number): AiDocumentText | AiDocumentWindow {
    if (this.skip) throw Error("文字偏移超出所选文档范围，请核对selection或从offset=0重新读取");
    if (!this.window) return { ...result, text: this.text, truncated: this.truncated || nextSelection !== null };
    const before = selection?.kind === "pdf" ? selection.startPage > 1 : selection?.kind === "xlsx" ? selection.startSheet > 1 : false;
    return { ...result, text: this.text, truncated: before || this.window.offset > 0 || this.truncated || nextSelection !== null,
      selection: selection!, offset: this.window.offset, nextOffset: this.truncated ? this.window.offset + this.text.length : null,
      nextSelection: this.truncated ? null : nextSelection, ...(totalSheets === undefined ? {} : { totalSheets }) };
  }
}
function xml(bytes: Buffer): Document {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text)) throw new Error("文档含不支持的 XML 实体声明，已拒绝解析");
  let invalid = false;
  const result = new DOMParser({ errorHandler: { warning: () => { invalid = true; }, error: () => { invalid = true; }, fatalError: () => { invalid = true; } } }).parseFromString(text, "application/xml");
  if (invalid || !result.documentElement) throw new Error("文档 XML 已损坏，无法可靠解析");
  return result;
}
function descendants(node: Document | Element, localName: string): Element[] {
  return Array.from(node.getElementsByTagNameNS("*", localName));
}
function children(node: Node, localName?: string): Element[] {
  return Array.from(node.childNodes).filter((child): child is Element => child.nodeType === 1 && (!localName || (child as Element).localName === localName));
}
function richText(node: Element): string { return descendants(node, "t").map(item => item.textContent ?? "").join(""); }

/** Read selected OOXML members in memory, never extract files to disk or follow relationships to URLs. */
async function officeParts(bytes: Buffer, extension: string): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, zip) => {
      if (error || !zip) { reject(new Error("文档不是有效的 Office 文件，可能已损坏或加密")); return; }
      const parts = new Map<string, Buffer>(); let inflated = 0; let entries = 0; let done = false;
      const fail = () => { if (done) return; done = true; zip.close(); reject(new Error("Office 文档损坏、加密或超过安全解析上限")); };
      zip.on("error", fail);
      zip.on("end", () => { if (!done) { done = true; zip.close(); resolve(parts); } });
      zip.on("entry", (entry: yauzl.Entry) => {
        if (++entries > 5000 || entry.isEncrypted() || entry.fileName.split("/").includes("..")) { fail(); return; }
        const selected = extension === ".docx" ? /^word\/(?:document|footnotes|endnotes|header\d+|footer\d+)\.xml$/.test(entry.fileName)
          : /^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/sheet[^/]+\.xml)$/.test(entry.fileName);
        if (!selected) { zip.readEntry(); return; }
        if (parts.has(entry.fileName) || entry.uncompressedSize > MAX_XML || inflated + entry.uncompressedSize > MAX_INFLATED) { fail(); return; }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) { fail(); return; }
          const chunks: Buffer[] = []; let size = 0;
          stream.on("error", fail);
          stream.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_XML || inflated + size > MAX_INFLATED) { stream.destroy(); fail(); return; }
            chunks.push(chunk);
          });
          stream.on("end", () => {
            if (done) return;
            inflated += size; parts.set(entry.fileName, Buffer.concat(chunks)); zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}
function parseWord(parts: Map<string, Buffer>, window?: AiDocumentWindowOptions): AiDocumentText {
  if (!parts.has("word/document.xml")) throw new Error("DOCX 缺少正文，无法解析");
  const output = new Output(window);
  const names = ["word/document.xml", ...[...parts.keys()].filter(name => name !== "word/document.xml").sort()];
  for (const name of names) {
    if (output.truncated) break;
    if (name !== "word/document.xml") output.append(`\n[${name}]\n`);
    const document = xml(parts.get(name)!);
    // Walk in document order, retaining paragraph, table-cell and explicit line
    // boundaries. Field instructions, hyperlinks, embedded objects and macros
    // are never interpreted or executed.
    const visit = (node: Node): void => {
      if (output.truncated) return;
      if (node.nodeType === 1) {
        const element = node as Element;
        if (element.localName === "t") { output.append(element.textContent ?? ""); return; }
        if (element.localName === "tab") output.append("\t");
        if (["br", "cr"].includes(element.localName)) output.append("\n");
        for (const child of Array.from(node.childNodes)) visit(child);
        if (["p", "tr"].includes(element.localName)) output.append("\n");
        if (element.localName === "tc") output.append("\t");
      }
    };
    visit(document.documentElement);
  }
  return output.finish({ format: "docx", warnings: ["仅提取文字，不执行宏、嵌入内容或外部链接；图片和版式不包含在文本中。"] }, window?.selection);
}
function parseWorkbook(parts: Map<string, Buffer>, window?: AiDocumentWindowOptions): AiDocumentText {
  const workbook = parts.get("xl/workbook.xml"); const rels = parts.get("xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) throw new Error("XLSX 缺少工作簿信息，无法解析");
  const relationships = new Map<string, string>();
  for (const rel of descendants(xml(rels), "Relationship")) {
    if (rel.getAttribute("TargetMode") === "External" || !rel.getAttribute("Type")?.endsWith("/worksheet")) continue;
    const target = rel.getAttribute("Target") ?? "";
    if (target.includes("\\") || /[?#:]/.test(target)) continue;
    const resolved = target.startsWith("/") ? path.posix.normalize(target.slice(1)) : path.posix.normalize(path.posix.join("xl", target));
    if (resolved.startsWith("xl/worksheets/")) relationships.set(rel.getAttribute("Id") ?? "", resolved);
  }
  const shared = parts.get("xl/sharedStrings.xml");
  const strings = shared ? descendants(xml(shared), "si").map(richText) : [];
  const output = new Output(window); const sheets: string[] = []; let hasFormula = false;
  const allSheets = descendants(xml(workbook), "sheet");
  if (!allSheets.length) throw new Error("XLSX 中没有可读取的工作表");
  const requested = window?.selection.kind === "xlsx" ? window.selection : undefined;
  const start = requested?.startSheet ?? 1;
  if (start > allSheets.length) throw Error("工作表起始序号超出文档范围");
  const count = Math.min(requested?.sheetCount ?? allSheets.length, allSheets.length - start + 1);
  for (const sheet of allSheets.slice(start - 1, start - 1 + count)) {
    if (output.truncated) break;
    const id = sheet.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? sheet.getAttribute("r:id") ?? "";
    const member = relationships.get(id); const data = member ? parts.get(member) : undefined;
    if (!data) throw new Error("XLSX 工作表缺失或引用了不支持的外部内容");
    const name = sheet.getAttribute("name") ?? `Sheet ${sheets.length + 1}`; sheets.push(name);
    output.append(`\n[工作表：${name}${sheet.getAttribute("state") && sheet.getAttribute("state") !== "visible" ? "；隐藏表" : ""}]\n`);
    for (const row of descendants(xml(data), "row")) {
      if (output.truncated) break;
      const cells: string[] = [];
      for (const cell of children(row, "c")) {
        const type = cell.getAttribute("t"); const value = children(cell, "v")[0]?.textContent ?? "";
        const formula = children(cell, "f")[0]?.textContent;
        let text: string;
        if (type === "s") { const index = Number(value); if (!/^\d+$/.test(value) || !Number.isSafeInteger(index) || index >= strings.length) throw new Error("XLSX 共享字符串索引无效"); text = strings[index]; }
        else if (type === "inlineStr") text = children(cell, "is").map(richText).join("");
        else if (type === "b") text = value === "1" ? "TRUE" : "FALSE";
        else text = value;
        if (formula !== undefined) { hasFormula = true; text += `${text ? " " : ""}[公式：=${formula}；未执行]`; }
        if (text) cells.push(`${cell.getAttribute("r") ?? "单元格"}=${text}`);
      }
      if (cells.length) output.append(`${cells.join("\t")}\n`);
    }
  }
  const nextSelection: AiDocumentSelection | null = requested && start + count <= allSheets.length
    ? { kind: "xlsx", startSheet: start + count, sheetCount: Math.min(requested.sheetCount, allSheets.length - start - count + 1) } : null;
  return output.finish({ format: "xlsx", sheets, warnings: ["仅提取单元格原始值；日期可能为 Excel 序列值，不还原样式、图表或嵌入图片。", ...(hasFormula ? ["公式只展示公式文本和文件保存的缓存值，不执行或重新计算，缓存值可能过期。"] : [])] }, requested ? { kind: "xlsx", startSheet: start, sheetCount: count } : undefined, nextSelection, window ? allSheets.length : undefined);
}
async function parsePdf(bytes: Uint8Array, window?: AiDocumentWindowOptions): Promise<AiDocumentText> {
  // Keep native ESM import when this file is compiled to CommonJS by tsc.
  const nativeImport = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<any>;
  const pdfjs = await nativeImport("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, useWorkerFetch: false, useSystemFonts: false, disableFontFace: true, stopAtErrors: true, maxImageSize: 0, verbosity: 0 });
  try {
    const pdf = await task.promise;
    const output = new Output(window); const totalPages = pdf.numPages;
    const requested = window?.selection.kind === "pdf" ? window.selection : undefined;
    const start = requested?.startPage ?? 1;
    if (start > totalPages) throw Error("PDF起始页超出文档范围");
    const count = Math.min(requested?.pageCount ?? 100, totalPages - start + 1);
    for (let index = start; index < start + count && !output.truncated; index++) {
      const page = await pdf.getPage(index); const content = await page.getTextContent();
      output.append(`\n[第 ${index} 页]\n`);
      for (const item of content.items) if (typeof item.str === "string") output.append(`${item.str}${item.hasEOL ? "\n" : " "}`);
      output.append("\n"); page.cleanup();
    }
    const nextSelection: AiDocumentSelection | null = start + count <= totalPages
      ? { kind: "pdf", startPage: start + count, pageCount: Math.min(requested?.pageCount ?? 100, totalPages - start - count + 1) } : null;
    return output.finish({ format: "pdf", totalPages, warnings: ["仅提取 PDF 文字层，不执行脚本或访问链接；扫描件需另行 OCR，排版阅读顺序可能有差异。"] }, requested ? { kind: "pdf", startPage: start, pageCount: count } : undefined, nextSelection);
  } catch (error) {
    if ((error as Error)?.name === "PasswordException") throw new Error("PDF 已加密，请先自行解密后再分析；不会尝试破解密码");
    if (error instanceof Error && /^(?:PDF起始页超出|文字偏移超出)/.test(error.message)) throw error;
    throw new Error("PDF 无法解析，可能已损坏或包含不支持的内容");
  } finally { await task.destroy(); }
}
async function main(): Promise<AiDocumentText> {
  const data = workerData as { bytes: Uint8Array; extension: string; window?: AiDocumentWindowOptions };
  if (data.extension === ".pdf") return parsePdf(data.bytes, data.window);
  const parts = await officeParts(Buffer.from(data.bytes), data.extension);
  return data.extension === ".docx" ? parseWord(parts, data.window) : parseWorkbook(parts, data.window);
}
if (parentPort) void main().then(result => parentPort!.postMessage({ result }), error => parentPort!.postMessage({ error: error instanceof Error ? error.message : "文档解析失败" }));
