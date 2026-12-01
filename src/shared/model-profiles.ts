import type { ImageBackground, ProjectMode, VideoFormat } from "./contracts";

export const DEFAULT_XINYING_MODEL = "Seedance 2.5 全能参考";
export const SEEDANCE_25_EDITIONS = [
  { label: "国内版", modelName: DEFAULT_XINYING_MODEL },
  { label: "海外版", modelName: "Seedance 2.5 全能参考(海外版)" },
] as const;

export interface XinyingModelProfile {
  name: string;
  outputKind?: "video" | "image";
  imageBackgrounds?: Exclude<ImageBackground, "default">[];
  shortName: string;
  description: string;
  modes: ProjectMode[];
  aspectRatios: string[];
  resolutions: string[];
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
  minDuration: 4,
  maxDuration: 30,
  audioSupported: true,
  networkSearchSupported: true,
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
    minDuration: 4,
    maxDuration: 15,
    audioSupported: true,
    networkSearchSupported: true,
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
  return XINYING_MODEL_PROFILES.find((profile) => profile.name === modelName);
}

export function resolutionLabel(value: string): string {
  return value.toLowerCase() === "4k" ? "4K" : value;
}
