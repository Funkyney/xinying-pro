import type { OfficialContext } from "./plan";
import type { JsonObject } from "./transport";

/** The confirmed MCP context and the frozen job have already been matched by
 * officialJobRouteFailure. Context selection does not satisfy required fields
 * in the create API body. Copy only explicitly declared root target fields;
 * never infer them from catalog IDs, defaults, model metadata or an alias.
 * Original-schema preflight/final validation still rejects false/conflicting
 * declarations before uploads/paid dispatch. */
export function officialRequestTarget(context: OfficialContext, properties: JsonObject): JsonObject {
  return Object.fromEntries(["project_id", "avp_session_id"]
    .filter(key => Object.hasOwn(properties, key))
    .map(key => [key, context[key]]));
}
