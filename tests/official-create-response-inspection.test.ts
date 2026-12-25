import { describe, expect, it } from "vitest";
import { inspectOfficialCreateResponse, officialCreateResponseHint, safeOfficialCreateResponseInspection } from "../src/shared/official-create-response-inspection";
import { officialCreateIds, officialReturnedIdEvidence } from "../src/main/official-mcp/create-receipt";

describe("safe CREATE response inspection is not a receipt", () => {
  it("describes the canonical response without requiring a website event or altering its receipt", () => {
    const response = { code: 0, status: "success", data: { id: null, data: { base_task_id: 81 } } }, before = structuredClone(response);
    const inspection = inspectOfficialCreateResponse(response);
    expect(inspection).toMatchObject({ schemaVersion: 1, confirmed: false, source: "t2v_session_task_create", category: "legacy-task-number",
      shapes: { root: "object", data: "object", nestedData: "object" }, markers: { code: "zero-number", status: "success", success: "absent" } });
    expect(inspection.identifierObservations[0]).toEqual({ path: "data.data.base_task_id", valueType: "number", positiveInteger: 81 });
    expect(safeOfficialCreateResponseInspection(inspection)).toEqual(inspection);
    expect(officialCreateIds(response)).toEqual({ taskId: 81 }); expect(response).toEqual(before);
  });
  it("keeps a new-position task number diagnostic-only, without adding recovery evidence", () => {
    const response = { code: 0, data: { task_id: 82, status: "PENDING" } }, inspection = inspectOfficialCreateResponse(response);
    expect(inspection.category).toBe("alternate-task-number");
    expect(inspection.identifierObservations[1]).toEqual({ path: "data.task_id", valueType: "number", positiveInteger: 82 });
    expect(officialCreateResponseHint(inspection)).toContain("data.task_id");
    expect(officialReturnedIdEvidence(response)).toEqual({});
    expect(() => officialCreateIds(response)).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
  });
  it.each(["81", null, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, true, [], {}])("does not coerce an invalid canonical task number: %j", value => {
    const inspection = inspectOfficialCreateResponse({ data: { data: { base_task_id: value } } });
    expect(inspection.category).toBe("legacy-task-number-invalid"); expect(inspection.identifierObservations[0]).not.toHaveProperty("positiveInteger");
    expect(safeOfficialCreateResponseInspection(inspection)).toEqual(inspection);
  });
  it.each([{ code: 503 }, { code: "denied" }, { code: null }, { success: false }, { status: "FAILED" }, { status: "error" }])(
    "does not misclassify a business rejection as a new successful response: %j", marker => {
      const inspection = inspectOfficialCreateResponse({ ...marker, data: { task_id: 82, data: { base_task_id: 81 } } });
      expect(inspection.category).toBe("business-failure"); expect(officialCreateResponseHint(inspection)).toContain("失败标记");
      expect(safeOfficialCreateResponseInspection(inspection)).toEqual(inspection);
    });
  it.each(["data", "data.data"])("retains bounded nested failure markers at %s without retaining prose", path => {
    const failure = { code: 429, status: "FAILED", success: false, message: "PRIVATE_MESSAGE", token: "PRIVATE_TOKEN" };
    const response = { code: 0, data: path === "data" ? failure : { data: failure } };
    const inspection = inspectOfficialCreateResponse(response);
    expect(inspection.category).toBe("business-failure");
    expect(inspection.envelopeObservations.find(item => item.path === path)).toEqual({ path, numericCode: 429,
      markers: { code: "nonzero-number", status: "failed", success: "false" } });
    expect(safeOfficialCreateResponseInspection(inspection)).toEqual(inspection);
    expect(JSON.stringify(inspection)).not.toContain("PRIVATE");
    expect(officialReturnedIdEvidence(response)).toEqual({});
    expect(() => officialCreateIds(response)).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
  });
  it.each([-32769, 65536, 123456789, 1.5, Infinity, "429", "PRIVATE_CODE"])("does not persist an out-of-range or text business code: %j", code => {
    const inspection = inspectOfficialCreateResponse({ code });
    expect(inspection.envelopeObservations[0]).not.toHaveProperty("numericCode");
    expect(safeOfficialCreateResponseInspection(inspection)).toEqual(inspection);
  });
  it.each([undefined, null, false, "private", [], [{ data: { data: { base_task_id: 81 } } }]])("bounds unexpected roots instead of recursively searching them: %j", response => {
    const inspection = inspectOfficialCreateResponse(response);
    expect(inspection.category).toBe("unexpected-response-shape");
    expect(inspection.identifierObservations.every(item => item.valueType === "missing")).toBe(true);
    expect(safeOfficialCreateResponseInspection(inspection)).toEqual(inspection);
  });
  it("does not persist arbitrary keys, messages, URLs, prompts, filenames or credentials", () => {
    const secrets = ["PRIVATE_TOKEN", "PRIVATE_PROMPT", "C:/PRIVATE_FILE.png", "https://private.example/token=SECRET", "PRIVATE_MESSAGE", "PRIVATE_KEY"];
    const response = { code: secrets[0], status: secrets[1], message: secrets[4], [secrets[5]]: secrets[0], token: secrets[0],
      data: { prompt: secrets[1], filename: secrets[2], url: secrets[3], task_id: secrets[0], metadata: { data: { base_task_id: 99 } } } };
    const inspection = inspectOfficialCreateResponse(response), serialized = JSON.stringify(inspection);
    for (const secret of secrets) expect(serialized).not.toContain(secret);
    expect(inspection.identifierObservations[1]).toEqual({ path: "data.task_id", valueType: "string" });
    expect(inspection.identifierObservations.some(item => item.positiveInteger === 99)).toBe(false);
    expect(officialCreateResponseHint(inspection)).not.toContain("PRIVATE");
  });
  it("ignores inherited identifiers and preserves only fixed own locations", () => {
    const inspection = inspectOfficialCreateResponse({ data: Object.create({ task_id: 81, data: { base_task_id: 81 } }) });
    expect(inspection.category).toBe("missing-task-number");
    expect(inspection.identifierObservations.every(item => item.valueType === "missing")).toBe(true);
  });
  it.each(["raw", "nested-raw", "confirmed", "category", "extra-candidate", "candidate-raw", "candidate-path", "coerced-number", "number-kind",
    "envelope-raw", "envelope-path", "envelope-count", "envelope-marker", "envelope-code", "envelope-coerced-code", "envelope-contradiction"])(
    "rejects tampered persisted diagnostics at the export boundary: %s", change => {
      const inspection: any = inspectOfficialCreateResponse({ data: { task_id: 82 } });
      if (change === "raw") inspection.raw = { token: "PRIVATE" };
      if (change === "nested-raw") inspection.markers.message = "PRIVATE";
      if (change === "confirmed") inspection.confirmed = true;
      if (change === "category") inspection.category = "legacy-task-number";
      if (change === "extra-candidate") inspection.identifierObservations.push({ path: "token", valueType: "string" });
      if (change === "candidate-raw") inspection.identifierObservations[1].raw = "PRIVATE";
      if (change === "candidate-path") inspection.identifierObservations[1].path = "private.task_id";
      if (change === "coerced-number") inspection.identifierObservations[1].positiveInteger = "82";
      if (change === "number-kind") inspection.identifierObservations[1].valueType = "string";
      if (change === "envelope-raw") inspection.envelopeObservations[0].message = "PRIVATE";
      if (change === "envelope-path") inspection.envelopeObservations[0].path = "private";
      if (change === "envelope-count") inspection.envelopeObservations.push({ path: "data.token", markers: inspection.markers });
      if (change === "envelope-marker") inspection.envelopeObservations[0].markers.status = "PRIVATE";
      if (change === "envelope-code") inspection.envelopeObservations[0].numericCode = 123456789;
      if (change === "envelope-coerced-code") inspection.envelopeObservations[0].numericCode = "429";
      if (change === "envelope-contradiction") inspection.envelopeObservations[0].numericCode = 0;
      expect(safeOfficialCreateResponseInspection(inspection)).toBeNull();
    });
});
