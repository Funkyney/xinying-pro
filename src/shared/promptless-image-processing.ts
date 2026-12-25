import type { ProjectMode } from "./contracts";
import { dynamicModelTargetMatches, isDynamicGenerationModel, modelProfile } from "./model-profiles";

export interface PromptlessImageProcessingSelection { modelName?: string; mode?: ProjectMode }

/** Local admission only, not an execution receipt. An arbitrary profile with
 * promptRequired:false must not open empty-prompt generation for other tasks.
 * Execution still validates the fresh official model and material contracts. */
export function isPromptlessImageProcessingSelection(selection: PromptlessImageProcessingSelection | undefined): boolean {
  const name = selection?.modelName, profile = name ? modelProfile(name) : undefined;
  return Boolean(name && isDynamicGenerationModel(name) && profile && selection?.mode === "image-generation"
    && profile.outputKind === "image" && profile.modes.length === 1 && profile.modes[0] === "image-generation"
    && profile.officialApiCode === "generation_submit" && profile.officialTaskType === "image_upscale"
    && profile.officialModelVariant === "gemini-nano-banana-3_hd_enhanced:txt2img"
    && profile.catalogCategory === "图像处理" && profile.promptRequired === false);
}

export function imageProcessingPromptIssue(selection: PromptlessImageProcessingSelection | undefined, prompt: string): string | null {
  return isPromptlessImageProcessingSelection(selection) && typeof prompt === "string" && prompt.trim()
    ? "图片高清仅提升清晰度，不接受换衣等编辑提示词；请清空提示词，或明确选择支持修改画面的图片生成模型" : null;
}

/** Kinds must come from actual selected attachments or a declared local-file
 * path; unknown platform portraits are not assumed to be images. Path-only
 * validation never replaces the native exact-byte preflight before upload. */
export function allowsPromptlessImageProcessing(selection: PromptlessImageProcessingSelection | undefined,
  referenceKinds: readonly unknown[], targetUrl?: unknown): boolean {
  if (!isPromptlessImageProcessingSelection(selection)) return false;
  const profile = modelProfile(selection!.modelName!)!;
  return referenceKinds.length >= 1 && referenceKinds.length <= 14
    && referenceKinds.length <= profile.materialLimits.image && referenceKinds.length <= profile.materialLimits.maxTotal
    && referenceKinds.every(kind => kind === "image")
    && (targetUrl === undefined || dynamicModelTargetMatches(profile.name, targetUrl));
}
