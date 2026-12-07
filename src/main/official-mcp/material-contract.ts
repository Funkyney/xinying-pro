import type { ReferenceAsset } from "../../shared/contracts";
import type { JsonObject } from "./transport";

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
    const count = counts.get(name) ?? 0;
    if (slot.required === true && count === 0 || slot.min_count !== undefined && count < slot.min_count
      || slot.max_count !== undefined && count > slot.max_count) return `素材数量不符合官方 ${name} 限制`;
  }
  return null;
}

export function officialMaterialUploadFailure(reference: Pick<ReferenceAsset, "name" | "fileSize">, validation: unknown): string | null {
  const rule = validation && typeof validation === "object" && !Array.isArray(validation) ? validation as JsonObject : undefined;
  if (!rule || !Number.isFinite(rule.maxSize) || rule.maxSize <= 0 || !Array.isArray(rule.formats) || rule.formats.length === 0
    || rule.formats.some((format: unknown) => typeof format !== "string" || !format.trim())) return "官方模型未给出可验证的素材上传限制";
  if (!Number.isSafeInteger(reference.fileSize) || reference.fileSize <= 0) return "本地素材文件大小无效，未上传或更改原文件";
  if (reference.fileSize > Math.min(rule.maxSize, 500) * 1024 * 1024) return "素材超过官方单文件上传限制";
  const extension = reference.name.split(".").pop()?.toLowerCase();
  if (!rule.formats.includes(extension)) return "素材格式不符合官方模型限制";
  return null;
}

/** Directory-only preflight for the picker, not approval of an actual file. */
export function officialImageUploadIssue(models: JsonObject[], name: string, variant?: string): string | undefined {
  const matching = models.filter(model => model.model_name === name && (!variant || model.model_variant === variant));
  const functions = matching.flatMap(model => Array.isArray(model.function_list) ? model.function_list : [])
    .filter(fn => fn?.inner_task_type === "txt2img");
  if (functions.length !== 1) return "参考图上传契约尚未唯一确认";
  const validation = functions[0].inputConfig?.imageValidation;
  const extension = Array.isArray(validation?.formats) && typeof validation.formats[0] === "string" ? validation.formats[0] : "png";
  return officialMaterialUploadFailure({ name: `reference.${extension}`, fileSize: 1 }, validation) ?? undefined;
}
