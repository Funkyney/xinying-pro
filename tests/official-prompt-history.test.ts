import { describe, expect, it } from "vitest";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { officialRequestProperties, preflightOfficialRequest } from "../src/main/official-mcp/request-contract";
import { context, job, model, properties } from "./official-mcp-fixture";

function example(kind: "video" | "image") {
  const directory = structuredClone(model) as any, task = job();
  if (kind === "image") {
    directory.model_name = "GPT Image 2 稳定版"; directory.model_variant = "synthetic:txt2img";
    directory.function_list[0].inner_task_type = "txt2img";
    delete directory.function_list[0].outputConfig.auto_portrait_audit;
    directory.agent_schema.params.image_generation_numbers = { supported: true, options: [1] };
    Object.assign(task.parameters, { mode: "image-generation", modelName: directory.model_name, smartBalance: false });
  }
  const fields: Record<string, any> = { ...properties, prompt: { type: "string" }, image_generation_numbers: {} };
  delete fields.text;
  return { task, directory, fields, plan: (input = fields) => planOfficialJob(task, context, [directory], input) };
}
describe.each(["video", "image"] as const)("official %s canonical prompt/history fidelity", kind => {
  it.each(["  原文前后空白  ", "图1：陶瓷杯。\r\n图2：餐桌。\n", "😀光线 e\u0301 中文", "第一镜头\n\n第二镜头"])("transports raw prompt without trimming/normalization: %j", prompt => {
    const h = example(kind); h.task.promptSnapshot = prompt;
    const before = structuredClone({ task: h.task, directory: h.directory, fields: h.fields });
    const plan = h.plan(); expect(plan).toMatchObject({ supported: true, body: { prompt } });
    if (plan.supported) { expect(plan.body).not.toHaveProperty("text"); expect(plan.body).not.toHaveProperty("input"); }
    expect({ task: h.task, directory: h.directory, fields: h.fields }).toEqual(before);
  });
  it("accepts a prompt-only declaration", () => {
    const h = example(kind); expect(h.plan()).toMatchObject({ supported: true, body: { prompt: h.task.promptSnapshot } });
  });
  it("accepts a boolean-true prompt schema without applying defaults", () => {
    const h = example(kind); h.fields.prompt = true;
    expect(h.plan()).toMatchObject({ supported: true, body: { prompt: h.task.promptSnapshot } });
  });
  it("does not send an optional alias declared via allOf and a local reference", () => {
    const h = example(kind);
    const schema = { type: "object", properties: h.fields, definitions: { history: { properties: { text: { type: "string" } } } },
      allOf: [{ $ref: "#/definitions/history" }] };
    const projected = officialRequestProperties(schema), plan = h.plan(projected!);
    expect(plan.supported).toBe(true);
    if (plan.supported) { expect(plan.body).not.toHaveProperty("text"); expect(preflightOfficialRequest(schema, plan.body, plan.materials)).toBeNull(); }
  });
  it("does not use permissive unknown properties as a missing prompt declaration", () => {
    const h = example(kind), roots = { ...h.fields }; delete roots.prompt;
    const projected = officialRequestProperties({ properties: roots, additionalProperties: true });
    expect(h.plan(projected!)).toMatchObject({ supported: false, reason: kind === "image" ? "官方生成接口缺少图片模型或提示词入口" : "官方生成接口参数契约不完整" });
  });
  it("does not promote a prompt from an optional schema branch", () => {
    const h = example(kind), roots = { ...h.fields }; delete roots.prompt;
    const projected = officialRequestProperties({ properties: roots, anyOf: [{ properties: { prompt: { type: "string" } } }, {}] });
    expect(h.plan(projected!)).toMatchObject({ supported: false });
  });
  it("does not use an inherited prompt declaration", () => {
    const h = example(kind), roots = { ...h.fields }; delete roots.prompt;
    expect(h.plan(Object.assign(Object.create({ prompt: {} }), roots))).toMatchObject({ supported: false });
  });
  it.each([false, null, [], "string"])("rejects unusable canonical prompt declaration %j", prompt => {
    const h = example(kind); h.fields.prompt = prompt;
    expect(h.plan()).toMatchObject({ supported: false });
  });
  it("does not promote nested prompt/text fields to the root", () => {
    const h = example(kind), roots = { ...h.fields }; delete roots.prompt;
    const projected = officialRequestProperties({ properties: { ...roots, document: { type: "object", properties: { prompt: {}, text: {} } } } });
    expect(h.plan(projected!)).toMatchObject({ supported: false });
  });
  it("never applies a default instead of the approved prompt", () => {
    const h = example(kind); h.fields.prompt.default = "Not the approved text";
    expect(h.plan()).toMatchObject({ supported: true, body: { prompt: h.task.promptSnapshot } });
    expect(h.fields.prompt.default).toBe("Not the approved text");
  });
  it.each([{ type: "number" }, { const: "different text" }, { type: "string", maxLength: 1 }])("retains full original prompt constraint %j", restriction => {
    const h = example(kind); h.fields.prompt = restriction;
    const plan = h.plan();
    if (plan.supported) expect(preflightOfficialRequest({ type: "object", properties: h.fields }, plan.body, plan.materials)).not.toBeNull();
    else expect(plan.reason).toBeTruthy();
  });
});
