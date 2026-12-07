import type { PlatformResult } from "../../shared/contracts";
import { imageDimensions, resultImageDimensions, resultVideoQuality, videoResolutionLabel, type ImageDimensions } from "../../shared/result-quality";

export function ResultQualityBadges({ result, originalImageSize }: { result: PlatformResult; originalImageSize?: ImageDimensions }) {
  if (result.mediaKind === "image") {
    const dimensions = imageDimensions(originalImageSize) ?? resultImageDimensions(result);
    if (!dimensions) return null;
    const label = `${dimensions.width} × ${dimensions.height}`;
    return <span className="result-quality-badge is-image-size" title={`原图像素尺寸（宽 × 高）：${label} 像素，不是缩略图尺寸`} aria-label={`图片尺寸：${label} 像素`}>{label}</span>;
  }
  const quality = resultVideoQuality(result);
  if (!quality) return null;
  const label = quality.draft ? "样片" : quality.resolution ? videoResolutionLabel(quality.resolution) : "未标注";
  const title = quality.draft ? "样片模式生成；升级后的成片另列，不以目标分辨率标记样片"
    : quality.resolution ? "原生成记录的分辨率，不是播放预览的清晰度" : "官方记录未明确提供原片画质；不根据预览或文件名猜测";
  return <span className={`result-quality-badge${quality.draft ? " is-draft" : ""}${label === "未标注" ? " is-unknown" : ""}`} title={title} aria-label={`视频画质：${label}`}>{label}</span>;
}
