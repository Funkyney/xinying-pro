import type { Job } from "../../shared/contracts";
import type { OfficialContext, OfficialPlan } from "./plan";
import type { JsonObject } from "./transport";
import { validImageBackground } from "../../shared/image-background";
import { validImageOutputFormat } from "../../shared/image-output-format";
import { modelProfile } from "../../shared/model-profiles";
import { officialToolOption, setOfficialBooleanOption } from "./boolean-options";
import { officialPromptContractFailure, officialPromptHistoryContractFailure } from "./prompt-contract";
import { officialImageFunction, officialMaterialContractFailure, officialMaterialUploadFailure } from "./material-contract";
import { officialRequestTarget } from "./request-target";
import { officialSelectedMaterials } from "./history-materials";
import { setOfficialNetworkOption } from "./network-option";
import { officialModelAdaptationFailure, officialRequiredModelBodyFailure } from "./model-adaptation-contract";
import { setOfficialLayerProcessingOptions } from "./processing-options";
import { isOfficialImageUpscale } from "./image-upscale";
import { officialImageBackgrounds } from "./image-constraints";

/** The image request is deliberately not the video request with a new model.
 * Validate live contracts before uploading, and never pass duration/audio/video
 * output settings to txt2img. Local count means independent accepted tasks. */
export function planOfficialImageJob(job: Job, context: OfficialContext, models: JsonObject[], properties: JsonObject): OfficialPlan {
  const decline = (reason: string): OfficialPlan => ({ supported: false, reason });
  const p = job.parameters;
  const profile = modelProfile(typeof p.modelName === "string" ? p.modelName : undefined);
  const matches = models.filter(model => model.model_name === p.modelName && typeof model.model_variant === "string"
    && (!profile?.officialModelVariant || model.model_variant === profile.officialModelVariant) && officialImageFunction(model, profile?.officialTaskType));
  if (matches.length !== 1) return decline("官方目录无法唯一确认所选图片模型，未替换模型");
  const model = matches[0], params = model.agent_schema?.params, slots = model.agent_schema?.input_slots;
  const adaptationFailure = officialModelAdaptationFailure(model);
  if (adaptationFailure) return decline(adaptationFailure);
  const fn = officialImageFunction(model, profile?.officialTaskType);
  if (!params || !Array.isArray(slots) || !fn?.inputConfig || !fn.outputConfig) return decline("官方图片模型的输入和参数契约不完整");
  const output = fn.outputConfig;
  const upscale = isOfficialImageUpscale(model);
  if (upscale && job.promptSnapshot.trim()) return decline("图片高清仅提升清晰度，不接受换衣等编辑提示词；请清空提示词或选择图片生成模型，未忽略要求或提交");
  const network = officialToolOption(output.toolList, "web_search");
  if (!network.valid) return decline("官方图片模型未唯一声明联网搜索设置，未猜测工具开关或采用默认值");
  if (!properties.model_variant || !upscale && !properties.prompt) return decline("官方生成接口缺少图片模型或提示词入口");
  const historyFailure = officialPromptHistoryContractFailure(properties);
  if (historyFailure) return decline(historyFailure);
  if (!upscale && slots.find((slot: JsonObject) => slot.slot === "prompt")?.required !== false && !job.promptSnapshot.trim()) return decline("图片生成需要非空提示词");
  const promptFailure = upscale ? null : officialPromptContractFailure(job.promptSnapshot, properties.prompt, slots);
  if (promptFailure) return decline(promptFailure);
  const body: JsonObject = { ...officialRequestTarget(context, properties), model_variant: model.model_variant,
    ...(!upscale ? { prompt: job.promptSnapshot } : {}) };
  const processingFailure = setOfficialLayerProcessingOptions(body, model, p, properties);
  if (processingFailure) return decline(processingFailure);
  if (p.imageOutputFormat !== undefined && !validImageOutputFormat(p.imageOutputFormat)) return decline("图片输出格式无效，未替换为模型默认格式");
  const outputFormat = params.output_format;
  if (p.imageOutputFormat !== undefined && p.imageOutputFormat !== "default") {
    if (!properties.output_format || outputFormat?.supported !== true || !Array.isArray(outputFormat.options)
      || !outputFormat.options.includes(p.imageOutputFormat)) return decline("官方图片模型或生成接口不能传递所选图片格式，未改用默认值");
    body.output_format = p.imageOutputFormat;
  }
  if (p.imageBackground === "transparent" && (p.imageOutputFormat === "gif"
    || (p.imageOutputFormat === undefined || p.imageOutputFormat === "default") && outputFormat?.default === "gif")) return decline("透明背景仅支持 PNG，不能使用 GIF；请明确修改背景或图片格式");
  if (p.imageBackground !== undefined && !validImageBackground(p.imageBackground)) return decline("图片背景设置无效，未替换为模型默认值");
  if (p.imageBackground !== undefined && p.imageBackground !== "default") {
    const spec = params.background_color;
    if (!properties.background_color || !officialImageBackgrounds(model).includes(p.imageBackground)) return decline("官方图片模型或生成接口不能等效传递所选背景模式，未关闭透明背景或改用默认值");
    body.background_color = p.imageBackground;
  }
  if (model.model_variant === "adobe_remove_bg:remove_bg") {
    const trim = params.trim, property = properties.trim;
    const declared = Object.hasOwn(properties, "trim") && (property === true || property && typeof property === "object" && !Array.isArray(property));
    if (!declared || !trim || !["bool", "boolean"].includes(trim.type) || trim.supported !== true || trim.default !== false
      || p.trim !== undefined && p.trim !== false) return decline("Adobe 去背景的原图尺寸裁切设置尚未确认或未适配，未采用默认值或改写所选项");
    // Only the documented preserve-original-dimensions flow is mapped. The
    // default transparent RGBA background is deliberately omitted; existing
    // opaque/transparent strings above must never impersonate an RGBA tuple.
    body.trim = false;
  }
  for (const [key, value] of Object.entries({ aspect: p.aspectRatio, resolution: p.resolution })) {
    const spec = params[key];
    const listKey = key === "aspect" ? "aspectRatioList" : "resolutionList";
    // A processing function can explicitly omit a creative control. Preserve
    // its old draft value locally but never invent or send that parameter.
    if (spec?.supported === false || spec === undefined && Object.hasOwn(output, listKey) && output[listKey] === null) continue;
    if (!properties[key] || !spec || spec.supported === false || !Array.isArray(spec.options)) return decline(`官方图片模型未声明 ${key} 的可用值`);
    const canonical = spec.options.find((option: unknown) => String(option).toLowerCase() === String(value).toLowerCase());
    if (canonical === undefined) return decline(`官方图片模型不支持所选 ${key}，请明确选择规格，未采用默认值替换`);
    body[key] = canonical;
  }
  if (p.draftMode || p.smartBalance) return decline("样片模式和智能均衡仅适用于视频，请关闭后生成图片");
  if (Object.keys((p.inspiration as object) ?? {}).length) return decline("官方图片接口尚不能等效传递灵感镜头");
  if (!setOfficialNetworkOption(body, Boolean(p.networkEnabled), model, properties, network.spec)) return decline("官方图片接口尚未确认所选联网设置的请求映射，请关闭联网或等待通道支持；未自动改值、上传或生成");
  for (const [requested, name, title, spec] of [
    [Boolean(p.promptOptimizer), "prompt_optimizer", "提示词优化", output.prompt_optimizer],
  ] as Array<[boolean, string, string, JsonObject | undefined]>) {
    if (!setOfficialBooleanOption(body, name, requested, spec, properties[name])) return decline(`官方图片接口不能等效传递${title}，未静默忽略`);
  }
  const numbers = params.image_generation_numbers;
  if (!numbers || typeof numbers.supported !== "boolean") return decline("官方图片模型未声明出图数量规则");
  if (numbers.supported) {
    if (!properties.image_generation_numbers || !Array.isArray(numbers.options) || !numbers.options.includes(1)) return decline("官方模型不能明确按每条任务一张提交，未扩大出图或费用范围");
    body.image_generation_numbers = 1;
  } // Unsupported n: omit it. UI discloses that each task uses model defaults.

  const portraits = Array.isArray(p.platformPortraits) ? p.platformPortraits : [];
  if (portraits.length || Array.isArray(p.portraitIds) && p.portraitIds.length) return decline("官方图片模型尚未明确支持角色库人像 ID，未转为普通参考图或绕过授权");
  const order = officialSelectedMaterials(job);
  const materialFailure = officialMaterialContractFailure(slots, order.map(() => ({ slot: "image" })));
  if (materialFailure) return decline(materialFailure);
  const imageSlot = slots.find((slot: JsonObject) => slot.slot === "image");
  if (slots.some((slot: JsonObject) => !["prompt", "image"].includes(slot.slot) && slot.required)) return decline("图片模型需要尚未适配的必填素材槽位");
  if (imageSlot?.required && !order.length) return decline("该图片模型需要参考图");
  if (order.length && (!imageSlot || !properties.image || !Number.isSafeInteger(imageSlot.max_count) || order.length > imageSlot.max_count)) return decline("参考图数量不符合官方图片模型契约");
  // Official txt2img model_list declares ordinary image references, with no
  // Seedance video portrait-registration option. Do not require that unrelated
  // option, invent a portrait ID, or label a person image as person-free.
  // A future image model which DOES declare this option must still express the
  // exact requested setting; an explicit prohibition is never overridden.
  if (output.auto_portrait_audit?.supported === true
    && !setOfficialBooleanOption(body, "auto_portrait_audit", p.autoPortraitAudit === true, output.auto_portrait_audit, properties.auto_portrait_audit)) {
    return decline("官方图片模型声明了人像审核，但当前请求契约不能传递所选设置；未上传或生成");
  }
  const materials: Extract<OfficialPlan, { supported: true }>["materials"] = [];
  for (const selection of order) {
    const { reference, cloud } = selection;
    if (selection.unavailable || selection.kind !== "image" || selection.portrait || cloud?.officialPortraitId) return decline("图片生成只能使用参考图片，不能带入视频或音频或未支持的角色库编号");
    if (cloud) {
      if (!Number.isSafeInteger(cloud.officialMaterialId) || Number(cloud.officialMaterialId) <= 0) return decline("历史参考图没有有效的官方素材编号");
      materials.push({ slot: "image", kind: "image", sourceKey: selection.key, value: { material_id: cloud.officialMaterialId } });
      continue;
    }
    if (!reference?.mimeType.startsWith("image/")) return decline("图片生成只能使用参考图片，不能带入视频或音频");
    const uploadFailure = officialMaterialUploadFailure(reference, fn.inputConfig.imageValidation);
    if (uploadFailure) return decline(uploadFailure);
    materials.push({ slot: "image", reference, kind: "image", sourceKey: selection.key });
  }
  const requiredFailure = officialRequiredModelBodyFailure(model, body);
  return requiredFailure ? decline(requiredFailure) : { supported: true, body, materials };
}
