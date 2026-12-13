import type { PlatformResult } from "./contracts";

const WINDOWS_RESERVED_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const HEART_SUFFIX_RE = /_(?:diffusion(?:_\d+)?|seedance[\d.]*(?:_[a-z0-9]+)*|(?:reference|text|image)2(?:video|image)(?:_\d+)?|kling[\w.-]*|vidu[\w.-]*|wan[\w.-]*)$/i;

export function safeDownloadBaseName(value: string, fallback = "心影作品"): string {
  const normalized = value
    .normalize("NFKC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim();
  const candidate = normalized && !WINDOWS_RESERVED_NAMES.test(normalized) ? normalized : fallback;
  return candidate.slice(0, 80).replace(/[. ]+$/g, "") || fallback;
}

export function downloadTimestamp(value?: string | null): string {
  const parsed = value ? new Date(value) : new Date();
  const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const valueOf = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${valueOf("year")}${valueOf("month")}${valueOf("day")}-${valueOf("hour")}${valueOf("minute")}${valueOf("second")}`;
}

export function namingMinute(value?: string | null): string {
  if (!value || Number.isNaN(Date.parse(value))) return "时间未知";
  return downloadTimestamp(value).replace("-", "").slice(0, 12);
}

export function projectDownloadName(
  projectName: string,
  extension: string,
  options: { createdAt?: string | null; index?: number } = {},
): string {
  const normalizedExtension = extension.startsWith(".") ? extension.toLowerCase() : `.${extension.toLowerCase()}`;
  const sequence = options.index === undefined ? "" : `-${String(options.index).padStart(3, "0")}`;
  return `${safeDownloadBaseName(projectName)}-${downloadTimestamp(options.createdAt)}${sequence}${normalizedExtension}`;
}

/**
 * Matches Heart (心影) official generated result prefix rule:
 * - Strips line breaks from prompt (CR/LF) and takes the first 20 Unicode characters,
 *   identical to how Heart produces "<前20字>_Seedance2.5_..." and "<前20字>_diffusion_0.png".
 * - When prompt is empty, extracts the matching prefix from Heart's material_name (stripping
 *   extension and Heart's trailing "_Seedance..." / "_diffusion_0" suffix).
 */
export function promptNamePrefix(prompt?: string | null, originalName?: string | null, fallback = "心影作品"): string {
  const cleanPrompt = (prompt ?? "")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .trim();
  let head = "";
  if (cleanPrompt) {
    // Heart takes the first 20 characters of the prompt and then removes newlines.
    head = [...cleanPrompt].slice(0, 20).join("").replace(/[\r\n]+/g, "");
  } else if (originalName?.trim()) {
    const noExt = originalName.trim().replace(/\.(?:mp4|mov|webm|png|jpe?g|webp)$/i, "");
    const stripped = noExt.replace(HEART_SUFFIX_RE, "").trim();
    head = [...(stripped || noExt)].slice(0, 20).join("");
  }
  // Keep Chinese punctuation (e.g. ：，；) identical to Heart's material_name; only replace Windows-illegal ASCII chars.
  const sanitized = (head || fallback)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[. _-]+$/g, "")
    .trim();
  const candidate = sanitized && !WINDOWS_RESERVED_NAMES.test(sanitized) ? sanitized : fallback;
  return candidate.slice(0, 80) || fallback;
}

export type NamedResultInput = {
  prompt?: string | null;
  name?: string | null;
  createdAt?: string | null;
  mediaKind?: string | null;
  outputPath?: string | null;
  outputUrl?: string | null;
  parameters?: Record<string, unknown> | null;
};

/**
 * Result library display name: 提示词开头_生成时间 (YYYYMMDDHHmm, Asia/Shanghai).
 * When downloadedAt is supplied, produces 提示词开头_生成时间_下载时间.
 */
export function resultDisplayName(result: NamedResultInput, downloadedAt?: string | null): string {
  const prefix = promptNamePrefix(result.prompt, result.name);
  const generated = namingMinute(result.createdAt);
  if (downloadedAt) {
    return `${prefix}_${generated}_${namingMinute(downloadedAt)}`;
  }
  return `${prefix}_${generated}`;
}

/**
 * Download filename: 提示词开头_生成时间_下载时间.<ext> (Asia/Shanghai YYYYMMDDHHmm).
 */
export function resultDownloadName(
  result: NamedResultInput,
  extension: string,
  downloadedAt = new Date().toISOString(),
): string {
  const normalizedExtension = extension.startsWith(".") ? extension.toLowerCase() : `.${extension.toLowerCase()}`;
  return `${promptNamePrefix(result.prompt, result.name)}_${namingMinute(result.createdAt)}_${namingMinute(downloadedAt)}${normalizedExtension}`;
}

export function resultMediaExtension(
  result: Pick<PlatformResult, "name" | "mediaKind" | "outputPath" | "outputUrl"> & { parameters?: Record<string, unknown> | null },
): string {
  for (const candidate of [result.outputPath, result.outputUrl, result.name]) {
    if (!candidate) continue;
    try {
      const name = /^https?:\/\//i.test(candidate) ? new URL(candidate).pathname : candidate;
      const extension = name.match(/\.(mp4|mov|webm|png|jpe?g|webp)$/i)?.[0];
      if (extension) return extension.toLowerCase();
    } catch {
      // Try remaining metadata.
    }
  }
  return result.mediaKind === "image" ? ".jpg" : result.parameters?.videoFormat === "mov" ? ".mov" : ".mp4";
}
