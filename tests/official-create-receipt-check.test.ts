import { describe, expect, it, vi } from "vitest";
import { officialCreateIds, officialInputMismatches, officialReturnedIdEvidence, verifyOfficialCreateReceipt, verifyOfficialTaskDetailReceipt } from "../src/main/official-mcp/create-receipt";
import { context } from "./official-mcp-fixture";

const response = (event: Record<string, unknown> = {}, task: Record<string, unknown> = {}) => ({ code: 0, data: { ...event,
  data: { base_task_id: 81, project_id: context.project_id, ...task } } });
describe("official create task identity, without a mandatory website event", () => {
  it.each([["21:9", "3136x1344"], ["16:9", "1920x1080"], ["1:1", "2048×2048"], ["9:16", "1080x1920"]])(
    "accepts exact aspect normalization %s → %s, without changing the sent body", (aspect, dimensions) => {
      const body = { aspect, resolution: "2K", prompt: "原提示词", image: [{ material_id: 7 }] }, before = structuredClone(body);
      const input = { ...body, aspect: dimensions }, result = response({}, { task_data: { input_params: input } });
      expect(officialInputMismatches(input, body)).toEqual([]);
      expect(verifyOfficialCreateReceipt(result, context, { taskId: 81 }, () => undefined, body)).toMatchObject({ taskId: 81 });
      expect(verifyOfficialTaskDetailReceipt({ data: [{ task_id: 81, status: "SUCCESS", input_params: input }] }, context, { taskId: 81 }, body, () => undefined)).toMatchObject({ taskId: 81 });
      expect(body).toEqual(before);
    });
  it.each(["3136x1343", "1344x3136", "1920x1080", "0x0", "03136x1344", "3136 x 1344", "auto", null, undefined, 21, [3136, 1344], "99999x42857"])(
    "does not excuse a wrong or ambiguous aspect %j", aspect => {
      expect(officialInputMismatches({ aspect }, { aspect: "21:9" })).toHaveLength(1);
      const result = response({}, { task_data: { input_params: { aspect } } });
      expect(() => verifyOfficialCreateReceipt(result, context, { taskId: 81 }, () => undefined, { aspect: "21:9" })).toThrow("画面比例");
    });
  it.each(["prompt", "model_variant", "resolution", "image"])("ratio normalization never masks %s contradictions", field => {
    const body: Record<string, unknown> = { aspect: "21:9", prompt: "原文", model_variant: "locked", resolution: "2K", image: [{ material_id: 1 }, { material_id: 2 }] };
    const input = { ...body, aspect: "3136x1344", [field]: field === "image" ? [{ material_id: 2 }, { material_id: 1 }] : null };
    expect(officialInputMismatches(input, body).map(item => item.field)).toEqual([field]);
  });
  it.each([
    [{}, { taskId: 81 }], [{ id: null }, { taskId: 81 }], [{ id: undefined, avp_event_id: null }, { taskId: 81 }],
    [{ id: 71 }, { taskId: 81, eventId: 71 }], [{ avp_event_id: 71 }, { taskId: 81, eventId: 71 }],
    [{ id: 71, avp_event_id: 71 }, { taskId: 81, eventId: 71 }],
    [{ avp_event_id: "3f1d317c-0fd8-45d7-861c-0c2d4768beb7" }, { taskId: 81, avpEventId: "3f1d317c-0fd8-45d7-861c-0c2d4768beb7" }],
  ])("preserves only actual identifiers %#", (event, expected) => {
    const result = response(event), before = structuredClone(result);
    expect(officialCreateIds(result)).toEqual(expected); expect(result).toEqual(before);
    expect(verifyOfficialCreateReceipt(result, context, officialCreateIds(result), () => undefined, {})).toEqual({ ...expected,
      projectId: context.project_id, contextSessionId: context.avp_session_id, conversationScope: "pro-local", targetVerification: "create-response" });
  });
  for (const alias of ["id", "avp_event_id"]) it.each([0, -1, 1.5, "71", Number.MAX_SAFE_INTEGER + 1, true, [71], { id: 71 }, NaN, Infinity])(
    `rejects a malformed optional ${alias} rather than coercing it: %j`, value => {
      const result = response({ [alias]: value });
      expect(() => officialCreateIds(result)).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
      expect(officialReturnedIdEvidence(result)).toMatchObject({ taskId: 81, invalidEventIds: true });
    });
  it.each([0, -1, 1.5, "81", null, undefined, Number.MAX_SAFE_INTEGER + 1, true, [], {}])("rejects invalid task number %j", task => {
    expect(() => officialCreateIds(response({}, { base_task_id: task }))).toThrow();
  });
  it("does not choose between conflicting aliases or lose the known task", () => {
    const result = response({ id: 71, avp_event_id: 72 });
    expect(() => officialCreateIds(result)).toThrow();
    expect(officialReturnedIdEvidence(result)).toEqual({ taskId: 81, eventId: 71, legacyAvpEventId: 72, invalidEventIds: true });
  });
  it("keeps UUID and legacy primary key separate", () => {
    const avpEventId = "3f1d317c-0fd8-45d7-861c-0c2d4768beb7";
    expect(officialCreateIds(response({ id: 71, avp_event_id: avpEventId }))).toEqual({ taskId: 81, eventId: 71, avpEventId });
  });
  it("never infers inherited task identifiers or undocumented aliases", () => {
    expect(() => officialCreateIds({ data: { data: Object.create({ base_task_id: 81 }) } })).toThrow();
    expect(officialCreateIds({ data: Object.assign(Object.create({ avp_event_id: 71 }), { data: { base_task_id: 81 } }) })).toEqual({ taskId: 81 });
    expect(officialCreateIds(response({ event_id: 71 }))).toEqual({ taskId: 81 });
    expect(officialReturnedIdEvidence({ data: { data: Object.create({ base_task_id: 81 }) } })).toEqual({});
  });
  it.each([{ code: 10004 }, { code: "10004" }, { success: false }, { status: "ERROR" }])("rejects business failure even with identifiers %j", failure => {
    const result = { ...response(), ...failure };
    expect(() => officialCreateIds(result)).toThrow(); expect(officialReturnedIdEvidence(result)).toMatchObject({ taskId: 81, rejected: true });
  });
  it.each(["another-project", "", null, 7, []])("rejects explicit project contradiction %j", value => {
    const result = response({}, { project_id: value });
    expect(() => verifyOfficialCreateReceipt(result, context, officialCreateIds(result), () => undefined, {})).toThrow();
  });
  it("separates a returned website session from the original execution context", () => {
    const result = response({}, { avp_session_id: "server-created-web-session" });
    expect(verifyOfficialCreateReceipt(result, context, officialCreateIds(result), () => undefined, {})).toMatchObject({
      sessionId: "server-created-web-session", contextSessionId: context.avp_session_id, conversationScope: "pro-local" });
  });
  it("honors the owner guard without any extra history/detail request", () => {
    const current = vi.fn(() => { throw Error("owner changed"); });
    expect(() => verifyOfficialCreateReceipt(response(), context, { taskId: 81 }, current, {})).toThrow("owner changed");
    expect(current).toHaveBeenCalledTimes(1);
  });
});
