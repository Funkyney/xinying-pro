import { AppError } from "../../core/errors";
import { matchesOfficialIntent } from "./reconciliation";
import { officialDeclaredFunction } from "./model-declaration";
import type { JsonObject } from "./transport";

const record = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max && value.trim() === value && !/[\r\n]/.test(value);
const invalid = (): never => { throw new AppError("OFFICIAL_MODELS_UNAVAILABLE", "官方统一生成目录不完整或身份有歧义；保留上次目录，未猜测新型号或接口"); };

/** The active directory owns visibility and route identity. The deprecated
 * directory supplies exact-model upload/function constraints only. Never
 * synthesize function_list, inherit a nearby model, persist quotas, or let an
 * incomplete source make a model disappear silently. */
export function mergeOfficialGenerationCatalog(legacy: JsonObject[], response: unknown): JsonObject[] {
  if (!record(response) || response.code !== 0 && response.code !== "0" || response.success === false
    || ["error", "fail", "failed"].includes(String(response.status).toLowerCase()) || !record(response.data)
    || !Array.isArray(response.data.items) || !Number.isSafeInteger(response.data.total)
    || response.data.total < 1 || response.data.total > 1000 || response.data.items.length !== response.data.total) return invalid();
  const ids = new Set<string>();
  return response.data.items.map((item: unknown) => {
    if (!record(item) || !text(item.id, 512) || !text(item.name, 256) || !text(item.use, 128)
      || !["generation/image", "generation/video", "generation/image_process", "generation/video_process"].includes(item.category)
      || ids.has(item.id) || !Array.isArray(item.access) || item.access.length < 1 || item.access.length > 16) return invalid();
    ids.add(item.id);
    const matches = legacy.filter(model => model.model_variant === item.id);
    if (matches.length > 1) return invalid();
    const source = matches[0], schema = record(item.params) && record(item.params.agent_schema) ? item.params.agent_schema : undefined;
    const fn = source ? officialDeclaredFunction({ ...source,
      __catalog: { id: item.id, use: item.use, category: item.category, access: item.access } }) : undefined;
    const functionType = fn?.inner_task_type;
    const expectedCategory = functionType === "txt2img" ? "generation/image"
      : ["img2layer", "remove_bg", "image_upscale"].includes(functionType) ? "generation/image_process"
        : ["video-edit", "videoextend", "video-enhance-hd", "video-to-audio"].includes(functionType) ? "generation/video_process"
          : ["reference2video", "img2video", "text2video", "start-end2video"].includes(functionType) ? "generation/video" : undefined;
    const useMatches = item.use === functionType || item.id === "vlc_enhance_video_hd:img2video"
      && item.use === "img2video" && functionType === "video-enhance-hd";
    const endpoint = item.access.filter((access: unknown) => record(access) && access.api_code === "generation_submit"
      && access.mode === "async" && access.model_param === "model" && access.model_value === item.id
      && (access.fixed_args === undefined || record(access.fixed_args) && Object.keys(access.fixed_args).length === 0));
    const issue = endpoint.length !== 1 ? "官方模型的当前提交端点尚不能唯一等价映射，等待适配"
      : !source ? "新模型已发现，但完整素材与处理流程声明尚未取得，等待适配"
        : source.model_name !== item.name || !schema || !record(source.agent_schema) || !useMatches || item.category !== expectedCategory
          || !matchesOfficialIntent(source.agent_schema, schema) || !matchesOfficialIntent(schema, source.agent_schema)
          ? "官方新旧目录对同一型号的完整参数声明不一致，等待核实；未沿用旧参数提交" : undefined;
    return { ...(source ?? { ...(schema ? { agent_schema: schema } : {}) }), model_name: item.name, model_variant: item.id,
      __catalog: { id: item.id, use: item.use, category: item.category,
        access: endpoint.length === 1 ? [{ api_code: "generation_submit", mode: "async", model_param: "model", model_value: item.id }] : [],
        ...(issue ? { issue } : {}) } };
  });
}

export function exactActiveGenerationModel(legacy: JsonObject, response: unknown): JsonObject {
  const rows = mergeOfficialGenerationCatalog([legacy], response);
  if (rows.length !== 1 || rows[0].model_variant !== legacy.model_variant || rows[0].__catalog?.issue) return invalid();
  return rows[0];
}
