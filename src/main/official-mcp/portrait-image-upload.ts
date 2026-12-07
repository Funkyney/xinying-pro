import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp, { type Metadata, type OutputInfo } from "sharp";
import { AppError } from "../../core/errors";
import type { ReferenceAsset } from "../../shared/contracts";
import { assertUploadSnapshot } from "./upload-snapshot";

// Observed official role-library rejection, 2026-12-07: both axes 300–6000px.
// Applies only to image portrait registration/Seedance automatic image audit,
// never to native image generation or to independently authorized videos.
export const PORTRAIT_IMAGE_MIN = 300, PORTRAIT_IMAGE_MAX = 6000;
const recipe = "portrait-image-v1";
const options = { limitInputPixels: 100_000_000, failOn: "warning" as const, pages: 1 };
const hash = (bytes: Buffer) => crypto.createHash("sha256").update(bytes).digest("hex");

export interface PortraitImageCopy {
  referenceId: string;
  recipe: string;
  sourceSha256: string;
  uploadSha256: string;
  sourceWidth: number;
  sourceHeight: number;
  width: number;
  height: number;
}
export interface PreparedPortraitImage { upload: ReferenceAsset; copy?: PortraitImageCopy }

const invalidCopyDirectory = () => new AppError("OFFICIAL_PORTRAIT_IMAGE_INVALID", "本地上传副本目录发生变化或无法安全确认；原图保留，未上传");
const sameDirectory = (a: fs.BigIntStats, b: fs.BigIntStats) => a.dev === b.dev && a.ino !== 0n && a.ino === b.ino;

/** Windows packaged-app virtualization can return a LocalCache path for an
 * ordinary AppData directory. Compare filesystem identities, not spellings.
 * Still reject actual junctions/symlinks (including parents) and pin the
 * directory identity across the exclusive write before accepting any copy. */
async function plainDirectory(directory: string): Promise<fs.BigIntStats> {
  const absolute = path.resolve(directory), root = path.parse(absolute).root;
  let current = root, stat = await fs.promises.lstat(root, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw invalidCopyDirectory();
  for (const part of absolute.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part); stat = await fs.promises.lstat(current, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw invalidCopyDirectory();
  }
  return stat;
}
async function assertCopyDirectory(directory: string, expected?: fs.BigIntStats): Promise<fs.BigIntStats> {
  try {
    const before = await plainDirectory(directory);
    const resolved = await fs.promises.realpath(directory), actual = await plainDirectory(resolved);
    const after = await fs.promises.lstat(directory, { bigint: true });
    if (!after.isDirectory() || after.isSymbolicLink() || !sameDirectory(before, actual) || !sameDirectory(before, after)
      || expected && !sameDirectory(expected, after)) throw invalidCopyDirectory();
    return after;
  } catch { throw invalidCopyDirectory(); }
}

/** Preserve the approved original. Only an oversized still image gets a
 * proportional, same-format upload copy under this job's managed snapshot.
 * Existing copies must match; corruption is never permission to overwrite. */
export async function preparePortraitImageUpload(reference: ReferenceAsset, directory: string, guard: () => void): Promise<PreparedPortraitImage> {
  if (!/^[a-f0-9]{64}$/.test(reference.sha256)) throw new AppError("REFERENCE_CHANGED", "素材快照摘要无效，未制作上传副本");
  guard(); await assertUploadSnapshot(reference); guard();
  if (!reference.mimeType.startsWith("image/")) return { upload: reference };
  if (reference.fileSize > 128 * 1024 * 1024) throw new AppError("OFFICIAL_PORTRAIT_IMAGE_INVALID", "人像审核图片超过本地安全处理大小；原图保留，未上传");
  let bytes: Buffer, metadata: Metadata;
  try {
    bytes = await fs.promises.readFile(reference.filePath);
    if (hash(bytes) !== reference.sha256) throw new AppError("REFERENCE_CHANGED", "素材快照发生变化，未制作上传副本");
    metadata = await sharp(bytes, options).metadata();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("OFFICIAL_PORTRAIT_IMAGE_INVALID", "无法核验人像图片尺寸：图片损坏、格式不支持或超过一亿像素处理上限；原图保留，未上传");
  }
  guard(); await assertUploadSnapshot(reference); guard();
  const rotated = [5, 6, 7, 8].includes(metadata.orientation ?? 1);
  const width = rotated ? metadata.height : metadata.width, height = rotated ? metadata.width : metadata.height;
  if (!width || !height) throw new AppError("OFFICIAL_PORTRAIT_IMAGE_INVALID", "未能读取人像图片的有效尺寸；原图保留，未上传");
  const scale = Math.min(1, PORTRAIT_IMAGE_MAX / Math.max(width, height));
  if (Math.floor(Math.min(width, height) * scale) < PORTRAIT_IMAGE_MIN) {
    throw new AppError("OFFICIAL_PORTRAIT_IMAGE_DIMENSIONS", `人像图片为 ${width} × ${height}，宽高均需在 300–6000 像素；无法仅靠等比缩小满足要求，请更换参考图。原图保留，未裁剪、拉伸或提交`);
  }
  if (scale === 1) return { upload: reference };
  const formats: Record<string, { mime: string; extension: string }> = {
    png: { mime: "image/png", extension: "png" }, jpeg: { mime: "image/jpeg", extension: "jpg" }, webp: { mime: "image/webp", extension: "webp" },
  };
  const format = formats[metadata.format ?? ""];
  if ((metadata.pages ?? 1) !== 1 || !format || format.mime !== reference.mimeType) {
    throw new AppError("OFFICIAL_PORTRAIT_IMAGE_INVALID", "此超限人像图片无法保持原格式和完整画面安全缩放；原图保留，未截取动画或上传");
  }
  let resized: { data: Buffer; info: OutputInfo };
  try {
    const pipeline = sharp(bytes, options).autoOrient().resize({ width: PORTRAIT_IMAGE_MAX, height: PORTRAIT_IMAGE_MAX, fit: "inside", withoutEnlargement: true });
    if (metadata.format === "png") pipeline.png({ compressionLevel: 6 });
    if (metadata.format === "jpeg") pipeline.jpeg({ quality: 95, chromaSubsampling: "4:4:4" });
    if (metadata.format === "webp") pipeline.webp({ lossless: true });
    resized = await pipeline.toBuffer({ resolveWithObject: true });
  } catch { throw new AppError("OFFICIAL_PORTRAIT_IMAGE_INVALID", "人像图片上传副本缩放失败；原图保留，未上传"); }
  guard(); await assertUploadSnapshot(reference); guard();
  const { data, info } = resized;
  if (Math.min(info.width, info.height) < PORTRAIT_IMAGE_MIN || Math.max(info.width, info.height) > PORTRAIT_IMAGE_MAX) {
    throw new AppError("OFFICIAL_PORTRAIT_IMAGE_DIMENSIONS", "缩放副本未达到人像审核尺寸要求；原图保留，未上传");
  }
  await fs.promises.mkdir(directory, { recursive: true });
  const directoryIdentity = await assertCopyDirectory(directory);
  guard();
  const filePath = path.join(directory, `${recipe}-${reference.sha256}.${format.extension}`), sha256 = hash(data);
  try { await fs.promises.writeFile(filePath, data, { flag: "wx", mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new AppError("OFFICIAL_PORTRAIT_IMAGE_INVALID", "无法保存人像上传副本，请检查磁盘空间；原图保留，未上传"); }
  await assertCopyDirectory(directory, directoryIdentity);
  const upload = { ...reference, filePath, name: `${path.parse(reference.name).name}.${format.extension}`, fileSize: data.length, sha256 };
  await assertUploadSnapshot(upload); await assertUploadSnapshot(reference); guard();
  return { upload, copy: { referenceId: reference.id, recipe, sourceSha256: reference.sha256, uploadSha256: sha256,
    sourceWidth: width, sourceHeight: height, width: info.width, height: info.height } };
}

/** Check both the source intent and the actual Runtime input at every upload
 * boundary. A changed copy must not poison the original-content cache. */
export async function assertPreparedPortraitUpload(original: ReferenceAsset, prepared: PreparedPortraitImage): Promise<void> {
  await assertUploadSnapshot(original);
  if (prepared.upload.filePath !== original.filePath) await assertUploadSnapshot(prepared.upload);
}
