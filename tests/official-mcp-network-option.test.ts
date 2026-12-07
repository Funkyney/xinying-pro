import { describe, expect, it } from "vitest";
import { setOfficialNetworkOption } from "../src/main/official-mcp/network-option";
import { planOfficialJob } from "../src/main/official-mcp/plan";
import { preflightOfficialRequest } from "../src/main/official-mcp/request-contract";
import { context, job, model, properties } from "./official-mcp-fixture";

const spec = { type: "web_search", supported: true, default: false };
describe("live-verified official MCP network mapping", () => {
  it("plans tools[] for the exact domestic model, without editing user flags or adding web_search", () => {
    const task = job(); task.parameters.networkEnabled = true;
    const before = structuredClone(task), result = planOfficialJob(task, context, [model], properties);
    expect(result).toMatchObject({ supported: true, body: { tools: [{ type: "web_search" }] } });
    expect(task).toEqual(before);
    if (!result.supported) return;
    expect(result.body).not.toHaveProperty("web_search");
    expect(preflightOfficialRequest({ type: "object", properties }, result.body, result.materials)).toBeNull();
    expect(preflightOfficialRequest({ type: "object", properties, additionalProperties: false }, result.body, result.materials)).not.toBeNull();
  });
  it("now preserves balance off together with network on using paired real-task evidence", () => {
    const task = job(); task.parameters.networkEnabled = true; task.parameters.smartBalance = false;
    const before = structuredClone(task);
    expect(planOfficialJob(task, context, [model], properties)).toMatchObject({ supported: true, body: { enhance_video_hd: false, tools: [{ type: "web_search" }] } });
    expect(task).toEqual(before);
  });
  it.each(["doubao-seedance-2-5-next:reference2video", "doubao-seedance-2-5-260628:img2video", "image:txt2img"])("does not extrapolate tools mapping to %s", model_variant => {
    const body = {};
    expect(setOfficialNetworkOption(body, true, { model_variant }, {}, spec)).toBe(false); expect(body).toEqual({});
  });
  it.each([false, null, { const: false }, { type: "string" }])("does not route around explicit web_search restriction %j", declaration => {
    const body = {};
    expect(setOfficialNetworkOption(body, true, model, { web_search: declaration }, spec)).toBe(false); expect(body).toEqual({});
  });
  it("keeps a declared boolean field authoritative without sending both forms", () => {
    const body = {};
    expect(setOfficialNetworkOption(body, true, model, { web_search: { type: "boolean" } }, spec)).toBe(true);
    expect(body).toEqual({ web_search: true });
  });
  it.each([false, null, { const: [] }, { type: "string" }, { type: "array", maxItems: 0 }])("does not override explicit tools restriction %j", declaration => {
    const body = {};
    expect(setOfficialNetworkOption(body, true, model, { tools: declaration }, spec)).toBe(false); expect(body).toEqual({});
  });
  it("validates an explicitly declared tools shape but keeps the exact observed payload", () => {
    const body = {};
    expect(setOfficialNetworkOption(body, true, model, { tools: { type: "array" } }, spec)).toBe(true);
    expect(body).toEqual({ tools: [{ type: "web_search" }] });
  });
  it("sends the verified empty tools array when network is disabled rather than relying on defaults", () => {
    const body = {};
    expect(setOfficialNetworkOption(body, false, model, {}, spec)).toBe(true); expect(body).toEqual({ tools: [] });
    expect(setOfficialNetworkOption({}, false, model, {}, { ...spec, default: true })).toBe(true);
    expect(setOfficialNetworkOption({}, false, model, { tools: { default: [{ type: "web_search" }] } }, spec)).toBe(true);
  });
  it.each([undefined, { supported: false, default: false }, { supported: "true", default: false }])("requires current catalog support to enable %j", capability => {
    expect(setOfficialNetworkOption({}, true, model, {}, capability)).toBe(false);
  });
});
