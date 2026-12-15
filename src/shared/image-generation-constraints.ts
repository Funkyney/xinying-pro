import type { GenerationCapabilities, ImageGenerationConstraints, ImageBackground, ImageOutputFormat } from "./contracts";
import { modelProfile, XINYING_IMAGE_PROFILES } from "./model-profiles";

/** Offline hints only. The live catalog and submission preflight take precedence. */
export function imageConstraints(modelName: string, capabilities?: GenerationCapabilities | null): ImageGenerationConstraints | undefined {
  const live = capabilities?.models.find(item => item.name === modelName);
  if (live?.imageConstraints) return live.imageConstraints;
  const profile = modelProfile(modelName);
  if (profile?.outputKind !== "image") return;
  if (profile.imageConstraints) return profile.imageConstraints;
  if (!XINYING_IMAGE_PROFILES.some(item => item.name === modelName)) return {
    maxReferences: profile.materialLimits.image, maxFileSizeMB: null, formats: [],
    aspectRatios: profile.aspectRatios, resolutions: profile.resolutions, backgrounds: profile.imageBackgrounds ?? [],
  };
  const seedream = modelName.startsWith("Seedream"), gpt = modelName.startsWith("GPT Image"), mini = modelName.startsWith("MiniMax");
  return {
    maxReferences: profile.materialLimits.image,
    // The verified MidJourney presets explicitly declare maxSize:null. Their
    // upload ceiling is the official material_upload_proxy 500 MB contract
    // (official-generation-upload-20261214.json), not an inferred 25 MB cap.
    maxFileSizeMB: modelName.startsWith("MidJourney") ? 500 : seedream ? 30 : gpt ? 15 : mini ? 64 : 25,
    formats: seedream || modelName === "MidJourney V8.1" ? ["jpeg", "jpg", "png"] : ["jpeg", "jpg", "png", "webp"],
    ...(seedream ? { shortSide: [14, 6000], longSide: [14, 6000], minAspectRatio: 1 / 16, maxAspectRatio: 16 } satisfies Partial<ImageGenerationConstraints>
      : gpt ? { shortSide: [null, 3840], longSide: [null, 3840] } satisfies Partial<ImageGenerationConstraints>
      : mini ? { shortSide: [128, 8192], longSide: [128, 8192], minAspectRatio: 1 / 4, maxAspectRatio: 4 } satisfies Partial<ImageGenerationConstraints> : {}),
    aspectRatios: profile.aspectRatios, resolutions: profile.resolutions, backgrounds: profile.imageBackgrounds ?? [],
  };
}

export function imageNetworkAvailable(modelName: string, capabilities?: GenerationCapabilities | null): boolean {
  const live = capabilities?.models.find(item => item.name === modelName);
  const method = live?.optionTransmission?.networkEnabled.on;
  // Directory support alone is not a usable CREATE parameter. Do not copy a
  // video model's verified transport mapping onto an image model.
  return !!method && method !== "unconfirmed" && method !== "fixed-off" && live?.optionTransmission?.networkEnabled.off !== "unconfirmed";
}

export function imageGenerationIssues(value: {
  modelName: string; aspectRatio: string; resolution: string; imageBackground?: ImageBackground; imageOutputFormat?: ImageOutputFormat;
  networkEnabled?: boolean; promptOptimizer?: boolean; draftMode?: boolean; smartBalance?: boolean;
}, referenceCount?: number, capabilities?: GenerationCapabilities | null, localReferenceCount = referenceCount): string[] {
  const limits = imageConstraints(value.modelName, capabilities), issues: string[] = [];
  const profile = modelProfile(value.modelName);
  const live = capabilities?.models.find(item => item.name === value.modelName);
  if (!limits) return ["请选择已适配的图片模型"];
  if (capabilities && !live) issues.push("当前官方目录未提供此模型");
  if (live?.unavailableReason) issues.push(live.unavailableReason);
  if (profile?.parameterSupport?.aspect !== false && !limits.aspectRatios.includes(value.aspectRatio)) issues.push(`当前模型不支持 ${value.aspectRatio} 比例，请重新选择`);
  if (profile?.parameterSupport?.resolution !== false && !limits.resolutions.includes(value.resolution)) issues.push(`当前模型不支持 ${value.resolution} 分辨率，请重新选择`);
  if (value.imageBackground && value.imageBackground !== "default" && !limits.backgrounds.includes(value.imageBackground)) issues.push("当前模型不支持所选背景模式，请重新选择");
  if (value.imageOutputFormat && value.imageOutputFormat !== "default" && !profile?.imageOutputFormats?.includes(value.imageOutputFormat)) issues.push("当前模型不支持所选图片格式，请重新选择；原格式保留");
  if (value.imageBackground === "transparent" && value.imageOutputFormat === "gif") issues.push("透明背景仅支持 PNG，不能使用 GIF；请修改背景或图片格式");
  if (referenceCount !== undefined) {
    if (referenceCount > limits.maxReferences) issues.push(`最多 ${limits.maxReferences} 张参考图，已选 ${referenceCount} 张；请移除超出部分`);
    const localIssue = live?.localReferenceIssue ?? modelProfile(value.modelName)?.localReferenceIssue;
    if ((localReferenceCount ?? 0) > 0 && (localIssue || limits.maxFileSizeMB === null)) issues.push(localIssue ?? "官方未声明本地参考图上传大小限制；暂不能上传本地图，可使用文生图");
  }
  if (value.networkEnabled && !imageNetworkAvailable(value.modelName, capabilities)) issues.push(modelProfile(value.modelName)?.networkSearchSupported
    ? "官方目录声明支持联网，但当前 MCP 生图请求映射尚未核实；请关闭联网后提交，不会自动改值"
    : "当前图片模型不支持联网搜索，请关闭后提交");
  if (!value.networkEnabled && live?.optionTransmission?.networkEnabled.off === "unconfirmed") issues.push("当前 MCP 生图接口尚不能确认联网关闭设置；未忽略设置或提交");
  if (value.promptOptimizer && live?.promptOptimizer !== true && !(profile?.controlSupport?.promptOptimizer === false && profile.controlDefaults?.promptOptimizer === true)) issues.push("当前图片模型未确认支持提示词优化，请关闭后提交");
  if (value.draftMode || value.smartBalance) issues.push("样片与智能均衡仅用于视频，请关闭后生成图片");
  return [...new Set(issues)];
}

export function imageFileIssue(file: { name: string; fileSize: number }, limits: ImageGenerationConstraints): string | undefined {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (!extension || !limits.formats.includes(extension)) return `${file.name}：仅支持 ${limits.formats.join(" / ").toUpperCase()}`;
  if (limits.maxFileSizeMB !== null && file.fileSize > limits.maxFileSizeMB * 1024 * 1024) return `${file.name}：单张不能超过 ${limits.maxFileSizeMB} MB`;
}
