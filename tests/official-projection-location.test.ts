import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { inspectOfficialCreateContract } from "../src/main/official-mcp/contract-inspection";
import { officialRequestProperties, projectOfficialRequestProperties, validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import { OfficialContractNotice } from "../src/renderer/OfficialMcpSettings";
import { context } from "./official-mcp-fixture";

describe("bounded opaque-property location diagnostics (synthetic, no platform calls)", () => {
  it.each([
    { spec: { if: {}, then: { default: true } }, construct: "conditional" },
    { spec: { anyOf: [{ type: "string" }, { type: "object", default: {} }, { type: "null" }] }, construct: "anyOf-cardinality" },
    { spec: { oneOf: [{ type: "object", default: {} }] }, construct: "oneOf-cardinality" },
    { spec: { allOf: [{ properties: { PRIVATE_KEY: {} } }, { additionalProperties: false }] }, construct: "allOf-scope" },
    { spec: { allOf: [{ prefixItems: [{ type: "string" }] }, { items: { type: "integer" } }] }, construct: "tuple-scope", dialect: true },
    { spec: { anyOf: [{ type: "array", default: [] }, { type: "number" }, { type: "null" }] }, construct: "anyOf-cardinality" },
    { spec: { oneOf: [{ type: "array", default: [] }] }, construct: "oneOf-cardinality" },
    { spec: { anyOf: [{ type: "boolean", default: true }, { type: "null" }] }, construct: "anyOf-branches" },
    { spec: { oneOf: [{ const: "PRIVATE_VALUE" }, { default: "PRIVATE_VALUE" }] }, construct: "oneOf-branches" },
  ])("reports fixed field/construct for $construct but keeps the planning refusal", ({ spec, construct, dialect }) => {
    const schema = { ...(dialect ? { $schema: "https://json-schema.org/draft/2020-12/schema" } : {}), properties: { web_search: spec } };
    const before = JSON.stringify(schema);
    expect(projectOfficialRequestProperties(schema)).toEqual({ status: "unresolved", issue: { reason: "opaque-property", field: "web_search", construct } });
    expect(officialRequestProperties(schema)).toBeNull();
    expect(JSON.stringify(schema)).toBe(before);
  });

  it("retains only the known outer public field through references, never definition names or values", () => {
    const privateName = "PRIVATE_REF_8f7c", schema = { $defs: { [privateName]: { oneOf: [{ const: privateName }, { default: privateName }] } }, properties: { image: { $ref: `#/$defs/${privateName}` } } };
    const report = projectOfficialRequestProperties(schema);
    expect(report).toEqual({ status: "unresolved", issue: { reason: "opaque-property", field: "image", construct: "oneOf-branches" } });
    expect(JSON.stringify(report)).not.toContain(privateName);
    expect(JSON.stringify(report)).not.toContain("$defs");
  });

  it("does not mislabel a nested public lookalike as a request field", () => {
    const schema = { properties: { PRIVATE_OUTER: { allOf: [{ properties: { web_search: {} } }, { additionalProperties: false }] } } };
    expect(projectOfficialRequestProperties(schema)).toEqual({ status: "unresolved", issue: { reason: "opaque-property", construct: "allOf-scope" } });
  });

  it.each(["PRIVATE_FIELD_7b9e", "__proto__", "constructor", "web_search/PRIVATE", "WEB_SEARCH"])("does not expose an arbitrary property name %s", privateName => {
    const schema = { properties: { [privateName]: { anyOf: [{ const: "PRIVATE_VALUE" }, { default: "PRIVATE_VALUE" }] } } };
    const report = projectOfficialRequestProperties(schema);
    expect(report).toEqual({ status: "unresolved", issue: { reason: "opaque-property", construct: "anyOf-branches" } });
    expect(JSON.stringify(report)).not.toContain(privateName);
    expect(JSON.stringify(report)).not.toContain("PRIVATE_VALUE");
  });

  it("renders bounded details through the real contract inspection without claiming support or changing complete validation", () => {
    const schema = { properties: { prompt: { type: "string" }, model_variant: { type: "string" }, image: { anyOf: [{ type: "array", items: { type: "string" } }, { type: "integer", default: 1 }] } } };
    const document = { api_code: "t2v_session_task_create", operation: "create", request_schema: schema };
    const before = JSON.stringify(document), inspection = inspectOfficialCreateContract(document, context);
    expect(inspection.requestProjection).toEqual({ status: "unresolved", issue: { reason: "opaque-property", field: "image", construct: "anyOf-branches" } });
    const html = renderToStaticMarkup(createElement(OfficialContractNotice, { inspection }));
    expect(html).toContain("公开字段：image");
    expect(html).toContain("声明结构：anyOf 分支不能等效简化");
    expect(html).toContain("无条件入口未能安全核对");
    expect(html).not.toContain("无条件入口未声明");
    expect(html).not.toContain("request_schema");
    expect(validateOfficialRequest(schema, { prompt: "x", model_variant: "x", image: 1 })).toBeNull();
    expect(validateOfficialRequest(schema, { prompt: "x", model_variant: "x", image: false })).not.toBeNull();
    expect(JSON.stringify(document)).toBe(before);
  });
});
