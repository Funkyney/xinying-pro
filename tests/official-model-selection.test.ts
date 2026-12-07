import { describe, expect, it } from "vitest";
import { officialModelCandidates } from "../src/main/official-mcp/model-selection";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { inspectOfficialModelContract } from "../src/main/official-mcp/model-inspection";
import { context, job, model, properties, reference } from "./official-mcp-fixture";

const variant = (suffix: string, patch: Record<string, unknown> = {}) => {
  const value = structuredClone(model);
  value.model_variant = `catalog-declared-provider:${suffix}`;
  value.function_list[0].inner_task_type = suffix;
  return { ...value, ...patch };
};

describe("one declared model/mode selection for official execution and inspection", () => {
  it.each([false, true])("prefers a declared text2video variant over optional reference siblings, reversed=%s", reversed => {
    const text = variant("text2video"), catalog = reversed ? [text, model] : [model, text];
    const task = job(); task.parameters.mode = "text-to-video";
    const before = structuredClone({ task, catalog });
    const result = planOfficialJob(task, context, catalog, properties);
    expect(result).toMatchObject({ supported: true, body: { model_variant: text.model_variant, prompt: task.promptSnapshot } });
    if (result.supported) { expect(result.body).not.toHaveProperty("text"); expect(result.body).not.toHaveProperty("input"); }
    expect(inspectOfficialModelContract({ id: "local", modelName: model.model_name, mode: "text-to-video" }, catalog).modelVariant).toBe(text.model_variant);
    expect({ task, catalog }).toEqual(before);
  });
  it("does not fall back to a sibling if the explicit text variant has incompatible parameters", () => {
    const text = variant("text2video"); text.agent_schema.params.resolution.options = ["4k"];
    const task = job(); task.parameters.mode = "text-to-video";
    expect(planOfficialJob(task, context, [model, text], properties).supported).toBe(false);
  });
  it("does not accept a malformed explicit text function or invent its function contract", () => {
    const text = variant("text2video"); text.function_list[0].inner_task_type = "reference2video";
    const task = job(); task.parameters.mode = "text-to-video";
    expect(planOfficialJob(task, context, [model, text], properties).supported).toBe(false);
    expect(inspectOfficialModelContract({ id: "local", modelName: model.model_name, mode: "text-to-video" }, [model, text]).modelVariant).toBeNull();
  });
  it("rejects duplicate text variants rather than choosing the first or another mode", () => {
    const text = variant("text2video"), other = { ...text, model_variant: "another-provider:text2video" };
    const task = job(); task.parameters.mode = "text-to-video";
    for (const catalog of [[model, text, other], [other, text, model]]) {
      expect(planOfficialJob(task, context, catalog, properties).supported).toBe(false);
      expect(inspectOfficialModelContract({ id: "local", modelName: model.model_name, mode: "text-to-video" }, catalog).modelVariant).toBeNull();
    }
  });
  it("keeps the exact edition and does not use another edition's text variant", () => {
    const overseas = variant("text2video", { model_name: `${model.model_name}(海外版)` });
    const task = job(); task.parameters.mode = "text-to-video";
    expect(planOfficialJob(task, context, [overseas], properties).supported).toBe(false);
    expect(planOfficialJob(task, context, [model, overseas], properties)).toMatchObject({ supported: true, body: { model_variant: model.model_variant } });
    task.parameters.modelName = overseas.model_name;
    expect(planOfficialJob(task, context, [model, overseas], properties)).toMatchObject({ supported: true, body: { model_variant: overseas.model_variant } });
  });
  it("does not relax portrait audit, source-material, or request-option gates", () => {
    const text = variant("text2video"), task = job(); task.parameters.mode = "text-to-video";
    task.parameters.networkEnabled = true;
    expect(planOfficialJob(task, context, [model, text], properties).supported).toBe(false);
    task.parameters.networkEnabled = false; task.references = [reference("original")];
    expect(planOfficialJob(task, context, [model, text], properties).supported).toBe(false);
    expect(task.parameters.autoPortraitAudit).toBe(true);
  });
  it("retains single optional-reference prompt-only compatibility but not ambiguous alternatives", () => {
    const task = job(); task.parameters.mode = "text-to-video";
    expect(planOfficialJob(task, context, [model], properties).supported).toBe(true);
    expect(planOfficialJob(task, context, [model, variant("unrecognized-mode")], properties).supported).toBe(false);
  });
  it.each([
    ["reference-to-video", "reference2video"], ["image-to-video", "img2video"],
    ["first-last-frame", "start-end2video"], ["image-generation", "txt2img"],
  ])("uses only the exact catalog variant for %s", (mode, suffix) => {
    const selected = variant(suffix), catalog = [variant("text2video"), selected];
    expect(officialModelCandidates(catalog, model.model_name, mode)).toEqual([selected]);
  });
  it("does not treat an unrecognized local mode as permission to choose any variant", () => {
    expect(officialModelCandidates([model], model.model_name, "future-mode")).toEqual([]);
  });
});
