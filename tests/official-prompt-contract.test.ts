import { describe, expect, it } from "vitest";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { context, job, model, properties } from "./official-mcp-fixture";

function example(kind: "video" | "image") {
  const directory: any = structuredClone(model), task = job();
  if (kind === "image") {
    directory.model_name = "GPT Image 2 稳定版";
    directory.model_variant = "fixture-image:txt2img";
    directory.function_list[0].inner_task_type = "txt2img";
    delete directory.function_list[0].outputConfig.auto_portrait_audit;
    directory.agent_schema.params.image_generation_numbers = { supported: true, options: [1] };
    Object.assign(task.parameters, { mode: "image-generation", modelName: directory.model_name, smartBalance: false });
  }
  const fields = { ...properties, image_generation_numbers: {} };
  return { directory, task, fields, plan: () => planOfficialJob(task, context, [directory], fields) };
}

describe.each(["video", "image"] as const)("official %s prompt slot equivalence before upload", kind => {
  it("enforces the model prompt maximum even when the request schema is looser", () => {
    const h = example(kind); h.task.promptSnapshot = "一二三四五六";
    h.directory.agent_schema.input_slots[0].max_length = 5;
    const before = structuredClone({ task: h.task, directory: h.directory });
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("长度") });
    expect({ task: h.task, directory: h.directory }).toEqual(before);
  });
  it("enforces the explicit model minimum instead of sending a known short prompt", () => {
    const h = example(kind); h.task.promptSnapshot = "三字词";
    h.directory.agent_schema.input_slots[0].min_length = 4;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("长度") });
  });
  it("counts supplementary Unicode as one character and preserves whitespace exactly", () => {
    const h = example(kind); h.task.promptSnapshot = " 😀甲 ";
    h.directory.agent_schema.input_slots[0].max_length = 4;
    h.fields.prompt = { type: "string", maxLength: 4 };
    expect(h.plan()).toMatchObject({ supported: true, body: { prompt: " 😀甲 " } });
  });
  it("still rejects one more Unicode code point without truncating the prompt", () => {
    const h = example(kind); h.task.promptSnapshot = "😀甲乙";
    h.directory.agent_schema.input_slots[0].max_length = 2;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("长度") });
    expect(h.task.promptSnapshot).toBe("😀甲乙");
  });
  it.each([
    { max_length: "10" }, { max_length: -1 }, { max_length: 1.5 }, { max_length: null },
    { min_length: Number.NaN }, { min_length: 5, max_length: 4 },
  ])("refuses malformed model bounds without treating them as defaults %#", bounds => {
    const h = example(kind); Object.assign(h.directory.agent_schema.input_slots[0], bounds);
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("契约") });
  });
  it.each(["missing", "duplicate", "null-entry"])("refuses a %s prompt declaration without throwing", problem => {
    const h = example(kind), slots = h.directory.agent_schema.input_slots;
    if (problem === "missing") slots.shift();
    else if (problem === "duplicate") slots.push({ slot: "prompt", max_length: 1 });
    else slots.push(null);
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("契约") });
  });
  it("honors a stricter request bound without rewriting either contract", () => {
    const h = example(kind); h.task.promptSnapshot = "一二三四";
    h.directory.agent_schema.input_slots[0].max_length = 10;
    h.fields.prompt = { type: "string", maxLength: 3 };
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("长度") });
  });
  it("does not invent a limit when the two contracts declare none", () => {
    const h = example(kind); h.task.promptSnapshot = "  原提示词😀\r\n".repeat(120);
    expect(h.plan()).toMatchObject({ supported: true, body: { prompt: h.task.promptSnapshot } });
  });
});
