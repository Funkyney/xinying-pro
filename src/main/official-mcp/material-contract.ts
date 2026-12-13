import type { ReferenceAsset } from "../../shared/contracts";
import type { JsonObject } from "./transport";

/** material_upload_proxy read-only declaration; pinned evidence is retained in
 * tests/fixtures/official-generation-upload-20261214.json. */
export const OFFICIAL_UPLOAD_MAX_SIZE_MB = 500;

/** Validate model-side limits before any runtime lease or file upload. The
 * request-schema validator remains responsible for the actual request body. */
export function officialMaterialContractFailure(slots: unknown, materials: ReadonlyArray<{ slot: string }>): string | null {
  const invalid = "官方模型素材契约不完整或有歧义，未猜测数量限制";
  if (!Array.isArray(slots)) return invalid;
  const declarations = new Map<string, JsonObject>();
  for (const slot of slots) {
    if (!slot || typeof slot !== "object" || Array.isArray(slot) || typeof slot.slot !== "string" || !slot.slot.trim()
      || declarations.has(slot.slot)) return invalid;
    declarations.set(slot.slot, slot);
    if (slot.slot === "prompt") continue;
    if (slot.required !== undefined && typeof slot.required !== "boolean") return invalid;
    if ([slot.min_count, slot.max_count].some(value => value !== undefined && (!Number.isSafeInteger(value) || value < 0))) return invalid;
    if (slot.min_count !== undefined && slot.max_count !== undefined && slot.min_count > slot.max_count) return invalid;
  }
  const counts = new Map<string, number>();
  for (const material of materials) {
    if (!declarations.has(material.slot)) return "模型目录没有声明所选素材槽位";
    counts.set(material.slot, (counts.get(material.slot) ?? 0) + 1);
  }
  for (const [name, slot] of declarations) {
    if (name === "prompt") continue;
    if (slot.requires !== undefined && (typeof slot.requires !== "string" || !slot.requires.trim()
      || slot.requires !== slot.requires.trim() || slot.requires === name || slot.requires === "prompt"
      || !declarations.has(slot.requires))) return invalid;
    const count = counts.get(name) ?? 0;
    if (slot.required === true && count === 0 || slot.min_count !== undefined && count < slot.min_count
      || slot.max_count !== undefined && count > slot.max_count) return `素材数量不符合官方 ${name} 限制`;
    if (count > 0 && slot.requires !== undefined && !(counts.get(slot.requires) ?? 0)) return `官方 ${name} 素材需要同时提供 ${slot.requires}，未猜测或丢弃素材`;
  }
  return null;
}

export function officialMaterialUploadFailure(reference: Pick<ReferenceAsset, "name" | "fileSize">, validation: unknown): string | null {
  const rule = validation && typeof validation === "object" && !Array.isArray(validation) ? validation as JsonObject : undefined;
  // The official material_upload_proxy contract declares a 500-MiB total cap.
  // Explicit JSON null means no narrower model cap; an absent/undefined field
  // is incomplete evidence, not permission to invent the model's upload rules.
  const maximum = rule && Object.hasOwn(rule, "maxSize") && rule.maxSize === null ? OFFICIAL_UPLOAD_MAX_SIZE_MB : rule?.maxSize;
  if (!rule || !Number.isFinite(maximum) || maximum <= 0 || !Array.isArray(rule.formats) || rule.formats.length === 0
    || rule.formats.some((format: unknown) => typeof format !== "string" || !format.trim())
    || rule.minSize != null && (!Number.isFinite(rule.minSize) || rule.minSize < 0 || rule.minSize > maximum)) return "官方模型未给出可验证的素材上传限制";
  if (!Number.isSafeInteger(reference.fileSize) || reference.fileSize <= 0) return "本地素材文件大小无效，未上传或更改原文件";
  if (rule.minSize != null && reference.fileSize < rule.minSize * 1024 * 1024) return "素材小于官方单文件上传限制";
  if (reference.fileSize > Math.min(maximum, OFFICIAL_UPLOAD_MAX_SIZE_MB) * 1024 * 1024) return "素材超过官方单文件上传限制";
  const extension = reference.name.split(".").pop()?.toLowerCase();
  if (!rule.formats.some((format: string) => format.toLowerCase() === extension)) return "素材格式不符合官方模型限制";
  return null;
}

/** Select an image-producing function by its declared task, never by a guessed
 * model family. Processing output handling is a separate execution boundary. */
export function officialImageFunction(model: JsonObject | undefined, taskType?: string): JsonObject | undefined {
  const imageTasks = new Set(["txt2img", "img2layer", "remove_bg"]);
  const functions = Array.isArray(model?.function_list) ? model.function_list.filter((fn: JsonObject) => fn && typeof fn.inner_task_type === "string"
    && imageTasks.has(fn.inner_task_type) && (taskType ? fn.inner_task_type === taskType : typeof model?.model_variant === "string" && model.model_variant.endsWith(`:${fn.inner_task_type}`))) : [];
  return functions.length === 1 ? functions[0] : undefined;
}

/** Directory-only preflight for the picker, not approval of an actual file. */
export function officialImageUploadIssue(models: JsonObject[], name: string, variant?: string): string | undefined {
  const matching = models.filter(model => model.model_name === name && (!variant || model.model_variant === variant));
  const functions = matching.flatMap(model => { const fn = officialImageFunction(model); return fn ? [fn] : []; });
  if (functions.length !== 1) return "参考图上传契约尚未唯一确认";
  const validation = functions[0].inputConfig?.imageValidation;
  const extension = Array.isArray(validation?.formats) && typeof validation.formats[0] === "string" ? validation.formats[0] : "png";
  const sampleSize = Number.isFinite(validation?.minSize) && validation.minSize > 0 ? Math.max(1, Math.ceil(validation.minSize * 1024 * 1024)) : 1;
  const failure = officialMaterialUploadFailure({ name: `reference.${extension}`, fileSize: sampleSize }, validation);
  return failure ? `${failure}；仅影响本地参考图，不影响纯文字或有效官方素材编号生成` : undefined;
}
