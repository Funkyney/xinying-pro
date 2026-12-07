import { z } from "zod";
import type { AiDocumentReadOptions, AiDocumentWindowOptions } from "../../shared/ai-contracts";

export const aiDocumentSelectionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pdf"), startPage: z.number().int().min(1).max(10_000_000), pageCount: z.number().int().min(1).max(25) }).strict(),
  z.object({ kind: z.literal("xlsx"), startSheet: z.number().int().min(1).max(5000), sheetCount: z.number().int().min(1).max(10) }).strict(),
  z.object({ kind: z.literal("docx") }).strict(),
  z.object({ kind: z.literal("pptx"), startSlide: z.number().int().min(1).max(5000), slideCount: z.number().int().min(1).max(25) }).strict(),
  z.object({ kind: z.literal("zip"), startEntry: z.number().int().min(1).max(5000), entryCount: z.number().int().min(1).max(25) }).strict(),
]);
const windowShape = {
  selection: aiDocumentSelectionSchema.optional(),
  offset: z.number().int().min(0).max(48 * 1024 * 1024).default(0),
  maxCharacters: z.number().int().min(1).max(30_000).default(20_000),
};
export const aiDocumentReadOptionsSchema = z.object({
  ...windowShape,
  sourceVersion: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict().superRefine((input, context) => {
  if (input.offset > 0 && !input.sourceVersion) context.addIssue({ code: "custom", path: ["sourceVersion"], message: "文字续读必须带上首次读取的sourceVersion；文件变化后需从新版本重新读取" });
});
export const aiReadDocumentInputSchema = aiDocumentReadOptionsSchema.safeExtend({ path: z.string().min(1).max(2048) });
const resultSchema = z.object({
  format: z.enum(["pdf", "docx", "xlsx", "pptx", "zip"]), text: z.string().max(30_000), truncated: z.boolean(),
  warnings: z.array(z.string().max(2000)).max(20),
  totalPages: z.number().int().min(1).max(10_000_000).optional(),
  sheets: z.array(z.string().max(1000)).max(10).optional(), totalSheets: z.number().int().min(1).max(5000).optional(),
  selection: aiDocumentSelectionSchema, offset: z.number().int().min(0),
  nextOffset: z.number().int().min(1).nullable(), nextSelection: aiDocumentSelectionSchema.nullable(),
}).strict();
export function validateAiDocumentWindowResult(value: unknown, options: AiDocumentWindowOptions) {
  const parsed = resultSchema.safeParse(value);
  if (!parsed.success) throw Error("文档分段解析返回无效内容");
  const result = parsed.data, selection = result.selection, expected = options.selection;
  const sameStart = selection.kind === "pdf" && expected.kind === "pdf" ? selection.startPage === expected.startPage && selection.pageCount <= expected.pageCount
    : selection.kind === "xlsx" && expected.kind === "xlsx" ? selection.startSheet === expected.startSheet && selection.sheetCount <= expected.sheetCount
    : selection.kind === "pptx" && expected.kind === "pptx" ? selection.startSlide === expected.startSlide && selection.slideCount <= expected.slideCount
    : selection.kind === "zip" && expected.kind === "zip" ? selection.startEntry === expected.startEntry && selection.entryCount <= expected.entryCount
    : selection.kind === "docx" && expected.kind === "docx";
  if (!sameStart || result.format !== selection.kind || result.offset !== options.offset || result.text.length > options.maxCharacters
    || (result.nextOffset !== null && (!result.truncated || !result.text.length || result.nextOffset !== result.offset + result.text.length || result.nextSelection !== null))
    || (result.offset > 0 && !result.truncated)) throw Error("文档分段解析返回无效范围");
  return result;
}

export function resolveAiDocumentWindow(extension: string, input: AiDocumentReadOptions): AiDocumentWindowOptions {
  const options = z.object(windowShape).strict().parse({ selection: input.selection, offset: input.offset, maxCharacters: input.maxCharacters });
  const kind = extension.slice(1);
  if (!["pdf", "docx", "xlsx", "pptx", "zip"].includes(kind)) throw Error("分段文档读取仅支持PDF、DOCX、XLSX、PPTX或ZIP");
  const selection = options.selection ?? (kind === "pdf" ? { kind: "pdf" as const, startPage: 1, pageCount: 10 }
    : kind === "xlsx" ? { kind: "xlsx" as const, startSheet: 1, sheetCount: 1 }
    : kind === "pptx" ? { kind: "pptx" as const, startSlide: 1, slideCount: 10 }
    : kind === "zip" ? { kind: "zip" as const, startEntry: 1, entryCount: 10 } : { kind: "docx" as const });
  if (selection.kind !== kind) throw Error("文档格式与所选页段或工作表不一致");
  return { selection, offset: options.offset, maxCharacters: options.maxCharacters };
}
