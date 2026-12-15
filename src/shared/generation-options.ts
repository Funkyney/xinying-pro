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

export function generationOptions(options: GenerationOptions & { modelName?: string }): Required<Omit<GenerationOptions, "imageBackground" | "imageOutputFormat">> & Pick<GenerationOptions, "imageBackground" | "imageOutputFormat"> {
  return {
    ...(options.imageBackground !== undefined ? { imageBackground: options.imageBackground } : {}),
    ...(options.imageOutputFormat !== undefined ? { imageOutputFormat: options.imageOutputFormat } : {}),
    autoPortraitAudit: nativeImageAuditEnabled(options),
    promptOptimizer: options.promptOptimizer ?? false,
    draftMode: options.draftMode ?? false,
    smartBalance: options.draftMode ? false : options.smartBalance ?? false,
    inspiration: options.inspiration ?? {},
  };
}

type GenerationOutputOptionContext = GenerationOptions & { mode?: ProjectMode; modelName?: string };

/** Resolve a new write, not a historical snapshot. Image proposals may inherit
 * an unrelated video workbench, but cannot inherit its video-only switches.
 * Keep explicit invalid requests distinguishable from omitted/inherited flags;
 * callers must reject them before storing or applying any new settings. */
export function resolveGenerationOptionsForOutput(base: GenerationOutputOptionContext, explicit: GenerationOutputOptionContext = {}):
  | { supported: true; options: ReturnType<typeof generationOptions> }
  | { supported: false; field: "draftMode" | "smartBalance"; reason: string } {
  const patch = Object.fromEntries(Object.entries(explicit).filter(([, value]) => value !== undefined));
  const resolved = { ...base, ...patch };
  if (resolved.mode !== "image-generation") return { supported: true, options: generationOptions(resolved) };
  if (explicit.draftMode === true) return { supported: false, field: "draftMode", reason: "图片生成不支持视频样片模式；请关闭样片选项，图片分辨率不会自动改为480p" };
  if (explicit.smartBalance === true) return { supported: false, field: "smartBalance", reason: "图片生成不支持视频智能均衡；请关闭该选项，未更改图片模型或分辨率" };
  return { supported: true, options: { ...generationOptions(resolved), draftMode: false, smartBalance: false } };
}
