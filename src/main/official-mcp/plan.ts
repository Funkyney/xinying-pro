import type { Job, PlatformPortrait, ReferenceAsset } from "../../shared/contracts";
import { nativeImageAuditEnabled } from "../../shared/generation-options";
import { generationTargetIdentity } from "../../shared/generation-receipt-target";
import { parseMaterialKey, reconcileMaterialOrder } from "../../shared/material-order";
import { mediaKindFromMime } from "../../shared/media";
import type { JsonObject } from "./transport";
import { planOfficialImageJob } from "./image-plan";
import { officialToolOption, setOfficialBooleanOption } from "./boolean-options";
import { officialPromptContractFailure, officialPromptHistoryContractFailure } from "./prompt-contract";
import { officialMaterialContractFailure, officialMaterialUploadFailure } from "./material-contract";
import { officialModelCandidates } from "./model-selection";
import { officialRequestTarget } from "./request-target";

export interface OfficialContext extends JsonObject {
  context_ref: string;
  project_id: string;
  avp_session_id: string;
}
export interface OfficialMaterial {
  slot: "image" | "video" | "audio" | "firstFrame" | "tailFrame";
  reference?: ReferenceAsset;
  value?: JsonObject;
}
export type OfficialPlan = { supported: false; reason: string } | { supported: true; body: JsonObject; materials: OfficialMaterial[] };

/** Route prerequisites need only the frozen job and the confirmed context.
 * Share this gate with the executor so an already-known incompatibility does
 * not wait for unrelated model/catalog services (or inherit their failures).
 * This is not submission approval; full planning and contract validation are
 * still required for every compatible target. */
export function officialJobRouteFailure(job: Job, context: OfficialContext | null): string | null {
  const target = generationTargetIdentity(job.parameters.platformUrl);
  if (!target) return "任务未绑定唯一有效的官网项目和对话";
  if (!context?.context_ref || context.project_id !== target.projectId || context.avp_session_id !== target.sessionId) return "所选项目/对话与官方 MCP 当前工作区不一致；保留所选对话，使用网页提交";
  if (job.parameters.conversationHistorySource || job.parameters.reuseUnknownMaterials) return "历史重新编辑含官网原素材，当前官方接口尚不能保证等效复用";
  return null;
}

/** A missing explicit audit entrance cannot be repaired by a model default.
 * Share this definite request-only rejection with the executor, before the
 * unrelated model catalog is fetched. Presence is NOT proof of support: the
 * full planner must still validate the model, materials and original schema. */
export function officialJobRequestRouteFailure(job: Job, properties: JsonObject): string | null {
  if (properties.auto_portrait_audit || !job.references.some(item => item.mimeType.startsWith("image/"))) return null;
  const p = job.parameters;
  if (p.mode === "image-generation") return p.autoPortraitAudit === true
    ? "已保留自动图片人像审核，但官方图片接口未开放此参数；未上传、未改走旧授权、未关闭审核" : null;
  if (!["reference-to-video", "image-to-video", "first-last-frame", "text-to-video"].includes(String(p.mode))) return null;
  return nativeImageAuditEnabled({ modelName: String(p.modelName), autoPortraitAudit: typeof p.autoPortraitAudit === "boolean" ? p.autoPortraitAudit : undefined })
    ? "官网图片自动审核已开启，但官方生成接口尚未明确开放对应参数；保留审核，使用网页提交" : null;
}

/** Fail closed on any parameter that the current official request contract cannot express. */
export function planOfficialJob(job: Job, context: OfficialContext | null, models: JsonObject[], properties: JsonObject, personFreeHashes: ReadonlySet<string> = new Set()): OfficialPlan {
  const decline = (reason: string): OfficialPlan => ({ supported: false, reason });
  const routeFailure = officialJobRouteFailure(job, context);
  if (routeFailure || !context) return decline(routeFailure ?? "任务未绑定唯一有效的官网项目和对话");
  const requestRouteFailure = officialJobRequestRouteFailure(job, properties);
  if (requestRouteFailure) return decline(requestRouteFailure);
  if (job.parameters.mode === "image-generation") return planOfficialImageJob(job, context, models, properties, personFreeHashes);
  const p = job.parameters;
  const matches = models.filter(model => model.model_name === p.modelName);
  if (matches.some(item => typeof item.model_variant !== "string")) return decline("官方模型目录未给出有效的模型调用标识");
  if (!["reference-to-video", "image-to-video", "first-last-frame", "text-to-video"].includes(String(p.mode))) return decline("官方通道尚未适配此生成模式");
  const candidates = officialModelCandidates(matches, p.modelName, p.mode);
  if (candidates.length > 1) return decline("官方目录无法唯一确认所选视频模型与模式，未任意选择或替换模型");
  const model = candidates[0];
  if (!model?.agent_schema || !model.model_variant) return decline("官方模型目录未给出当前模型/模式的调用契约");
  const params = model.agent_schema.params ?? {}, slots = model.agent_schema.input_slots ?? [];
  if (!Array.isArray(slots) || !Array.isArray(model.function_list)) return decline("官方模型素材契约不完整");
  const functions = model.function_list.filter((item: JsonObject) => typeof item.inner_task_type === "string" && model.model_variant.endsWith(`:${item.inner_task_type}`));
  if (functions.length !== 1) return decline("官方模型未唯一说明当前模式的输入和输出契约");
  const fn = functions[0];
  if (!fn?.inputConfig || !fn.outputConfig) return decline("官方模型未说明输入校验和输出默认值");
  const output = fn.outputConfig;
  const network = officialToolOption(output.toolList, "web_search");
  if (!network.valid) return decline("官方模型未唯一声明联网搜索设置，未猜测工具开关或采用默认值");
  const body: JsonObject = { ...officialRequestTarget(context, properties), model_variant: model.model_variant, prompt: job.promptSnapshot, text: job.promptSnapshot };
  if (!properties.prompt || !properties.model_variant) return decline("官方生成接口参数契约不完整");
  const historyFailure = officialPromptHistoryContractFailure(properties);
  if (historyFailure) return decline(historyFailure);
  const promptFailure = officialPromptContractFailure(job.promptSnapshot, properties.prompt, slots);
  if (promptFailure) return decline(promptFailure);
  for (const [key, value] of Object.entries({ aspect: p.aspectRatio === "自适应" ? "adaptive" : p.aspectRatio, resolution: p.resolution, duration: p.duration })) {
    const spec = params[key];
    if (!properties[key] || !spec || spec.supported === false || !Array.isArray(spec.options)) return decline(`官方目录未说明 ${key} 的可用值`);
    const canonical = spec.options.find((option: unknown) => String(option).toLowerCase() === String(value).toLowerCase());
    if (canonical === undefined) return decline(`官方接口未支持所选 ${key} 参数`);
    body[key] = canonical;
  }
  if (!setOfficialBooleanOption(body, "generateAudio", Boolean(p.audioEnabled), params.generateAudio, properties.generateAudio, true)) return decline("官方接口不能确认声音设置等效");
  for (const [requested, name, title, spec] of [
    [Boolean(p.networkEnabled), "web_search", "联网搜索", network.spec],
    [Boolean(p.draftMode) ? false : Boolean(p.smartBalance), "enhance_video_hd", "智能均衡", output.enhance_video_hd],
    [Boolean(p.promptOptimizer), "prompt_optimizer", "提示词优化", output.prompt_optimizer],
  ] as Array<[boolean, string, string, JsonObject | undefined]>) {
    if (p.draftMode && name === "enhance_video_hd" && !(properties[name] && spec?.supported === true)) continue; // Documented draft mode forces this off.
    if (!setOfficialBooleanOption(body, name, requested, spec, properties[name])) return decline(`当前官方生成接口不能等效传递${title}设置`);
  }
  if (Object.keys((p.inspiration as object) ?? {}).length) return decline("当前官方接口尚不能等效传递灵感镜头");
  const format = params.output_format;
  if (properties.output_format && format?.supported && format.options?.includes(p.videoFormat)) body.output_format = p.videoFormat;
  else if (p.videoFormat !== format?.default && !(p.draftMode && p.videoFormat === "mp4")) return decline("当前官方生成接口不能保证所选视频格式");
  if (!setOfficialBooleanOption(body, "is_draft", Boolean(p.draftMode), params.is_draft, properties.is_draft)) return decline("官方接口不能等效传递所选样片模式，未采用模型默认值替换");
  if (p.draftMode) {
    if (!properties.is_draft || !params.is_draft?.supported) return decline("官方接口未支持当前模型的样片模式");
    if (p.resolution !== "480p" || p.videoFormat !== "mp4") return decline("样片模式在官方接口中强制为 480p/mp4，不能静默改变所选规格");
    body.is_draft = true;
  }
  const portraits = (Array.isArray(p.platformPortraits) ? p.platformPortraits : []) as PlatformPortrait[];
  if (portraits.some(item => !item.available || !/^portrait-[\w-]+$/.test(item.officialPortraitId ?? "") || !["image", "video"].includes(item.mediaKind))) return decline("所选人像尚无官网确认的 portrait_id，保留网页角色库选择；不会把缩略图文件名当资产 ID");
  const references = new Map(job.references.map(item => [item.id, item]));
  const portraitMap = new Map(portraits.map(item => [item.id, item]));
  const order = reconcileMaterialOrder(Array.isArray(p.materialOrder) ? p.materialOrder as string[] : [], portraits.map(item => item.id), job.references.map(item => item.id));
  const materials: OfficialMaterial[] = [];
  for (const [index, key] of order.entries()) {
    const parsed = parseMaterialKey(key)!;
    const reference = parsed.kind === "reference" ? references.get(parsed.id) : undefined;
    const portrait = parsed.kind === "portrait" ? portraitMap.get(parsed.id) : undefined;
    const kind = reference ? mediaKindFromMime(reference.mimeType) : portrait?.mediaKind;
    if (!kind || kind === "unknown") return decline("无法确认素材编号和媒体类型");
    const slot = p.mode === "first-last-frame" ? index === 0 ? "firstFrame" : "tailFrame" : p.mode === "image-to-video" ? "firstFrame" : kind;
    if ((slot === "firstFrame" || slot === "tailFrame") && (kind !== "image" || index > 1 || p.mode === "image-to-video" && index > 0)) return decline("首尾帧素材数量或类型不符合官方契约");
    if (!properties[slot]) return decline(`官方生成接口没有 ${slot} 素材入口`);
    materials.push({ slot, ...(reference ? { reference } : { value: { portrait_id: portrait!.officialPortraitId } }) });
  }
  const materialFailure = officialMaterialContractFailure(slots, materials);
  if (materialFailure) return decline(materialFailure);
  const audit = nativeImageAuditEnabled({ modelName: String(p.modelName), autoPortraitAudit: typeof p.autoPortraitAudit === "boolean" ? p.autoPortraitAudit : undefined });
  const auditName = properties.auto_portrait_audit && output.auto_portrait_audit?.supported === true ? "auto_portrait_audit" : undefined;
  if (auditName) body[auditName] = audit;
  else if (materials.some(item => item.reference?.mimeType.startsWith("image/"))) {
    if (audit) return decline("官网图片自动审核已开启，但官方生成接口尚未明确开放对应参数；保留审核，使用网页提交");
    if (!setOfficialBooleanOption(body, "auto_portrait_audit", false, output.auto_portrait_audit, properties.auto_portrait_audit)) return decline("官方接口不能确认已关闭的图片自动审核设置等效，未采用默认审核替换");
  }
  if (p.mode === "text-to-video" && materials.length) return decline("文生视频任务不能静默带入参考素材");
  if (!job.promptSnapshot.trim()) return decline("官方通道需要非空提示词");
  for (const item of materials) {
    if (!item.reference) continue;
    const reference = item.reference;
    const kind = reference.mimeType.split("/")[0];
    if (!["image", "video", "audio"].includes(kind)) return decline("官方通道未适配此文件类型");
    if ((kind === "video" || kind === "image" && !audit) && !personFreeHashes.has(reference.sha256)) return decline("本地图片/视频尚未确认无人，继续使用现有审核/授权链路");
    const uploadFailure = officialMaterialUploadFailure(reference, fn.inputConfig[`${item.slot}Validation`]);
    if (uploadFailure) return decline(uploadFailure);
  }
  return { supported: true, body, materials };
}
