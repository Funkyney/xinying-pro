import { AppError } from "../../core/errors";
import type { OfficialMcpCapabilityContract } from "../../shared/contracts";
import { projectOfficialRequestProperties, surveyOfficialMediaDeclarations } from "./request-contract";
import type { JsonObject } from "./transport";
import { surveyOfficialNavigationDeclarations } from "./navigation-declarations";

const record = (value: unknown): value is JsonObject => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,95}$/.test(value);
const invalid = () => new AppError("OFFICIAL_CAPABILITY_INSPECTION_INVALID", "官方能力元数据无法安全识别；未将未知解释为没有能力，也未调用业务接口");

/** Only API identifiers from the read-only blue_list_apis response. Do not
 * copy descriptions, examples, schemas, URLs or any resource/user payload.
 * Unknown envelopes are not evidence that the platform exposes no APIs. */
export function officialCapabilityCodes(payload: unknown): string[] {
  try {
    if (!record(payload) || Buffer.byteLength(JSON.stringify(payload), "utf8") > 1024 * 1024) throw invalid();
    const codes = new Set<string>(), active = new Set<object>(); let nodes = 0;
    const visit = (value: unknown, depth: number, arrayEntry = false) => {
      if (++nodes > 8192 || depth > 20) throw invalid();
      if (!value || typeof value !== "object") return;
      if (active.has(value)) throw invalid();
      active.add(value);
      try {
        if (record(value) && arrayEntry && Object.hasOwn(value, "api_code")) {
          if (!identifier(value.api_code)) throw invalid();
          codes.add(value.api_code); if (codes.size > 512) throw invalid();
          return; // No walking into an entry's examples or embedded documents.
        }
        if (Array.isArray(value)) for (const item of value) visit(item, depth + 1, true);
        else if (record(value)) for (const key of ["data", "apis", "items", "groups", "categories", "api_list", "list"]) {
          if (Object.hasOwn(value, key)) visit(value[key], depth + 1);
        }
      } finally { active.delete(value); }
    };
    visit(payload, 0);
    if (!codes.size) throw invalid();
    return [...codes].sort();
  } catch { throw invalid(); }
}

/** Public request field NAMES only. No defaults, examples, arbitrary upstream
 * text, values, paths or raw schema cross IPC. A name is discovery evidence,
 * not an alias mapping, model-support conclusion or an execution grant. */
export function inspectOfficialCapabilityContract(document: JsonObject, apiCode: string): Pick<OfficialMcpCapabilityContract, "apiCode" | "operation" | "requestProjection" | "mediaDeclarations" | "navigationDeclarations"> {
  if (!identifier(apiCode) || document.api_code !== apiCode || !record(document.request_schema)) throw invalid();
  const projection = projectOfficialRequestProperties(document.request_schema);
  const operation = document.operation === "create" || document.operation === "query" ? document.operation : "other";
  const mediaDeclarations = { request: surveyOfficialMediaDeclarations(document.request_schema, "request"),
    response: surveyOfficialMediaDeclarations(document.response_schema, "response") };
  const navigationDeclarations = { request: surveyOfficialNavigationDeclarations(document.request_schema),
    response: surveyOfficialNavigationDeclarations(document.response_schema) };
  if (projection.status === "unresolved") return { apiCode, operation, requestProjection: projection, mediaDeclarations, navigationDeclarations };
  const names = Object.keys(projection.properties);
  if (names.length > 512) throw invalid();
  const fields = names.filter(name => identifier(name) && !/^(?:constructor|prototype|__proto__)$|password|credential|secret|token|cookie|authorization|context_ref/i.test(name));
  return { apiCode, operation, requestProjection: { status: "resolved", fields: fields.sort(), omittedFieldCount: names.length - fields.length }, mediaDeclarations, navigationDeclarations };
}
