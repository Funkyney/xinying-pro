import type { AiAttachment, AiGenerationPlan, AiGenerationSubmission } from "./ai-contracts";
import type { DirectorManifest, ImageBackground, ImageOutputFormat, ProjectMode, VideoFormat } from "./contracts";
import { DEFAULT_XINYING_MODEL, modelAspectRatios, modelDurationSupported, modelProfile, XINYING_IMAGE_PROFILES, type XinyingModelProfile } from "./model-profiles";
import { modelGenerationControlDefaults } from "./generation-options";
import { modelUsesNativeReferenceModeration } from "./generation-reference-policy";
import { allowsPromptlessImageProcessing, imageProcessingPromptIssue } from "./promptless-image-processing";
import { adaptGenerationModelMaterialRoles, adaptGenerationModelSettings } from "./generation-model-switch";

export type AiComposerMode = "agent" | "text-image" | "reference-image" | "video";
export const AI_COMPOSER_MODES = [
  { value: "agent", label: "Agent" }, { value: "text-image", label: "文生图" },
  { value: "reference-image", label: "垫图生图" }, { value: "video", label: "视频" },
] as const;
interface ImageOptions {
  mode: "text-image" | "reference-image"; modelName: string; aspectRatio: string; resolution: string;
  count: number; networkEnabled: boolean; imageBackground: ImageBackground;
  imageOutputFormat?: ImageOutputFormat;
}
interface VideoOptions {
  mode: "video"; modelName: string; aspectRatio: string; resolution: string; count: number;
  duration: number; audioEnabled: boolean; draftMode: boolean; networkEnabled: boolean; videoFormat: VideoFormat;
}
export type AiQuickGenerationOptions = ImageOptions | VideoOptions;
export interface AiQuickGenerationInput {
  conversationId: string; requestId: string; text: string; attachmentIds: string[]; expectedRevision: number;
  options: AiQuickGenerationOptions;
  personChecks?: Array<{ attachmentId: string; containsPerson: boolean }>;
}
export interface AiQuickGenerationResult {
  requestId: string; plan: AiGenerationPlan | null; submission: AiGenerationSubmission | null;
  status: "prepared" | "submitted" | "attention" | "cancelled"; message: string;
}
export interface AiQuickGenerationRecord {
  /** Monotonic local journal version; absent only in earlier preview records. */
  revision?: number;
  fingerprint: string; options: AiQuickGenerationOptions; planId?: string; planRevision?: number;
  status: "preparing" | "prepared" | "submitted" | "attention" | "cancelled"; message: string;
}

export function defaultQuickOptions(mode: Exclude<AiComposerMode, "agent">): AiQuickGenerationOptions {
  return mode === "video"
    ? { mode, modelName: DEFAULT_XINYING_MODEL, aspectRatio: "16:9", resolution: "1080p", count: 1, duration: 8,
      audioEnabled: modelGenerationControlDefaults(DEFAULT_XINYING_MODEL).audioEnabled, draftMode: false, networkEnabled: false, videoFormat: "mp4" }
    : { mode, modelName: XINYING_IMAGE_PROFILES[0].name, aspectRatio: "1:1", resolution: "2K", count: 1, networkEnabled: false, imageBackground: "default" };
}

/** Local menu validation, NOT official capability evidence or approval. */
export function quickVideoMode(profile: XinyingModelProfile, attachments: readonly Pick<AiAttachment, "kind">[]): ProjectMode | undefined {
  if (!attachments.length) return profile.modes.includes("text-to-video") ? "text-to-video" : undefined;
  if (profile.modes.includes("reference-to-video")) return "reference-to-video";
  if (attachments.some(item => item.kind !== "image")) return;
  if (attachments.length === 1 && profile.modes.includes("image-to-video")) return "image-to-video";
  if (attachments.length <= 2 && profile.modes.includes("first-last-frame")) return "first-last-frame";
}

/** An explicit new model choice initializes its controls, never its old
 * neighbor's fixed audio/draft values. Loading or reselecting the same model
 * preserves all saved explicit settings for normal compatibility validation. */
export function quickModelSwitch(current: AiQuickGenerationOptions, modelName: string,
  attachments: readonly Pick<AiAttachment, "kind">[]): AiQuickGenerationOptions {
  const next = modelProfile(modelName);
  if (!next || next.name === current.modelName || (current.mode === "video" ? next.outputKind === "image" : next.outputKind !== "image")) return current;
  const previous = modelProfile(current.modelName);
  const mode = current.mode === "video" ? previous && quickVideoMode(previous, attachments) : "image-generation";
  const { settings } = adaptGenerationModelSettings({ ...current, mode }, next.name, {
    materialKinds: attachments.map(item => item.kind === "image" || item.kind === "video" || item.kind === "audio" ? item.kind : "unknown"),
  });
  const common = { modelName: next.name, aspectRatio: settings.aspectRatio ?? current.aspectRatio,
    resolution: settings.resolution ?? current.resolution, networkEnabled: settings.networkEnabled ?? false };
  return current.mode === "video" ? { ...current, ...common, duration: settings.duration ?? current.duration,
    audioEnabled: settings.audioEnabled ?? false, draftMode: settings.draftMode ?? false, videoFormat: settings.videoFormat ?? current.videoFormat }
    : { ...current, ...common, imageBackground: settings.imageBackground ?? "default", imageOutputFormat: settings.imageOutputFormat ?? "default" };
}

export function quickOptionsIssue(value: AiQuickGenerationOptions, attachments?: readonly AiAttachment[]): string | null {
  if (!value || !["text-image", "reference-image", "video"].includes(value.mode) || typeof value.networkEnabled !== "boolean") return "快捷设置无效，请重新选择";
  const profile = modelProfile(value.modelName);
  if (!profile || (value.mode === "video" ? profile.outputKind === "image" : profile.outputKind !== "image")) return "请选择对应的已适配图片或视频模型";
  const mode = value.mode === "video" && attachments ? quickVideoMode(profile, attachments) : value.mode === "video" ? undefined : "image-generation";
  if (attachments && value.mode === "video" && !mode) return "所选模型不支持当前参考素材组合；请调整素材，不会自动移除或改用其他模型";
  const ratios = mode ? modelAspectRatios(profile, mode, attachments ? (mode === "image-to-video" || mode === "first-last-frame") && attachments.some(item => item.kind === "image") : undefined) ?? [] : [...profile.aspectRatios, ...(profile.imageAspectRatios ?? [])];
  if (profile.parameterSupport?.aspect !== false && !ratios.includes(value.aspectRatio) || profile.parameterSupport?.resolution !== false && !profile.resolutions.includes(value.resolution)) return "模型不支持所选比例或分辨率，请重新选择";
  if (!Number.isInteger(value.count) || value.count < 1 || value.count > 20) return "生成数量应为 1–20 个独立任务";
  const controls = { ...modelGenerationControlDefaults(value.modelName),
    ...(value.mode === "video" ? { audioEnabled: value.audioEnabled } : {}) };
  const labels = { smartBalance: "智能均衡", promptOptimizer: "提示词优化", audioEnabled: "生成声音", autoPortraitAudit: "自动图片人像审核" };
  for (const key of Object.keys(labels) as Array<keyof typeof labels>) {
    const declared = profile.controlDefaults?.[key];
    if (profile.controlSupport?.[key] === false && typeof declared === "boolean" && controls[key] !== declared) return `${labels[key]}当前通道仅支持官方默认（${declared ? "开启" : "关闭"}）；快捷生成不会自动更改，请到生成方案点击“采用模型默认”`;
  }
  if (value.networkEnabled && !profile.networkSearchSupported) return "所选模型不支持联网搜索，请明确调整模型或开关";
  if (value.mode === "video") {
    if (typeof value.audioEnabled !== "boolean" || typeof value.draftMode !== "boolean") return "快捷视频开关无效，请重新选择";
    if (!Number.isInteger(value.duration) || !modelDurationSupported(profile, value.duration)) return "视频时长不在模型明确支持的选项中";
    if (!profile.videoFormats.includes(value.videoFormat)) return "所选视频格式不受支持";
    if (value.draftMode && (value.resolution !== "480p" || value.videoFormat !== "mp4")) return "样片模式须明确使用 480P、MP4";
  } else {
    if (value.imageBackground !== "default" && !profile.imageBackgrounds?.includes(value.imageBackground)) return "所选模型不支持此图片背景模式";
    if (value.imageOutputFormat !== undefined && value.imageOutputFormat !== "default" && !profile.imageOutputFormats?.includes(value.imageOutputFormat)) return "所选模型不支持此图片输出格式";
    if (value.imageBackground === "transparent" && value.imageOutputFormat === "gif") return "透明背景仅支持 PNG，不能使用 GIF";
  }
  return null;
}

export function quickAttachmentsIssue(mode: AiComposerMode, items: readonly AiAttachment[]): string | null {
  if (mode === "agent") return null;
  if (mode === "text-image" && items.length) return "文生图不使用附件；请移除附件，或切换“垫图生图”／Agent";
  if (mode === "reference-image" && !items.length) return "请先添加参考图，可直接拖入聊天生成的图片";
  if (items.some(item => mode === "reference-image" ? item.kind !== "image" : !["image", "video", "audio"].includes(item.kind))) return "快捷模式只接受对应的图片、视频或音频；分析文档、目录请切换 Agent";
  return null;
}

/** Preserve raw prompt/order. No rewriting, file reads, model calls or uploads. */
export function quickPlanInput(text: string, options: AiQuickGenerationOptions, attachments: readonly AiAttachment[], personChecks: AiQuickGenerationInput["personChecks"] = [], targetUrl?: unknown): Pick<DirectorManifest, "prompt" | "count" | "settings" | "materials"> {
  const issue = quickOptionsIssue(options, attachments) ?? quickAttachmentsIssue(options.mode, attachments);
  if (issue) throw Error(issue);
  const profile = modelProfile(options.modelName)!;
  const processingIssue = imageProcessingPromptIssue({ modelName: options.modelName, mode: options.mode === "video" ? undefined : "image-generation" }, text);
  if (processingIssue) throw Error(processingIssue);
  if ((!text.trim() && !allowsPromptlessImageProcessing({ modelName: options.modelName, mode: options.mode === "video" ? undefined : "image-generation" }, attachments.map(item => item.kind), targetUrl))
    || text.length > 100_000) throw Error("请输入生成提示词，最多100000字；仅已适配图片高清可凭 1–14 张图片直接处理");
  const selectedMode = options.mode === "video" ? quickVideoMode(profile, attachments) : "image-generation";
  if (!selectedMode || !profile.modes.includes(selectedMode)) throw Error("当前模型不支持此次快捷生成模式，请保留素材并明确选择对应模式");
  if (attachments.length > profile.materialLimits.maxTotal || (["image", "video", "audio"] as const).some(kind => attachments.filter(item => item.kind === kind).length > profile.materialLimits[kind])) throw Error("附件数量超过所选模型限制，请减少素材");
  if (personChecks.some(item => !attachments.some(file => file.id === item.attachmentId && file.kind === "video")) || new Set(personChecks.map(item => item.attachmentId)).size !== personChecks.length) throw Error("视频人物检查与当前附件不一致，请重新检查");
  if (!modelUsesNativeReferenceModeration(options.modelName)
    && attachments.some(item => item.kind === "video" && !personChecks.some(check => check.attachmentId === item.id))) throw Error("请先检查每段视频的人物情况；含人物视频保留独立授权，不以自动图片审核代替");
  return { prompt: text, count: options.count,
    materials: adaptGenerationModelMaterialRoles(attachments.map(item => {
      const check = item.kind === "video" ? personChecks.find(check => check.attachmentId === item.id) : undefined;
      return { kind: "file", path: item.path, ...(check ? { containsPerson: check.containsPerson } : {}) };
    }), selectedMode, attachments.map(item => item.kind === "image" || item.kind === "video" || item.kind === "audio" ? item.kind : "unknown")),
    settings: { ...modelGenerationControlDefaults(options.modelName), modelName: options.modelName, mode: selectedMode,
      aspectRatio: options.aspectRatio, resolution: options.resolution, networkEnabled: options.networkEnabled,
      inspiration: {},
      ...(options.mode === "video" ? { duration: options.duration, audioEnabled: options.audioEnabled, videoFormat: options.videoFormat, draftMode: options.draftMode }
        : { imageBackground: options.imageBackground, imageOutputFormat: options.imageOutputFormat ?? "default", draftMode: false }) } };
}
