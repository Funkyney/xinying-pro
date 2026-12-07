import type { AiAttachment, AiGenerationPlan, AiGenerationSubmission } from "./ai-contracts";
import type { DirectorManifest, ImageBackground, VideoFormat } from "./contracts";
import { DEFAULT_XINYING_MODEL, modelProfile, SEEDANCE_25_EDITIONS, XINYING_IMAGE_PROFILES } from "./model-profiles";

export type AiComposerMode = "agent" | "text-image" | "reference-image" | "video";
export const AI_COMPOSER_MODES = [
  { value: "agent", label: "Agent" }, { value: "text-image", label: "文生图" },
  { value: "reference-image", label: "垫图生图" }, { value: "video", label: "视频" },
] as const;
interface ImageOptions {
  mode: "text-image" | "reference-image"; modelName: string; aspectRatio: string; resolution: string;
  count: number; networkEnabled: boolean; imageBackground: ImageBackground;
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
    ? { mode, modelName: DEFAULT_XINYING_MODEL, aspectRatio: "16:9", resolution: "1080p", count: 1, duration: 8, audioEnabled: true, draftMode: false, networkEnabled: false, videoFormat: "mp4" }
    : { mode, modelName: XINYING_IMAGE_PROFILES[0].name, aspectRatio: "1:1", resolution: "2K", count: 1, networkEnabled: false, imageBackground: "default" };
}

/** Local menu validation, NOT official capability evidence or approval. */
export function quickOptionsIssue(value: AiQuickGenerationOptions): string | null {
  if (!value || !["text-image", "reference-image", "video"].includes(value.mode) || typeof value.networkEnabled !== "boolean") return "快捷设置无效，请重新选择";
  const profile = modelProfile(value.modelName);
  if (!profile || (value.mode === "video" ? !SEEDANCE_25_EDITIONS.some(item => item.modelName === value.modelName) : profile.outputKind !== "image")) return "请选择对应的图片模型或 Seedance 2.5 模型";
  if (!profile.aspectRatios.includes(value.aspectRatio) || !profile.resolutions.includes(value.resolution)) return "模型不支持所选比例或分辨率，请重新选择";
  if (!Number.isInteger(value.count) || value.count < 1 || value.count > 20) return "生成数量应为 1–20 个独立任务";
  if (value.networkEnabled && !profile.networkSearchSupported) return "所选模型不支持联网搜索，请明确调整模型或开关";
  if (value.mode === "video") {
    if (typeof value.audioEnabled !== "boolean" || typeof value.draftMode !== "boolean") return "快捷视频开关无效，请重新选择";
    if (!Number.isInteger(value.duration) || value.duration < profile.minDuration || value.duration > profile.maxDuration) return "视频时长不在模型支持范围内";
    if (!profile.videoFormats.includes(value.videoFormat)) return "所选视频格式不受支持";
    if (value.draftMode && (value.resolution !== "480p" || value.videoFormat !== "mp4")) return "样片模式须明确使用 480P、MP4";
  } else if (value.imageBackground !== "default" && !profile.imageBackgrounds?.includes(value.imageBackground)) return "所选模型不支持此图片背景模式";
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
export function quickPlanInput(text: string, options: AiQuickGenerationOptions, attachments: readonly AiAttachment[], personChecks: AiQuickGenerationInput["personChecks"] = []): Pick<DirectorManifest, "prompt" | "count" | "settings" | "materials"> {
  const issue = quickOptionsIssue(options) ?? quickAttachmentsIssue(options.mode, attachments);
  if (issue) throw Error(issue);
  if (!text.trim() || text.length > 100_000) throw Error("请输入生成提示词，最多100000字");
  const profile = modelProfile(options.modelName)!;
  if (attachments.length > profile.materialLimits.maxTotal || (["image", "video", "audio"] as const).some(kind => attachments.filter(item => item.kind === kind).length > profile.materialLimits[kind])) throw Error("附件数量超过所选模型限制，请减少素材");
  if (personChecks.some(item => !attachments.some(file => file.id === item.attachmentId && file.kind === "video")) || new Set(personChecks.map(item => item.attachmentId)).size !== personChecks.length) throw Error("视频人物检查与当前附件不一致，请重新检查");
  if (attachments.some(item => item.kind === "video" && !personChecks.some(check => check.attachmentId === item.id))) throw Error("请先检查每段视频的人物情况；含人物视频保留独立授权，不以自动图片审核代替");
  return { prompt: text, count: options.count,
    materials: attachments.map(item => ({ kind: "file", path: item.path,
      ...(item.kind === "video" ? { containsPerson: personChecks.find(check => check.attachmentId === item.id)!.containsPerson } : {}) })),
    settings: { modelName: options.modelName, mode: options.mode === "video" ? attachments.length ? "reference-to-video" : "text-to-video" : "image-generation",
      aspectRatio: options.aspectRatio, resolution: options.resolution, networkEnabled: options.networkEnabled,
      autoPortraitAudit: true, promptOptimizer: false, smartBalance: false, inspiration: {},
      ...(options.mode === "video" ? { duration: options.duration, audioEnabled: options.audioEnabled, videoFormat: options.videoFormat, draftMode: options.draftMode }
        : { imageBackground: options.imageBackground, draftMode: false }) } };
}
