/** Local import formats, shared by native pickers and the task validator.
 * Importing a format does not promise that every remote model accepts it:
 * the live model/material contract is still checked before submission.
 * Keep this narrower than the AI analysis/preview format list.
 */
export const REFERENCE_IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp"] as const;
export const REFERENCE_VIDEO_EXTENSIONS = ["mp4", "mov"] as const;
export const REFERENCE_AUDIO_EXTENSIONS = ["wav", "mp3"] as const;
export const REFERENCE_FILE_EXTENSIONS = [
  ...REFERENCE_IMAGE_EXTENSIONS, ...REFERENCE_VIDEO_EXTENSIONS, ...REFERENCE_AUDIO_EXTENSIONS,
] as const;
export const PORTRAIT_FILE_EXTENSIONS = [...REFERENCE_IMAGE_EXTENSIONS, ...REFERENCE_VIDEO_EXTENSIONS] as const;

export function referenceMediaKindForPath(filePath: string): "image" | "video" | "audio" | null {
  const extension = /\.([^./\\]+)$/.exec(filePath)?.[1].toLowerCase();
  if (!extension) return null;
  if ((REFERENCE_IMAGE_EXTENSIONS as readonly string[]).includes(extension)) return "image";
  if ((REFERENCE_VIDEO_EXTENSIONS as readonly string[]).includes(extension)) return "video";
  if ((REFERENCE_AUDIO_EXTENSIONS as readonly string[]).includes(extension)) return "audio";
  return null;
}
