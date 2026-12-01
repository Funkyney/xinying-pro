import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { surveyOfficialRequestDeclarations, officialRequestProperties } from "../src/main/official-mcp/request-contract";
import { inspectOfficialCreateContract } from "../src/main/official-mcp/contract-inspection";
import { OfficialContractNotice } from "../src/renderer/OfficialMcpSettings";
import { context } from "./official-mcp-fixture";

const base = () => ({ type: "object", properties: { prompt: { type: "string" }, model_variant: { type: "string" } } });
const doc = (request_schema: unknown) => ({ api_code: "t2v_session_task_create", operation: "create", request_schema });
const inspected = (fields: unknown[]) => ({ status: "inspected", fields });

describe("bounded reachable official declaration survey, not a request mapper", () => {
  it("distinguishes a literal tools collection from an independent web_search flag", () => {
    const schema = { ...base(), properties: { ...base().properties, tools: { type: "array", items: { type: "object", properties: { type: { enum: ["web_search"] } } } }, is_draft: { type: "boolean" } } };
    const before = JSON.stringify(schema), report = surveyOfficialRequestDeclarations(schema);
    expect(report).toEqual(inspected([{ field: "is_draft", locations: ["root"] }, { field: "tools", locations: ["root"] }]));
    expect(JSON.stringify(schema)).toBe(before);
    expect(inspectOfficialCreateContract(doc(schema), context).declarationSurvey).toEqual(report);
  });
  it("reports nested names without elevating them to planner entry points or exposing their parent keys", () => {
    const schema = { ...base(), properties: { ...base().properties, SECRET_PRIVATE_CONTAINER: { type: "object", properties: {
      auto_portrait_audit: { type: "boolean", default: false }, web_search: { type: "boolean" }, output_format: { enum: ["mp4", "mov"] },
    } } } };
    expect(surveyOfficialRequestDeclarations(schema)).toEqual(inspected([
      { field: "auto_portrait_audit", locations: ["nested"] }, { field: "web_search", locations: ["nested"] }, { field: "output_format", locations: ["nested"] },
    ]));
    expect(officialRequestProperties(schema)).not.toHaveProperty("web_search");
    const report = inspectOfficialCreateContract(doc(schema), context);
    expect(report.requestProjection).toEqual({ status: "resolved", declaredFields: [] });
    expect(JSON.stringify(report)).not.toContain("SECRET_PRIVATE_CONTAINER");
    expect(JSON.stringify(report)).not.toContain("mov");
  });
  it("follows reachable local refs and allOf at the same data location, never unused definitions", () => {
    const schema = { ...base(), $defs: {
      active: { properties: { web_search: { type: "boolean" } } },
      unused: { properties: { auto_portrait_audit: true } },
      child: { properties: { output_format: true } },
    }, allOf: [{ $ref: "#/$defs/active" }], properties: { ...base().properties, private: { $ref: "#/$defs/child" } } };
    expect(surveyOfficialRequestDeclarations(schema)).toEqual(inspected([
      { field: "web_search", locations: ["root"] }, { field: "output_format", locations: ["nested"] },
    ]));
  });
  it.each(["allOf", "anyOf", "oneOf", "not", "if", "then", "else", "dependentSchemas", "dependencies"])("keeps %s declaration scopes distinct", keyword => {
    const child = { properties: { web_search: true } }, schema: Record<string, any> = base();
    schema[keyword] = ["allOf", "anyOf", "oneOf"].includes(keyword) ? [child]
      : ["dependentSchemas", "dependencies"].includes(keyword) ? { PRIVATE_TRIGGER: child } : child;
    expect(surveyOfficialRequestDeclarations(schema)).toEqual(inspected([{ field: "web_search", locations: [keyword === "allOf" ? "root" : keyword === "not" ? "negated" : "branch"] }]));
  });
  it.each(["items", "prefixItems", "additionalItems", "additionalProperties", "unevaluatedProperties", "unevaluatedItems", "contains"])("traverses %s only as schema positions at child data locations", keyword => {
    const child = { properties: { output_format: true } }, schema = { ...base(), properties: { ...base().properties,
      PRIVATE_CHILD: { [keyword]: keyword === "prefixItems" ? [child] : child },
    } };
    expect(surveyOfficialRequestDeclarations(schema)).toEqual(inspected([{ field: "output_format", locations: [keyword === "contains" ? "branch" : "nested"] }]));
  });
  it("does not interpret literals, annotations, key-name schemas or forbidden properties as input entries", () => {
    const fake = { properties: { web_search: true, tools: true } }, schema = { ...base(), description: "web_search", example: fake,
      default: fake, enum: [fake], const: fake, "x-private": fake, propertyNames: fake,
      $defs: { unused: fake }, properties: { ...base().properties, web_search: false } };
    expect(surveyOfficialRequestDeclarations(schema)).toEqual(inspected([]));
  });
  it("retains all distinct scopes for shared references without exporting pointers or declaration values", () => {
    const schema = { ...base(), $defs: { PRIVATE_ALIAS: { properties: { web_search: { default: "SECRET_VALUE" } } } },
      $ref: "#/$defs/PRIVATE_ALIAS", properties: { ...base().properties, private: { $ref: "#/$defs/PRIVATE_ALIAS" } },
      anyOf: [{ $ref: "#/$defs/PRIVATE_ALIAS" }], not: { $ref: "#/$defs/PRIVATE_ALIAS" } };
    // $ref validation siblings are intentionally unsupported by the shared gate.
    expect(surveyOfficialRequestDeclarations(schema)).toMatchObject({ status: "unresolved", issue: { reason: "unsupported-reference" } });
    delete (schema as Record<string, any>).$ref;
    (schema as Record<string, any>).allOf = [{ $ref: "#/$defs/PRIVATE_ALIAS" }];
    expect(surveyOfficialRequestDeclarations(schema)).toEqual(inspected([{ field: "web_search", locations: ["root", "nested", "branch", "negated"] }]));
    expect(JSON.stringify(surveyOfficialRequestDeclarations(schema))).not.toMatch(/PRIVATE|SECRET|\$ref|default/);
  });
  it.each([
    { schema: { ...base(), $ref: "https://not-fetched.invalid/private" }, reason: "unsupported-reference" },
    { schema: { ...base(), $defs: { loop: { $ref: "#/$defs/loop" } } }, reason: "reference-cycle" },
    { schema: { ...base(), properties: { ...base().properties, web_search: { pattern: "SECRET" } } }, reason: "unsupported-keyword" },
    { schema: { ...base(), allOf: [false] }, reason: "unsatisfiable-root" },
    { schema: { ...base(), description: "x".repeat(513 * 1024) }, reason: "resource-limit" },
  ])("returns no partial entries for a bounded $reason failure", ({ schema, reason }) => {
    const result = surveyOfficialRequestDeclarations(schema);
    expect(result).toMatchObject({ status: "unresolved", issue: { reason } });
    expect(result).not.toHaveProperty("fields");
    expect(JSON.stringify(result)).not.toMatch(/SECRET|private|not-fetched/);
  });
  it("renders observations and limits without making a nested or branch declaration route-ready", () => {
    const schema = { ...base(), properties: { ...base().properties, tools: true, private: { properties: { web_search: true } } }, anyOf: [{ properties: { auto_portrait_audit: true } }] };
    const html = renderToStaticMarkup(createElement(OfficialContractNotice, { inspection: inspectOfficialCreateContract(doc(schema), context) }));
    expect(html).toContain("嵌套与工具列表声明（只读）");
    expect(html).toContain("联网搜索：嵌套对象或数组项");
    expect(html).toContain("自动图片审核：条件或备选分支");
    expect(html).toContain("工具列表：请求顶层");
    expect(html).toContain("不代表可用路径，不会据此改写请求");
    expect(html).toContain("无条件入口未声明上述六项字段");
    expect(html).not.toContain("private");
  });
});
