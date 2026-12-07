import type { JsonObject } from "./transport";
import { setOfficialBooleanOption } from "./boolean-options";
import { verifiedOfficialOptionProperty } from "./verified-generation-options";
import { validateOfficialRequest } from "./request-contract";

/** The catalog's true is a UI default, not permission to drop the user's false.
 * Paired real 1080p MCP tasks establish explicit true -> embedded-HD chain and
 * false -> native 1080p, for these exact variants only. Full original-schema
 * validation remains mandatory; never replace an explicit field restriction. */
export function setOfficialSmartBalanceOption(body: JsonObject, requested: boolean, model: JsonObject,
  properties: JsonObject, spec: JsonObject | undefined): boolean {
  if (spec?.default !== undefined && spec.default !== null && typeof spec.default !== "boolean") return false;
  const property = verifiedOfficialOptionProperty(properties, model, "enhance_video_hd", spec);
  const next: JsonObject = {};
  if (!setOfficialBooleanOption(next, "enhance_video_hd", requested, spec, property)) return false;
  if (Object.hasOwn(next, "enhance_video_hd") && validateOfficialRequest({ type: "object",
    properties: { enhance_video_hd: property }, additionalProperties: false }, next)) return false;
  Object.assign(body, next); return true;
}
