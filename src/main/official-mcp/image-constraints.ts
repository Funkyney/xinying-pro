import crypto from "node:crypto";
import fs from "node:fs";
import sharp from "sharp";
import type { ImageGenerationConstraints, ReferenceAsset } from "../../shared/contracts";
import { AppError } from "../../core/errors";
import { assertUploadSnapshot } from "./upload-snapshot";
import type { JsonObject } from "./transport";
import { officialImageFunction, officialMaterialUploadFailure, OFFICIAL_UPLOAD_MAX_SIZE_MB } from "./material-contract";
import { imageUpscaleDimensionFailure, isOfficialImageUpscale } from "./image-upscale";

export function officialImageBackgrounds(model: JsonObject | undefined): string[] {
  const spec = model?.agent_schema?.params?.background_color, output = officialImageFunction(model)?.outputConfig?.background_color;
  return spec?.supported !== false && (spec?.supported === true || output?.supported === true) && Array.isArray(spec?.options)
    && spec.options.every((value: unknown) => typeof value === "string")
    ? [...spec.options] : [];
}

export function officialImageConstraints(model: JsonObject | undefined): ImageGenerationConstraints | undefined {
  const fn = officialImageFunction(model);
  if (!fn) return;
  const input = fn.inputConfig?.imageValidation, params = model?.agent_schema?.params;
  const slots = model?.agent_schema?.input_slots?.filter((slot: JsonObject) => slot?.slot === "image");
  if (slots?.length !== 1 || !Number.isSafeInteger(slots[0].max_count) || slots[0].max_count < 0 || !input || !params) return;
  const strings = (value: unknown): string[] => Array.isArray(value) && value.every(item => typeof item === "string") ? [...value] : [];
  const range = (value: unknown): [number | null, number | null] | undefined => {
    if (value == null) return;
    if (!Array.isArray(value) || value.length !== 2 || value.some(n => !Number.isFinite(n) || !Number.isInteger(n) || n < -1)
      || value[0] > 0 && value[1] > 0 && value[0] > value[1]) throw new AppError("OFFICIAL_IMAGE_CONTRACT_INVALID", "官方图片尺寸限制无法安全解析；未上传");
    return [value[0] <= 0 ? null : value[0], value[1] <= 0 ? null : value[1]];
  };
  for (const key of ["minAspectRatio", "maxAspectRatio"]) if (input[key] != null && (!Number.isFinite(input[key]) || input[key] < 0)) throw new AppError("OFFICIAL_IMAGE_CONTRACT_INVALID", "官方图片比例限制无效；未上传");
  if (input.minAspectRatio > 0 && input.maxAspectRatio > 0 && input.minAspectRatio > input.maxAspectRatio) throw new AppError("OFFICIAL_IMAGE_CONTRACT_INVALID", "官方图片比例限制冲突；未上传");
  const maximum = Object.hasOwn(input, "maxSize") && input.maxSize === null ? OFFICIAL_UPLOAD_MAX_SIZE_MB
    : Number.isFinite(input.maxSize) && input.maxSize > 0 ? Math.min(input.maxSize, OFFICIAL_UPLOAD_MAX_SIZE_MB) : null;
  return { maxReferences: slots[0].max_count, maxFileSizeMB: maximum,
    formats: strings(input.formats), shortSide: range(input.ShortSiderange), longSide: range(input.LongSiderange),
    ...(input.minAspectRatio > 0 ? { minAspectRatio: input.minAspectRatio } : {}), ...(input.maxAspectRatio > 0 ? { maxAspectRatio: input.maxAspectRatio } : {}),
    aspectRatios: strings(params.aspect?.options), resolutions: strings(params.resolution?.options),
    backgrounds: officialImageBackgrounds(model) };
}

export function imageDimensionFailure(width: number, height: number, limits: ImageGenerationConstraints): string | undefined {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) return "图片宽高无法确认";
  for (const [side, range, label] of [[Math.min(width, height), limits.shortSide, "短边"], [Math.max(width, height), limits.longSide, "长边"]] as const) {
    if (range && (range[0] !== null && side < range[0] || range[1] !== null && side > range[1])) return `图片为 ${width} × ${height}；${label}需在 ${range[0] ?? "不限"}–${range[1] ?? "不限"} 像素`;
  }
  const ratio = width / height;
  if (limits.minAspectRatio !== undefined && ratio < limits.minAspectRatio || limits.maxAspectRatio !== undefined && ratio > limits.maxAspectRatio) return `图片为 ${width} × ${height}；宽高比需在 ${limits.minAspectRatio ?? "不限"}–${limits.maxAspectRatio ?? "不限"} 之间`;
}

/** Validate ALL native image originals before the first lease/upload. Never resize,
 * recode or apply video portrait rules. Verify bytes against the approved snapshot. */
export async function assertNativeImageConstraints(references: ReferenceAsset[], model: JsonObject | undefined, guard: () => void, resolution?: unknown): Promise<void> {
  if (!references.length) return;
  const limits = officialImageConstraints(model), fn = officialImageFunction(model);
  if (!limits) throw new AppError("OFFICIAL_IMAGE_CONTRACT_INVALID", "官方图片素材契约不完整；未上传");
  for (const reference of references) {
    const uploadFailure = officialMaterialUploadFailure(reference, fn?.inputConfig?.imageValidation);
    if (uploadFailure) throw new AppError("OFFICIAL_IMAGE_CONTRACT_INVALID", `${reference.name}：${uploadFailure}；未上传`);
  }
  // Without declared geometry there is no invented universal pixel policy.
  // Upload byte/format checks above use the official upload interface's total
  // cap when a model explicitly declares null, not a guessed per-model limit.
  if (!limits.shortSide && !limits.longSide && limits.minAspectRatio === undefined && limits.maxAspectRatio === undefined && !isOfficialImageUpscale(model)) return;
  for (const reference of references) {
    guard(); await assertUploadSnapshot(reference); guard();
    if (reference.fileSize > 128 * 1024 * 1024) throw new AppError("OFFICIAL_IMAGE_REFERENCE_INVALID", "参考图超过本地安全检查上限；原图保留，未上传");
    try {
      const bytes = await fs.promises.readFile(reference.filePath);
      if (crypto.createHash("sha256").update(bytes).digest("hex") !== reference.sha256) throw new AppError("REFERENCE_CHANGED", "参考图在预检时变化；未上传");
      const metadata = await sharp(bytes, { limitInputPixels: 100_000_000, failOn: "warning", pages: 1 }).metadata();
      const rotated = [5, 6, 7, 8].includes(metadata.orientation ?? 1);
      const width = rotated ? metadata.height : metadata.width, height = rotated ? metadata.width : metadata.height;
      const format = metadata.format === "jpeg" ? "jpg" : metadata.format;
      if (!format || !limits.formats.some(item => (item === "jpeg" ? "jpg" : item) === format) || (metadata.pages ?? 1) !== 1) throw new AppError("OFFICIAL_IMAGE_REFERENCE_INVALID", `${reference.name}：实际图片格式不受模型支持或包含多帧；原图保留，未转换或上传`);
      const failure = imageDimensionFailure(width ?? 0, height ?? 0, limits);
      if (failure) throw new AppError("OFFICIAL_IMAGE_REFERENCE_INVALID", `${reference.name}：${failure}；请更换参考图，未缩放、裁剪或上传`);
      const upscaleFailure = imageUpscaleDimensionFailure(model, resolution, width, height);
      if (upscaleFailure) throw new AppError("OFFICIAL_IMAGE_REFERENCE_INVALID", `${reference.name}：${upscaleFailure}`);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError("OFFICIAL_IMAGE_REFERENCE_INVALID", `${reference.name}：图片损坏、无法解码或超过一亿像素检查上限；原图保留，未上传`);
    }
    await assertUploadSnapshot(reference); guard();
  }
}
