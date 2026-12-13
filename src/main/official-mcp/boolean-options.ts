import type { JsonObject } from "./transport";

/** A tool list is a contract, not an ordered preference list. Duplicates or
 * malformed entries cannot establish a unique control/default. Missing/null
 * lists retain the existing absent-control rules; unrelated valid tools do not
 * change the requested setting. Never pick the first conflicting declaration. */
export function officialToolOption(tools: unknown, type: string): { valid: true; spec?: JsonObject } | { valid: false } {
  if (tools === undefined || tools === null) return { valid: true };
  if (!Array.isArray(tools) || tools.some(item => !item || typeof item !== "object" || Array.isArray(item)
    || typeof item.type !== "string" || !item.type.trim())) return { valid: false };
  const matches = tools.filter(item => item.type === type);
  return matches.length > 1 ? { valid: false } : { valid: true, ...(matches.length ? { spec: matches[0] } : {}) };
}

/** Preserve a selected toggle, never apply a remote default to the local job.
 * A request field and an explicit model capability allow sending even false.
 * Without both, only an equivalent declared default (or an unavailable optional
 * feature that is off) is safe. JSON Schema defaults are annotations, not values
 * to insert; a conflicting annotation still makes omission unsafe. */
export function setOfficialBooleanOption(body: JsonObject, name: string, requested: boolean, modelSpec: unknown, requestProperty: unknown, requireKnownDefault = false): boolean {
  if (modelSpec !== undefined && modelSpec !== null && (typeof modelSpec !== "object" || Array.isArray(modelSpec))) return false;
  const spec = (modelSpec ?? {}) as { supported?: unknown; default?: unknown };
  if (spec.supported !== undefined && typeof spec.supported !== "boolean") return false;
  if (requestProperty && spec.supported === true) {
    body[name] = requested;
    return true;
  }
  const requestDefault = requestProperty && typeof requestProperty === "object" && !Array.isArray(requestProperty)
    ? (requestProperty as { default?: unknown }).default : undefined;
  for (const value of [spec.default, requestDefault]) {
    if (value === undefined || value === null) continue;
    if (typeof value !== "boolean" || value !== requested) return false;
  }
  // Sound also has fixed-on models: retain the existing requirement for an
  // exact declared model default when its audio control cannot be expressed.
  if (spec.supported === true || requireKnownDefault && spec.supported !== false) return typeof spec.default === "boolean";
  // Only the existing fixed-output sound contract opts into this exception.
  // Other unsupported toggles must not be upgraded into an enabled capability
  // just because they advertise an on default. Conflicting defaults were
  // rejected above; null/unknown still cannot justify enabling any feature.
  if (requireKnownDefault && typeof spec.default === "boolean") return spec.default === requested;
  return !requested;
}
