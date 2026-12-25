import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { AppError } from "../../core/errors";
import { AiMediaProcessor, type AiMediaReader } from "../ai/media";
import { officialDeclaredFunction } from "./model-declaration";
import { officialMaterialContractFailure, officialMaterialUploadFailure } from "./material-contract";
import { officialMaterialValidationFailure, officialModelAdaptationFailure } from "./model-adaptation-contract";
import { assertUploadSnapshot } from "./upload-snapshot";
import { officialSchemaPropertiesAt } from "./request-contract";
import type { OfficialMaterial } from "./plan";
import type { JsonObject } from "./transport";
import { resolveOfficialMaterialDetail } from "./uploaded-material";
import { officialPortraitAssetProtocol, verifiedOfficialPortraitAssetKind } from "./portrait-generation";
import { officialAudioOnlyReferenceFailure, officialRouteAudioDurationFailure } from "./video-reference-policy";

export interface NativeMaterialMetadata {
  kind?: "image" | "video" | "audio";
  fileSize?: number;
  format?: string;
  name?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  frameRate?: number;
  pages?: number;
}
export type NativeMaterialReader = Pick<AiMediaReader, "probe">;
type DeferredCloudField = "fileSize" | "frameRate";
interface VerifiedCloudMetadata { materialId: number; kind: "image" | "video" | "audio"; deferred: DeferredCloudField[] }
const verifiedCloudMetadata = new WeakMap<NativeMaterialMetadata, VerifiedCloudMetadata>();
export interface NativeMaterialConstraintReport {
  deferredCloudChecks: Array<{ materialId: number; slot: OfficialMaterial["slot"]; fields: DeferredCloudField[] }>;
  deferredAssetChecks: Array<{ slot: OfficialMaterial["slot"]; kind: "image" | "video" }>;
}
const media = new AiMediaProcessor();
const record = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const finitePositive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const normalizeFormat = (value: string) => value.toLowerCase() === "jpeg" ? "jpg" : value.toLowerCase();
const slotKind = (slot: string): NativeMaterialMetadata["kind"] | undefined => slot === "firstFrame" || slot === "tailFrame" || slot === "image" ? "image" : slot === "video" || slot === "audio" ? slot : undefined;
const bad = (message: string) => new AppError("OFFICIAL_MATERIAL_CONSTRAINT", `${message}；原文件保留，未上传或提交`);

/** Call only AFTER resolveOfficialUploadedMaterial has verified the requested
 * material ID, original response schema and media identity. This does not do
 * identity verification itself. Read the exact original SourceInfo record;
 * absent fields stay absent and must be rejected by metadataFailure if needed.
 * No filename, URL, thumbnail, request default or recursive search is evidence. */
export function fromOfficialMaterialDetailMetadata(detailResult: unknown, expectedKind: "image" | "video" | "audio"): NativeMaterialMetadata {
  const invalid = (field: string): never => { throw new AppError("OFFICIAL_MATERIAL_DETAIL_INVALID", `官方原素材 ${field} 规格无效或相互冲突；请改用可核实的本地原始素材，未上传或提交`); };
  if (!["image", "video", "audio"].includes(expectedKind)) return invalid("媒体类型");
  const data = record(detailResult) && record(detailResult.data) ? detailResult.data : undefined;
  if (!data || data.source_info == null) return {};
  if (!record(data.source_info)) return invalid("SourceInfo");
  const source = data.source_info.SourceInfo;
  if (source == null) return {};
  if (!record(source)) return invalid("SourceInfo");
  const result: NativeMaterialMetadata = {};
  const kinds = [source.NormalizedFileType, source.FileType].filter(value => value != null).map(value => {
    if (typeof value !== "string" || !["image", "video", "audio"].includes(value.toLowerCase())) return invalid("媒体类型");
    return value.toLowerCase() as "image" | "video" | "audio";
  });
  if (kinds.some(kind => kind !== expectedKind) || new Set(kinds).size > 1) return invalid("媒体类型");
  if (kinds.length) result.kind = kinds[0];
  const formats = [source.NormalizedFormat, source.Format].filter(value => value != null).map(value => {
    if (typeof value !== "string" || !/^[a-z0-9][a-z0-9+_-]{0,63}$/i.test(value)) return invalid("容器格式");
    return normalizeFormat(value);
  });
  if (new Set(formats).size > 1) return invalid("容器格式");
  if (formats.length) result.format = formats[0];
  const number = (key: string, integer = false): number | undefined => {
    const value = source[key]; if (value == null) return undefined;
    if (!finitePositive(value) || integer && !Number.isSafeInteger(value)) return invalid(key);
    return value;
  };
  const size = number("Size", true), width = number("Width", true), height = number("Height", true), duration = number("Duration");
  if (size !== undefined) result.fileSize = size;
  if (width !== undefined) result.width = width;
  if (height !== undefined) result.height = height;
  if (duration !== undefined) result.durationSeconds = duration;
  const stream = source.VideoStreamMeta;
  if (stream != null && !record(stream)) return invalid("VideoStreamMeta");
  // These redundant original-stream dimensions were already verified by the
  // existing quality reader. They are consistency checks only, never fallbacks
  // for an absent SourceInfo.Width/Height.
  if (record(stream)) for (const [key, actual] of [["Width", width], ["Height", height]] as const) {
    if (stream[key] != null && (!Number.isSafeInteger(stream[key]) || !finitePositive(stream[key]) || actual !== undefined && stream[key] !== actual)) return invalid(key);
  }
  const frameRates = [source.FrameRate, record(stream) ? stream.FrameRate : undefined].filter(value => value != null);
  if (frameRates.some(value => !finitePositive(value)) || new Set(frameRates).size > 1) return invalid("FrameRate");
  if (frameRates.length) result.frameRate = frameRates[0];
  return result;
}

/** Consume only the identity-verified payload selected by the material-detail
 * adapter. Current official declarations flatten these four media properties;
 * legacy SourceInfo stays supported only when that same document declares it.
 * Missing byte sizes/frame rates remain unknown, never inferred from a CDN URL,
 * a filename, dimensions or the expected slot. */
export function fromOfficialMaterialDetailPayloadMetadata(payload: JsonObject, expectedKind: "image" | "video" | "audio",
  document: JsonObject): NativeMaterialMetadata {
  const invalid = (field: string): never => { throw new AppError("OFFICIAL_MATERIAL_DETAIL_INVALID", `官方原素材 ${field} 规格无效或相互冲突；请改用可核实的本地原始素材，未上传或提交`); };
  const outer = officialSchemaPropertiesAt(document.response_schema, []);
  const properties = outer && Object.hasOwn(outer, "material_id") ? outer : officialSchemaPropertiesAt(document.response_schema, ["data"]);
  if (!record(payload) || !properties) return invalid("声明");
  const result: NativeMaterialMetadata = Object.hasOwn(properties, "source_info") && properties.source_info !== false
    ? fromOfficialMaterialDetailMetadata({ data: payload }, expectedKind) : {};
  const flat = ["width", "height", "duration", "format"].some(field => Object.hasOwn(properties, field) && properties[field] !== false);
  if (!flat) return result;
  const kind = payload.material_type;
  if (![expectedKind, `ai_${expectedKind}`].includes(kind)) return invalid("媒体类型");
  result.kind = expectedKind;
  const read = (field: string): unknown => Object.hasOwn(properties, field) && properties[field] !== false && Object.hasOwn(payload, field) ? payload[field] : undefined;
  for (const field of ["width", "height"] as const) {
    const value = read(field);
    if (value === undefined) continue;
    if (expectedKind === "audio" && value === 0) continue;
    if (!Number.isSafeInteger(value) || !finitePositive(value)) return invalid(field);
    if (result[field] !== undefined && result[field] !== value) return invalid(field);
    result[field] = value;
  }
  const duration = read("duration");
  if (duration !== undefined) {
    if (result.durationSeconds !== undefined && result.durationSeconds !== duration) return invalid("duration");
    if (expectedKind === "image") {
      if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0) return invalid("duration");
    } else {
      if (!finitePositive(duration) || result.durationSeconds !== undefined && result.durationSeconds !== duration) return invalid("duration");
      result.durationSeconds = duration;
    }
  }
  const format = read("format");
  if (format !== undefined) {
    if (typeof format !== "string" || format.length > 1024) return invalid("format");
    const formats = format.toLowerCase().split(",");
    if (!formats.length || formats.length > 16 || formats.some(value => !/^[a-z0-9][a-z0-9+_-]{0,63}$/.test(value))) return invalid("format");
    const aliases: Record<string, string> = { png_pipe: "png", jpeg_pipe: "jpg", webp_pipe: "webp" };
    const normalized = [...new Set(formats.map(value => aliases[value] ?? normalizeFormat(value)))];
    if (result.format !== undefined && !normalized.includes(aliases[result.format] ?? normalizeFormat(result.format))) return invalid("format");
    result.format = normalized.join(",");
  }
  return result;
}

/** The normalized official cloud-detail contract intentionally does not expose
 * byte size or frame rate. Only this identity-verifying factory may mark those
 * two absent fields for server-side validation. No generic metadata flag,
 * guessed value, no-person claim or persisted token can grant this exception.
 * A future size/fps declaration must be explicitly adapted, not ignored. */
export function fromVerifiedOfficialCloudMaterialDetail(document: JsonObject, result: JsonObject, materialId: number,
  expectedKind: "image" | "video" | "audio"): NativeMaterialMetadata {
  const payload = resolveOfficialMaterialDetail(document, result, materialId, `${expectedKind}/x-official-material`);
  const metadata = fromOfficialMaterialDetailPayloadMetadata(payload, expectedKind, document);
  const root = officialSchemaPropertiesAt(document.response_schema, []);
  const properties = root && Object.hasOwn(root, "material_id") ? root : officialSchemaPropertiesAt(document.response_schema, ["data"]);
  const invalid = () => new AppError("OFFICIAL_MATERIAL_DETAIL_INVALID", "官方云素材字节数或帧率规格声明尚未适配，未忽略已返回字段或伪造规格");
  if (!properties) throw invalid();
  const hiddenFields = ["fileSize", "file_size", "size", "bytes", "frameRate", "frame_rate", "fps"];
  if (hiddenFields.some(field => Object.hasOwn(payload, field) || Object.hasOwn(properties, field))) throw invalid();
  const normalized = !Object.hasOwn(properties, "source_info")
    && properties.material_id?.type === "integer" && properties.material_type?.type === "string"
    && properties.width?.type === "integer" && properties.height?.type === "integer"
    && properties.duration?.type === "number" && properties.format?.type === "string";
  if (normalized) {
    const deferred: DeferredCloudField[] = [];
    if (metadata.fileSize === undefined) deferred.push("fileSize");
    if (expectedKind === "video" && metadata.frameRate === undefined) deferred.push("frameRate");
    Object.freeze(metadata);
    verifiedCloudMetadata.set(metadata, { materialId, kind: expectedKind, deferred });
  }
  return metadata;
}

/** Pure metadata verification for decoded local originals or trusted,
 * identity-checked official material_detail responses. URLs/thumbnails and
 * filenames are not metadata evidence and must never be decoded remotely here. */
export function metadataFailure(metadata: NativeMaterialMetadata | undefined, validation: unknown, slot?: OfficialMaterial["slot"]): string | undefined {
  const expected = slotKind(slot ?? metadata?.kind ?? "");
  if (!expected) return "素材槽位尚未适配";
  const contract = officialMaterialValidationFailure(`${slot ?? expected}Validation`, validation);
  if (contract) return contract;
  if (!record(validation)) return "官方素材上传限制未完整声明";
  const rule = validation;
  if (!metadata || metadata.kind !== expected) return "无法确认所选素材的真实媒体类型";
  const deferred = verifiedCloudMetadata.get(metadata)?.deferred ?? [];
  if (!Array.isArray(rule.formats) || !rule.formats.length) return "官方素材上传限制未声明可用格式";
  if (typeof metadata.format !== "string" || !metadata.format.trim() || metadata.format.length > 256) return "无法确认素材的实际容器或图片格式";
  const allowed = rule.formats.map(normalizeFormat);
  const formats = metadata.format.split(",").map(value => normalizeFormat(value.trim())).filter(Boolean);
  if (!formats.some(format => allowed.includes(format))) return `实际素材格式不符合官方 ${expected} 限制`;
  if (metadata.name) {
    const extension = path.extname(metadata.name).slice(1);
    if (extension && !allowed.includes(normalizeFormat(extension))) return "素材文件扩展名不符合官方格式限制";
  }
  // null is an explicit absence of a model-specific cap; the official upload
  // proxy's independently declared 500 MiB ceiling remains enforced. Missing
  // maxSize is not the same declaration and is never replaced with 25/30 MiB.
  if (!Object.hasOwn(rule, "maxSize") || rule.maxSize !== null && !finitePositive(rule.maxSize)) return "官方素材上传限制未明确文件大小上限";
  if ((!Number.isSafeInteger(metadata.fileSize) || !finitePositive(metadata.fileSize)) && !deferred.includes("fileSize")) return "无法确认素材的实际文件大小";
  const maxBytes = (rule.maxSize === null ? 500 : Math.min(rule.maxSize, 500)) * 1024 * 1024;
  if (metadata.fileSize !== undefined && metadata.fileSize > maxBytes) return "素材超过官方单文件上传限制";
  if (metadata.fileSize !== undefined && rule.minSize != null && metadata.fileSize < rule.minSize * 1024 * 1024) return "素材小于官方单文件上传限制";
  if (expected === "image" && metadata.pages !== undefined && metadata.pages !== 1) return "参考图片包含多帧，未当作普通静态参考图提交";

  if (expected !== "audio") {
    const needsGeometry = ["minAspectRatio", "maxAspectRatio", "minPixels", "maxPixels"].some(key => rule[key] > 0)
      || ["ShortSiderange", "LongSiderange"].some(key => Array.isArray(rule[key]) && rule[key].some((value: number) => value > 0));
    if (needsGeometry && (!Number.isSafeInteger(metadata.width) || !finitePositive(metadata.width) || !Number.isSafeInteger(metadata.height) || !finitePositive(metadata.height))) return "无法确认素材宽高，不能校验官方像素与比例限制";
    if (finitePositive(metadata.width) && finitePositive(metadata.height)) {
      const ratio = metadata.width / metadata.height, pixels = metadata.width * metadata.height;
      if (!Number.isSafeInteger(pixels)) return "素材像素总量无法安全计算";
      if (rule.minAspectRatio > 0 && ratio < rule.minAspectRatio || rule.maxAspectRatio > 0 && ratio > rule.maxAspectRatio) return `素材宽高比不符合官方 ${rule.minAspectRatio || "不限"}–${rule.maxAspectRatio || "不限"} 限制`;
      if (rule.minPixels > 0 && pixels < rule.minPixels || rule.maxPixels > 0 && pixels > rule.maxPixels) return "素材像素总量不符合官方限制";
      for (const [side, key, label] of [[Math.min(metadata.width, metadata.height), "ShortSiderange", "短边"], [Math.max(metadata.width, metadata.height), "LongSiderange", "长边"]] as const) {
        const range = rule[key];
        if (Array.isArray(range) && (range[0] > 0 && side < range[0] || range[1] > 0 && side > range[1])) return `素材${label}不符合官方像素范围`;
      }
    }
  }
  if (expected !== "image") {
    if (!finitePositive(metadata.durationSeconds)) return "无法确认音视频实际时长，不能校验官方时长限制";
    if (rule.minDuration != null && metadata.durationSeconds < rule.minDuration || rule.maxDuration != null && metadata.durationSeconds > rule.maxDuration) return `素材实际时长 ${metadata.durationSeconds} 秒不符合官方 ${rule.minDuration ?? "不限"}–${rule.maxDuration ?? "不限"} 秒限制`;
    if (expected === "video" && (rule.minFrame > 0 || rule.maxFrame > 0)) {
      if (!finitePositive(metadata.frameRate) && !deferred.includes("frameRate")) return "无法确认视频帧率，不能校验官方限制";
      if (metadata.frameRate !== undefined && (rule.minFrame > 0 && metadata.frameRate < rule.minFrame || rule.maxFrame > 0 && metadata.frameRate > rule.maxFrame)) return "视频帧率不符合官方限制";
    }
  }
  return undefined;
}

/** Read and verify every selected original before the caller acquires an upload
 * runtime or sends any file. Does not transform, authorise, upload or generate.
 * Remote material values require trusted metadata supplied by the service; this
 * layer never fabricates dimensions from filenames, URLs or request defaults. */
export async function assertNativeMaterialConstraints(materials: OfficialMaterial[], model: JsonObject | undefined, guard: () => void,
  reader: NativeMaterialReader = media, cloudMetadata?: ReadonlyMap<OfficialMaterial, NativeMaterialMetadata>,
  protocol?: { apiCode: "generation_submit" | "t2v_session_task_create" }): Promise<NativeMaterialConstraintReport> {
  guard();
  if (!model) throw bad("官方模型素材契约未确认");
  const adaptationFailure = officialModelAdaptationFailure(model, true);
  if (adaptationFailure) throw bad(adaptationFailure);
  const fn = officialDeclaredFunction(model);
  const input = fn?.inputConfig;
  if (!record(input)) throw bad("官方模型未唯一声明素材输入约束");
  const slotFailure = officialMaterialContractFailure(model.agent_schema?.input_slots, materials);
  if (slotFailure) throw bad(slotFailure);
  const audioOnlyFailure = officialAudioOnlyReferenceFailure(model, materials);
  if (audioOnlyFailure) throw bad(audioOnlyFailure);
  const counts = new Map<string, number>();
  for (const material of materials) counts.set(material.slot, (counts.get(material.slot) ?? 0) + 1);
  for (const slot of ["image", "video", "audio", "firstFrame", "tailFrame"] as const) {
    const rule = input[`${slot}Validation`], quantity = counts.get(slot) ?? 0;
    const failure = officialMaterialValidationFailure(`${slot}Validation`, rule);
    if (failure) throw bad(failure);
    if (rule?.is_required === true && !quantity || rule?.maxCount != null && quantity > rule.maxCount) throw bad(`素材数量不符合官方 ${slot} 输入限制`);
    if (slot === "tailFrame" && quantity && rule?.is_required_first_frame === true && !counts.get("firstFrame")) throw bad("官方尾帧素材需要同时提供首帧");
  }
  const collected: Array<{ material: OfficialMaterial; metadata: NativeMaterialMetadata; rule: JsonObject }> = [];
  const deferredCloudChecks: NativeMaterialConstraintReport["deferredCloudChecks"] = [];
  const deferredAssetChecks: NativeMaterialConstraintReport["deferredAssetChecks"] = [];
  for (const material of materials) {
    guard();
    const expected = slotKind(material.slot), rule = input[`${material.slot}Validation`];
    if (!expected || !record(rule)) throw bad("所选素材没有可执行的官方输入限制");
    let metadata: NativeMaterialMetadata;
    const reference = material.reference;
    if (!reference) {
      const assetKind = verifiedOfficialPortraitAssetKind(material.value);
      if (assetKind && officialPortraitAssetProtocol(model.model_variant, assetKind)) {
        if (assetKind !== expected) throw bad("官方人像资产媒体类型与所选素材槽位不一致");
        // Active exact-ID/library authorization was freshly checked by the
        // executor. An asset is not a new raw-file upload; unavailable asset
        // byte/duration/fps specs remain a server check, never invented here.
        deferredAssetChecks.push({ slot: material.slot, kind: assetKind });
        continue;
      }
      const trusted = cloudMetadata?.get(material);
      if (!trusted) throw bad(`官方 ${material.slot} 云素材缺少已核实的规格，不能跳过当前模型限制`);
      const provenance = verifiedCloudMetadata.get(trusted);
      if (provenance) {
        if (material.value?.material_id !== provenance.materialId || expected !== provenance.kind) throw bad("官方云素材规格凭据与原素材编号或槽位不一致");
        if (provenance.deferred.length) deferredCloudChecks.push({ materialId: provenance.materialId, slot: material.slot, fields: [...provenance.deferred] });
      }
      metadata = trusted;
    } else {
      await assertUploadSnapshot(reference); guard();
      const uploadFailure = officialMaterialUploadFailure(reference, rule);
      if (uploadFailure) throw bad(`${reference.name}：${uploadFailure}`);
      if (!reference.mimeType.startsWith(`${expected}/`)) throw bad(`${reference.name}：素材声明类型与所选槽位不符`);
      if (expected === "image") {
        if (reference.fileSize > 128 * 1024 * 1024) throw bad("参考图片超过本地安全检查上限");
        try {
          const bytes = await fs.promises.readFile(reference.filePath);
          if (crypto.createHash("sha256").update(bytes).digest("hex") !== reference.sha256) throw new AppError("REFERENCE_CHANGED", "素材在读取规格时发生变化，未上传");
          const decoded = await sharp(bytes, { limitInputPixels: 100_000_000, failOn: "warning", pages: 1 }).metadata();
          const rotated = [5, 6, 7, 8].includes(decoded.orientation ?? 1);
          metadata = { kind: "image", fileSize: reference.fileSize, name: reference.name, format: decoded.format,
            width: rotated ? decoded.height : decoded.width, height: rotated ? decoded.width : decoded.height, pages: decoded.pages ?? 1 };
        } catch (error) {
          if (error instanceof AppError) throw error;
          throw bad(`${reference.name}：图片损坏、无法读取真实规格或超出解码上限`);
        }
      } else {
        let info: Awaited<ReturnType<AiMediaReader["probe"]>>;
        try { info = await reader.probe(reference.filePath); } catch { guard(); throw bad(`${reference.name}：本地媒体组件无法读取真实音视频规格`); }
        if (!info || typeof info !== "object") throw bad(`${reference.name}：本地媒体组件未返回有效规格`);
        metadata = { kind: info.kind, fileSize: reference.fileSize, name: reference.name, format: info.format,
          width: info.width, height: info.height, durationSeconds: info.durationSeconds, frameRate: info.frameRate };
      }
      guard(); await assertUploadSnapshot(reference); guard();
    }
    const failure = metadataFailure(metadata, rule, material.slot);
    if (failure) throw bad(`${reference?.name ?? `官方 ${material.slot} 素材`}：${failure}`);
    collected.push({ material, metadata, rule });
  }
  // Total limits are per declared slot, not invented shared image/video/audio
  // limits. Both names are real declarations; if both exist both are enforced.
  for (const slot of ["video", "audio"] as const) {
    const selected = collected.filter(item => item.material.slot === slot);
    if (!selected.length) continue;
    const total = selected.reduce((sum, item) => sum + item.metadata.durationSeconds!, 0);
    for (const field of ["limitTotalDuration", "maxTotalDuration"] as const) {
      const cap = input[`${slot}Validation`]?.[field];
      if (cap != null && total > cap) throw bad(`${slot === "video" ? "视频" : "音频"}参考总时长 ${total} 秒超过官方 ${cap} 秒限制`);
    }
    if (slot === "audio") {
      const routeFailure = officialRouteAudioDurationFailure(model, protocol?.apiCode, total);
      if (routeFailure) throw bad(routeFailure);
    }
  }
  guard();
  return { deferredCloudChecks, deferredAssetChecks };
}
