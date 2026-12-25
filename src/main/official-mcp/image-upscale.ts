import type { JsonObject } from "./transport";

export const OFFICIAL_IMAGE_UPSCALE_VARIANT = "gemini-nano-banana-3_hd_enhanced:txt2img";
const originalSizeRule = "无需输入提示词，支持多张图片同时高清放大，可选2K/4K/8K三档，逐张输出，保持比例。直升8K需原图总像素≥210万或长边≥4096px，否则失败；小图可先升2K/4K再升8K。原图过小选2K可能仍低于2K。";
const record = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The catalog use, not this model's misleading :txt2img suffix, identifies
 * the reviewed no-prompt processing workflow. Metadata is a routing hint;
 * execution still fetches and validates the current exact official contract. */
export function isOfficialImageUpscale(model: JsonObject | undefined): boolean {
  const catalog = model?.__catalog;
  return model?.model_variant === OFFICIAL_IMAGE_UPSCALE_VARIANT && record(catalog)
    && catalog.id === model.model_variant && catalog.use === "image_upscale" && catalog.category === "generation/image_process"
    && Array.isArray(catalog.access) && catalog.access.length === 1 && record(catalog.access[0])
    && catalog.access[0].api_code === "generation_submit" && catalog.access[0].mode === "async"
    && catalog.access[0].model_param === "model" && catalog.access[0].model_value === model.model_variant;
}

export function officialImageUpscaleContractFailure(model: JsonObject): string | null {
  const declared = model.__catalog?.use === "image_upscale"
    || Array.isArray(model.function_list) && model.function_list.some((fn: JsonObject) => fn?.inner_task_type === "image_upscale");
  if (!declared) return null;
  if (!isOfficialImageUpscale(model)) return "图片高清流程未由当前官方目录的精确型号和访问协议确认";
  const slots = model.agent_schema?.input_slots, params = model.agent_schema?.params, functions = model.function_list;
  if (!Array.isArray(slots) || slots.length !== 1 || slots[0]?.slot !== "image" || slots[0].required !== true
    || slots[0].max_count !== 14 || !Array.isArray(functions) || functions.length !== 1 || functions[0]?.inner_task_type !== "image_upscale") {
    return "图片高清必须使用官方声明的 1–14 张图片，无提示词或其他素材槽位";
  }
  if (!record(params) || !record(params.resolution) || params.resolution.type !== "enum"
    || JSON.stringify(params.resolution.options) !== JSON.stringify(["2K", "4K", "8K"])) return "图片高清分辨率契约已变化，未猜测档位";
  // This model declares its original-size conditional in prose, not JSON
  // Schema. Only the reviewed exact rule may enable the explicit 8K guard.
  if (params.resolution.tips !== originalSizeRule || functions[0]?.outputConfig?.text_placeholder !== originalSizeRule) {
    return "图片高清原图门限说明已变化，需重新核对 8K 条件；未沿用旧规则或自动分两次收费";
  }
  for (const name of ["aspect", "duration", "generateAudio", "output_format", "background_color", "image_generation_numbers", "prompt_optimizer"]) {
    if (!record(params[name]) || params[name].supported !== false) return "图片高清包含尚未适配的构图、背景或创作设置，未静默改写";
  }
  return null;
}

/** Read-only per-original check, also usable on a verified cloud material's
 * dimensions. Never schedule a 2K/4K intermediate job or assume its success. */
export function imageUpscaleDimensionFailure(model: JsonObject | undefined, resolution: unknown, width: unknown, height: unknown): string | undefined {
  if (!isOfficialImageUpscale(model)) return;
  if (typeof resolution !== "string" || !["2K", "4K", "8K"].includes(resolution.toUpperCase())) return "图片高清目标分辨率尚未确认，未上传或提交";
  if (resolution.toUpperCase() !== "8K") return;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || Number(width) <= 0 || Number(height) <= 0) return "直升 8K 前需确认每张原图的真实宽高，尺寸未知时未上传或提交";
  if (Number(width) * Number(height) < 2_100_000 && Math.max(Number(width), Number(height)) < 4096) {
    return `原图为 ${width} × ${height}；直升 8K 需至少 210 万像素或长边至少 4096 像素，请另选清晰原图或明确选择 2K／4K；未自动分两次收费生成`;
  }
}
