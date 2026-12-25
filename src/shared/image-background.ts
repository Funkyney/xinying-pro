import type { ImageBackground } from "./contracts";

export const IMAGE_BACKGROUNDS: readonly ImageBackground[] = ["default", "auto", "opaque", "transparent"];
export function validImageBackground(value: unknown): value is ImageBackground {
  return typeof value === "string" && IMAGE_BACKGROUNDS.includes(value as ImageBackground);
}
export function imageBackgroundLabel(value: unknown): string {
  return value === undefined || value === "default" ? "模型默认" : value === "auto" ? "自动背景" : value === "opaque" ? "不透明" : value === "transparent" ? "透明背景（含透明通道）" : "未知设置，请重新选择";
}
