import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { inspectOfficialCreateContract } from "../src/main/official-mcp/contract-inspection";
import { officialRequestProperties } from "../src/main/official-mcp/request-contract";
import { OfficialContractNotice } from "../src/renderer/OfficialMcpSettings";
import { context } from "./official-mcp-fixture";

const document = (properties: Record<string, unknown> = {}) => ({ api_code: "t2v_session_task_create", operation: "create",
  request_schema: { type: "object", properties: { prompt: { type: "string" }, model_variant: { type: "string" }, ...properties } } });

describe("read-only official contract observation", () => {
  it("reports bounded field declarations without interpreting format values or model support", () => {
    const doc = document({ auto_portrait_audit: {}, web_search: true, output_format: { enum: ["mp4"] }, is_draft: false, unrelated: {} });
    const before = JSON.stringify(doc), report = inspectOfficialCreateContract(doc, context);
    expect(report.declaredFields).toEqual(["auto_portrait_audit", "web_search", "output_format"]);
    expect(report).toMatchObject({ projectId: context.project_id, sessionId: context.avp_session_id });
    expect(Number.isFinite(Date.parse(report.checkedAt))).toBe(true);
    expect(JSON.stringify(doc)).toBe(before);
    expect(JSON.stringify(report)).not.toContain("context_ref");
    expect(JSON.stringify(report)).not.toContain("unrelated");
  });
  it.each([
    { ...document(), api_code: "other" }, { ...document(), operation: "query" },
    { ...document(), request_schema: true }, { ...document(), request_schema: { properties: [] } },
    { ...document(), request_schema: { properties: { prompt: {}, model_variant: false } } },
    { ...document(), request_schema: { ...document().request_schema, description: "x".repeat(512 * 1024) } },
  ])("rejects malformed or unbounded observations instead of saying features are unavailable", value => {
    expect(() => inspectOfficialCreateContract(value, context)).toThrow();
  });
  it("shows an unchecked state rather than a hardcoded claim about today's remote capabilities", () => {
    const html = renderToStaticMarkup(createElement(OfficialContractNotice, {}));
    expect(html).toContain("尚未检查当前官方接口字段");
    expect(html).toContain("检查连接与接口");
    expect(html).not.toContain("当前官方生成契约未明确开放");
  });
  it("labels observations, missing fields and the limits of a declaration", () => {
    const inspection = inspectOfficialCreateContract(document({ output_format: { enum: ["mp4"] } }), context);
    const html = renderToStaticMarkup(createElement(OfficialContractNotice, { inspection }));
    expect(html).toContain("顶层已声明：输出格式");
    expect(html).toContain("顶层未声明：自动图片审核、联网搜索");
    expect(html).toContain("不代表当前模型支持，也不代表支持 MOV");
    expect(html).toContain("不会关闭审核或改变规格");
  });

  it.each(["allOf", "local-reference"])("observes unconditional %s fields separately from literal top-level declarations", shape => {
    const schema: Record<string, any> = { allOf: [{ properties: document().request_schema.properties }, { properties: { web_search: { type: "boolean" } } }] };
    if (shape === "local-reference") { schema.$defs = { base: schema.allOf[0], option: schema.allOf[1] }; schema.allOf = [{ $ref: "#/$defs/base" }, { $ref: "#/$defs/option" }]; }
    const doc = { ...document(), request_schema: schema }, before = JSON.stringify(doc);
    const inspection = inspectOfficialCreateContract(doc, context);
    expect(inspection.declaredFields).toEqual([]);
    expect(inspection).toMatchObject({ requestProjection: { status: "resolved", declaredFields: ["web_search"] } });
    expect(JSON.stringify(doc)).toBe(before);
    expect(JSON.stringify(inspection)).not.toMatch(/request_schema|context_ref|\$defs|allOf/);
    const html = renderToStaticMarkup(createElement(OfficialContractNotice, { inspection }));
    expect(html).toContain("无条件入口已声明：联网搜索");
    expect(html).toContain("不代表参数值、模型或权限已通过");
  });
  it("does not elevate conditional or nested lookalike fields into an unconditional entry point", () => {
    const doc = document({ options: { type: "object", properties: { web_search: {} } } }) as Record<string, any>;
    doc.request_schema.anyOf = [{ properties: { auto_portrait_audit: {} } }, { properties: { output_format: {} } }];
    const inspection = inspectOfficialCreateContract(doc, context);
    expect(inspection).toMatchObject({ declaredFields: [], requestProjection: { status: "resolved", declaredFields: [] } });
  });
  it.each(["conflicting", "remote-reference", "property-reference", "cyclic"])("shows an unresolved %s projection rather than claiming a field is absent", problem => {
    const doc = document({ web_search: {} }) as Record<string, any>;
    if (problem === "conflicting") doc.request_schema.allOf = [{ properties: { web_search: { const: true } } }];
    if (problem === "remote-reference") doc.request_schema.$ref = "https://not-fetched.invalid/schema";
    if (problem === "property-reference") doc.request_schema.properties.web_search = { $ref: "#/$defs/flag" };
    if (problem === "cyclic") { doc.request_schema.$defs = { loop: { $ref: "#/$defs/loop" } }; doc.request_schema.$ref = "#/$defs/loop"; }
    const inspection = inspectOfficialCreateContract(doc, context);
    expect(inspection).toMatchObject({ declaredFields: ["web_search"], requestProjection: { status: "unresolved" } });
    expect((inspection as any).requestProjection).not.toHaveProperty("declaredFields");
    const html = renderToStaticMarkup(createElement(OfficialContractNotice, { inspection }));
    expect(html).toContain("无条件入口未能安全核对");
    expect(html).not.toContain("无条件入口未声明");
  });

  it.each([
    { problem: "conflicting", reason: "conflicting-declaration", label: "同一字段存在不同的无条件声明" },
    { problem: "reference", reason: "unsupported-reference", label: "含当前适配器无法安全解析的引用" },
    { problem: "cyclic", reason: "reference-cycle", label: "声明包含循环引用" },
    { problem: "opaque", reason: "opaque-property", label: "字段包含尚不能无歧义投影的引用或组合" },
    { problem: "pattern", reason: "unsupported-keyword", keyword: "pattern", label: "含当前适配器暂不支持的约束" },
    { problem: "private-keyword", reason: "unsupported-keyword", label: "含当前适配器暂不支持的约束" },
    { problem: "dialect", reason: "unsupported-dialect", label: "声明使用的契约版本暂不支持" },
    { problem: "format", reason: "unsupported-format", label: "含当前适配器暂不支持的格式约束" },
    { problem: "limit", reason: "resource-limit", label: "声明超过本地安全解析限额" },
    { problem: "invalid", reason: "invalid-schema", label: "声明结构无法安全识别" },
    { problem: "impossible", reason: "unsatisfiable-root", label: "无条件声明明确禁止该请求" },
  ])("gives a bounded $problem reason without leaking raw schema or relaxing the gate", ({ problem, reason, keyword, label }) => {
    const doc = document() as Record<string, any>;
    const privateValue = "SECRET_SCHEMA_CONTENT_9e84";
    doc.request_schema.description = privateValue;
    if (problem === "conflicting") doc.request_schema.allOf = [{ properties: { prompt: { const: privateValue } } }];
    if (problem === "reference") doc.request_schema.properties.prompt.$ref = `https://not-fetched.invalid/${privateValue}`;
    if (problem === "cyclic") { doc.request_schema.$defs = { [privateValue]: { $ref: `#/$defs/${privateValue}` } }; }
    if (problem === "opaque") doc.request_schema.properties.prompt.anyOf = [{ const: privateValue }, { default: privateValue }];
    if (problem === "pattern") doc.request_schema.properties.prompt.pattern = privateValue;
    if (problem === "private-keyword") doc.request_schema.properties.prompt[privateValue] = privateValue;
    if (problem === "dialect") doc.request_schema.$schema = `https://not-fetched.invalid/${privateValue}`;
    if (problem === "format") doc.request_schema.properties.prompt.format = privateValue;
    if (problem === "limit") doc.request_schema.$defs = Object.fromEntries(Array.from({ length: 4097 }, (_, i) => [`${privateValue}${i}`, true]));
    if (problem === "invalid") doc.request_schema.properties[privateValue] = 123;
    if (problem === "impossible") doc.request_schema.allOf = [false];
    const before = JSON.stringify(doc), inspection = inspectOfficialCreateContract(doc, context);
    expect(officialRequestProperties(doc.request_schema)).toBeNull();
    expect(inspection.requestProjection).toEqual({ status: "unresolved", issue: { reason, ...(keyword ? { keyword } : {}),
      ...(problem === "opaque" ? { field: "prompt", construct: "anyOf-branches" } : {}) } });
    const html = renderToStaticMarkup(createElement(OfficialContractNotice, { inspection }));
    expect(html).toContain(label);
    expect(html).not.toContain("无条件入口未声明");
    for (const output of [JSON.stringify(inspection), html]) {
      expect(output).not.toContain(privateValue);
      expect(output).not.toContain("not-fetched.invalid");
      expect(output).not.toContain("request_schema");
    }
    expect(JSON.stringify(doc)).toBe(before);
  });
});
