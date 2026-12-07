import { describe, expect, it } from "vitest";
import { verifiedOfficialOptionProperty, requiredVerifiedOptionReadback, verifiedOptionReadbackFailure } from "../src/main/official-mcp/verified-generation-options";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { preflightOfficialRequest } from "../src/main/official-mcp/request-contract";
import { context, job, model, properties, reference } from "./official-mcp-fixture";

// Synthetic receipts using paths witnessed in the two authorized Dec 2 MCP
// submissions. No user images, URLs, credentials or real task IDs are fixtures.
const receipt = (enabled: unknown = true) => ({ data: { data: { auto_portrait_audit: { enabled },
  task_data: { input_params: { auto_portrait_audit: enabled, output_format: "mov" } } } } });
describe("narrowly scoped live-verified official options", () => {
  it.each([model.model_variant, "dreamina-seedance-2-5-260628:reference2video"])("uses observed audit mapping only for verified %s", variant => {
    expect(verifiedOfficialOptionProperty({}, { model_variant: variant }, "auto_portrait_audit", { supported: true })).toEqual({ type: "boolean" });
  });
  it.each(["other:reference2video", "doubao-seedance-2-5-next:reference2video", "doubao-seedance-2-5-260628:img2video"])("does not extrapolate evidence to %s", model_variant => {
    expect(verifiedOfficialOptionProperty({}, { model_variant }, "auto_portrait_audit", { supported: true })).toBeUndefined();
  });
  it.each([false, null, { const: false }, { type: "string" }])("never overwrites explicit request restriction %j", declaration => {
    expect(verifiedOfficialOptionProperty({ auto_portrait_audit: declaration }, model, "auto_portrait_audit", { supported: true })).toEqual(declaration);
  });
  it.each([undefined, null, {}, { supported: false }, { supported: "true" }])("still requires current official model support %j", capability => {
    expect(verifiedOfficialOptionProperty({}, model, "auto_portrait_audit", capability)).toBeUndefined();
  });
  it("does not promote the ignored root boolean or unsupported optimizer", () => {
    for (const name of ["web_search", "prompt_optimizer"]) expect(verifiedOfficialOptionProperty({}, model, name, { supported: true })).toBeUndefined();
  });
  it("limits the observed tools mapping to the two separately tested exact models and canonical shape", () => {
    const property = verifiedOfficialOptionProperty({}, model, "tools", { supported: true });
    expect(property).toMatchObject({ type: "array", minItems: 0, maxItems: 1, items: { additionalProperties: false } });
    expect(verifiedOfficialOptionProperty({}, { model_variant: "dreamina-seedance-2-5-260628:reference2video" }, "tools", { supported: true })).toEqual(property);
  });
  it.each([model.model_variant, "dreamina-seedance-2-5-260628:reference2video"])("limits format evidence to verified %s and current enum", model_variant => {
    const capability = { supported: true, options: ["mp4", "mov"] };
    expect(verifiedOfficialOptionProperty({}, { model_variant }, "output_format", capability))
      .toEqual({ type: "string", enum: ["mp4", "mov"] });
  });
  it.each(["doubao-seedance-2-5-flash-261115:reference2video", "other:reference2video", "doubao-seedance-2-5-260628:img2video"])("does not extrapolate format evidence to %s", model_variant => {
    expect(verifiedOfficialOptionProperty({}, { model_variant }, "output_format", { supported: true, options: ["mp4", "mov"] })).toBeUndefined();
  });
  it("allows an open incomplete schema but does not weaken a closed original schema", () => {
    const task = job({ references: [reference("a")] }), planned = planOfficialJob(task, context, [model], properties);
    expect(planned).toMatchObject({ supported: true, body: { prompt: task.promptSnapshot, auto_portrait_audit: true } });
    if (!planned.supported) return;
    expect(preflightOfficialRequest({ properties }, planned.body, planned.materials)).toBeNull();
    expect(preflightOfficialRequest({ properties, additionalProperties: false }, planned.body, planned.materials)).not.toBeNull();
    expect(planned.body).not.toHaveProperty("text"); expect(properties).not.toHaveProperty("auto_portrait_audit");
  });
  it("does not add unnecessary inferred audit controls to a text-only job", () => {
    const planned = planOfficialJob(job(), context, [model], properties);
    expect(planned.supported).toBe(true);
    if (planned.supported) expect(planned.body).not.toHaveProperty("auto_portrait_audit");
  });
  it("records only inferred option values for mandatory receipt confirmation", () => {
    expect(requiredVerifiedOptionReadback({ auto_portrait_audit: true, output_format: "mov", prompt: "raw", web_search: true }, { output_format: {} }))
      .toEqual({ auto_portrait_audit: true });
  });
  it("requires exact witnessed create and task-detail echoes", () => {
    const required = { auto_portrait_audit: true, output_format: "mov" };
    expect(verifiedOptionReadbackFailure(required, receipt(), "create")).toBeNull();
    expect(verifiedOptionReadbackFailure(required, { data: [{ input_params: { ...required } }] }, "task-detail")).toBeNull();
  });
  it("requires tools readback even after an explicit schema declaration", () => {
    expect(requiredVerifiedOptionReadback({ tools: [{ type: "web_search" }] }, { tools: {} })).toEqual({ tools: [{ type: "web_search" }] });
  });
  it.each(["create", "task-detail"] as const)("accepts canonical tools only at the witnessed %s input_params location", source => {
    const required = { tools: [{ type: "web_search" }] };
    const result = source === "create" ? { data: { data: { task_data: { input_params: structuredClone(required) } } } }
      : { data: [{ input_params: structuredClone(required) }] };
    expect(verifiedOptionReadbackFailure(required, result, source)).toBeNull();
    expect(verifiedOptionReadbackFailure(required, { tools: required.tools }, source)).toBe("missing");
  });
  it.each([null, [], true, "web_search", [{ type: "other" }], [{ type: "web_search", enabled: false }], [{ type: "web_search" }, { type: "web_search" }]].map(tools => [tools]))("rejects contradictory normalized tools %j even if audit echo is missing", tools => {
    const required = { auto_portrait_audit: true, tools: [{ type: "web_search" }] };
    expect(verifiedOptionReadbackFailure(required, { data: { data: { task_data: { input_params: { tools } } } } }, "create")).toBe("contradictory");
  });
  it("distinguishes missing tools from a contradictory null echo", () => {
    const required = { tools: [{ type: "web_search" }] };
    expect(verifiedOptionReadbackFailure(required, { data: [{ input_params: {} }] }, "task-detail")).toBe("missing");
    expect(verifiedOptionReadbackFailure(required, { data: [{ input_params: { tools: null } }] }, "task-detail")).toBe("contradictory");
  });
  it.each([false, "true", 1, null])("rejects contradictory create echo %j", enabled => {
    expect(verifiedOptionReadbackFailure({ auto_portrait_audit: true }, receipt(enabled), "create")).toBe("contradictory");
  });
  it("rejects conflicts between audit summary and normalized inputs", () => {
    const result = receipt(); result.data.data.task_data.input_params.auto_portrait_audit = false;
    expect(verifiedOptionReadbackFailure({ auto_portrait_audit: true }, result, "create")).toBe("contradictory");
  });
  it.each([{}, { nested: { auto_portrait_audit: true } }, { data: { auto_portrait_audit: true } }])("does not recursively guess missing echoes %j", result => {
    expect(verifiedOptionReadbackFailure({ auto_portrait_audit: true }, result, "create")).toBe("missing");
  });
  it("never treats a missing task-detail echo as a default or authorization", () => {
    expect(verifiedOptionReadbackFailure({ auto_portrait_audit: false }, { data: [{ input_params: {} }] }, "task-detail")).toBe("missing");
  });
  it.each([{ web_search: true }, { auto_portrait_audit: "true" }, { output_format: "avi" }, { tools: [null] }, { tools: [{ type: "other" }] }])("rejects malformed persisted readback requirements %j", required => {
    expect(verifiedOptionReadbackFailure(required, receipt(), "create")).toBe("contradictory");
  });
});
