import type { PlatformResult } from "./contracts";

/** A proven generation date, never sync/access/download time. */
export function resultTimestamp(result: Pick<PlatformResult, "createdAt" | "officialMaterial">): number | null {
  if (result.officialMaterial?.timestampSource === "first-seen") return null;
  const time = Date.parse(result.createdAt);
  return Number.isFinite(time) ? time : null;
}

export function compareResultsNewestFirst(left: PlatformResult, right: PlatformResult): number {
  const a = resultTimestamp(left), b = resultTimestamp(right);
  if (a !== b) return a === null ? 1 : b === null ? -1 : b - a;
  const lm = left.officialMaterial, rm = right.officialMaterial;
  const lv = isOfficialMaterialIdentity(lm), rv = isOfficialMaterialIdentity(rm);
  if (lv !== rv) return lv ? -1 : 1;
  if (lv && rv) {
    if (lm.remoteProjectId !== rm.remoteProjectId) return lm.remoteProjectId < rm.remoteProjectId ? 1 : -1;
    if (lm.materialId !== rm.materialId) return rm.materialId - lm.materialId;
  }
  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0;
}

/** Use generation dates when available. A partially undated official library
 * must use its documented material sequence for the WHOLE scope, otherwise
 * new undated outputs sink below dated old assets. Do not mix pairwise date/ID
 * comparisons: that creates comparator cycles. Reorder each affected scope's
 * slots instead, retaining chronological ordering outside that scope. This
 * fallback is ordering evidence, not an invented/displayable generation date.
 * Sort before media/quality filtering and pagination. Never mutate the input. */
export function sortResultsNewestFirst(results: readonly PlatformResult[]): PlatformResult[] {
  const sorted = [...results].sort(compareResultsNewestFirst);
  const scopes = new Map<string, { indices: number[]; results: PlatformResult[]; missingDate: boolean }>();
  sorted.forEach((result, index) => {
    const material = result.officialMaterial;
    if (!isOfficialMaterialIdentity(material)) return;
    const key = JSON.stringify([result.source, material.remoteProjectId]);
    const scope = scopes.get(key) ?? { indices: [], results: [], missingDate: false };
    scope.indices.push(index); scope.results.push(result);
    scope.missingDate ||= resultTimestamp(result) === null;
    scopes.set(key, scope);
  });
  for (const scope of scopes.values()) {
    if (!scope.missingDate) continue;
    scope.results.sort((left, right) => right.officialMaterial!.materialId - left.officialMaterial!.materialId
      || compareResultsNewestFirst(left, right));
    scope.indices.forEach((index, offset) => { sorted[index] = scope.results[offset]; });
  }
  return sorted;
}

/** Persisted metadata may come from an older or damaged database. A truthy
 * JSON value is not evidence that the server supplied an original URL. */
export function isOfficialMaterialIdentity(value: unknown): value is NonNullable<PlatformResult["officialMaterial"]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  const identifier = (id: unknown) => typeof id === "string" && id.length > 0 && id.length <= 256 && id.trim() === id && !/\s/.test(id);
  return Number.isSafeInteger(item.materialId) && Number(item.materialId) > 0 && identifier(item.remoteProjectId)
    && (item.sessionId === undefined || identifier(item.sessionId));
}

/** Official artifacts/materials provide the original explicitly. Legacy URL
 * heuristics must never rewrite signed URLs, resize parameters or suffixes. */
export function usesOfficialOriginal(result: Pick<PlatformResult, "officialMaterial" | "parameters">): boolean {
  return isOfficialMaterialIdentity(result.officialMaterial) || isOfficialGeneration(result.parameters);
}

export function isOfficialGeneration(parameters: Record<string, unknown> | undefined): boolean {
  return parameters?.executionEngine === "official-mcp" || Boolean(parameters?.officialReceipt || parameters?.officialAttempt);
}

export function resultMediaExtension(result: Pick<PlatformResult, "mediaKind" | "name" | "outputUrl" | "previewUrl"> & Partial<Pick<PlatformResult, "outputPath">>): string {
  for (const candidate of [result.outputPath, result.outputUrl, result.name, result.previewUrl]) {
    if (!candidate) continue;
    try {
      const pathname = /^https?:\/\//i.test(candidate) ? new URL(candidate).pathname : candidate;
      const extension = /\.(mp4|mov|webm|png|jpg|jpeg|webp|gif)$/i.exec(pathname)?.[0].toLowerCase();
      if (extension) return extension;
    } catch { /* Try the next source. */ }
  }
  return result.mediaKind === "image" ? ".jpg" : ".mp4";
}

const HEART_CDN_HOST_SUFFIX = ".bluemediacdn.com";
const GENERATED_VIDEO_PATH = /\/vlc-toc\/task\/img2video\/.*_(?:360|480|540|720|1080)p\.mp4$/i;
const VIDEO_QUALITY_SUFFIX = /_(?:360|480|540|720|1080)p(?=\.mp4$)/i;
const VIDEO_COVER_SUFFIX = /_cover\.(?:jpg|jpeg|png)$/i;
const MOV_SUFFIX = /\.mov$/i;

/** Identity only; never use this key as a playback or download URL. */
export function platformVideoIdentity(value: string | null | undefined): string | null {
  const url = parsedHeartCdnUrl(value);
  if (!url || !url.pathname.includes("/task/img2video/")) return null;
  return `${url.origin}${url.pathname.replace(/_cover\.(?:jpg|jpeg|png)$/i, "").replace(/_(?:360|480|540|720|1080)p\.mp4$/i, "").replace(/\.(?:mp4|mov|webm)$/i, "")}`;
}

function parsedHeartCdnUrl(value: string | null | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname.endsWith(HEART_CDN_HOST_SUFFIX)) return null;
    return url;
  } catch {
    return null;
  }
}

export function canonicalPlatformOutputUrl(value: string | null | undefined): string | null {
  const url = parsedHeartCdnUrl(value);
  if (!url) return value ?? null;
  url.searchParams.delete("x-tos-process");
  if (GENERATED_VIDEO_PATH.test(url.pathname)) {
    url.pathname = url.pathname.replace(VIDEO_QUALITY_SUFFIX, "");
  }
  return url.toString();
}

export function originalPlatformVideoUrlFromPoster(value: string | null | undefined): string | null {
  const url = parsedHeartCdnUrl(value);
  if (!url || !VIDEO_COVER_SUFFIX.test(url.pathname)) return null;
  url.pathname = url.pathname.replace(VIDEO_COVER_SUFFIX, ".mp4");
  url.searchParams.delete("x-tos-process");
  return url.toString();
}

export function platformPlaybackVideoUrl(
  outputUrl: string | null | undefined,
  posterUrl: string | null | undefined,
): string | null {
  const output = parsedHeartCdnUrl(outputUrl);
  if (!output || !MOV_SUFFIX.test(output.pathname)) return outputUrl ?? null;

  // Heart 的 MOV 原片不一定能被 Electron/Chromium 解码；网页本身也使用
  // 同名 _720p.mp4 作播放预览。详情展示用 MP4，下载仍保留 outputUrl 的 MOV 原片。
  const poster = parsedHeartCdnUrl(posterUrl);
  const playback = poster && VIDEO_COVER_SUFFIX.test(poster.pathname) ? poster : output;
  playback.pathname = poster && VIDEO_COVER_SUFFIX.test(playback.pathname)
    ? playback.pathname.replace(VIDEO_COVER_SUFFIX, "_720p.mp4")
    : playback.pathname.replace(MOV_SUFFIX, "_720p.mp4");
  playback.searchParams.delete("x-tos-process");
  return playback.toString();
}

export function isPlatformPreviewOutputUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  const canonical = canonicalPlatformOutputUrl(value);
  try {
    return Boolean(canonical && canonical !== new URL(value).toString());
  } catch {
    return false;
  }
}
