import crypto from "node:crypto";
import { AppError } from "../../core/errors";
import type { PlatformPortrait } from "../../shared/contracts";
import { validateOfficialRequest, validateOfficialResponse } from "./request-contract";
import type { JsonObject } from "./transport";

const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const portraitId = (value: unknown): value is string => typeof value === "string" && /^portrait-[\w-]+$/.test(value) && value.length <= 256;
const invalid = () => new AppError("OFFICIAL_PORTRAITS_INVALID", "官方人像列表、审核状态或分页不完整；原缓存保留，未通过网页查询或猜测授权");
const successful = (value: JsonObject) => value.code === 0 && value.success !== false && !["fail", "failed", "error"].includes(String(value.status).toLowerCase());

export interface OfficialPortraitRecord {
  id: string;
  name: string;
  assetId: string;
  previewUrl: string;
  /** Exact official CDN value, not the thumbnail/preview fallback. */
  originalUrl: string | null;
  owner: PlatformPortrait["ownerType"];
  kind: PlatformPortrait["mediaKind"];
  active: boolean;
  canDelete: boolean;
  applicationScope: string;
}
export interface OfficialPortraitWindow {
  records: OfficialPortraitRecord[];
  total: number;
  size: number;
  moreBefore: boolean;
  moreAfter: boolean;
}

/** Shared typed identity/status projection for the real list and query APIs.
 * A query SUCCESS alone is insufficient: the returned asset must be active. */
export function parseOfficialPortraitRecord(item: unknown): OfficialPortraitRecord {
  if (!object(item) || !portraitId(item.portrait_id)
    || typeof item.display_name !== "string" || !item.display_name.trim() || item.display_name.length > 512
    || item.source !== "virtual" || !["", "active", "reviewing", "rejected"].includes(item.liveness_status)
    || item.owner_type != null && !["public", "team", "user"].includes(item.owner_type)
    || item.source_asset_id != null && (typeof item.source_asset_id !== "string" || item.source_asset_id.length > 1024)
    || item.application_scope != null && !["seedance", "seedance_overseas", ""].includes(item.application_scope)) throw invalid();
  let kind: PlatformPortrait["mediaKind"] = item.asset_type === "Image" ? "image" : item.asset_type === "Video" ? "video" : "unknown";
  if (item.material_type != null && item.material_type !== "") {
    if (!["image", "video"].includes(item.material_type) || kind !== "unknown" && item.material_type !== kind) throw invalid();
    kind = item.material_type;
  }
  const disabled = item.__disableInfo;
  if (disabled != null && (!object(disabled) || typeof disabled.disabled !== "boolean")) throw invalid();
  const url = item.thumbnail_url || item.preview_url || (kind === "image" ? item.cdn_url : "") || "";
  if (typeof url !== "string" || url.length > 8192) throw invalid();
  if (url) { try { const parsed = new URL(url); if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw invalid(); } catch { throw invalid(); } }
  const original = item.cdn_url;
  if (original != null && (typeof original !== "string" || original.length > 8192)) throw invalid();
  if (original) { try { const parsed = new URL(original); if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw invalid(); } catch { throw invalid(); } }
  const assetId = item.source_asset_id || "", owner = item.owner_type === "user" ? "personal" : item.owner_type ?? "unknown";
  const active = ["active", ""].includes(item.liveness_status) && !disabled?.disabled && Boolean(assetId) && kind !== "unknown" && Boolean(url);
  return { id: item.portrait_id, name: item.display_name, assetId, previewUrl: url, originalUrl: original || null, owner, kind, active,
    canDelete: active && ["team", "personal"].includes(owner), applicationScope: item.application_scope || "" };
}

/** Official list has cursor fields but NO declared page_size/page_index
 * request fields. Do not smuggle those in or use the first page as a snapshot. */
export function parseOfficialPortraitWindow(document: JsonObject, response: JsonObject, projectId: string): OfficialPortraitWindow {
  if (document.api_code !== "portrait_list" || document.operation !== "query"
    || !document.response_schema?.properties?.data?.properties?.portraits
    || validateOfficialResponse(document.response_schema, response)
    || !object(response) || !successful(response) || !object(response.data)) throw invalid();
  const data = response.data, info = data.page_info;
  if (data.project_id !== undefined && data.project_id !== projectId || !object(info)
    || !integer(info.total_count) || !integer(info.total_page) || !integer(info.page_size) || info.page_size < 1 || info.page_size > 1000
    || info.total_page !== Math.ceil(info.total_count / info.page_size) || info.page_index !== 1
    || !Array.isArray(data.portraits) || data.portraits.length > info.page_size || info.count !== data.portraits.length
    || data.portraits.length > info.total_count || Boolean(data.portraits.length) !== Boolean(info.total_count)
    || typeof data.has_more_before !== "boolean" || typeof data.has_more_after !== "boolean") throw invalid();
  if (info.total_count === 0 && (data.has_more_before || data.has_more_after)) throw invalid();
  const seen = new Set<string>();
  const records = data.portraits.map((item: JsonObject): OfficialPortraitRecord => {
    const record = parseOfficialPortraitRecord(item);
    if (seen.has(record.id)) throw invalid();
    seen.add(record.id); return record;
  });
  return { records, total: info.total_count, size: info.page_size, moreBefore: data.has_more_before, moreAfter: data.has_more_after };
}

export async function readOfficialPortraits(input: {
  projectId: string; document: JsonObject; query: (body: JsonObject) => Promise<JsonObject>; assertCurrent: () => void;
  aroundId?: string; ownerTypes?: Array<"team" | "user">;
}): Promise<OfficialPortraitRecord[]> {
  const { projectId, document, query, assertCurrent, aroundId, ownerTypes } = input;
  if (aroundId !== undefined && !portraitId(aroundId)) throw invalid();
  if (ownerTypes && !document.request_schema?.properties?.owner_type)
    throw new AppError("OFFICIAL_PORTRAITS_CONTRACT", "官方人像筛选声明已变化，未改为拉取全部公共库");
  const rows: OfficialPortraitRecord[] = [], seen = new Set<string>();
  let cursor: string | undefined, total: number | undefined, size: number | undefined;
  for (let page = 1; ; page++) {
    if (page > 500) throw new AppError("OFFICIAL_PORTRAITS_LIMIT", "官方人像数量超过本次同步上限，未截断覆盖缓存");
    const body = { project_id: projectId, source: ["virtual"], ...(ownerTypes ? { owner_type: ownerTypes } : {}), ...(aroundId ? { around_portrait_id: aroundId } : cursor ? { after_portrait_id: cursor } : {}) };
    if (validateOfficialRequest(document.request_schema, body)) throw new AppError("OFFICIAL_PORTRAITS_CONTRACT", "官方人像查询声明已变化，未猜测参数");
    assertCurrent(); const response = await query(body); assertCurrent();
    const window = parseOfficialPortraitWindow(document, response, projectId);
    if (ownerTypes && window.records.some(row => row.owner !== "team" && row.owner !== "personal"
      || !ownerTypes.includes(row.owner === "personal" ? "user" : "team"))) throw invalid();
    if (aroundId) return window.records; // Documented target window: present targets MUST be included.
    if (total !== undefined && total !== window.total || size !== undefined && size !== window.size) throw new AppError("OFFICIAL_PORTRAITS_CHANGED", "同步期间人像库数量或分页大小发生变化；原缓存保留，请重新同步");
    total = window.total; size = window.size;
    if (page === 1 && window.moreBefore) throw invalid();
    for (const row of window.records) {
      if (seen.has(row.id)) throw invalid();
      seen.add(row.id); rows.push(row); cursor = row.id;
    }
    if (!window.moreAfter) { if (rows.length !== total) throw invalid(); return rows; }
    if (!window.records.length || rows.length >= total) throw invalid();
  }
}

/** Public catalogs may exceed ten thousand records. Read one documented
 * cursor window on demand; a partial window never replaces the local cache. */
export async function readOfficialPublicPortraitPage(input: {
  projectId: string; document: JsonObject; query: (body: JsonObject) => Promise<JsonObject>; assertCurrent: () => void;
  afterPortraitId?: string; keyword?: string;
}): Promise<OfficialPortraitWindow> {
  const { projectId, document, query, assertCurrent, afterPortraitId, keyword } = input;
  if (afterPortraitId !== undefined && !portraitId(afterPortraitId)
    || keyword !== undefined && (typeof keyword !== "string" || keyword.length > 512)) throw invalid();
  const body = { project_id: projectId, source: ["virtual"], owner_type: ["public"],
    ...(afterPortraitId ? { after_portrait_id: afterPortraitId } : {}), ...(keyword?.trim() ? { keyword: keyword.trim() } : {}) };
  const properties = document.request_schema?.properties;
  if (!properties?.owner_type || keyword?.trim() && !properties.keyword || afterPortraitId && !properties.after_portrait_id
    || validateOfficialRequest(document.request_schema, body))
    throw new AppError("OFFICIAL_PORTRAITS_CONTRACT", "官方人像筛选声明已变化，未改为拉取全部公共库");
  assertCurrent(); const response = await query(body); assertCurrent();
  const window = parseOfficialPortraitWindow(document, response, projectId);
  if (window.records.some(row => row.owner !== "public" || row.id === afterPortraitId)
    || !afterPortraitId && window.moreBefore
    || window.moreAfter && (!window.records.length || window.records.length >= window.total)) throw invalid();
  return window;
}

/** Only confirmed active virtual records become selectable generation inputs.
 * Reviewing/rejected records are NOT authorization just because they exist. */
export function platformPortraitRows(rows: OfficialPortraitRecord[], workspaceId: string, checkedAt = new Date().toISOString()): PlatformPortrait[] {
  return rows.filter(row => row.active).map((row, index) => ({
    id: crypto.createHash("sha256").update(JSON.stringify([workspaceId, "official-portrait", row.id])).digest("hex"),
    officialPortraitId: row.id, displayName: row.name, platformAssetId: row.assetId, previewUrl: row.previewUrl,
    workspaceId, ownerType: row.owner, mediaKind: row.kind, sortOrder: index, deleteSortOrder: null,
    canDelete: row.canDelete, available: true, lastSeenAt: checkedAt,
  }));
}
