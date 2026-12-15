import { AppError } from "../../core/errors";
import { officialRequestProperties, validateOfficialRequest } from "./request-contract";
import type { JsonObject } from "./transport";

const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const natural = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const failed = (value: JsonObject) => value.code !== undefined && value.code !== 0 && value.code !== "0"
  || value.success === false || ["fail", "failed", "error"].includes(String(value.status).toLowerCase());
const invalid = (reason: string) => new AppError("OFFICIAL_LIBRARY_INVALID", `本次素材同步未完成（${reason}）；已有结果和标记保留，可稍后重试`, { reason });

/** Deliberately small schema reader, not a replacement JSON-schema validator.
 * Only unconditional local references/allOf and an unambiguous nullable object
 * are usable data locations. Never union alternative response shapes or search
 * nested objects for something that happens to be called items/material_id. */
function facets(node: unknown, root: JsonObject, stack = new Set<unknown>(), depth = 0): JsonObject[] {
  if (!object(node) || depth > 24 || stack.has(node)) throw Error("Unsupported material response declaration");
  if (["if", "then", "else", "not", "dependentSchemas", "dependencies"].some(key => Object.hasOwn(node, key))) throw Error("Conditional response location");
  const next = new Set(stack).add(node), result = [node];
  if (node.$ref !== undefined) {
    if (typeof node.$ref !== "string" || !node.$ref.startsWith("#/")
      || Object.keys(node).some(key => !["$ref", "$defs", "definitions", "description", "title"].includes(key))) throw Error("Unsupported reference");
    const pointer = decodeURIComponent(node.$ref.slice(2));
    if (/~(?![01])/.test(pointer)) throw Error("Invalid reference");
    let target: unknown = root;
    for (const part of pointer.split("/")) {
      const key = part.replace(/~1/g, "/").replace(/~0/g, "~");
      if ((!object(target) && !Array.isArray(target)) || !Object.hasOwn(target, key)) throw Error("Missing reference");
      target = (target as JsonObject)[key];
    }
    result.push(...facets(target, root, next, depth + 1));
  }
  if (node.allOf !== undefined) {
    if (!Array.isArray(node.allOf) || !node.allOf.length || node.allOf.length > 32) throw Error("Invalid composition");
    for (const child of node.allOf) result.push(...facets(child, root, next, depth + 1));
  }
  for (const key of ["anyOf", "oneOf"]) if (node[key] !== undefined) {
    const branches = node[key];
    if (!Array.isArray(branches) || branches.length !== 2) throw Error("Ambiguous response alternatives");
    const nullIndex = branches.findIndex(branch => object(branch) && branch.type === "null"
      && Object.keys(branch).every(name => ["type", "description", "title"].includes(name)));
    if (nullIndex < 0) throw Error("Ambiguous response alternatives");
    result.push(...facets(branches[1 - nullIndex], root, next, depth + 1));
  }
  if (result.length > 256) throw Error("Response declaration too complex");
  return result;
}

function field(node: unknown, key: string, root: JsonObject): unknown {
  const values = facets(node, root).filter(item => Object.hasOwn(item, key)).map(item => item[key]);
  if (values.some(value => JSON.stringify(value) !== JSON.stringify(values[0]))) throw Error("Conflicting response declaration");
  return values[0];
}
function properties(node: unknown, root: JsonObject): JsonObject {
  const result: JsonObject = Object.create(null);
  for (const item of facets(node, root)) {
    if (item.type !== undefined && item.type !== "object"
      && !(Array.isArray(item.type) && item.type.length === 2 && item.type.includes("object") && item.type.includes("null"))) throw Error("Not an object location");
    if (item.properties === undefined) continue;
    if (!object(item.properties)) throw Error("Invalid object properties");
    for (const [name, spec] of Object.entries(item.properties)) {
      if (Object.hasOwn(result, name) && JSON.stringify(result[name]) !== JSON.stringify(spec)) throw Error("Conflicting property");
      result[name] = spec;
    }
  }
  return result;
}

export interface OfficialMaterialPageProtocol { kind: "page"; envelope: "root" | "data" }

/** Identify only the declared numbered-page protocol. Legacy cursor handling
 * remains independent; unsupported/new shapes fail without sending a query. */
export function inspectOfficialMaterialPageProtocol(document: JsonObject): OfficialMaterialPageProtocol | null {
  if (document.api_code !== "material_list" || document.operation !== "query") return null;
  const request = officialRequestProperties(document.request_schema), root = document.response_schema;
  if (!request?.project_id || !request.material_type || !request.page || !request.page_size || !object(root)) return null;
  try {
    const outer = properties(root, root);
    const direct = Boolean(outer.items || outer.total);
    // Do not choose one of two plausible list locations.
    if (direct && outer.data) return null;
    const data = direct ? outer : outer.data ? properties(outer.data, root) : {};
    if (field(data.total, "type", root) !== "integer" || field(data.items, "type", root) !== "array") return null;
    const item = properties(field(data.items, "items", root), root);
    if (field(item.material_id, "type", root) !== "integer" || field(item.material_type, "type", root) !== "string") return null;
    for (const name of ["page", "page_size"]) if (data[name] && field(data[name], "type", root) !== "integer") return null;
    if (data.has_more && field(data.has_more, "type", root) !== "boolean") return null;
    return { kind: "page", envelope: direct ? "root" : "data" };
  } catch { return null; }
}

/** Full original request validation, including refs/compositions and bounds;
 * no defaults, guessed aliases, or removal of unknown required parameters. */
export function officialMaterialPageSize(document: JsonObject, base: JsonObject, maximum = 50, preferred = 25): number | null {
  maximum = Math.min(50, maximum); preferred = Math.min(maximum, preferred);
  for (let size = preferred; size >= 1; size--) if (!validateOfficialRequest(document.request_schema, { ...base, page_size: size })) return size;
  for (let size = preferred + 1; size <= maximum; size++) if (!validateOfficialRequest(document.request_schema, { ...base, page_size: size })) return size;
  return null;
}

export function readOfficialMaterialPage(protocol: OfficialMaterialPageProtocol, response: JsonObject,
  request: { page: number; pageSize: number }): { items: JsonObject[]; total: number; hasMore: boolean; projectId?: string } {
  if (!object(response) || failed(response)) throw invalid("官方返回状态异常");
  // The MCP transport can retain the standard success envelope even when the
  // API document describes the inner business payload. Accept that exact single
  // envelope only, never recurse/guess aliases or ignore an ambiguous second list.
  let data: JsonObject;
  if (protocol.envelope === "data") {
    if (!object(response.data) || Object.hasOwn(response, "items") || Object.hasOwn(response, "total")) throw invalid("素材返回位置不明确");
    data = response.data;
  } else if (Object.hasOwn(response, "items") || Object.hasOwn(response, "total")) {
    if (Object.hasOwn(response, "data")) throw invalid("素材返回位置不明确");
    data = response;
  } else {
    if ((response.code !== 0 && response.code !== "0") || !object(response.data)) throw invalid("素材返回结构异常");
    data = response.data;
  }
  if (failed(data) || !natural(data.total) || !Array.isArray(data.items) || data.items.length > request.pageSize
    || data.items.some(item => !object(item))
    || Object.hasOwn(data, "page") && data.page !== request.page
    || Object.hasOwn(data, "page_size") && data.page_size !== request.pageSize
    || Object.hasOwn(data, "has_more") && typeof data.has_more !== "boolean"
    || Object.hasOwn(data, "project_id") && (typeof data.project_id !== "string" || !data.project_id)) throw invalid("分页字段不完整");
  const offset = (request.page - 1) * request.pageSize;
  if (!natural(offset) || offset > data.total || data.items.length !== Math.min(request.pageSize, data.total - offset)) throw invalid("分页数量与总数不一致，列表可能正在变化");
  const hasMore = offset + data.items.length < data.total;
  if (Object.hasOwn(data, "has_more") && data.has_more !== hasMore) throw invalid("分页结束标记与总数不一致");
  return { items: data.items, total: data.total, hasMore, ...(data.project_id ? { projectId: data.project_id } : {}) };
}
