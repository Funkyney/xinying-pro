import { describe, expect, it } from "vitest";
import { inspectOfficialOptionTransmission } from "../src/main/official-mcp/option-transmission";
import { model, properties } from "./official-mcp-fixture";

function fixture() {
  const models = [structuredClone(model)];
  const document = { api_code: "t2v_session_task_create", operation: "create", request_schema: { type: "object", properties: structuredClone(properties) } };
  return { models, document, inspect: () => inspectOfficialOptionTransmission(model.model_name, "reference-to-video", models, document) };
}

describe("official option field transmission inspection", () => {
  it("distinguishes both live-verified switches from unverified field guesses", () => {
    const f = fixture(), before = structuredClone({ models: f.models, document: f.document });
    expect(f.inspect()).toEqual({ networkEnabled: { on: "verified-field", off: "verified-field" }, smartBalance: { on: "verified-field", off: "verified-field" } });
    expect(f.models).toEqual(before.models); expect(f.document).toEqual(before.document);
  });
  it("advertises declared boolean fields without inventing tools[] or an alias", () => {
    const f = fixture(); f.document.request_schema.properties.web_search = { type: "boolean" };
    f.document.request_schema.properties.enhance_video_hd = { type: "boolean" };
    expect(f.inspect()).toEqual({ networkEnabled: { on: "request-field", off: "request-field" }, smartBalance: { on: "request-field", off: "request-field" } });
  });
  it.each([false, true])("retains explicit const restriction %s", allowed => {
    const f = fixture(); f.document.request_schema.properties.web_search = { const: allowed };
    expect(f.inspect().networkEnabled).toEqual(allowed ? { on: "request-field", off: "unconfirmed" } : { on: "unconfirmed", off: "request-field" });
  });
  it("does not infer a boolean mapping from a string field or nested tools payload", () => {
    const f = fixture(); f.document.request_schema.properties.web_search = { type: "string" };
    f.document.request_schema.properties.tools = { type: "array", items: { type: "object", properties: { type: { const: "web_search" } } } };
    expect(f.inspect().networkEnabled).toEqual({ on: "unconfirmed", off: "unconfirmed" });
  });
  it("uses the separately verified overseas network evidence", () => {
    const f = fixture(); f.models[0].model_variant = "dreamina-seedance-2-5-260628:reference2video";
    expect(f.inspect().networkEnabled).toEqual({ on: "verified-field", off: "verified-field" });
  });
  it.each([false, { const: [] }, { type: "boolean" }])("retains a restrictive tools declaration %j", tools => {
    const f = fixture(); Object.assign(f.document.request_schema.properties, { tools });
    expect(f.inspect().networkEnabled.on).toBe("unconfirmed");
  });
  it("refuses malformed and duplicate tool declarations, even when their defaults agree", () => {
    const f = fixture(), tools = f.models[0].function_list[0].outputConfig.toolList;
    tools.push(structuredClone(tools[0]));
    expect(f.inspect().networkEnabled).toEqual({ on: "unconfirmed", off: "unconfirmed" });
  });
  it("does not pick one of two model matches", () => {
    const f = fixture(); f.models.push(structuredClone(model));
    expect(f.inspect().smartBalance).toEqual({ on: "unconfirmed", off: "unconfirmed" });
  });
  it("does not turn unknown or conflicting defaults into an equivalent omission", () => {
    const f = fixture();
    (f.models[0].function_list[0].outputConfig.enhance_video_hd as Record<string, unknown>).default = "false";
    expect(f.inspect().smartBalance).toEqual({ on: "unconfirmed", off: "unconfirmed" });
    f.models[0].function_list[0].outputConfig.enhance_video_hd = { supported: false, default: true };
    expect(f.inspect().smartBalance).toEqual({ on: "unconfirmed", off: "unconfirmed" });
  });
  it("marks a documented fixed-off unavailable feature without claiming it can turn on", () => {
    const f = fixture();
    f.models[0].function_list[0].outputConfig.enhance_video_hd = { supported: false, default: false };
    expect(f.inspect().smartBalance).toEqual({ on: "unconfirmed", off: "declared-default" });
  });
  it.each([null, {}, { api_code: "other", operation: "create", request_schema: { properties } }])("retains catalog/request separation for invalid documents %#", document => {
    expect(inspectOfficialOptionTransmission(model.model_name, "reference-to-video", [model], document)).toEqual({
      networkEnabled: { on: "unconfirmed", off: "unconfirmed" }, smartBalance: { on: "unconfirmed", off: "unconfirmed" },
    });
  });
});
