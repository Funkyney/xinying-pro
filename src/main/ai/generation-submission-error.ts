import { AppError } from "../../core/errors";
import { redactAiError } from "./security";

const MAX_WARNINGS = 5;
const MAX_WARNING_CHARACTERS = 240;
const MAX_ERROR_CHARACTERS = 1800;

/** Preview warnings are app-owned reasons, not permission to expose arbitrary
 * AppError metadata, source filenames, local paths or remote media addresses. */
function safePreviewWarning(value: string, secrets: string[]): string {
  return redactAiError(value, secrets)
    .replace(/素材文件已丢失：[^\r\n]*/g, "素材文件已丢失，请重新添加该素材")
    .replace(/人物图片\/视频必须先通过虚拟人像授权并替换原素材：[^\r\n]*/g,
      "人物图片/视频必须先通过虚拟人像授权并替换原素材")
    .replace(/^[^\r\n]*\.(?:mp4|mov|webm|mkv|avi|png|jpe?g|webp|gif|wav|mp3|m4a|flac)\s*[:：]/i, "参考素材：")
    .replace(/(?:https?|file):\/\/[^\s<>"'，；、。)）]+/gi, "[地址已隐藏]")
    .replace(/(?:\\\\\?\\)?[a-z]:[\\/][^\r\n]*|\\\\[^\\\s]+\\[^\r\n]*/gi, "[本机路径已隐藏]")
    .replace(/(^|[\s"'（(：:，,;；])(?:\/(?!\/)|\.\.?[\\/]|~[\\/])[^\r\n]*/g, "$1[本机路径已隐藏]")
    .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|authorization)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s，；、]+)/gi,
      "$1=[已隐藏]")
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, MAX_WARNING_CHARACTERS);
}

/** Only the known preview-not-ready contract has displayable details. Keep
 * the original error/state unchanged and retain the normal formatter otherwise. */
export function formatAiGenerationSubmissionError(error: unknown, secrets: string[] = []): string {
  if (!(error instanceof AppError) || error.code !== "DIRECTOR_NOT_READY") return redactAiError(error, secrets);
  const details = error.details;
  const warnings = details && typeof details === "object" && !Array.isArray(details)
    ? Object.getOwnPropertyDescriptor(details, "warnings")?.value : undefined;
  const reasons: string[] = [];
  if (Array.isArray(warnings)) {
    for (let index = 0; index < Math.min(warnings.length, MAX_WARNINGS); index += 1) {
      const value = Object.getOwnPropertyDescriptor(warnings, String(index))?.value;
      if (typeof value !== "string") continue;
      const reason = safePreviewWarning(value, secrets);
      if (reason && !reasons.includes(reason)) reasons.push(reason);
    }
  }
  const message = safePreviewWarning(error.message, secrets);
  return `${error.code} · ${message}${reasons.length ? `\n提交前检查：\n${reasons.map(reason => `• ${reason}`).join("\n")}` : ""}`
    .slice(0, MAX_ERROR_CHARACTERS);
}
