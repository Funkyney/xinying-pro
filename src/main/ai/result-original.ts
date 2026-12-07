import type { FileHandle } from "node:fs/promises";
import { downloadPlatformOriginal, platformOriginalUrl, type OriginalDownloadOptions, type OriginalMediaKind } from "../../core/result-original";
import { AI_IMAGE_MAX_BYTES, AI_MEDIA_MAX_BYTES } from "./media";

export const aiResultOriginalUrl = platformOriginalUrl;

/** Keep AI model-input budgets separate from ordinary result-library exports. */
export function downloadAiResultOriginal(value: string, kind: OriginalMediaKind, file: FileHandle, signal: AbortSignal,
  assertAccess: () => void, options: OriginalDownloadOptions = {}): Promise<{ bytes: number; extension: string }> {
  return downloadPlatformOriginal(value, kind, file, signal, assertAccess, { ...options,
    maxBytes: options.maxBytes ?? (kind === "image" ? AI_IMAGE_MAX_BYTES : AI_MEDIA_MAX_BYTES), timeoutMs: options.timeoutMs ?? 120_000,
    abortMessage: "AI 操作已停止或文件权限已变更", sizeErrorMessage: "原件响应类型或大小不符合要求；图片最多64MB，音视频最多512MB" });
}
