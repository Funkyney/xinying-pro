import type { PlatformResult } from "./contracts";

export const VIDEO_RESOLUTIONS = ["360p", "480p", "540p", "720p", "1080p", "2k", "4k", "8k"] as const;
export type VideoResolution = typeof VIDEO_RESOLUTIONS[number];
export type ResultQualityFilter = "all" | "draft" | VideoResolution | "unknown";
export interface ResultVideoQuality { draft: boolean | null; resolution: VideoResolution | null }
export interface ImageDimensions { width: number; height: number }

export function imageDimensions(value: unknown): ImageDimensions | null {
  if (!value || typeof value !== "object") return null;
  const { width, height } = value as ImageDimensions;
  return Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0 ? { width, height } : null;
}

/** Match the exact original artifact, including multi-image tasks. Never use
 * requested 2K/4K settings, cover sizes or another image in the same batch. */
export function resultImageDimensions(result: Pick<PlatformResult, "mediaKind" | "parameters" | "outputUrl">): ImageDimensions | null {
  if (result.mediaKind !== "image" || !result.outputUrl || !Array.isArray(result.parameters?.officialOutputs)) return null;
  const outputs = result.parameters.officialOutputs.filter(item => item && item.mediaKind === "image" && item.url === result.outputUrl);
  return outputs.length === 1 ? imageDimensions(outputs[0]) : null;
}

/** Only explicit original generation metadata. Playback renditions, cover
 * dimensions, filenames and the current workbench are NOT original quality. */
export function normalizeVideoResolution(value: unknown): VideoResolution | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "1440p") return "2k";
  if (normalized === "2160p") return "4k";
  if (normalized === "4320p") return "8k";
  return VIDEO_RESOLUTIONS.includes(normalized as VideoResolution) ? normalized as VideoResolution : null;
}

export function videoResolutionLabel(value: VideoResolution): string { return value.toUpperCase(); }

export function resultVideoQuality(result: Pick<PlatformResult, "mediaKind" | "officialMaterial" | "parameters">): ResultVideoQuality | null {
  if (result.mediaKind !== "video") return null;
  const official = result.officialMaterial?.videoQuality;
  const flag = official?.draft ?? result.parameters?.draftMode;
  const draft = typeof flag === "boolean" ? flag : null;
  // In draft mode the requested resolution describes the FUTURE final render,
  // not this sample. Never badge a 480p sample as a 4K original.
  return { draft, resolution: draft === true ? null : normalizeVideoResolution(official?.resolution ?? result.parameters?.resolution) };
}

export function matchesResultQuality(result: PlatformResult, filter: ResultQualityFilter): boolean {
  if (filter === "all") return true;
  const quality = resultVideoQuality(result);
  if (!quality) return false;
  if (filter === "draft") return quality.draft === true;
  if (filter === "unknown") return quality.draft !== true && quality.resolution === null;
  return quality.resolution === filter;
}

export function countResultQualities(results: readonly PlatformResult[]): Record<ResultQualityFilter, number> {
  const counts: Record<ResultQualityFilter, number> = { all: results.length, draft: 0, unknown: 0, "360p": 0, "480p": 0, "540p": 0, "720p": 0, "1080p": 0, "2k": 0, "4k": 0, "8k": 0 };
  for (const result of results) {
    const quality = resultVideoQuality(result);
    if (quality) counts[quality.draft === true ? "draft" : quality.resolution ?? "unknown"]++;
  }
  return counts;
}
