import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { inspectOfficialMaterialPageProtocol, officialMaterialPageSize, readOfficialMaterialPage } from "../src/main/official-mcp/material-list-protocol";
import { validateOfficialRequest } from "../src/main/official-mcp/request-contract";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/official-material-list-20261216.json", import.meta.url), "utf8"));
const document = (): any => structuredClone(fixture);
const base = { project_id: "synthetic-project", material_type: "video", page: 1 };
const payload = () => ({ total: 1, page: 1, page_size: 25, has_more: false, items: [{ material_id: 42, material_type: "video" }] });

describe("20261216 exact official numbered material protocol", () => {
  it.each(["root", "allOf", "ref", "nullable-root", "nullable-data", "data-ref"])("recognizes an unambiguous %s response declaration without mutating it", shape => {
    const doc = document(), original = structuredClone(doc.response_schema);
    if (shape === "allOf") doc.response_schema = { allOf: [original] };
    if (shape === "ref") doc.response_schema = { $defs: { Page: original }, $ref: "#/$defs/Page" };
    if (shape === "nullable-root") doc.response_schema = { anyOf: [{ type: "null" }, original] };
    if (shape === "nullable-data") doc.response_schema = { type: "object", properties: { data: { oneOf: [original, { type: "null" }] } } };
    if (shape === "data-ref") doc.response_schema = { type: "object", $defs: { Page: original }, properties: { data: { $ref: "#/$defs/Page" } } };
    const before = structuredClone(doc);
    expect(inspectOfficialMaterialPageProtocol(doc)).toEqual({ kind: "page", envelope: shape.includes("data") ? "data" : "root" });
    expect(doc).toEqual(before);
  });

  it.each(["two-object-branches", "three-branches", "constrained-null", "conditional", "root-and-data", "wrong-total", "wrong-items", "missing-id", "wrong-kind", "unreferenced", "cycle", "external-ref", "bad-pointer", "nonquery"])("does not guess an unsupported declaration: %s", shape => {
    const doc = document(), original = structuredClone(doc.response_schema);
    if (shape === "two-object-branches") doc.response_schema = { anyOf: [original, { type: "object", properties: { results: { type: "array" } } }] };
    if (shape === "three-branches") doc.response_schema = { anyOf: [original, { type: "null" }, { type: "string" }] };
    if (shape === "constrained-null") doc.response_schema = { anyOf: [original, { type: "null", const: null }] };
    if (shape === "conditional") doc.response_schema = { ...original, if: { properties: { status: { const: "ok" } } }, then: original };
    if (shape === "root-and-data") doc.response_schema.properties.data = original;
    if (shape === "wrong-total") doc.response_schema.properties.total.type = "string";
    if (shape === "wrong-items") doc.response_schema.properties.items.type = "object";
    if (shape === "missing-id") delete doc.response_schema.properties.items.items.properties.material_id;
    if (shape === "wrong-kind") doc.response_schema.properties.items.items.properties.material_type.type = "integer";
    if (shape === "unreferenced") doc.response_schema = { type: "object", $defs: { Page: original } };
    if (shape === "cycle") doc.response_schema = { $defs: { Page: { $ref: "#/$defs/Page" } }, $ref: "#/$defs/Page" };
    if (shape === "external-ref") doc.response_schema = { $ref: "https://example.invalid/schema.json" };
    if (shape === "bad-pointer") doc.response_schema = { $ref: "#/$defs/~2Page", $defs: { Page: original } };
    if (shape === "nonquery") doc.operation = "create";
    expect(inspectOfficialMaterialPageProtocol(doc)).toBeNull();
  });

  it.each(Array.from({ length: 50 }, (_, index) => index + 1))("finds declared page_size=%s only through the complete original composed request", size => {
    const doc = document(); doc.request_schema.allOf = [{ properties: { page_size: { const: size } } }];
    const before = structuredClone(doc.request_schema), result = officialMaterialPageSize(doc, base);
    expect(result).toBe(size); expect(validateOfficialRequest(doc.request_schema, { ...base, page_size: result })).toBeNull();
    expect(doc.request_schema).toEqual(before);
  });

  it("keeps the 50 cap and refuses unrelated required fields, invalid project, and undeclared old aliases", () => {
    const doc = document(); doc.request_schema.properties.page_size = { type: "integer", const: 51 };
    expect(officialMaterialPageSize(doc, base, 200)).toBeNull();
    const required = document(); required.request_schema.properties.secret_required = { type: "string" }; required.request_schema.required.push("secret_required");
    expect(officialMaterialPageSize(required, base)).toBeNull();
    expect(officialMaterialPageSize(document(), { ...base, project_id: "" })).toBeNull();
    expect(officialMaterialPageSize(document(), { ...base, page_index: 1 })).toBeNull();
  });

  it.each(["raw", "success-data", "string-success-data", "declared-data"])("reads only the exact %s list boundary", form => {
    const value = payload(), protocol = { kind: "page" as const, envelope: form === "declared-data" ? "data" as const : "root" as const };
    const response = form === "raw" ? value : { code: form === "string-success-data" ? "0" : 0, data: value };
    expect(readOfficialMaterialPage(protocol, response, { page: 1, pageSize: 25 })).toEqual({ items: value.items, total: 1, hasMore: false });
  });

  it("derives an omitted has_more only from exact total and offset, retaining an explicit project identity", () => {
    const value: any = { total: 26, items: [{ material_id: 42, material_type: "video" }], project_id: "synthetic-project" };
    expect(readOfficialMaterialPage({ kind: "page", envelope: "root" }, value, { page: 2, pageSize: 25 }))
      .toMatchObject({ total: 26, hasMore: false, projectId: "synthetic-project" });
  });

  it.each(["wrong-page", "wrong-size", "string-total", "negative-total", "fractional-total", "bad-more", "more-conflict", "short-middle", "oversized", "null-row", "failure", "nested-failure", "two-lists", "recursive-envelope", "unsigned-envelope", "empty-project"])("rejects %s instead of accepting an incomplete page", mutation => {
    const value: any = payload(); let response: any = value;
    if (mutation === "wrong-page") value.page = 2;
    if (mutation === "wrong-size") value.page_size = 50;
    if (mutation === "string-total") value.total = "1";
    if (mutation === "negative-total") value.total = -1;
    if (mutation === "fractional-total") value.total = 1.5;
    if (mutation === "bad-more") value.has_more = "false";
    if (mutation === "more-conflict") value.has_more = true;
    if (mutation === "short-middle") { value.total = 26; value.has_more = true; }
    if (mutation === "oversized") { value.items = Array.from({ length: 26 }, () => ({})); value.total = 26; }
    if (mutation === "null-row") value.items = [null];
    if (mutation === "failure") value.code = 401;
    if (mutation === "nested-failure") response = { code: 0, data: { ...value, success: false } };
    if (mutation === "two-lists") response = { ...value, data: payload() };
    if (mutation === "recursive-envelope") response = { code: 0, data: { code: 0, data: value } };
    if (mutation === "unsigned-envelope") response = { data: value };
    if (mutation === "empty-project") value.project_id = "";
    expect(() => readOfficialMaterialPage({ kind: "page", envelope: "root" }, response, { page: 1, pageSize: 25 })).toThrow();
  });
});
