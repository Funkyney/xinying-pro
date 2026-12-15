import type { PlatformResult } from "./contracts";
import { resultMediaExtension } from "./platform-results";

/** Output support does not authorize an input format or flatten animation. */
export function imageResultReferenceIssue(result: Pick<PlatformResult, "mediaKind" | "name" | "outputUrl" | "previewUrl"> & Partial<Pick<PlatformResult, "parameters" | "outputPath">>): string | null {
  if (result.mediaKind !== "image") return null;
  if (result.parameters?.imageOutputFormat === "gif" || resultMediaExtension({ ...result, previewUrl: null }) === ".gif") {
    return "GIF 可查看和下载，暂不能直接作为参考图改图；请用“重新编辑”调整原任务，或选择 PNG 重新生成。不会自动提取首帧或转换原图。";
  }
  return null;
}
