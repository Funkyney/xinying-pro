import type { JsonObject } from "./transport";
import { layerProcessingFields, officialLayerProcessingContract } from "./processing-options";
import { isOfficialImageUpscale, officialImageUpscaleContractFailure } from "./image-upscale";

const params = new Set(["aspect", "resolution", "duration", "generateAudio", "output_format", "is_draft", "image_generation_numbers", "background_color", "prompt_optimizer", "auto_portrait_audit", "enhance_video_hd"]);
const outputs = new Set(["toolList", "auto_portrait_audit", "prompt_optimizer", "enhance_video_hd", "generateAudio", "output_format", "is_draft", "image_generation_numbers", "background_color",
  "aspectList", "aspectRatioList", "resolutionList", "durationList", "promptInspiration_dict", "text_placeholder"]);
const slots = new Set(["prompt", "image", "video", "audio", "firstFrame", "tailFrame"]);
const inputs = new Set(["inputMaterialType", "imageValidation", "videoValidation", "audioValidation", "firstFrameValidation", "tailFrameValidation", "textValidation", "documentValidation"]);
const specKeys = new Set(["type", "options", "default", "supported", "required", "list", "NumbersList", "tips", "image_options", "value"]);
const validationKeys = new Set(["is_required", "is_required_first_frame", "maxCount", "formats", "minAspectRatio", "maxAspectRatio", "ShortSiderange", "LongSiderange", "maxSize", "minSize",
  "minDuration", "maxDuration", "limitTotalDuration", "maxTotalDuration", "minFrame", "maxFrame", "minPixels", "maxPixels"]);
const slotKeys = new Set(["slot", "type", "required", "material_type", "max_count", "min_count", "max_length", "min_length", "tips", "requires", "allow_audio_only"]);
const modelKeys = new Set(["model_name", "model_display_name", "model_variant", "agent_schema", "function_list", "code", "url", "model_tags", "generation_flow_task_type", "__catalog"]);
const record = (v: unknown): v is JsonObject => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const primitive = (v: unknown) => v === null || typeof v === "string" || typeof v === "boolean" || typeof v === "number" && Number.isFinite(v);
const enumParams = new Set(["aspect", "resolution", "duration", "output_format", "image_generation_numbers", "background_color"]);
const conditionalEnums = new Set(["aspect", "duration", "aspectList", "aspectRatioList", "durationList"]);
const unknownConstraint = (name: string, value: unknown) => ["if", "then", "else", "$ref", "$dynamicRef", "allOf", "anyOf", "oneOf", "not", "required"].includes(name)
  || /audit|portrait|authoriz|consent|face/i.test(name) || record(value) && value.required === true;
const boundedText = (value: unknown, max = 16_000): value is string => typeof value === "string" && value.length <= max;
const nonnegative = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const scalarList = (value: unknown, namedBackground = false) => Array.isArray(value) && value.length <= 128 && value.every(item => primitive(item)
  || namedBackground && record(item) && Object.keys(item).length === 2 && boundedText(item.name, 256) && ["auto", "opaque", "transparent"].includes(item.value));
const rgba = (value: unknown) => Array.isArray(value) && value.length === 4 && value.slice(0, 3).every(channel => Number.isInteger(channel) && channel >= 0 && channel <= 255)
  && typeof value[3] === "number" && Number.isFinite(value[3]) && value[3] >= 0 && value[3] <= 1;
const namedList = (value: unknown, valid: (item: unknown) => boolean) => Array.isArray(value) && value.length <= 128 && value.every(item => record(item)
  && Object.keys(item).length === 2 && boundedText(item.name, 256) && valid(item.value));

/** This guard recognizes declarations; the planner, material contract and
 * execution preflight still have to enforce them. Recognition alone never
 * proves a model is compatible or grants permission to omit a constraint. */
export function officialMaterialValidationFailure(key: string, value: unknown, strict = true): string | null {
  if (value === undefined || value === null) return null;
  if (!record(value)) return "模型素材校验包含未知或损坏内部约束";
  if (Object.keys(value).some(field => !validationKeys.has(field) && (strict || unknownConstraint(field, value[field])))) return "模型素材校验包含尚未适配的审核或条件约束";
  for (const field of ["is_required", "is_required_first_frame"]) if (value[field] != null && typeof value[field] !== "boolean") return "模型素材契约必填声明无效";
  if (value.is_required_first_frame === true && key !== "tailFrameValidation") return "模型首帧依赖尚未适配到当前素材槽位";
  if (value.maxCount != null && !count(value.maxCount)) return "模型素材契约数量上限无效";
  for (const field of ["maxSize", "minSize", "minAspectRatio", "maxAspectRatio", "minDuration", "maxDuration", "limitTotalDuration", "maxTotalDuration", "minFrame", "maxFrame", "minPixels", "maxPixels"]) {
    if (value[field] != null && !nonnegative(value[field])) return "模型素材上传限制或规格范围必须是有限的非负数";
  }
  for (const field of ["minPixels", "maxPixels"]) if (value[field] != null && !count(value[field])) return "模型素材像素数量必须为整数";
  for (const [min, max] of [["minSize", "maxSize"], ["minAspectRatio", "maxAspectRatio"], ["minDuration", "maxDuration"], ["minFrame", "maxFrame"], ["minPixels", "maxPixels"]]) {
    if (value[min] != null && value[max] != null && value[min] > value[max]) return "模型素材范围的下限大于上限";
  }
  if (value.formats != null && (!Array.isArray(value.formats) || value.formats.length > 128 || value.formats.some((format: unknown) => !boundedText(format, 64) || !format.length))) return "模型素材上传限制格式声明无效";
  for (const field of ["ShortSiderange", "LongSiderange"]) if (value[field] != null) {
    const range = value[field];
    if (!Array.isArray(range) || range.length !== 2 || range.some((bound: unknown) => !Number.isSafeInteger(bound) || Number(bound) < -1)
      || range[0] >= 0 && range[1] >= 0 && range[0] > range[1]) return "模型素材像素范围声明无效";
  }
  return null;
}

function parameterFailure(key: string, value: unknown, parameter: boolean, strict: boolean, adobe = false): string | null {
  if (value === undefined || value === null) return null;
  if (!record(value)) return strict ? "模型参数的内部约束尚未适配，未忽略嵌套声明" : null;
  if (Object.keys(value).some(field => !specKeys.has(field) && (strict || unknownConstraint(field, value[field])))) return "模型参数的内部约束尚未适配，未忽略嵌套声明";
  if (value.required !== undefined && typeof value.required !== "boolean" || value.supported !== undefined && typeof value.supported !== "boolean") return "模型参数的必填或支持声明无效";
  if (value.type !== undefined && (typeof value.type !== "string" || !["enum", "bool", "boolean"].includes(value.type)
    || parameter && (enumParams.has(key) ? value.type !== "enum" : !["bool", "boolean"].includes(value.type)))) return "模型参数类型声明尚未适配";
  const rgbaBackground = adobe && key === "background_color";
  if (!adobe && key === "background_color" && value.supported !== false
    && (value.default != null && !["auto", "opaque", "transparent"].includes(value.default)
      || Array.isArray(value.options) && value.options.some((option: unknown) => !["auto", "opaque", "transparent"].includes(String(option))))) return "图片背景模式包含尚未适配的取值";
  if (rgbaBackground && value.default != null && !rgba(value.default)) return "Adobe 背景默认值必须为明确的 RGBA 四元组";
  if (value.default !== undefined && !primitive(value.default) && !(rgbaBackground && rgba(value.default))) return "模型参数默认值不能包含未适配结构";
  if (value.value !== undefined && (parameter || !["generateAudio", "is_draft", "prompt_optimizer", "auto_portrait_audit", "enhance_video_hd"].includes(key) || typeof value.value !== "boolean")) return "模型参数调用值声明尚未适配";
  if (value.value !== undefined && value.default != null && value.default !== value.value) return "模型布尔参数调用值与默认值矛盾";
  if (value.tips !== undefined && !boundedText(value.tips)) return "模型参数说明声明无效";
  for (const field of ["options", "list", "NumbersList"]) if (value[field] != null) {
    if (rgbaBackground) {
      if (field === "options" && Array.isArray(value[field]) && value[field].length <= 128 && value[field].every(rgba)
        || field === "list" && !parameter && namedList(value[field], rgba)) continue;
      return "Adobe 背景选项必须为明确的 RGBA 四元组";
    }
    if (adobe && key === "trim" && !parameter && field === "list") {
      if (!namedList(value[field], item => typeof item === "boolean")) return "Adobe 裁切选项必须为明确布尔值";
      continue;
    }
    if (!scalarList(value[field], !parameter && key === "background_color" && field === "list") || parameter && !enumParams.has(key)) return "模型参数的内部约束尚未适配，未忽略嵌套声明";
  }
  if (value.image_options !== undefined && (!conditionalEnums.has(key) || !scalarList(value.image_options) || value.image_options.some((option: unknown) => typeof option !== "string" && typeof option !== "number"))) return "模型条件枚举声明尚未适配";
  return null;
}

/** A new required control/audit mechanism cannot silently become an omitted
 * default. This is also checked again by the real planner before any upload. */
export function officialModelAdaptationFailure(model: JsonObject, strict = false): string | null {
  const agent = model.agent_schema;
  if (!record(agent) || !record(agent.params) || !Array.isArray(agent.input_slots)) return "模型输入与参数契约不完整，等待适配";
  const unknownKeys = Object.keys(model).filter(key => !modelKeys.has(key) && (strict || unknownConstraint(key, model[key])));
  if (unknownKeys.length) return `模型包含尚未适配的顶层声明（${unknownKeys.slice(0, 4).map(key => key.slice(0, 64)).join("、")}），未忽略语义`;
  if (model.__catalog !== undefined) {
    const catalog = model.__catalog;
    if (!record(catalog) || Object.keys(catalog).sort().join() !== "access,category,id,use" || catalog.id !== model.model_variant
      || !boundedText(catalog.use, 256) || !catalog.use || !boundedText(catalog.category, 256) || !catalog.category.startsWith("generation/")
      || !Array.isArray(catalog.access) || catalog.access.length !== 1 || !record(catalog.access[0])
      || Object.keys(catalog.access[0]).sort().join() !== "api_code,mode,model_param,model_value"
      || catalog.access[0].api_code !== "generation_submit" || catalog.access[0].mode !== "async"
      || catalog.access[0].model_param !== "model" || catalog.access[0].model_value !== catalog.id) return "新模型目录的型号或访问协议未精确匹配，未切换生成接口";
  }
  // Observed in the official 2026-12-19 model_list response. Presentation only:
  // never use this label as model identity, a request value or a rule override.
  if (model.model_display_name !== undefined && !boundedText(model.model_display_name, 256)) return "模型显示名称声明无效";
  for (const field of ["code", "url", "generation_flow_task_type"]) if (model[field] !== undefined && !boundedText(model[field], 4096)) return "模型展示元数据声明无效";
  if (model.model_tags !== undefined && (!Array.isArray(model.model_tags) || model.model_tags.length > 128 || model.model_tags.some((tag: unknown) => !boundedText(tag, 256)))) return "模型分类标签声明无效";
  if (Object.keys(agent).some(key => !["input_slots", "params"].includes(key) && (strict || unknownConstraint(key, agent[key])))) return "模型包含尚未适配的输入结构声明";
  const declaredFunctions = Array.isArray(model.function_list) ? model.function_list : [];
  const functions = strict || isOfficialImageUpscale(model) ? declaredFunctions : declaredFunctions.filter(fn => record(fn) && typeof model.model_variant === "string" && typeof fn.inner_task_type === "string" && model.model_variant.endsWith(`:${fn.inner_task_type}`));
  const upscaleFailure = officialImageUpscaleContractFailure(model);
  if (upscaleFailure) return upscaleFailure;
  const layer = officialLayerProcessingContract(model);
  if (layer.declared && "failure" in layer) return layer.failure;
  const adobe = model.model_variant === "adobe_remove_bg:remove_bg" && functions.length === 1 && functions[0]?.inner_task_type === "remove_bg";
  if (!adobe && (agent.params.trim !== undefined || functions.some(fn => record(fn?.outputConfig) && fn.outputConfig.trim !== undefined))) return "模型裁切参数 trim 尚未适配，未采用默认值";
  for (const container of [agent.params, ...functions.map(fn => fn?.outputConfig)]) {
    if (!record(container)) continue;
    const known = new Set([...(container === agent.params ? params : outputs), ...(adobe ? ["trim"] : []), ...(layer.declared ? layerProcessingFields : [])]);
    if (container.required !== undefined && (!Array.isArray(container.required) || container.required.some((key: unknown) => typeof key !== "string" || !known.has(key)))) return "模型包含未知必填参数，等待适配";
    for (const [key, value] of Object.entries(container)) {
      if (key === "required") continue;
      if (known.has(key)) {
        if (layer.declared && layerProcessingFields.includes(key as typeof layerProcessingFields[number])) continue; // fully checked by the dedicated contract above
        if (key === "text_placeholder") { if (value != null && !boundedText(value)) return "模型输入说明声明无效"; continue; }
        if (key !== "toolList") { const failure = parameterFailure(key, value, container === agent.params, strict, adobe); if (failure) return failure; }
        continue;
      }
      if (strict || record(value) && (value.required === true || value.supported === true) || /audit|portrait|authoriz|consent|face/i.test(key)) return "模型包含尚未适配的参数或审核机制，未忽略声明";
    }
  }
  for (const fn of functions) {
    if (!record(fn)) return "模型功能声明契约无效";
    if (strict && Object.keys(fn).some(key => !["inner_task_type", "inputConfig", "outputConfig"].includes(key))) return "模型包含尚未适配的功能结构声明";
    if (record(fn.inputConfig)) for (const [key, value] of Object.entries(fn.inputConfig)) {
      if (inputs.has(key)) {
        if (key === "inputMaterialType") {
          if (!Array.isArray(value) || value.length > 128 || value.some((kind: unknown) => !["text", "image", "video", "audio", "firstFrame", "tailFrame", "document"].includes(String(kind)))) return "模型素材类型声明尚未适配";
        } else { const failure = officialMaterialValidationFailure(key, value, strict); if (failure) return failure; }
        continue;
      }
      if (strict || record(value) && (value.required === true || value.supported === true) || /audit|portrait|authoriz|consent|face/i.test(key)) return "模型包含尚未适配的输入或审核机制";
    }
    const tools = fn.outputConfig?.toolList;
    if (tools != null && (!Array.isArray(tools) || tools.length > 128 || tools.some(tool => !record(tool) || !boundedText(tool.type, 256)
      || ["supported", "required", "value"].some(field => tool[field] !== undefined && typeof tool[field] !== "boolean")
      || tool.default != null && typeof tool.default !== "boolean"))) return "模型联网与工具声明类型无效";
    if (Array.isArray(tools) && tools.some(tool => tool.value !== undefined && tool.default != null && tool.value !== tool.default)) return "模型工具调用值与默认值矛盾";
    if (Array.isArray(tools) && tools.some(tool => record(tool) && typeof tool.type === "string" && tool.type !== "web_search" && (strict || tool.required === true || /audit|portrait|authoriz|consent|face/i.test(tool.type)))) return "模型包含尚未适配的工具或审核机制";
    if (Array.isArray(tools) && tools.some(tool => record(tool) && Object.keys(tool).some(key => !["type", "supported", "default", "required", "value"].includes(key) && unknownConstraint(key, tool[key])))) return "模型工具包含尚未适配的审核或条件约束";
    if (Array.isArray(tools) && tools.some(tool => record(tool) && (tool.required === true || strict && Object.keys(tool).some(key => !["type", "supported", "default", "required", "value"].includes(key))))) return "模型工具包含尚未映射的必填或内部约束";
  }
  for (const slot of agent.input_slots) {
    if (!record(slot) || typeof slot.slot !== "string") return "模型素材槽位契约声明无效，等待适配";
    if (Object.keys(slot).some(key => !slotKeys.has(key) && (strict || unknownConstraint(key, slot[key])))) return "模型素材槽位包含未知内部约束";
    if (strict && (slot.type !== undefined && !["text", "material"].includes(slot.type) || slot.material_type !== undefined && !["image", "video", "audio", "document"].includes(slot.material_type)
      || slot.required !== undefined && typeof slot.required !== "boolean")) return "模型素材槽位类型或必填声明无效";
    if (slot.tips !== undefined && !boundedText(slot.tips)) return "模型素材槽位说明声明无效";
    if (slot.allow_audio_only !== undefined && (slot.slot !== "audio" || typeof slot.allow_audio_only !== "boolean")) return "纯音频参考声明必须为音频槽位的明确布尔值";
    if (slot.requires !== undefined && (slot.slot !== "tailFrame" || slot.requires !== "firstFrame" || !agent.input_slots.some((item: unknown) => record(item) && item.slot === "firstFrame"))) return "模型素材依赖尚未适配，未忽略条件";
    for (const field of ["max_count", "min_count", "max_length", "min_length"]) if (slot[field] !== undefined && !count(slot[field])) return "模型素材契约数量或长度声明无效";
    if (slot.min_count !== undefined && slot.max_count !== undefined && slot.min_count > slot.max_count || slot.min_length !== undefined && slot.max_length !== undefined && slot.min_length > slot.max_length) return "模型素材契约数量或长度的下限大于上限";
    if (!slots.has(slot.slot) && (slot.required === true || Number(slot.min_count) > 0)) return "模型包含未知必填素材槽位，等待适配";
  }
  return null;
}

/** Model-side required is independent of the generic CREATE JSON Schema.
 * A known name is insufficient: the actual mapper must emit its exact field. */
export function officialRequiredModelBodyFailure(model: JsonObject, body: JsonObject): string | null {
  const functions = Array.isArray(model.function_list) ? model.function_list.filter(fn => record(fn) && typeof model.model_variant === "string" && typeof fn.inner_task_type === "string" && (model.model_variant.endsWith(`:${fn.inner_task_type}`) || isOfficialImageUpscale(model) && fn.inner_task_type === "image_upscale")) : [];
  for (const container of [model.agent_schema?.params, ...functions.map(fn => fn?.outputConfig)]) {
    if (!record(container)) continue;
    const required = new Set<string>(Array.isArray(container.required) ? container.required : []);
    for (const [name, spec] of Object.entries(container)) if (record(spec) && spec.required === true) required.add(name);
    for (const name of required) if (!Object.hasOwn(body, name)) return "模型必填参数尚未由现有映射明确传递，等待适配；未采用默认值";
  }
  return null;
}
