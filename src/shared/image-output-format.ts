import type { ImageOutputFormat } from "./contracts";

export const IMAGE_OUTPUT_FORMATS: readonly ImageOutputFormat[] = ["default", "png", "gif"];
export function validImageOutputFormat(value: unknown): value is ImageOutputFormat {
  return typeof value === "string" && IMAGE_OUTPUT_FORMATS.includes(value as ImageOutputFormat);
}
export function imageOutputFormatLabel(value: unknown): string {
  return value === undefined || value === "default" ? "模型默认" : value === "png" ? "PNG" : value === "gif" ? "GIF" : "未知格式，请重新选择";
}
