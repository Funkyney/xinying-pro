import { normalizeVideoResolution, type VideoResolution } from "../../shared/result-quality";

const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const dimension = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= 65_536;

/** material_list.source_info is the ORIGINAL cloud source, not post_cdn_url
 * or a playback rendition. These exact SourceInfo/VideoStreamMeta paths were
 * verified against the official read response. Never recursively hunt for
 * widths, infer sample status from size, or classify an arbitrary larger frame
 * as 4K. Unknown/nonstandard sizes stay unclassified. */
export function officialSourceVideoResolution(value: unknown): VideoResolution | null {
  if (!object(value) || !object(value.SourceInfo)) return null;
  const source = value.SourceInfo;
  if (source.FileType !== "video" && source.NormalizedFileType !== "video") return null;
  if (source.FileType != null && source.FileType !== "video"
    || source.NormalizedFileType != null && source.NormalizedFileType !== "video"
    || !dimension(source.Width) || !dimension(source.Height)) return null;
  const stream = source.VideoStreamMeta;
  if (stream != null && (!object(stream)
    || stream.Width != null && stream.Width !== source.Width
    || stream.Height != null && stream.Height !== source.Height)) return null;
  return normalizeVideoResolution(`${Math.min(source.Width, source.Height)}p`);
}
