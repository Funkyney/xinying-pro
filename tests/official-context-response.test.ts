import { describe, expect, it } from "vitest";
import { parseOfficialContextResponse } from "../src/main/official-mcp/context-response";
import { context } from "./official-mcp-fixture";

describe("official context response", () => {
  it("projects only verified fields and never retains upstream metadata", () => {
    const source = { active_context: { ...context, token: "fixture-private-value", metadata: { secret: true } }, user: { token: "fixture-user-value" } };
    const parsed = parseOfficialContextResponse(source);
    expect(parsed).toEqual(context); expect(parsed).not.toBe(source.active_context);
    expect(JSON.stringify(parsed)).not.toMatch(/token|metadata|fixture-private|fixture-user/);
    parsed!.project_id = "local-change";
    expect(source.active_context.project_id).toBe(context.project_id);
  });
  it("accepts explicit absence without calling it expiration", () => {
    expect(parseOfficialContextResponse({ active_context: null })).toBeNull();
  });
  it.each([undefined, null, [], true, "fixture", {}, { data: { active_context: context } }, Object.create({ active_context: context })])("does not guess an absent root envelope: %#", value => {
    expect(() => parseOfficialContextResponse(value)).toThrow(expect.objectContaining({ code: "OFFICIAL_CONTEXT_INVALID_RESPONSE", details: { stage: "context", reason: "missing-active-context", fields: [] } }));
  });
  it.each([undefined, [], true, 42, "fixture-private-value"])("rejects a malformed active context: %#", value => {
    expect(() => parseOfficialContextResponse({ active_context: value })).toThrow(expect.objectContaining({ code: "OFFICIAL_CONTEXT_INVALID_RESPONSE", details: { stage: "context", reason: "invalid-active-context", fields: [] } }));
  });
  it.each(["context_ref", "project_id", "avp_session_id"])("validates the exact %s identity without coercion", field => {
    for (const value of [undefined, null, true, 42, [], {}, "", " fixture", "fixture ", "fixture\nvalue", "fixture\u0000value", "x".repeat(field === "context_ref" ? 8193 : 1025)]) {
      expect(() => parseOfficialContextResponse({ active_context: { ...context, [field]: value } })).toThrow(expect.objectContaining({ code: "OFFICIAL_CONTEXT_INVALID_RESPONSE", details: { stage: "context", reason: "invalid-context-fields", fields: [field] } }));
    }
  });
  it("does not consume inherited identity fields", () => {
    expect(() => parseOfficialContextResponse({ active_context: Object.create(context) })).toThrow(expect.objectContaining({ code: "OFFICIAL_CONTEXT_INVALID_RESPONSE" }));
  });
  it("keeps diagnostic text and details independent of untrusted values", () => {
    const payload: Record<string, unknown> = { ...context, avp_session_id: { secret: "fixture-private-value" }, prompt: "fixture-private-prompt" };
    payload.cycle = payload;
    let error: any; try { parseOfficialContextResponse({ active_context: payload }); } catch (cause) { error = cause; }
    expect(error.code).toBe("OFFICIAL_CONTEXT_INVALID_RESPONSE");
    expect(error.message).toContain("avp_session_id");
    expect(error.message).not.toContain("官方会话已失效");
    expect(`${error.message} ${JSON.stringify(error.details)}`).not.toMatch(/fixture-private|secret|prompt|cycle/);
  });
  it("accepts bounded identity strings and omits unknown fields", () => {
    const exact = { context_ref: "c".repeat(8192), project_id: "p".repeat(1024), avp_session_id: "s".repeat(1024) };
    expect(parseOfficialContextResponse({ active_context: exact })).toEqual(exact);
  });
});
