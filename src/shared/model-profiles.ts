import type { ImageBackground, ImageGenerationConstraints, ProjectMode, VideoFormat } from "./contracts";
import { generationTargetIdentity } from "./generation-receipt-target";

export const DEFAULT_XINYING_MODEL = "Seedance 2.5 全能参考";
export const SEEDANCE_25_EDITIONS = [
  { label: "国内版", modelName: DEFAULT_XINYING_MODEL },
  { label: "海外版", modelName: "Seedance 2.5 全能参考(海外版)" },
] as const;
export type GenerationModelControl = "smartBalance" | "promptOptimizer" | "audioEnabled" | "autoPortraitAudit";
export interface GenerationParameterDefaults {
  aspectRatio?: string;
  /** The explicit default when the first-frame aspect menu applies. */
  imageAspectRatio?: string;
  duration?: number;
  resolution?: string;
  videoFormat?: VideoFormat;
  draftMode?: boolean;
}

export interface XinyingModelProfile {
  name: string;
  outputKind?: "video" | "image";
  imageBackgrounds?: Exclude<ImageBackground, "default">[];
  /** Image containers are independent of the retained video container. */
  imageOutputFormats?: readonly string[];
  defaultImageOutputFormat?: string;
  shortName: string;
  description: string;
  modes: ProjectMode[];
  aspectRatios: string[];
  resolutions: string[];
  adaptiveDuration?: boolean;
  /** Exact dynamic menu values; do not widen sparse official durations. */
  durations?: number[];
  /** Exact signed values declared by the official API; never aliases of 0. */
  specialDurations?: number[];
  officialModelVariant?: string;
  /** Directory hint only; execution re-fetches the exact current route. */
  officialApiCode?: "generation_submit";
  officialTaskType?: string;
  catalogCategory?: string;
  /** Aspect menu used by first-frame modes, not a union with text-only values. */
  imageAspectRatios?: string[];
  promptRequired?: boolean;
  autoPortraitAuditSupported?: boolean;
  /** Verified local request support, not only a model-side display hint. */
  draftModeSupported?: boolean;
  parameterSupport?: { aspect: boolean; resolution: boolean; duration: boolean; videoFormat?: boolean };
  localReferenceIssue?: string;
  imageConstraints?: ImageGenerationConstraints;
  /** Only explicitly declared defaults; never applies itself to a saved draft. */
  controlDefaults?: Partial<Record<GenerationModelControl, boolean>>;
  /** Official scalar defaults, not inferred menu choices or historical edits. */
  generationDefaults?: GenerationParameterDefaults;
  /** false means this channel can confirm only the declared default. */
  controlSupport?: Partial<Record<GenerationModelControl, boolean>>;
  minDuration: number;
  maxDuration: number;
  audioSupported: boolean;
  networkSearchSupported: boolean;
  videoFormats: VideoFormat[];
  materialLimits: {
    maxTotal: number;
    image: number;
    video: number;
    audio: number;
    maxVideoDurationSeconds: number;
    maxAudioDurationSeconds: number;
  };
}

// UI presets projected from official model_list / 图像生成 on 2026-11-28.
// These are NOT model_variant IDs or execution permission. Every submission
// rechecks the current official agent_schema and exact selected parameters.
const IMAGE_ASPECTS = ["auto", "1:1", "16:9", "9:16", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "21:9", "9:21"];
const imageProfile = (name: string, aspectRatios: string[], resolutions: string[], image: number, networkSearchSupported = false): XinyingModelProfile => ({
  name, outputKind: "image", shortName: name, description: `图片生成 · 最多 ${image} 张参考图 · 官方 MCP`,
  ...(["Seedream 5.5", "Seedream 5.5(海外版)", "GPT Image 2.5 Flare", "GPT Image 2.5 Sunburst"].includes(name) ? { imageBackgrounds: ["opaque", "transparent"] as Exclude<ImageBackground, "default">[] } : {}),
  modes: ["image-generation"], aspectRatios, resolutions,
  // Retained video draft fields are not applied to image requests.
  minDuration: 4, maxDuration: 30, audioSupported: false, networkSearchSupported, videoFormats: ["mp4"],
  materialLimits: { maxTotal: image, image, video: 0, audio: 0, maxVideoDurationSeconds: 0, maxAudioDurationSeconds: 0 },
});
export const XINYING_IMAGE_PROFILES: XinyingModelProfile[] = [
  ...["Seedream 5.5", "Seedream 5.5(海外版)", "Seedream 5.0 Pro", "Seedream 5.0 Pro(海外版)"].map(name => imageProfile(name, ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9", "9:21"], ["1K", "1.5K", "2K"], 10)),
  ...["GPT Image 2 稳定版", "GPT Image 2 实验版", "GPT Image 2.5 Flare", "GPT Image 2.5 Sunburst"].map(name => imageProfile(name, IMAGE_ASPECTS, ["2K"], 16)),
  imageProfile("MiniMax H3 Image", ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9", "9:21", "auto"], ["1K", "2K", "4K"], 16),
  ...["Nanobanana Pro 稳定版", "Nanobanana Pro 实验版", "Nanobanana 2.1 稳定版", "Nanobanana 2.1 实验版"].map(name => imageProfile(name, ["1:1", "3:2", "2:3", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"], ["1K", "2K", "4K"], 14, name.startsWith("Nanobanana 2.1"))),
  imageProfile("MidJourney V7", ["1:1", "16:9", "9:16"], ["1K"], 5),
  imageProfile("MidJourney V8.1", ["1:1", "16:9", "9:16"], ["1K", "2K"], 5),
];

const COMMON_ASPECT_RATIOS = ["9:16", "16:9", "4:3", "1:1", "3:4", "21:9", "自适应"];

const SEEDANCE_25_PROFILE: XinyingModelProfile = {
  name: DEFAULT_XINYING_MODEL,
  shortName: "SEEDANCE 2.5",
  description: "最多 50 项 · 30 图 / 10 视频 / 10 音频 · 支持 4K",
  modes: ["text-to-video", "reference-to-video"],
  aspectRatios: COMMON_ASPECT_RATIOS,
  resolutions: ["480p", "720p", "1080p", "4k"],
  adaptiveDuration: true,
  minDuration: 4,
  maxDuration: 30,
  audioSupported: true,
  networkSearchSupported: true,
  draftModeSupported: true,
  videoFormats: ["mp4", "mov"],
  materialLimits: {
    maxTotal: 50,
    image: 30,
    video: 10,
    audio: 10,
    maxVideoDurationSeconds: 30,
    maxAudioDurationSeconds: 30,
  },
};

export const XINYING_MODEL_PROFILES: XinyingModelProfile[] = [
  SEEDANCE_25_PROFILE,
  {
    name: "Seedance 2.0 全能参考",
    shortName: "SEEDANCE 2.0",
    description: "最多 15 项 · 9 图 / 3 视频 / 3 音频 · 最长 15 秒 · 支持 4K",
    modes: ["reference-to-video"],
    aspectRatios: COMMON_ASPECT_RATIOS,
    resolutions: ["480p", "720p", "1080p", "4k"],
    adaptiveDuration: true,
    minDuration: 4,
    maxDuration: 15,
    audioSupported: true,
    networkSearchSupported: true,
    draftModeSupported: true,
    videoFormats: ["mp4"],
    materialLimits: {
      maxTotal: 15,
      image: 9,
      video: 3,
      audio: 3,
      maxVideoDurationSeconds: 15,
      maxAudioDurationSeconds: 15,
    },
  },
  {
    ...SEEDANCE_25_PROFILE,
    name: SEEDANCE_25_EDITIONS[1].modelName,
    shortName: "SEEDANCE 2.5 · 海外版",
  },
  ...XINYING_IMAGE_PROFILES,
];

export function seedance25Edition(modelName: string | undefined) {
  return SEEDANCE_25_EDITIONS.find(edition => edition.modelName === modelName);
}

export function modelProfile(modelName: string | undefined): XinyingModelProfile | undefined {
  return dynamicProfiles.find(profile => profile.name === modelName) ?? XINYING_MODEL_PROFILES.find((profile) => profile.name === modelName);
}

/** Preserve the official declaration's case and exact menu values. */
export function modelAspectRatios(profile: XinyingModelProfile | undefined, mode?: ProjectMode, hasFirstFrame?: boolean): string[] | undefined {
  return profile?.imageAspectRatios && (hasFirstFrame === true || hasFirstFrame === undefined && (mode === "image-to-video" || mode === "first-last-frame")) ? profile.imageAspectRatios : profile?.aspectRatios;
}
export function modelDurationValues(profile: XinyingModelProfile | undefined): number[] {
  if (!profile) return [];
  const fixed = profile.durations ?? Array.from({ length: profile.maxDuration - profile.minDuration + 1 }, (_, index) => profile.minDuration + index);
  return [...new Set([...(profile.specialDurations ?? []), ...(profile.adaptiveDuration ? [0] : []), ...fixed])];
}
export function modelDurationLabel(value: number): string {
  return value < 0 ? `官方时长值 ${value}` : value === 0 ? "自适应" : `${value} 秒`;
}
export function modelDurationSupported(profile: XinyingModelProfile, duration: number): boolean {
  return profile.parameterSupport?.duration === false || modelDurationValues(profile).includes(duration);
}

let dynamicScope: string | null = null;
let dynamicTarget: { projectId: string; sessionId: string } | null = null;
let dynamicProfiles: XinyingModelProfile[] = [];
const modes = new Set<ProjectMode>(["text-to-video", "image-to-video", "reference-to-video", "first-last-frame", "image-generation"]);
const finiteCount = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 256;
function validImageConstraints(value: ImageGenerationConstraints | undefined, supported?: XinyingModelProfile["parameterSupport"]): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value) || !finiteCount(value.maxReferences)
    || !(value.maxFileSizeMB === null || typeof value.maxFileSizeMB === "number" && Number.isFinite(value.maxFileSizeMB) && value.maxFileSizeMB > 0 && value.maxFileSizeMB <= 1024)) return false;
  const list = (items: unknown, empty: boolean) => Array.isArray(items) && (empty || items.length > 0) && items.length <= 128 && items.every(item => typeof item === "string" && item.length > 0 && item.length <= 256 && !/[\u0000-\u001f]/.test(item));
  const range = (items: unknown) => Array.isArray(items) && items.length === 2 && items.every(item => item === null || typeof item === "number" && Number.isFinite(item) && item > 0 && item <= 100_000)
    && (items[0] === null || items[1] === null || items[0] <= items[1]);
  return list(value.formats, value.maxReferences === 0) && list(value.aspectRatios, supported?.aspect === false) && list(value.resolutions, supported?.resolution === false)
    && Array.isArray(value.backgrounds) && value.backgrounds.length <= 3 && value.backgrounds.every(item => item === "auto" || item === "opaque" || item === "transparent")
    && (value.shortSide === undefined || range(value.shortSide)) && (value.longSide === undefined || range(value.longSide))
    && (value.minAspectRatio === undefined || Number.isFinite(value.minAspectRatio) && value.minAspectRatio > 0)
    && (value.maxAspectRatio === undefined || Number.isFinite(value.maxAspectRatio) && value.maxAspectRatio > 0)
    && (value.minAspectRatio === undefined || value.maxAspectRatio === undefined || value.minAspectRatio <= value.maxAspectRatio);
}
/** Validate persisted/IPC profile projections; never import executable schema. */
export function validDynamicModelProfile(value: unknown): value is XinyingModelProfile {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const p = value as XinyingModelProfile;
  const strings = (v: unknown, limit = 128): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= limit && v.every(x => typeof x === "string" && x.length > 0 && x.length <= 256);
  const emptyList = (v: unknown) => Array.isArray(v) && v.length === 0;
  const materialDuration = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 86_400;
  const controls = (v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v)
    && Object.keys(v).every(key => ["smartBalance", "promptOptimizer", "audioEnabled", "autoPortraitAudit"].includes(key)) && Object.values(v).every(item => typeof item === "boolean");
  const boundedText = (v: unknown, limit = 256) => typeof v === "string" && v.length > 0 && v.length <= limit && !/[\u0000-\u001f]/.test(v);
  const supported = p.parameterSupport;
  const generationDefaults = (): boolean => {
    const defaults = p.generationDefaults;
    if (defaults === undefined) return true;
    if (!defaults || typeof defaults !== "object" || Array.isArray(defaults)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(defaults))) return false;
    return Object.entries(defaults).every(([key, item]) => {
      if (key === "aspectRatio") return supported?.aspect !== false && boundedText(item) && p.aspectRatios.includes(item as string);
      if (key === "imageAspectRatio") return p.outputKind === "video" && supported?.aspect !== false && boundedText(item)
        && p.modes.some(mode => mode === "image-to-video" || mode === "first-last-frame") && (p.imageAspectRatios ?? p.aspectRatios).includes(item as string);
      if (key === "resolution") return supported?.resolution !== false && boundedText(item) && p.resolutions.includes(item as string);
      if (key === "duration") return p.outputKind === "video" && supported?.duration !== false && Number.isSafeInteger(item) && modelDurationValues(p).includes(item as number);
      // A fixed official format is useful even when it is not a selectable
      // request field. The unchanged videoFormats menu still bounds it.
      if (key === "videoFormat") return p.outputKind === "video" && (item === "mp4" || item === "mov") && p.videoFormats.includes(item);
      if (key === "draftMode") return typeof item === "boolean" && typeof p.draftModeSupported === "boolean"
        && (!item || p.outputKind === "video" && p.draftModeSupported);
      return false;
    });
  };
  return typeof p.name === "string" && p.name === p.name.trim() && p.name.length > 0 && p.name.length <= 256 && !/[\u0000-\u001f]/.test(p.name)
    && ["image", "video"].includes(p.outputKind ?? "") && typeof p.shortName === "string" && p.shortName.length <= 256
    && typeof p.description === "string" && p.description.length <= 1024 && Array.isArray(p.modes) && p.modes.length > 0 && p.modes.length <= 5 && p.modes.every(mode => modes.has(mode))
    && (p.outputKind === "image" ? p.modes.every(mode => mode === "image-generation") : p.modes.every(mode => mode !== "image-generation"))
    && (strings(p.aspectRatios) || supported?.aspect === false && emptyList(p.aspectRatios))
    && (strings(p.resolutions) || supported?.resolution === false && emptyList(p.resolutions))
    && strings(p.videoFormats, 2) && p.videoFormats.every(x => x === "mp4" || x === "mov")
    && Number.isInteger(p.minDuration) && Number.isInteger(p.maxDuration) && p.minDuration >= 1 && p.maxDuration <= 60 && p.minDuration <= p.maxDuration
    && (p.durations === undefined || Array.isArray(p.durations) && (p.durations.length > 0 || Boolean(p.specialDurations?.length) || supported?.duration === false) && p.durations.length <= 60 && p.durations.every(x => Number.isInteger(x) && x >= p.minDuration && x <= p.maxDuration))
    && (p.specialDurations === undefined || Array.isArray(p.specialDurations) && p.specialDurations.length <= 1 && p.specialDurations.every(x => x === -1))
    && (p.imageAspectRatios === undefined || strings(p.imageAspectRatios))
    && (p.officialModelVariant === undefined || boundedText(p.officialModelVariant)) && (p.officialTaskType === undefined || boundedText(p.officialTaskType))
    && (p.officialApiCode === undefined || p.officialApiCode === "generation_submit")
    && (p.catalogCategory === undefined || boundedText(p.catalogCategory)) && (p.localReferenceIssue === undefined || boundedText(p.localReferenceIssue, 1024))
    && (p.promptRequired === undefined || typeof p.promptRequired === "boolean")
    && (p.autoPortraitAuditSupported === undefined || typeof p.autoPortraitAuditSupported === "boolean")
    && (p.draftModeSupported === undefined || typeof p.draftModeSupported === "boolean" && (p.outputKind === "video" || !p.draftModeSupported))
    && (p.imageConstraints === undefined || validImageConstraints(p.imageConstraints, supported))
    && (p.controlDefaults === undefined || controls(p.controlDefaults)) && (p.controlSupport === undefined || controls(p.controlSupport))
    && (supported === undefined || supported && typeof supported === "object" && !Array.isArray(supported)
      && ["aspect", "duration", "resolution"].every(key => Object.hasOwn(supported, key))
      && Object.keys(supported).every(key => ["aspect", "duration", "resolution", "videoFormat"].includes(key)) && Object.values(supported).every(x => typeof x === "boolean"))
    && (p.adaptiveDuration === undefined || typeof p.adaptiveDuration === "boolean") && typeof p.audioSupported === "boolean" && typeof p.networkSearchSupported === "boolean"
    && Boolean(p.materialLimits) && typeof p.materialLimits === "object" && !Array.isArray(p.materialLimits)
    && ["maxTotal", "image", "video", "audio"].every(key => finiteCount(p.materialLimits[key as "maxTotal" | "image" | "video" | "audio"]))
    && materialDuration(p.materialLimits.maxVideoDurationSeconds) && materialDuration(p.materialLimits.maxAudioDurationSeconds)
    && ["maxTotal", "image", "video", "audio", "maxVideoDurationSeconds", "maxAudioDurationSeconds"].every(key => Object.hasOwn(p.materialLimits, key))
    && (p.imageBackgrounds === undefined || Array.isArray(p.imageBackgrounds) && p.imageBackgrounds.every(x => x === "auto" || x === "opaque" || x === "transparent"))
    && (p.imageOutputFormats === undefined || p.outputKind === "image" && strings(p.imageOutputFormats, 2) && p.imageOutputFormats.every(x => x === "png" || x === "gif"))
    && (p.defaultImageOutputFormat === undefined || Boolean(p.imageOutputFormats?.some(format => format === p.defaultImageOutputFormat)))
    && generationDefaults();
}
/** Per-process active scope only. Official projections can shadow same-name
 * presets without mutating the original constants, defaults or saved drafts. */
export function replaceDynamicModelProfiles(scopeKey: string | null, profiles: readonly XinyingModelProfile[], target?: { projectId: string; sessionId: string } | null): void {
  dynamicScope = typeof scopeKey === "string" && /^[a-f0-9]{64}$/.test(scopeKey) ? scopeKey : null;
  dynamicTarget = dynamicScope && target && typeof target.projectId === "string" && typeof target.sessionId === "string" ? { ...target } : null;
  const names = new Set<string>();
  dynamicProfiles = dynamicScope && dynamicTarget ? profiles.filter(p => validDynamicModelProfile(p) && !names.has(p.name) && Boolean(names.add(p.name))).map(p => structuredClone(p)) : [];
}
export function generationModelProfiles(): XinyingModelProfile[] { return [...new Map([...XINYING_MODEL_PROFILES, ...dynamicProfiles].map(profile => [profile.name, profile])).values()]; }
export function imageModelProfiles(): XinyingModelProfile[] { return generationModelProfiles().filter(p => p.outputKind === "image"); }
export function videoModelProfiles(): XinyingModelProfile[] { return generationModelProfiles().filter(p => p.outputKind !== "image"); }
export const getXinyingModelProfiles = generationModelProfiles;
export const getXinyingImageProfiles = imageModelProfiles;
export const getXinyingVideoProfiles = videoModelProfiles;
export function isDynamicGenerationModel(name: string): boolean { return dynamicProfiles.some(p => p.name === name); }
export function dynamicModelTargetMatches(name: string, url: unknown): boolean {
  if (!isDynamicGenerationModel(name)) return true;
  const target = generationTargetIdentity(url);
  return Boolean(dynamicScope && dynamicTarget && target?.projectId === dynamicTarget.projectId && target.sessionId === dynamicTarget.sessionId);
}

export function resolutionLabel(value: string): string {
  return value.toLowerCase() === "4k" ? "4K" : value;
}
