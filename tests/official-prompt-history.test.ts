import { describe, expect, it } from "vitest";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { officialRequestProperties, preflightOfficialRequest } from "../src/main/official-mcp/request-contract";
import { context, job, model, properties } from "./official-mcp-fixture";

// These successful-path documents are explicitly SYNTHETIC. The current live
// field-name observation does not declare `text`; it is tested as a rejection.
function example(kind: "video" | "image") {
  const directory = structuredClone(model) as any, task = job();
  if (kind === "image") {
    directory.model_name = "GPT Image 2 稳定版"; directory.model_variant = "synthetic:txt2img";
    directory.function_list[0].inner_task_type = "txt2img";
    directory.agent_schema.params.image_generation_numbers = { supported: true, options: [1] };
    Object.assign(task.parameters, { mode: "image-generation", modelName: directory.model_name, smartBalance: false });
  }
  const fields: Record<string, any> = { ...properties, prompt: { type: "string" }, text: { type: "string" }, image_generation_numbers: {} };
  return { task, directory, fields, plan: (input = fields) => planOfficialJob(task, context, [directory], input) };
}

describe.each(["video", "image"] as const)("official %s prompt/history fidelity", kind => {
  it.each(["  原文前后空白  ", "图1：陶瓷杯。\r\n图2：餐桌。\n", "😀光线 e\u0301 中文", "第一镜头\n\n第二镜头"])("mirrors exactly, without trimming or Unicode normalization: %j", prompt => {
    const h = example(kind); h.task.promptSnapshot = prompt;
    const before = structuredClone({ task: h.task, directory: h.directory, fields: h.fields });
    expect(h.plan()).toMatchObject({ supported: true, body: { prompt, text: prompt } });
    expect({ task: h.task, directory: h.directory, fields: h.fields }).toEqual(before);
  });
  it("does not claim a prompt-only declaration preserves frontend history", () => {
    const h = example(kind); delete h.fields.text;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("prompt/text") });
  });
  it("accepts explicitly declared boolean-true schemas without applying defaults", () => {
    const h = example(kind); h.fields.prompt = true; h.fields.text = true;
    expect(h.plan()).toMatchObject({ supported: true, body: { prompt: h.task.promptSnapshot, text: h.task.promptSnapshot } });
  });
  it("preserves an unconditional root text declaration through allOf and a local reference", () => {
    const h = example(kind), roots = { ...h.fields }; delete roots.text;
    const schema = { type: "object", properties: roots, definitions: { history: { properties: { text: { type: "string" } } } },
      allOf: [{ $ref: "#/definitions/history" }] };
    const projected = officialRequestProperties(schema), plan = h.plan(projected!);
    expect(projected).not.toBeNull(); expect(plan).toMatchObject({ supported: true, body: { text: h.task.promptSnapshot } });
    if (plan.supported) expect(preflightOfficialRequest(schema, plan.body, plan.materials)).toBeNull();
  });
  it("does not treat permissive unknown fields as an explicit history entrance", () => {
    const h = example(kind), roots = { ...h.fields }; delete roots.text;
    const projected = officialRequestProperties({ properties: roots, additionalProperties: true });
    expect(h.plan(projected!)).toMatchObject({ supported: false, reason: expect.stringContaining("prompt/text") });
  });
  it("does not promote a history field from an optional schema branch", () => {
    const h = example(kind), roots = { ...h.fields }; delete roots.text;
    const projected = officialRequestProperties({ properties: roots, anyOf: [{ properties: { text: { type: "string" } } }, {}] });
    expect(h.plan(projected!)).toMatchObject({ supported: false, reason: expect.stringContaining("prompt/text") });
  });
  it("does not use an inherited history property as an own API declaration", () => {
    const h = example(kind), roots = { ...h.fields }; delete roots.text;
    expect(h.plan(Object.assign(Object.create({ text: {} }), roots))).toMatchObject({ supported: false, reason: expect.stringContaining("prompt/text") });
  });
  it.each([false, null, [], "string"])("rejects an unusable history declaration: %j", text => {
    const h = example(kind); h.fields.text = text;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("prompt/text") });
  });
  it("does not promote an optional nested text field to the root request", () => {
    const h = example(kind), roots = { ...h.fields }; delete roots.text;
    const projected = officialRequestProperties({ properties: { ...roots, document: { type: "object", properties: { text: { type: "string" } } } } });
    expect(projected).not.toBeNull(); expect(h.plan(projected!)).toMatchObject({ supported: false, reason: expect.stringContaining("prompt/text") });
  });
  it("does not apply an upstream history default instead of the approved prompt", () => {
    const h = example(kind); h.fields.text.default = "This must not replace the director's text";
    expect(h.plan()).toMatchObject({ supported: true, body: { prompt: h.task.promptSnapshot, text: h.task.promptSnapshot } });
    expect(h.fields.text.default).toContain("must not replace");
  });
  it.each([{ type: "number" }, { const: "different text" }, { type: "string", maxLength: 1 }])("validates the mirrored string against the complete original text constraint: %j", restriction => {
    const h = example(kind); h.fields.text = restriction;
    const plan = h.plan(); expect(plan.supported).toBe(true); if (!plan.supported) return;
    const schema = { type: "object", properties: h.fields, additionalProperties: false };
    expect(preflightOfficialRequest(schema, plan.body, plan.materials)).not.toBeNull();
    expect(plan.body.text).toBe(h.task.promptSnapshot);
  });
});
