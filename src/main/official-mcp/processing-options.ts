import { officialDeclaredFunction } from "./model-declaration";
import type { JsonObject } from "./transport";

export const layerProcessingFields = ["max_output_images", "layer_text_recognition"] as const;
type LayerContract = { declared: false } | { declared: true; failure: string }
  | { declared: true; maxOutputImages: { min: number; max: number; default: number }; textRecognitionDefault: boolean };
const record = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const boundedText = (value: unknown) => typeof value === "string" && value.length <= 16_000;

/** A dedicated processing contract, not a generic allowance for unknown ints
 * or extra controls. Both official declarations must agree before the mapper
 * may use a default or pass an explicit value. No schema defaults are applied
 * to a saved creative setting and no extra paid generation is performed. */
export function officialLayerProcessingContract(model: JsonObject): LayerContract {
  const params = model.agent_schema?.params, functions = Array.isArray(model.function_list) ? model.function_list : [];
  const containers = [params, ...functions.map(fn => fn?.outputConfig)];
  if (!containers.some(container => record(container) && layerProcessingFields.some(field => Object.hasOwn(container, field)))) return { declared: false };
  const fail = (failure: string): LayerContract => ({ declared: true, failure });
  const fn = officialDeclaredFunction(model);
  if (fn?.inner_task_type !== "img2layer" || functions.length !== 1 || !record(params) || !record(fn.outputConfig)) {
    return fail("图层拆分专用参数只能用于已唯一确认的 img2layer 流程，未套用到其他生成型号");
  }
  const allowed = new Set(["type", "supported", "required", "default", "range", "tips"]);
  for (const [index, container] of [params, fn.outputConfig].entries()) for (const field of layerProcessingFields) {
    const spec = container[field];
    if (!record(spec) || spec.supported !== true || Object.keys(spec).some(key => !allowed.has(key))
      || spec.required !== undefined && typeof spec.required !== "boolean" || spec.tips !== undefined && !boundedText(spec.tips)) {
      return fail("图层拆分专用参数声明不完整或含未知约束，未忽略或采用默认值");
    }
    if (field === "max_output_images") {
      if (spec.type !== undefined && spec.type !== "int" || index === 0 && spec.type !== "int"
        || !Array.isArray(spec.range) || spec.range.length !== 2 || spec.range.some((value: unknown) => !Number.isSafeInteger(value) || Number(value) < 1 || Number(value) > 128)
        || spec.range[0] > spec.range[1] || !Number.isSafeInteger(spec.default) || spec.default < spec.range[0] || spec.default > spec.range[1]) {
        return fail("图层拆分 max_output_images 必须声明明确整数范围及范围内默认值");
      }
    } else if (spec.type !== undefined && !["bool", "boolean"].includes(spec.type) || index === 0 && !["bool", "boolean"].includes(spec.type)
      || spec.range !== undefined || typeof spec.default !== "boolean") {
      return fail("图层拆分 layer_text_recognition 必须声明明确布尔默认值");
    }
  }
  if (JSON.stringify(params.max_output_images.range) !== JSON.stringify(fn.outputConfig.max_output_images.range)
    || params.max_output_images.default !== fn.outputConfig.max_output_images.default
    || params.layer_text_recognition.default !== fn.outputConfig.layer_text_recognition.default) {
    return fail("图层拆分专用参数的双重声明不一致，未任取其一");
  }
  return { declared: true, maxOutputImages: { min: params.max_output_images.range[0], max: params.max_output_images.range[1], default: params.max_output_images.default },
    textRecognitionDefault: params.layer_text_recognition.default };
}

/** Preserve explicit selections verbatim and validate each against the live
 * model. Absent dedicated controls use only the confirmed official defaults;
 * the full CREATE JSON Schema is still checked before any real upload. */
export function setOfficialLayerProcessingOptions(body: JsonObject, model: JsonObject, selected: JsonObject, properties: JsonObject): string | null {
  const contract = officialLayerProcessingContract(model);
  if (!contract.declared) return layerProcessingFields.some(field => Object.hasOwn(selected, field))
    ? "当前图片模型未声明图层拆分专用参数，未静默忽略所选项" : null;
  if ("failure" in contract) return contract.failure;
  if (layerProcessingFields.some(field => !properties[field] || properties[field] !== true && !record(properties[field]))) return "当前官方生成接口未完整声明图层拆分专用参数，未上传或生成";
  const max = selected.max_output_images === undefined ? contract.maxOutputImages.default : selected.max_output_images;
  const text = selected.layer_text_recognition === undefined ? contract.textRecognitionDefault : selected.layer_text_recognition;
  if (!Number.isSafeInteger(max) || max < contract.maxOutputImages.min || max > contract.maxOutputImages.max) return "图层拆分 max_output_images 必须为官方范围内的单个整数，未改为默认值";
  if (typeof text !== "boolean") return "图层拆分 layer_text_recognition 必须为布尔值，未改为默认值";
  body.max_output_images = max;
  body.layer_text_recognition = text;
  return null;
}
