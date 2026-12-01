import type { Job } from "../../shared/contracts";
import { reconcileMaterialOrder, parseMaterialKey } from "../../shared/material-order";
import type { OfficialContext, OfficialPlan } from "./plan";
import type { JsonObject } from "./transport";
import { validImageBackground } from "../../shared/image-background";
import { officialToolOption, setOfficialBooleanOption } from "./boolean-options";
import { officialPromptContractFailure, officialPromptHistoryContractFailure } from "./prompt-contract";
import { officialMaterialContractFailure, officialMaterialUploadFailure } from "./material-contract";
import { officialRequestTarget } from "./request-target";

/** The image request is deliberately not the video request with a new model.
 * Validate live contracts before uploading, and never pass duration/audio/video
 * output settings to txt2img. Local count means independent accepted tasks. */
export function planOfficialImageJob(job: Job, context: OfficialContext, models: JsonObject[], properties: JsonObject, personFreeHashes: ReadonlySet<string>): OfficialPlan {
  const decline = (reason: string): OfficialPlan => ({ supported: false, reason });
  const p = job.parameters;
  const matches = models.filter(model => model.model_name === p.modelName && typeof model.model_variant === "string" && model.model_variant.endsWith(":txt2img"));
  if (matches.length !== 1) return decline("官方目录无法唯一确认所选图片模型，未替换模型");
  const model = matches[0], params = model.agent_schema?.params, slots = model.agent_schema?.input_slots;
  const functions = Array.isArray(model.function_list) ? model.function_list.filter((item: JsonObject) => item.inner_task_type === "txt2img") : [];
  const fn = functions.length === 1 ? functions[0] : undefined;
  if (!params || !Array.isArray(slots) || !fn?.inputConfig || !fn.outputConfig) return decline("官方图片模型的输入和参数契约不完整");
  const output = fn.outputConfig;
  const network = officialToolOption(output.toolList, "web_search");
  if (!network.valid) return decline("官方图片模型未唯一声明联网搜索设置，未猜测工具开关或采用默认值");
  if (!properties.model_variant || !properties.prompt) return decline("官方生成接口缺少图片模型或提示词入口");
  const historyFailure = officialPromptHistoryContractFailure(properties);
  if (historyFailure) return decline(historyFailure);
  if (!job.promptSnapshot.trim()) return decline("图片生成需要非空提示词");
  const promptFailure = officialPromptContractFailure(job.promptSnapshot, properties.prompt, slots);
  if (promptFailure) return decline(promptFailure);
  const body: JsonObject = { ...officialRequestTarget(context, properties), model_variant: model.model_variant, prompt: job.promptSnapshot, text: job.promptSnapshot };
  if (p.imageBackground !== undefined && !validImageBackground(p.imageBackground)) return decline("图片背景设置无效，未替换为模型默认值");
  if (p.imageBackground !== undefined && p.imageBackground !== "default") {
    const spec = params.background_color;
    if (!properties.background_color || spec?.supported !== true || !Array.isArray(spec.options) || !spec.options.includes(p.imageBackground)) return decline("官方图片模型或生成接口不能等效传递所选背景模式，未关闭透明背景或改用默认值");
    body.background_color = p.imageBackground;
  }
  for (const [key, value] of Object.entries({ aspect: p.aspectRatio, resolution: p.resolution })) {
    const spec = params[key];
    if (!properties[key] || !spec || spec.supported === false || !Array.isArray(spec.options)) return decline(`官方图片模型未声明 ${key} 的可用值`);
    const canonical = spec.options.find((option: unknown) => String(option).toLowerCase() === String(value).toLowerCase());
    if (canonical === undefined) return decline(`官方图片模型不支持所选 ${key}，请明确选择规格，未采用默认值替换`);
    body[key] = canonical;
  }
  if (p.draftMode || p.smartBalance) return decline("样片模式和智能均衡仅适用于视频，请关闭后生成图片");
  if (Object.keys((p.inspiration as object) ?? {}).length) return decline("官方图片接口尚不能等效传递灵感镜头");
  for (const [requested, name, title, spec] of [
    [Boolean(p.networkEnabled), "web_search", "联网搜索", network.spec],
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
  const references = new Map(job.references.map(reference => [reference.id, reference]));
  const order = reconcileMaterialOrder(Array.isArray(p.materialOrder) ? p.materialOrder as string[] : [], [], [...references.keys()]);
  const materialFailure = officialMaterialContractFailure(slots, order.map(() => ({ slot: "image" })));
  if (materialFailure) return decline(materialFailure);
  const imageSlot = slots.find((slot: JsonObject) => slot.slot === "image");
  if (slots.some((slot: JsonObject) => !["prompt", "image"].includes(slot.slot) && slot.required)) return decline("图片模型需要尚未适配的必填素材槽位");
  if (imageSlot?.required && !order.length) return decline("该图片模型需要参考图");
  if (order.length && (!imageSlot || !properties.image || !Number.isSafeInteger(imageSlot.max_count) || order.length > imageSlot.max_count)) return decline("参考图数量不符合官方图片模型契约");
  const audit = p.autoPortraitAudit === true;
  const canAudit = Boolean(properties.auto_portrait_audit && output.auto_portrait_audit?.supported === true);
  if (audit && order.length && !canAudit) return decline("已保留自动图片人像审核，但官方图片接口未开放此参数；未上传、未改走旧授权、未关闭审核");
  if (canAudit) body.auto_portrait_audit = audit;
  else if (order.length && !setOfficialBooleanOption(body, "auto_portrait_audit", false, output.auto_portrait_audit, properties.auto_portrait_audit)) return decline("官方图片接口不能确认已关闭的图片自动审核设置等效，未采用默认审核替换");
  const materials: Extract<OfficialPlan, { supported: true }>["materials"] = [];
  for (const key of order) {
    const item = parseMaterialKey(key), reference = item?.kind === "reference" ? references.get(item.id) : undefined;
    if (!reference?.mimeType.startsWith("image/")) return decline("图片生成只能使用参考图片，不能带入视频或音频");
    if (!audit && !personFreeHashes.has(reference.sha256)) return decline("参考图的人物情况尚未确认，不能把人物或未知素材作为普通图片直传");
    const uploadFailure = officialMaterialUploadFailure(reference, fn.inputConfig.imageValidation);
    if (uploadFailure) return decline(uploadFailure);
    materials.push({ slot: "image", reference });
  }
  return { supported: true, body, materials };
}
