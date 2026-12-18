import type { GenerationOptions, ProjectMode } from "./contracts";
import { modelProfile } from "./model-profiles";
import { modelSeedancePortraitScope, modelUsesNativeReferenceModeration } from "./generation-reference-policy";

/** 已核验 Seedance 2.0/2.5 的官方图片审核；视频和其他模型保留独立授权。 */
export function nativeImageAuditEnabled(options: GenerationOptions & { modelName?: string }): boolean {
  return options.autoPortraitAudit ?? modelProfile(options.modelName)?.autoPortraitAuditSupported
    ?? /^Seedance 2\.(?:0|5)\s/.test(options.modelName ?? "");
}

/** A new explicit model selection uses that model's declared default, never
 * the previous model's switch. This does not rewrite saved/explicit choices. */
export function modelImageAuditDefault(modelName?: string): boolean {
  // PRO deliberately enables the verified Seedance native image-review
  // feature on NEW selections, even when the raw server default is off.
  // An unavailable feature or an unknown/new edition must never be forced on.
  if (modelSeedancePortraitScope(modelName) && modelProfile(modelName)?.autoPortraitAuditSupported !== false) return true;
  return nativeImageAuditEnabled({ modelName, autoPortraitAudit: modelProfile(modelName)?.controlDefaults?.autoPortraitAudit });
}

export type GenerationModelControls = Required<Pick<GenerationOptions, "autoPortraitAudit" | "promptOptimizer" | "draftMode" | "smartBalance">>
  & { audioEnabled: boolean; networkEnabled: boolean };

/** Defaults for a NEW model selection, not a historical serializer. Capability
 * support is not a default-on declaration. In particular the catalog does not
 * declare network/draft defaults, so neither may inherit another model's on. */
export function modelGenerationControlDefaults(modelName?: string): GenerationModelControls {
  const profile = modelProfile(modelName), defaults = profile?.controlDefaults;
  return {
    autoPortraitAudit: modelImageAuditDefault(modelName),
    promptOptimizer: defaults?.promptOptimizer ?? false,
    smartBalance: defaults?.smartBalance ?? false,
    // The three bundled Seedance editions have an established product audio
    // default. It is not inferred for another provider; a fresh official false
    // declaration always overrides this legacy product fallback.
    audioEnabled: defaults?.audioEnabled ?? Boolean(modelSeedancePortraitScope(modelName) && profile?.audioSupported),
    networkEnabled: false,
    draftMode: false,
  };
}

/** Local routing only, never submission approval. Native txt2img accepts image
 * references under the image model's own safety rules; it does not register
 * Seedance video portrait assets. The official planner still validates the
 * live model, image slot and request contract. Never records a no-person claim. */
export function usesDirectImageReferences(options: GenerationOptions & { modelName?: string; mode?: ProjectMode }): boolean {
  if (options.mode === "image-generation") return modelProfile(options.modelName)?.outputKind === "image";
  return modelUsesNativeReferenceModeration(options.modelName) || nativeImageAuditEnabled(options);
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

type GenerationOutputOptionContext = GenerationOptions & { mode?: ProjectMode; modelName?: string; audioEnabled?: boolean; networkEnabled?: boolean };
type ResolvedGenerationOutputOptions = ReturnType<typeof generationOptions> & Partial<Pick<GenerationModelControls, "audioEnabled" | "networkEnabled">>;

/** Resolve a new write, not a historical snapshot. Image proposals may inherit
 * an unrelated video workbench, but cannot inherit its video-only switches.
 * Keep explicit invalid requests distinguishable from omitted/inherited flags;
 * callers must reject them before storing or applying any new settings. */
export function resolveGenerationOptionsForOutput(base: GenerationOutputOptionContext, explicit: GenerationOutputOptionContext = {}):
  | { supported: true; options: ResolvedGenerationOutputOptions }
  | { supported: false; field: "draftMode" | "smartBalance"; reason: string } {
  const patch = Object.fromEntries(Object.entries(explicit).filter(([, value]) => value !== undefined));
  const resolved = { ...base, ...patch };
  const modelChanged = typeof base.modelName === "string" && typeof patch.modelName === "string" && patch.modelName !== base.modelName;
  if (modelChanged) {
    for (const [field, value] of Object.entries(modelGenerationControlDefaults(patch.modelName))) {
      if (!Object.hasOwn(patch, field)) Object.assign(resolved, { [field]: value });
    }
  }
  const options: ResolvedGenerationOutputOptions = {
    ...generationOptions(resolved),
    ...(resolved.audioEnabled !== undefined ? { audioEnabled: resolved.audioEnabled } : {}),
    ...(resolved.networkEnabled !== undefined ? { networkEnabled: resolved.networkEnabled } : {}),
    // Preserve an explicit cross-model choice for official validation. Keep
    // the existing same-model/historical draft serializer semantics intact.
    ...(modelChanged && patch.smartBalance !== undefined ? { smartBalance: patch.smartBalance } : {}),
  };
  if (resolved.mode !== "image-generation") return { supported: true, options };
  if (explicit.draftMode === true) return { supported: false, field: "draftMode", reason: "图片生成不支持视频样片模式；请关闭样片选项，图片分辨率不会自动改为480p" };
  if (explicit.smartBalance === true) return { supported: false, field: "smartBalance", reason: "图片生成不支持视频智能均衡；请关闭该选项，未更改图片模型或分辨率" };
  return { supported: true, options: { ...options, draftMode: false, smartBalance: false } };
}
