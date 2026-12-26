import type { DirectorMaterialInput, ProjectInput, ProjectMode, ReferenceMediaKind } from "./contracts";
import { modelGenerationControlDefaults } from "./generation-options";
import { dynamicModelTargetMatches, modelAspectRatios, modelDurationSupported, modelDurationValues, modelProfile } from "./model-profiles";

export interface GenerationModelSwitchContext {
  materialKinds?: readonly (ReferenceMediaKind | "unknown")[];
  hasFirstFrame?: boolean;
  platformUrl?: unknown;
}
export interface GenerationModelSettingChange { field: string; from: unknown; to: unknown }

/** Called only at an explicit new-model selection boundary, never while
 * loading history or retrying an immutable request. A valid local adaptation
 * is not official acceptance and never authorizes an upload or generation. */
export function adaptGenerationModelSettings<T extends Partial<ProjectInput>>(current: T, modelName: string,
  context: GenerationModelSwitchContext = {}): { supported: boolean; settings: T & Partial<ProjectInput> & { modelName: string }; changes: GenerationModelSettingChange[]; blockers: string[] } {
  const next = modelProfile(modelName), blockers: string[] = [];
  const settings: Partial<ProjectInput> & { modelName: string } = { ...current, modelName };
  const result = () => ({ supported: !blockers.length, settings: settings as T & Partial<ProjectInput> & { modelName: string },
    changes: Object.entries(settings).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(current[field as keyof T]))
      .map(([field, to]) => ({ field, from: current[field as keyof T], to })), blockers });
  if (!next) { blockers.push("所选模型尚未完成适配，未猜测参数或换用其他模型"); return result(); }
  if (context.platformUrl !== undefined && !dynamicModelTargetMatches(modelName, context.platformUrl)) {
    blockers.push("所选模型目录属于其他项目或会话，请先检查当前项目的模型目录"); return result();
  }
  const kinds = context.materialKinds;
  const count = (kind: string) => kinds?.filter(item => item === kind).length ?? 0;
  const image = next.outputKind === "image";
  if (kinds?.includes("unknown")) blockers.push("有参考素材的媒体类型未确认，未自动丢弃素材");
  if (kinds && (kinds.length > next.materialLimits.maxTotal || (["image", "video", "audio"] as const).some(kind => count(kind) > next.materialLimits[kind]))) {
    blockers.push(`所选模型参考上限为 ${next.materialLimits.image} 图、${next.materialLimits.video} 视频、${next.materialLimits.audio} 音频（合计 ${next.materialLimits.maxTotal} 项）；当前素材全部保留，请调整素材`);
  }
  const fits = (mode: ProjectMode) => {
    if (!next.modes.includes(mode)) return false;
    if (!kinds) return mode !== "text-to-video" || context.hasFirstFrame !== true;
    if (mode === "image-generation") return kinds.every(kind => kind === "image");
    if (mode === "text-to-video") return !kinds.length;
    if (mode === "image-to-video") return kinds.length === 1 && count("image") === 1;
    if (mode === "first-last-frame") return kinds.length === 2 && count("image") === 2;
    return kinds.length > 0 && !kinds.includes("unknown");
  };
  const candidates: ProjectMode[] = image ? ["image-generation"]
    : kinds ? kinds.length ? ["image-to-video", "first-last-frame", "reference-to-video"] : ["text-to-video"]
      : context.hasFirstFrame ? ["image-to-video", "reference-to-video", "first-last-frame"] : next.modes;
  const mode = current.mode && fits(current.mode) ? current.mode : candidates.find(fits);
  if (!mode) blockers.push("所选模型不支持当前参考素材组合；素材与顺序已保留，不会自动移除或改用其他模型");
  // A read-side material recheck may call us for the current model. Report
  // real blockers, but never normalize a same-model edit or historical value.
  if (current.modelName === modelName) return result();
  settings.mode = mode ?? next.modes[0];
  const hasFrame = (settings.mode === "image-to-video" || settings.mode === "first-last-frame")
    && (kinds ? count("image") > 0 : context.hasFirstFrame);
  const ratios = modelAspectRatios(next, settings.mode, hasFrame) ?? [];
  const defaults = next.generationDefaults;
  const enumValue = (value: string | undefined, options: readonly string[], declared?: string, preferred?: string) =>
    options.find(item => item === value || item.toLowerCase() === value?.toLowerCase()
      || (item === "自适应" && value === "adaptive") || (item === "adaptive" && value === "自适应"))
      ?? (declared && options.includes(declared) ? declared : preferred && options.includes(preferred) ? preferred : options[0]);
  if (next.parameterSupport?.aspect !== false) settings.aspectRatio = enumValue(current.aspectRatio, ratios,
    hasFrame ? defaults?.imageAspectRatio : defaults?.aspectRatio, image ? "1:1" : "16:9");
  if (next.parameterSupport?.resolution !== false) settings.resolution = enumValue(current.resolution, next.resolutions, defaults?.resolution, image ? "2K" : "1080p");
  if (!image && next.parameterSupport?.duration !== false) {
    const choices = modelDurationValues(next);
    const fixed = choices.filter(value => value > 0);
    settings.duration = typeof current.duration === "number" && modelDurationSupported(next, current.duration) ? current.duration
      : defaults?.duration !== undefined && modelDurationSupported(next, defaults.duration) ? defaults.duration
        : typeof current.duration === "number" && current.duration > 0 && fixed.length
          ? fixed.reduce((best, value) => Math.abs(value - current.duration!) < Math.abs(best - current.duration!) ? value : best, fixed[0])
          : choices[0];
  }
  settings.videoFormat = enumValue(current.videoFormat, next.videoFormats, defaults?.videoFormat, "mp4") as ProjectInput["videoFormat"];
  const controls = modelGenerationControlDefaults(modelName);
  settings.autoPortraitAudit = controls.autoPortraitAudit;
  settings.audioEnabled = !image && next.audioSupported
    ? next.controlSupport?.audioEnabled === false ? controls.audioEnabled : current.audioEnabled ?? controls.audioEnabled : false;
  settings.promptOptimizer = next.controlSupport?.promptOptimizer === true ? current.promptOptimizer ?? controls.promptOptimizer : controls.promptOptimizer;
  settings.smartBalance = image ? false : next.controlSupport?.smartBalance === true ? current.smartBalance ?? controls.smartBalance : controls.smartBalance;
  // Bundled image menus may describe provider search, but do not prove that
  // this MCP request route can encode it. Do not carry a video's search flag.
  settings.networkEnabled = Boolean(!image && next.networkSearchSupported && current.networkEnabled);
  // Keep a sample request a sample when the destination explicitly supports
  // it. A missing declaration is not evidence of cross-provider support.
  settings.draftMode = Boolean(!image && current.draftMode && next.draftModeSupported === true);
  if (settings.draftMode) { settings.resolution = "480p"; settings.videoFormat = "mp4"; settings.smartBalance = false; }
  settings.inspiration = {};
  settings.imageBackground = image && current.imageBackground && current.imageBackground !== "default"
    && next.imageBackgrounds?.includes(current.imageBackground) ? current.imageBackground : "default";
  settings.imageOutputFormat = image && current.imageOutputFormat && next.imageOutputFormats?.includes(current.imageOutputFormat)
    ? current.imageOutputFormat : "default";
  const effectiveImageFormat = settings.imageOutputFormat === "default" ? next.defaultImageOutputFormat : settings.imageOutputFormat;
  if (settings.imageBackground === "transparent" && effectiveImageFormat === "gif") {
    if (next.imageOutputFormats?.includes("png")) settings.imageOutputFormat = "png";
    else settings.imageBackground = next.imageBackgrounds?.includes("opaque") ? "opaque" : "default";
  }
  return result();
}

/** A frame mode deterministically uses the retained image order. This is a
 * creative slot assignment only: never changes identity or audit evidence. */
export function adaptGenerationModelMaterialRoles<T extends DirectorMaterialInput>(materials: readonly T[], mode: ProjectMode | undefined,
  kinds: readonly (ReferenceMediaKind | "unknown")[]): T[] {
  const frames = mode === "first-last-frame" ? 2 : mode === "image-to-video" ? 1 : 0;
  if (!frames || materials.length !== frames || kinds.length !== frames || kinds.some(kind => kind !== "image")) return [...materials];
  return materials.map((material, index) => material.kind === "file" ? { ...material, role: index === 0 ? "first-frame" : "last-frame" } : material);
}
