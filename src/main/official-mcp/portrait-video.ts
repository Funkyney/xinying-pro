import path from "node:path";
import { AppError } from "../../core/errors";
import type { ReferenceAsset } from "../../shared/contracts";
import { AiMediaProcessor, type AiMediaReader } from "../ai/media";
import { assertUploadSnapshot } from "./upload-snapshot";
import { officialRequestProperties } from "./request-contract";
import type { JsonObject } from "./transport";

// Witnessed in the official virtual-portrait upload UI, 2026-12-11:
// MP4/MOV, <=50 MiB, 2-30 seconds, 24-60 fps. Not generation-model limits.
// Never silently shorten, speed up, transcode or substitute the user's video.
export const PORTRAIT_VIDEO_LIMITS = { maxBytes: 50 * 1024 * 1024, minSeconds: 2, maxSeconds: 30, minFps: 24, maxFps: 60 } as const;
export interface PortraitVideoPreflight { durationSeconds: number; frameRate: number; width: number; height: number }
const media = new AiMediaProcessor();
const unreadable = () => new AppError("OFFICIAL_PORTRAIT_VIDEO_INVALID", "无法核实视频人像素材的时长、画面或帧率，请检查视频及本地媒体组件；未上传或提交授权");

/** Local, bounded metadata read of the exact immutable job snapshot. It is not
 * a content/person assessment, a liveness check or official approval. */
export async function preparePortraitVideo(reference: ReferenceAsset, guard: () => void,
  probe: AiMediaReader["probe"] = (file, signal) => media.probe(file, signal)): Promise<PortraitVideoPreflight | undefined> {
  if (!reference.mimeType.startsWith("video/")) return undefined;
  guard(); await assertUploadSnapshot(reference); guard();
  if (![[".mp4", "video/mp4"], [".mov", "video/quicktime"]].some(([extension, mime]) => path.extname(reference.filePath).toLowerCase() === extension && reference.mimeType === mime)) {
    throw new AppError("OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT", "视频人像授权支持 MP4/MOV；请更换符合规格的视频，未上传或提交授权");
  }
  if (reference.fileSize > PORTRAIT_VIDEO_LIMITS.maxBytes) throw new AppError("OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT", "视频人像授权文件不能超过 50 MB；原片保留，未上传或提交授权");
  let info: Awaited<ReturnType<AiMediaReader["probe"]>>;
  try { info = await probe(reference.filePath); } catch { guard(); throw unreadable(); }
  guard(); await assertUploadSnapshot(reference); guard();
  if (!info || typeof info !== "object") throw unreadable();
  const { durationSeconds, frameRate, width, height } = info;
  if (info.kind !== "video" || typeof info.format !== "string" || !/(?:^|,)(?:mov|mp4)(?:,|$)/.test(info.format)
    || ![durationSeconds, frameRate, width, height].every(value => typeof value === "number" && Number.isFinite(value) && value > 0)) throw unreadable();
  if (durationSeconds! < PORTRAIT_VIDEO_LIMITS.minSeconds || durationSeconds! > PORTRAIT_VIDEO_LIMITS.maxSeconds) {
    // Preserve enough decimal places to explain 30.05s/30.0001s, never display
    // an out-of-range source as the compliant rounded value "30 seconds".
    throw new AppError("OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT", `视频人像授权要求 2–30 秒，当前原片为 ${durationSeconds} 秒；请先选择或裁剪合规片段后再提交。原片保留，未自动截取、上传或注册`);
  }
  if (frameRate! < PORTRAIT_VIDEO_LIMITS.minFps || frameRate! > PORTRAIT_VIDEO_LIMITS.maxFps) {
    throw new AppError("OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT", `视频人像授权要求 24–60 fps，当前为 ${Number(frameRate!.toFixed(4))} fps；请更换符合规格的视频，未自动变速、上传或注册`);
  }
  return { durationSeconds: durationSeconds!, frameRate: frameRate!, width: width!, height: height! };
}

/** Send only documented paired endpoints, covering the ENTIRE compliant
 * original. No preview, inferred clipping interval or image asset_type alias. */
export function applyPortraitVideoRange(document: JsonObject, body: JsonObject, video: PortraitVideoPreflight | undefined): void {
  if (!video) return;
  const properties = officialRequestProperties(document.request_schema);
  const item = officialRequestProperties(properties?.items?.items);
  if (!item || !Object.hasOwn(item, "second_start") || !Object.hasOwn(item, "second_end")
    || item.second_start === false || item.second_end === false || body.items?.length !== 1
    || !Number.isFinite(video.durationSeconds) || video.durationSeconds < 2 || video.durationSeconds > 30) {
    throw new AppError("OFFICIAL_PORTRAIT_CONTRACT", "官方人像注册契约未明确提供视频起止时间；未猜测参数、上传或注册");
  }
  body.items[0].second_start = 0;
  body.items[0].second_end = video.durationSeconds;
}
