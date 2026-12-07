import { officialRequestProperties } from "./request-contract";
import type { JsonObject } from "./transport";

/** The live 2026-12-02 create contract supersedes the bundled 2026-12-01
 * TEXT2VIDEO notes: prompt is canonical; text is a frontend migration alias
 * that agents must not send. Never manufacture fields missing from the live
 * schema, even when an older knowledge package recommends them. */
export function officialCreatePlanningContract(document: JsonObject): { properties: JsonObject } | null {
  if (!document || document.api_code !== "t2v_session_task_create" || document.operation !== "create") return null;
  const properties = officialRequestProperties(document.request_schema);
  const declared = (name: string) => Boolean(properties && Object.hasOwn(properties, name)
    && (properties[name] === true || properties[name] && typeof properties[name] === "object" && !Array.isArray(properties[name])));
  if (!properties || !declared("prompt") || !declared("model_variant")) return null;
  return { properties };
}
