import type { JsonObject } from "./transport";
import { setOfficialBooleanOption } from "./boolean-options";
import { validateOfficialRequest } from "./request-contract";
import { verifiedOfficialOptionProperty } from "./verified-generation-options";

/** Only the exact domestic/overseas Seedance 2.5 reference variants have live MCP tools[] proof.
 * An explicit web_search declaration wins, even when restrictive. Never invent
 * aliases, extrapolate to image/overseas models, or change the requested value.
 * The caller still validates the ORIGINAL whole schema before upload/CREATE. */
export function setOfficialNetworkOption(body: JsonObject, requested: boolean, model: JsonObject,
  properties: JsonObject, spec: JsonObject | undefined): boolean {
  const fieldAllowed = (name: string, value: unknown, property: unknown) => !validateOfficialRequest({
    type: "object", properties: { [name]: property }, additionalProperties: false,
  }, { [name]: value });
  if (Object.hasOwn(properties, "web_search")) {
    const next: JsonObject = {};
    if (!setOfficialBooleanOption(next, "web_search", requested, spec, properties.web_search)) return false;
    if (Object.hasOwn(next, "web_search") && !fieldAllowed("web_search", next.web_search, properties.web_search)) return false;
    Object.assign(body, next); return true;
  }
  if (spec?.supported === true) {
    const property = verifiedOfficialOptionProperty(properties, model, "tools", spec);
    if (property !== undefined) {
      const tools = requested ? [{ type: "web_search" }] : [];
      if (!fieldAllowed("tools", tools, property)) return false;
      // A declared tools field alone does not prove the model's request mapping.
      if (!verifiedOfficialOptionProperty({}, model, "tools", spec)) return false;
      body.tools = tools; return true;
    }
  }
  // Do not omit tools when its explicit default might turn web search on.
  const toolDefault = properties.tools?.default;
  if (!requested && toolDefault !== undefined && toolDefault !== null
    && (!Array.isArray(toolDefault) || toolDefault.some(item => !item || typeof item.type !== "string" || item.type === "web_search"))) return false;
  return setOfficialBooleanOption(body, "web_search", requested, spec, undefined);
}
