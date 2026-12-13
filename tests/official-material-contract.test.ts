import { describe, expect, it } from "vitest";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { officialImageUploadIssue, officialMaterialContractFailure, officialMaterialUploadFailure } from "../src/main/official-mcp/material-contract";
import { context, job, model, properties, reference } from "./official-mcp-fixture";

function example(kind: "video" | "image") {
  const directory: any = structuredClone(model), task = job();
  if (kind === "image") {
    directory.model_name = "GPT Image 2 稳定版";
    directory.model_variant = "fixture-image:txt2img";
    directory.function_list[0].inner_task_type = "txt2img";
    directory.agent_schema.params.image_generation_numbers = { supported: true, options: [1] };
    Object.assign(task.parameters, { mode: "image-generation", modelName: directory.model_name, smartBalance: false });
  }
  task.references = [reference("first"), reference("second")];
  task.parameters.materialOrder = ["reference:second", "reference:first"];
  const fields = { ...properties, image_generation_numbers: {}, auto_portrait_audit: {} };
  const slot = directory.agent_schema.input_slots.find((item: any) => item.slot === "image");
  const rule = directory.function_list[0].inputConfig.imageValidation;
  return { directory, task, slot, rule, plan: () => planOfficialJob(task, context, [directory], fields) };
}

describe("image picker preflight is directory evidence, not file authorization", () => {
  it("explains unverifiable uploads without rejecting text-only selection or guessing a size", () => {
    const h = example("image");
    expect(officialImageUploadIssue([h.directory], h.directory.model_name)).toBeUndefined();
    delete h.rule.maxSize;
    expect(officialImageUploadIssue([h.directory], h.directory.model_name)).toContain("上传限制");
    expect(officialImageUploadIssue([], h.directory.model_name)).toContain("唯一确认");
    expect(officialImageUploadIssue([h.directory, structuredClone(h.directory)], h.directory.model_name)).toContain("唯一确认");
  });
  it("does not mistake a declared minimum upload size for an unusable model, but checks actual originals", () => {
    const h = example("image"); h.rule.minSize = .25;
    expect(officialImageUploadIssue([h.directory], h.directory.model_name)).toBeUndefined();
    expect(officialMaterialUploadFailure({ name: "tiny.png", fileSize: 100 }, h.rule)).toContain("小于");
    expect(officialMaterialUploadFailure({ name: "valid.PNG", fileSize: 256 * 1024 }, h.rule)).toBeNull();
    h.rule.minSize = h.rule.maxSize + 1;
    expect(officialImageUploadIssue([h.directory], h.directory.model_name)).toContain("上传限制");
  });
});

describe("declared material slot dependencies", () => {
  const slots = () => [{ slot: "prompt", required: true }, { slot: "firstFrame", max_count: 1 }, { slot: "tailFrame", max_count: 1, requires: "firstFrame" }];
  it("requires the first frame only when its dependent tail frame is actually present", () => {
    expect(officialMaterialContractFailure(slots(), [])).toBeNull();
    expect(officialMaterialContractFailure(slots(), [{ slot: "firstFrame" }])).toBeNull();
    expect(officialMaterialContractFailure(slots(), [{ slot: "tailFrame" }])).toContain("firstFrame");
    expect(officialMaterialContractFailure(slots(), [{ slot: "tailFrame" }, { slot: "firstFrame" }])).toBeNull();
    expect(officialMaterialContractFailure(slots(), [{ slot: "firstFrame" }, { slot: "firstFrame" }])).toContain("数量");
  });
  it.each([null, "", " firstFrame", "missing", "tailFrame", "prompt", ["firstFrame"]])("rejects malformed or unresolved dependency %#", requires => {
    const value: any = slots(); value[2].requires = requires;
    expect(officialMaterialContractFailure(value, [])).toContain("契约");
  });
});

describe.each(["video", "image"] as const)("official %s material contract before upload", kind => {
  it.each([false, true])("rejects duplicate image slots independently of declaration order: reversed=%s", reversed => {
    const h = example(kind), slots = h.directory.agent_schema.input_slots;
    slots.push({ slot: "image", max_count: 1 });
    if (reversed) slots.reverse();
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("契约") });
  });
  it.each([
    { max_count: "30" }, { max_count: null }, { max_count: -1 }, { max_count: 1.5 },
    { max_count: Infinity }, { max_count: Number.NaN }, { min_count: "1" }, { min_count: -1 },
    { min_count: Number.NaN }, { min_count: 4, max_count: 3 }, { required: "true" },
  ])("rejects malformed material count or required declarations %#", limits => {
    const h = example(kind); Object.assign(h.slot, limits);
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("契约") });
  });
  it("enforces an explicitly declared material minimum", () => {
    const h = example(kind); h.slot.min_count = 3;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("数量") });
  });
  it("enforces zero as a valid maximum instead of treating it as absent", () => {
    const h = example(kind); h.slot.max_count = 0;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("数量") });
  });
  it("keeps the exact approved order and references when both bounds are satisfied", () => {
    const h = example(kind); Object.assign(h.slot, { min_count: 2, max_count: 2, required: true });
    const before = structuredClone({ task: h.task, directory: h.directory });
    const result = h.plan();
    expect(result).toMatchObject({ supported: true, body: { auto_portrait_audit: true } });
    expect(result.supported && result.materials.map(item => item.reference?.id)).toEqual(["second", "first"]);
    expect({ task: h.task, directory: h.directory }).toEqual(before);
  });
  it.each([Infinity, Number.NaN, 0, -1, "30", undefined])("rejects an invalid upload size declaration %#", maxSize => {
    const h = example(kind); h.rule.maxSize = maxSize;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("上传限制") });
  });
  it.each([{ formats: [] }, { formats: ["png", null] }, { formats: [1, "png"] }])("rejects malformed upload format declarations %#", ({ formats }) => {
    const h = example(kind); h.rule.formats = formats;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("上传限制") });
  });
  it.each([0, -1, Number.NaN, 1.5])("rejects invalid local file size metadata before upload %#", fileSize => {
    const h = example(kind); h.task.references[0].fileSize = fileSize;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("文件大小") });
  });
  it("allows an exact fractional-MiB upload limit without rounding or changing the file", () => {
    const h = example(kind); h.rule.maxSize = 0.5; h.task.references[0].fileSize = 512 * 1024;
    expect(h.plan()).toMatchObject({ supported: true });
    h.task.references[0].fileSize++;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("单文件") });
  });
  it("accepts WebP only when the selected official model explicitly declares that format, without conversion", () => {
    const h = example(kind), item = h.task.references[0];
    item.name = "person.WEBP"; item.filePath = "/unused/person.WEBP"; item.mimeType = "image/webp";
    const before = structuredClone(h.task);
    expect(h.plan()).toMatchObject({ supported: false });
    h.rule.formats.push("webp");
    const planned = h.plan();
    expect(planned).toMatchObject({ supported: true });
    expect(planned.supported && planned.materials.find(material => material.reference?.id === item.id)?.reference).toEqual(item);
    expect(h.task).toEqual(before);
  });
});

describe.each(["video", "audio"] as const)("official reference-to-video %s slot", media => {
  function setup() {
    const h = example("video");
    h.task.references = [reference("first", media), reference("second", media)];
    return { ...h, mediaSlot: h.directory.agent_schema.input_slots.find((slot: any) => slot.slot === media),
      mediaRule: h.directory.function_list[0].inputConfig[`${media}Validation`],
      plan: () => planOfficialJob(h.task, context, [h.directory], { ...properties, auto_portrait_audit: {} }, new Set(["first", "second"])) };
  }
  it("preserves the approved order for a valid media-specific contract", () => {
    const h = setup(), result = h.plan();
    expect(result.supported && result.materials.map(item => [item.slot, item.reference?.id])).toEqual([[media, "second"], [media, "first"]]);
  });
  it("enforces the selected media slot minimum", () => {
    const h = setup(); h.mediaSlot.min_count = 3;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("数量") });
  });
  it("rejects a damaged media-specific format list", () => {
    const h = setup(); h.mediaRule.formats.push(null);
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("上传限制") });
  });
  it("rejects an unbounded non-finite upload maximum", () => {
    const h = setup(); h.mediaRule.maxSize = Infinity;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("上传限制") });
  });
  it("enforces the original 500-MiB local hard limit even if the model is looser", () => {
    const h = setup(); h.mediaRule.maxSize = 1000; h.task.references[0].fileSize = 500 * 1024 * 1024 + 1;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("单文件") });
  });
  it("uses the declared official uploader cap for explicit null, never for absent model fields", () => {
    const h = setup(); h.mediaRule.maxSize = null;
    h.task.references[0].fileSize = 500 * 1024 * 1024;
    expect(h.plan()).toMatchObject({ supported: true });
    h.task.references[0].fileSize++;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("单文件") });
    h.task.references[0].fileSize = 1024; delete h.mediaRule.maxSize;
    expect(h.plan()).toMatchObject({ supported: false, reason: expect.stringContaining("上传限制") });
  });
});
