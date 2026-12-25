import type { Job, PlatformPortrait, ReferenceAsset } from "../../shared/contracts";
import { nativeImageAuditEnabled } from "../../shared/generation-options";
import { generationTargetIdentity } from "../../shared/generation-receipt-target";
import type { JsonObject } from "./transport";
import { planOfficialImageJob } from "./image-plan";
import { officialToolOption, setOfficialBooleanOption } from "./boolean-options";
import { setOfficialNetworkOption } from "./network-option";
import { setOfficialSmartBalanceOption } from "./smart-balance-option";
import { officialPromptContractFailure, officialPromptHistoryContractFailure } from "./prompt-contract";
import { officialMaterialContractFailure, officialMaterialUploadFailure } from "./material-contract";
import { officialModelCandidates } from "./model-selection";
import { officialRequestTarget } from "./request-target";
import { verifiedOfficialOptionProperty } from "./verified-generation-options";
import { officialSelectedMaterials } from "./history-materials";
import { historySourceMatches } from "../../shared/conversation-history";
import type { ConversationHistorySource } from "../../shared/contracts";
import { officialModelAdaptationFailure, officialRequiredModelBodyFailure } from "./model-adaptation-contract";
import { officialDeclaredFunction, officialEffectiveParameters } from "./model-declaration";
import { mapOfficialDuration } from "./duration-options";
import { officialNativeReferenceVariant } from "../../shared/generation-reference-policy";
import { officialAudioOnlyReferenceFailure } from "./video-reference-policy";

export interface OfficialContext extends JsonObject {
  context_ref: string;
  project_id: string;
  avp_session_id: string;
}
export interface OfficialMaterial {
  slot: "image" | "video" | "audio" | "firstFrame" | "tailFrame";
  reference?: ReferenceAsset;
  value?: JsonObject;
  sourceKey?: string;
  kind?: "image" | "video" | "audio";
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
  if (!context?.context_ref || context.project_id !== target.projectId || context.avp_session_id !== target.sessionId) return "所选项目/对话与官方 MCP 当前工作区不一致；原绑定保留，未切换或提交";
  const source = job.parameters.conversationHistorySource as ConversationHistorySource | undefined;
  if (job.parameters.reuseUnknownMaterials || source && (!/^[a-f0-9]{64}$/.test(source.bindingId ?? "") || !historySourceMatches(source, String(job.parameters.platformUrl)))) return "历史重新编辑的原素材尚未由官方通道核实，请重新读取记录，未猜测素材编号";
  return null;
}

/** Missing agent-schema metadata is not proof of missing server capability.
 * Only an explicit prohibition is definite before inspecting the model and
 * the narrowly scoped, live-tested option mappings. Never use defaults here. */
export function officialJobRequestRouteFailure(job: Job, properties: JsonObject): string | null {
  if (!Object.hasOwn(properties, "auto_portrait_audit") || properties.auto_portrait_audit !== false
    || !officialSelectedMaterials(job).some(item => item.kind === "image" && !item.portrait && !item.cloud?.officialPortraitId)) return null;
  const p = job.parameters;
  // txt2img has its own reference-image contract. A Seedance-specific video
  // portrait parameter must not prevent entering the native image planner.
  if (p.mode === "image-generation") return null;
  if (!["reference-to-video", "image-to-video", "first-last-frame", "text-to-video"].includes(String(p.mode))) return null;
  return nativeImageAuditEnabled({ modelName: String(p.modelName), autoPortraitAudit: typeof p.autoPortraitAudit === "boolean" ? p.autoPortraitAudit : undefined })
    ? "自动图片人像审核已开启；当前官方生成契约未声明对应请求参数，尚不能确认等效传递。审核设置保留，未上传或提交" : null;
}

/** Fail closed on any parameter that the current official request contract cannot express. */
export function planOfficialJob(job: Job, context: OfficialContext | null, models: JsonObject[], properties: JsonObject, personFreeHashes: ReadonlySet<string> = new Set(), personFreeMaterialIds: ReadonlySet<number> = new Set()): OfficialPlan {
  const decline = (reason: string): OfficialPlan => ({ supported: false, reason });
  const routeFailure = officialJobRouteFailure(job, context);
  if (routeFailure || !context) return decline(routeFailure ?? "任务未绑定唯一有效的官网项目和对话");
  const requestRouteFailure = officialJobRequestRouteFailure(job, properties);
  if (requestRouteFailure) return decline(requestRouteFailure);
  if (job.parameters.mode === "image-generation") return planOfficialImageJob(job, context, models, properties);
  const p = job.parameters;
  const matches = models.filter(model => model.model_name === p.modelName);
  if (matches.some(item => typeof item.model_variant !== "string")) return decline("官方模型目录未给出有效的模型调用标识");
  if (!["reference-to-video", "image-to-video", "first-last-frame", "text-to-video"].includes(String(p.mode))) return decline("官方通道尚未适配此生成模式");
  const candidates = officialModelCandidates(matches, p.modelName, p.mode);
  if (candidates.length > 1) return decline("官方目录无法唯一确认所选视频模型与模式，未任意选择或替换模型");
  const model = candidates[0];
  if (!model?.agent_schema || !model.model_variant) return decline("官方模型目录未给出当前模型/模式的调用契约");
  const adaptationFailure = officialModelAdaptationFailure(model);
  if (adaptationFailure) return decline(adaptationFailure);
  const selected = officialSelectedMaterials(job);
  const hasFirstFrame = ["image-to-video", "first-last-frame"].includes(String(p.mode)) && selected.some(item => item.kind === "image");
  const params = officialEffectiveParameters(model, hasFirstFrame), slots = model.agent_schema.input_slots ?? [];
  if (!Array.isArray(slots) || !Array.isArray(model.function_list)) return decline("官方模型素材契约不完整");
  const fn = officialDeclaredFunction(model);
  if (!fn) return decline("官方模型未唯一说明当前模式的输入和输出契约");
  if (!fn?.inputConfig || !fn.outputConfig) return decline("官方模型未说明输入校验和输出默认值");
  const output = fn.outputConfig;
  // Ordinary references on reviewed non-Seedance models are moderated by the
  // selected model's official service. Do not turn a person into a no-person
  // claim or register that file into an unrelated Seedance asset library.
  const nativeReferences = officialNativeReferenceVariant(model.model_variant);
  const hasOrdinaryImage = selected.some(item => item.kind === "image" && !item.portrait && !item.cloud?.officialPortraitId);
  const auditProperty = Object.hasOwn(properties, "auto_portrait_audit") || hasOrdinaryImage
    ? verifiedOfficialOptionProperty(properties, model, "auto_portrait_audit", output.auto_portrait_audit) : undefined;
  const formatProperty = Object.hasOwn(properties, "output_format") || p.videoFormat !== params.output_format?.default
    ? verifiedOfficialOptionProperty(properties, model, "output_format", params.output_format) : undefined;
  const network = officialToolOption(output.toolList, "web_search");
  if (!network.valid) return decline("官方模型未唯一声明联网搜索设置，未猜测工具开关或采用默认值");
  const body: JsonObject = { ...officialRequestTarget(context, properties), model_variant: model.model_variant, prompt: job.promptSnapshot };
  if (!properties.prompt || !properties.model_variant) return decline("官方生成接口参数契约不完整");
  const historyFailure = officialPromptHistoryContractFailure(properties);
  if (historyFailure) return decline(historyFailure);
  const promptFailure = officialPromptContractFailure(job.promptSnapshot, properties.prompt, slots, model.model_variant);
  if (promptFailure) return decline(promptFailure);
  for (const [key, value] of Object.entries({ aspect: p.aspectRatio === "自适应" ? "adaptive" : p.aspectRatio, resolution: p.resolution })) {
    const spec = params[key];
    // A control absent from the live declaration is not applicable (for
    // example first-frame-only aspect). Never insert a guessed default.
    if (spec === undefined) continue;
    if (!properties[key] || !spec || spec.supported === false || !Array.isArray(spec.options)) return decline(`官方目录未说明 ${key} 的可用值`);
    const canonical = spec.options.find((option: unknown) => typeof option === "string" || typeof option === "number"
      ? String(option).toLowerCase() === String(value).toLowerCase() : false);
    if (canonical === undefined) return decline(`官方接口未支持所选 ${key} 参数`);
    body[key] = canonical;
  }
  if (params.duration !== undefined) {
    if (!properties.duration) return decline("官方目录未说明 duration 的可用值");
    const duration = mapOfficialDuration(params.duration, p.duration);
    if (!duration.supported) return decline(duration.reason);
    body.duration = duration.canonical;
  }
  if (!setOfficialBooleanOption(body, "generateAudio", Boolean(p.audioEnabled), params.generateAudio, properties.generateAudio, true)) return decline("官方接口不能确认声音设置等效");
  if (!setOfficialNetworkOption(body, Boolean(p.networkEnabled), model, properties, network.spec)) return decline("当前官方生成接口的联网搜索有效请求映射尚未核实；已保留所选开关");
  if (!p.draftMode && !setOfficialSmartBalanceOption(body, Boolean(p.smartBalance), model, properties, output.enhance_video_hd)) return decline("当前官方生成接口不能等效传递智能均衡设置");
  for (const [requested, name, title, spec] of [
    [Boolean(p.promptOptimizer), "prompt_optimizer", "提示词优化", output.prompt_optimizer],
  ] as Array<[boolean, string, string, JsonObject | undefined]>) {
    if (!setOfficialBooleanOption(body, name, requested, spec, properties[name])) return decline(`当前官方生成接口不能等效传递${title}设置`);
  }
  if (p.draftMode && Object.hasOwn(properties, "enhance_video_hd")
    && !setOfficialSmartBalanceOption(body, false, model, properties, output.enhance_video_hd)) return decline("当前官方接口的均衡约束与样片模式冲突");
  if (Object.keys((p.inspiration as object) ?? {}).length) return decline("当前官方接口尚不能等效传递灵感镜头");
  const format = params.output_format;
  if (formatProperty && format?.supported && format.options?.includes(p.videoFormat)) body.output_format = p.videoFormat;
  else if (p.videoFormat !== format?.default && !(p.draftMode && p.videoFormat === "mp4")
    && !(format?.supported !== true && p.videoFormat === "mp4")) return decline("当前官方生成接口不能保证所选视频格式");
  if (!setOfficialBooleanOption(body, "is_draft", Boolean(p.draftMode), params.is_draft, properties.is_draft)) return decline("官方接口不能等效传递所选样片模式，未采用模型默认值替换");
  if (p.draftMode) {
    if (!properties.is_draft || !params.is_draft?.supported) return decline("官方接口未支持当前模型的样片模式");
    if (p.resolution !== "480p" || p.videoFormat !== "mp4") return decline("样片模式在官方接口中强制为 480p/mp4，不能静默改变所选规格");
    body.is_draft = true;
  }
  const portraits = (Array.isArray(p.platformPortraits) ? p.platformPortraits : []) as PlatformPortrait[];
  if (portraits.some(item => !item.available || !/^portrait-[\w-]+$/.test(item.officialPortraitId ?? "") || !["image", "video"].includes(item.mediaKind))) return decline("所选人像尚无官网确认的 portrait_id，保留网页角色库选择；不会把缩略图文件名当资产 ID");
  const materials: OfficialMaterial[] = [];
  for (const [index, selection] of selected.entries()) {
    const { reference, portrait, cloud, kind } = selection;
    if (selection.unavailable || !kind || kind === "unknown") return decline("无法确认素材编号和媒体类型");
    const slot = p.mode === "first-last-frame" ? index === 0 ? "firstFrame" : "tailFrame" : p.mode === "image-to-video" ? "firstFrame" : kind;
    if ((slot === "firstFrame" || slot === "tailFrame") && (kind !== "image" || index > 1 || p.mode === "image-to-video" && index > 0)) return decline("首尾帧素材数量或类型不符合官方契约");
    if (!properties[slot]) return decline(`官方生成接口没有 ${slot} 素材入口`);
    const portraitId = portrait?.officialPortraitId ?? cloud?.officialPortraitId;
    if (cloud && (cloud.officialMaterialId !== undefined && portraitId !== undefined
      || cloud.officialMaterialId === undefined && !portraitId
      || cloud.officialMaterialId !== undefined && (!Number.isSafeInteger(cloud.officialMaterialId) || cloud.officialMaterialId <= 0)
      || portraitId !== undefined && !/^portrait-[\w-]+$/.test(portraitId))) return decline("历史素材没有唯一有效的官方素材或人像编号");
    materials.push({ slot, sourceKey: selection.key, kind, ...(reference ? { reference } : { value: portraitId ? { portrait_id: portraitId } : { material_id: cloud!.officialMaterialId } }) });
  }
  const materialFailure = officialMaterialContractFailure(slots, materials);
  if (materialFailure) return decline(materialFailure);
  const audioOnlyFailure = officialAudioOnlyReferenceFailure(model, materials);
  if (audioOnlyFailure) return decline(audioOnlyFailure);
  if (model.model_variant === "pixverseV7:reference2video" && !materials.some(item => item.kind === "image" || item.kind === "video")) {
    return decline("PixVerse V7 全能参考至少需要一张图片或一段视频；不能仅使用文字或音频");
  }
  const audit = nativeImageAuditEnabled({ modelName: String(p.modelName), autoPortraitAudit: typeof p.autoPortraitAudit === "boolean" ? p.autoPortraitAudit : undefined });
  const auditName = auditProperty && output.auto_portrait_audit?.supported === true ? "auto_portrait_audit" : undefined;
  if (auditName) body[auditName] = audit;
  else if (hasOrdinaryImage) {
    if (audit) return decline("自动图片人像审核已开启；当前官方生成契约未声明对应请求参数，尚不能确认等效传递。审核设置保留，未上传或提交");
    if (!setOfficialBooleanOption(body, "auto_portrait_audit", false, output.auto_portrait_audit, auditProperty)) return decline("官方接口不能确认已关闭的图片自动审核设置等效，未采用默认审核替换");
  }
  if (p.mode === "text-to-video" && materials.length) return decline("文生视频任务不能静默带入参考素材");
  if (!job.promptSnapshot.trim() && slots.find((slot: JsonObject) => slot.slot === "prompt")?.required !== false) return decline("官方通道需要非空提示词");
  for (const item of materials) {
    if (!nativeReferences && item.value?.material_id && (item.kind === "video" || item.kind === "image" && !audit)
      && !personFreeMaterialIds.has(item.value.material_id)) return decline("历史图片/视频尚无可靠的无人检查记录，请替换为已授权人像或完成官方审核；未把旧任务成功当作授权");
    if (!item.reference) continue;
    const reference = item.reference;
    const kind = reference.mimeType.split("/")[0];
    if (!["image", "video", "audio"].includes(kind)) return decline("官方通道未适配此文件类型");
    if (!nativeReferences && (kind === "video" || kind === "image" && !audit) && !personFreeHashes.has(reference.sha256)) return decline("本地图片/视频尚未确认无人，继续使用现有审核/授权链路");
    const uploadFailure = officialMaterialUploadFailure(reference, fn.inputConfig[`${item.slot}Validation`]);
    if (uploadFailure) return decline(uploadFailure);
  }
  const requiredFailure = officialRequiredModelBodyFailure(model, body);
  return requiredFailure ? decline(requiredFailure) : { supported: true, body, materials };
}
