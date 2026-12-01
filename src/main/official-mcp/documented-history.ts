import { officialRequestProperties } from "./request-contract";
import type { JsonObject } from "./transport";

/** Independent official supplemental semantics, NOT a schema declaration or
 * model-support inference. Source: @ideaswork/cli MCP Builder knowledge,
 * AI_INFRA/TEXT2VIDEO.md, observed 2026-12-01, SHA-256
 * 773a6982325b39e8cc7a2deca4ed5228ca67dcad9d5f65e91ea411d8d625dc41.
 * It explicitly requires root prompt/text to carry the same approved string.
 * This does not document audit, network, format or portrait aliases.
 *
 * Only planning gets the supplement. The ORIGINAL, unmodified request schema
 * must still validate the actual complete body before upload and dispatch;
 * additional/unevaluated-property bans and conditional restrictions still win.
 * Never feed this projection to an inspector as an observed declaration. */
export function officialCreatePlanningContract(document: JsonObject): { properties: JsonObject; supplementedFields: Array<"text"> } | null {
  if (!document || document.api_code !== "t2v_session_task_create" || document.operation !== "create") return null;
  const properties = officialRequestProperties(document.request_schema);
  const declared = (name: string) => Boolean(properties && Object.hasOwn(properties, name)
    && (properties[name] === true || properties[name] && typeof properties[name] === "object" && !Array.isArray(properties[name])));
  if (!properties || !declared("prompt") || !declared("model_variant")) return null;
  if (Object.hasOwn(properties, "text")) return { properties, supplementedFields: [] }; // Never replace even an explicit false/restriction.
  return { properties: { ...properties, text: { type: "string" } }, supplementedFields: ["text"] };
}
