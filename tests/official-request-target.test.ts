import { describe, expect, it } from "vitest";
import { officialRequestTarget } from "../src/main/official-mcp/request-target";
import { validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import { context } from "./official-mcp-fixture";

describe("explicit official create target", () => {
  it("does not invent missing fields or promote nested/alias/inherited declarations", () => {
    expect(officialRequestTarget(context, {})).toEqual({});
    expect(officialRequestTarget(context, { projectId: {}, sessionId: {}, options: { properties: { project_id: {} } } })).toEqual({});
    expect(officialRequestTarget(context, Object.create({ project_id: {}, avp_session_id: {} }))).toEqual({});
    expect(officialRequestTarget(context, { project_id: {} })).toEqual({ project_id: context.project_id });
  });
  it.each([false, { const: "different-project" }, { type: "integer" }])("leaves incompatible target schemas for original validation, never replacing the confirmed ID: %j", project_id => {
    const properties = { project_id, avp_session_id: { type: "string" } }, before = structuredClone(properties);
    const body = officialRequestTarget(context, properties);
    expect(body).toEqual({ project_id: context.project_id, avp_session_id: context.avp_session_id });
    expect(validateOfficialRequest({ properties }, body)).not.toBeNull();
    expect(properties).toEqual(before);
  });
});
