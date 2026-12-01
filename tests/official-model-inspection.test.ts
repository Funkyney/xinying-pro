import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { inspectOfficialModelContract, officialModelCategory } from "../src/main/official-mcp/model-inspection";
import { inspectOfficialCreateContract } from "../src/main/official-mcp/contract-inspection";
import { OfficialContractNotice } from "../src/renderer/OfficialMcpSettings";
import { context, model, properties } from "./official-mcp-fixture";

const project = { id: "local-project", modelName: model.model_name, mode: "reference-to-video" as const };
describe("read-only model declarations, not execution permission", () => {
  it("distinguishes model support/default/options from create entry points without exposing raw metadata", () => {
    const source = structuredClone(model) as any;
    source.metadata = { credential: "fixture-only-never-expose" };
    const before = JSON.stringify(source), report = inspectOfficialModelContract(project, [source]);
    expect(report.modelVariant).toBe(model.model_variant);
    expect(report.features).toEqual([
      { field: "auto_portrait_audit", supported: true, defaultValue: false },
      { field: "web_search", supported: true, defaultValue: false },
      { field: "output_format", supported: true, defaultValue: "mp4", options: ["mp4", "mov"] },
      { field: "prompt_optimizer", supported: false },
      { field: "enhance_video_hd", supported: true, defaultValue: true },
      { field: "is_draft", supported: true },
    ]);
    expect(JSON.stringify(source)).toBe(before);
    expect(JSON.stringify(report)).not.toMatch(/credential|fixture-only|agent_schema|function_list|context_ref/);
    report.features[2].options!.push("not-a-real-format");
    expect(source.agent_schema.params.output_format.options).toEqual(["mp4", "mov"]);
  });
  it.each([[], [model, model], [{ ...model, model_name: "other" }], [{ ...model, model_variant: "different:img2video" }]].map(models => ({ models })))("does not choose an arbitrary or differently named model", ({ models }) => {
    expect(inspectOfficialModelContract(project, models)).toMatchObject({ modelVariant: null, features: [], unavailableReason: expect.any(String) });
  });
  it.each([
    { ...model, agent_schema: {} }, { ...model, function_list: [] },
    { ...model, function_list: [model.function_list[0], model.function_list[0]] },
    { ...model, model_variant: `${"a".repeat(200)}:reference2video` },
    { ...model, function_list: [{ inner_task_type: "reference2video", outputConfig: [] }] },
  ])("treats incomplete or ambiguous function contracts as unavailable", value => {
    expect(inspectOfficialModelContract(project, [value]).features).toEqual([]);
  });
  it.each([{}, [null], [{ type: "web_search", supported: true, default: false }, { type: "web_search", supported: false, default: true }]])("does not present an ambiguous tool list as a known network setting %#", toolList => {
    const source = structuredClone(model) as any;
    source.function_list[0].outputConfig.toolList = toolList;
    const before = structuredClone(source), report = inspectOfficialModelContract(project, [source]);
    expect(report.features.find(item => item.field === "web_search")).toEqual({ field: "web_search", supported: null });
    expect(source).toEqual(before);
  });
  it("keeps missing/invalid boolean declarations unknown, and bounds format data", () => {
    const source = structuredClone(model) as any;
    source.function_list[0].outputConfig = { auto_portrait_audit: { supported: "true", default: "yes" }, toolList: [{ type: "web_search", supported: true }, { type: "web_search", supported: true }] };
    source.agent_schema.params.output_format = { supported: true, default: "x".repeat(33), options: ["x".repeat(33)] };
    expect(inspectOfficialModelContract(project, [source]).features).toEqual([
      { field: "auto_portrait_audit", supported: null }, { field: "web_search", supported: null },
      { field: "output_format", supported: true }, { field: "prompt_optimizer", supported: null },
      { field: "enhance_video_hd", supported: null }, { field: "is_draft", supported: true },
    ]);
  });
  it("renders both sides of the declaration gap and never labels model support as route-ready", () => {
    const inspection = inspectOfficialCreateContract({ api_code: "t2v_session_task_create", operation: "create", request_schema: { properties } }, context);
    inspection.model = inspectOfficialModelContract(project, [model]);
    const html = renderToStaticMarkup(createElement(OfficialContractNotice, { inspection, selectedProjectId: project.id }));
    expect(html).toContain("联网搜索：模型声明支持；提交入口未声明");
    expect(html).toContain("自动图片审核：模型声明支持；提交入口未声明");
    expect(html).toContain("模型可选 mp4 / mov");
    expect(html).toContain("不是 AI 方案检查或提交许可");
    expect(html).toContain("不会自动采用模型默认值");
    const changed = renderToStaticMarkup(createElement(OfficialContractNotice, { inspection, selectedProjectId: "another-project" }));
    expect(changed).not.toContain("已保存工作台模型");
    expect(changed).toContain("顶层未声明");
  });
  it.each([
    ["image-generation", "图像生成"], ["text-to-video", "文生视频"], ["image-to-video", "首/尾帧生视频"],
    ["first-last-frame", "首/尾帧生视频"], ["reference-to-video", "参考生视频"],
  ])("uses the shared submission model category for %s", (mode, expected) => expect(officialModelCategory(mode)).toBe(expected));
});
