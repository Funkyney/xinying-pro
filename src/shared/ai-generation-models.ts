import { DEFAULT_XINYING_MODEL, modelProfile, XINYING_MODEL_PROFILES } from "./model-profiles";

/** Generation models are human-owned preferences, not the director's thinking model. */
export interface AiGenerationModels { imageModel: string; videoModel: string }
export const DEFAULT_AI_GENERATION_MODELS: Readonly<AiGenerationModels> = Object.freeze({
  imageModel: "Nanobanana 2.1 稳定版", videoModel: DEFAULT_XINYING_MODEL,
});
export const AI_VIDEO_MODEL_CHOICES = XINYING_MODEL_PROFILES.filter(item => item.outputKind !== "image");

export function validateAiGenerationModels(value: AiGenerationModels): AiGenerationModels {
  if (!value || Object.keys(value).length !== 2 || modelProfile(value.imageModel)?.outputKind !== "image"
    || !modelProfile(value.videoModel) || modelProfile(value.videoModel)?.outputKind === "image") throw Error("请选择有效的生图模型和视频模型；不会自动替换模型");
  return { imageModel: value.imageModel, videoModel: value.videoModel };
}
export function selectedAiGenerationModel(models: AiGenerationModels, mode: string): string {
  return mode === "image-generation" ? models.imageModel : models.videoModel;
}
export function assertAiGenerationModel(models: AiGenerationModels, mode: string, modelName: string): void {
  // A catalog change in the unused output type must not invalidate this
  // plan. Updating the pair of human preferences still uses the strict
  // validator above; this guard only admits the exact current-mode model.
  if (!models || Object.keys(models).length !== 2 || typeof models.imageModel !== "string" || typeof models.videoModel !== "string") {
    throw Error("请选择有效的生图模型和视频模型；不会自动替换模型");
  }
  const selected = selectedAiGenerationModel(models, mode);
  const profile = modelProfile(selected);
  if (!profile || (mode === "image-generation" ? profile.outputKind !== "image" : profile.outputKind === "image")) {
    throw Error("请选择有效的生图模型和视频模型；不会自动替换模型");
  }
  if (modelName !== selected) throw Error(`生成模型已锁定为「${selected}」，不能使用「${modelName}」。请保留素材和提示词，按聊天栏所选模型更新方案；不会自动换模型或提交`);
}
