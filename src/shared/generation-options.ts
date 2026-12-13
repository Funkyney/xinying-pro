import type { GenerationOptions, ProjectMode } from "./contracts";
import { modelProfile } from "./model-profiles";

/** 已核验 Seedance 2.0/2.5 的官方图片审核；视频和其他模型保留独立授权。 */
export function nativeImageAuditEnabled(options: GenerationOptions & { modelName?: string }): boolean {
  return options.autoPortraitAudit ?? modelProfile(options.modelName)?.autoPortraitAuditSupported
    ?? /^Seedance 2\.(?:0|5)\s/.test(options.modelName ?? "");
}

/** Local routing only, never submission approval. Native txt2img accepts image
 * references under the image model's own safety rules; it does not register
 * Seedance video portrait assets. The official planner still validates the
 * live model, image slot and request contract. Never records a no-person claim. */
export function usesDirectImageReferences(options: GenerationOptions & { modelName?: string; mode?: ProjectMode }): boolean {
  if (options.mode === "image-generation") return modelProfile(options.modelName)?.outputKind === "image";
  return nativeImageAuditEnabled(options);
}

export function generationOptions(options: GenerationOptions & { modelName?: string }): Required<Omit<GenerationOptions, "imageBackground">> & Pick<GenerationOptions, "imageBackground"> {
  return {
    ...(options.imageBackground !== undefined ? { imageBackground: options.imageBackground } : {}),
    autoPortraitAudit: nativeImageAuditEnabled(options),
    promptOptimizer: options.promptOptimizer ?? false,
    draftMode: options.draftMode ?? false,
    smartBalance: options.draftMode ? false : options.smartBalance ?? false,
    inspiration: options.inspiration ?? {},
  };
}
