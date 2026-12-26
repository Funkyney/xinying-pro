import { afterEach, describe, expect, it, vi } from "vitest";
import { selectGenerationProtocol, parseActiveGenerationReceipt, verifyActiveGenerationTaskReceipt,
  inspectActiveGenerationReceipt, safeActiveGenerationReceiptEvidence, readActiveGenerationTaskResult, type ActiveGenerationReceiptExpected } from "../src/main/official-mcp/generation-protocol";
import { inspectActiveGenerationReceiptEvidence } from "../src/shared/active-generation-receipt-evidence";
import { officialCreateIds } from "../src/main/official-mcp/create-receipt";
import { inspectOfficialCreateResponse, safeOfficialCreateResponseInspection } from "../src/shared/official-create-response-inspection";
import { parseOfficialTaskResult } from "../src/main/official-mcp/results";
import type { JsonObject } from "../src/main/official-mcp/transport";
import { job } from "./official-mcp-fixture";

const context = { project_id: "fixed-project", avp_session_id: "fixed-session" };
const variant = "exact-model-20261223:txt2img";
function activeDocument(): JsonObject {
  return { api_code: "generation_submit", status: "active", operation: "create", request_schema: {
    type: "object", additionalProperties: false,
    properties: { model: { type: "string", minLength: 1 }, project_id: { type: "string", minLength: 1 },
      avp_session_id: { anyOf: [{ type: "string" }, { type: "null" }], default: null }, prompt: { type: "string" },
      resolution: { type: "string" }, aspect: { type: "string" }, duration: { type: "number" }, generateAudio: { type: "boolean" },
      is_draft: { type: "boolean" }, is_final_from_draft: { type: "boolean" }, original_task_id: { type: "integer", minimum: 1 },
      image: { type: "array", maxItems: 2, items: { type: "object", additionalProperties: false,
        properties: { material_id: { type: "integer", minimum: 1 } }, required: ["material_id"] } } },
    required: ["model", "project_id"] } };
}
const legacyBody = (): JsonObject => ({ model_variant: variant, project_id: context.project_id, avp_session_id: context.avp_session_id,
  prompt: "原提示词 / unchanged \"quoted\"\n第二行", resolution: "8K", aspect: "1:8", image: [{ material_id: 101 }, { material_id: 102 }] });
function selection(body = legacyBody(), document: JsonObject | null = activeDocument()) {
  return selectGenerationProtocol({ legacyBody: body, modelVariant: variant, activeSubmitDocument: document, context });
}
const expected = (): ActiveGenerationReceiptExpected => ({ body: selection().body, modelVariant: variant, context: { ...context } });
const response = (): JsonObject => ({ code: 0, status: "success", data: { task_id: 73, project_id: context.project_id, model: variant, event_id: 91 } });
const query = (): JsonObject => ({ code: 0, data: [{ task_id: 73, status: "PROCESSING" }] });
const verifyQuery = (value: unknown, expectation: Partial<ActiveGenerationReceiptExpected & { ids: { taskId: number; eventId?: number } }> = {}) =>
  verifyActiveGenerationTaskReceipt(value, { ...expected(), ids: { taskId: 73, eventId: 91 }, ...expectation });
afterEach(() => { vi.unstubAllGlobals(); });

describe("generation protocol selection is pure, exact and pre-dispatch", () => {
  it("renames only model_variant and retains exact prompt, 8K, extreme aspect, IDs and order without mutation", () => {
    const body = legacyBody(), document = activeDocument(), before = structuredClone({ body, document });
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network"); }));
    const selected = selection(body, document);
    expect(selected).toEqual({ apiCode: "generation_submit", queryApiCode: "task_status_query", modelVariant: variant,
      body: { model: variant, project_id: context.project_id, avp_session_id: context.avp_session_id, prompt: body.prompt,
        resolution: "8K", aspect: "1:8", image: [{ material_id: 101 }, { material_id: 102 }] } });
    expect({ body, document }).toEqual(before); expect(fetch).not.toHaveBeenCalled();
    selected.body.image[0].material_id = 999; expect(body.image[0].material_id).toBe(101);
  });
  it.each(["auto_portrait_audit", "tools", "prompt_optimizer", "enhance_video_hd"])("never drops an unexpressible %s, even when false", field => {
    const body = { ...legacyBody(), [field]: field === "tools" ? [{ type: "web_search" }] : false }, before = structuredClone(body);
    const selected = selection(body);
    expect(selected).toMatchObject({ apiCode: "t2v_session_task_create", queryApiCode: "task_detail", body: before, reason: expect.stringContaining("全部字段") });
    expect(body).toEqual(before); expect(selected.body).not.toBe(body);
  });
  it("permits a control only when the new closed schema explicitly accepts its unchanged value", () => {
    const body = { ...legacyBody(), auto_portrait_audit: false }, document = activeDocument();
    document.request_schema.properties.auto_portrait_audit = { type: "boolean" };
    expect(selection(body, document)).toMatchObject({ apiCode: "generation_submit", body: { auto_portrait_audit: false } });
    document.request_schema.properties.auto_portrait_audit = { const: true };
    expect(selection(body, document)).toMatchObject({ apiCode: "t2v_session_task_create", body });
  });
  it.each(["missing", "deprecated", "wrong-code", "query-operation", "response-wrapper", "open-schema", "missing-properties", "ambiguous-model", "remote-ref"])("keeps legacy before dispatch for %s", issue => {
    let document: JsonObject | null = activeDocument();
    if (issue === "missing") document = null;
    if (issue === "deprecated") document!.status = "deprecated";
    if (issue === "wrong-code") document!.api_code = "another_paid_create";
    if (issue === "query-operation") document!.operation = "query";
    if (issue === "response-wrapper") document = { code: 0, data: document };
    if (issue === "open-schema") document!.request_schema.additionalProperties = true;
    if (issue === "missing-properties") delete document!.request_schema.properties;
    if (issue === "ambiguous-model") document!.request_schema.properties.model_variant = { type: "string" };
    if (issue === "remote-ref") document!.request_schema.properties.model = { $ref: "https://not-fetched.invalid/model" };
    expect(selection(legacyBody(), document)).toMatchObject({ apiCode: "t2v_session_task_create", body: legacyBody() });
  });
  it("does not coerce values, fill a required default, or silently satisfy an 8K/aspect conditional", () => {
    const body = { ...legacyBody(), duration: "5" };
    expect(selection(body)).toMatchObject({ apiCode: "t2v_session_task_create", body });
    const required = activeDocument(); required.request_schema.properties.new_required = { type: "boolean", default: true };
    required.request_schema.required.push("new_required");
    expect(selection(legacyBody(), required).apiCode).toBe("t2v_session_task_create");
    const conditional = activeDocument(); conditional.request_schema.allOf = [{ if: { properties: { resolution: { const: "8K" } }, required: ["resolution"] },
      then: { properties: { aspect: { const: "1:1" } } } }];
    expect(selection(legacyBody(), conditional).apiCode).toBe("t2v_session_task_create");
    expect(selection({ ...legacyBody(), aspect: "1:1" }, conditional).apiCode).toBe("generation_submit");
  });
  it("does not inject a project or restore a session that the frozen request omitted", () => {
    const body = legacyBody(); delete body.project_id;
    expect(selection(body)).toMatchObject({ apiCode: "t2v_session_task_create", body });
    const noSession = legacyBody(); delete noSession.avp_session_id;
    const result = selection(noSession); expect(result.apiCode).toBe("generation_submit"); expect(Object.hasOwn(result.body, "avp_session_id")).toBe(false);
  });
  it.each(["model", "shadow-model", "project", "session", "invalid-context", "non-json"])("rejects a contradictory frozen intent rather than granting legacy: %s", issue => {
    const body = legacyBody(), scope = { ...context };
    if (issue === "model") body.model_variant = "other:txt2img";
    if (issue === "shadow-model") body.model = variant;
    if (issue === "project") body.project_id = "another-project";
    if (issue === "session") body.avp_session_id = "another-session";
    if (issue === "invalid-context") scope.project_id = "uninitialized";
    if (issue === "non-json") body.unserializable = undefined;
    expect(() => selectGenerationProtocol({ legacyBody: body, modelVariant: variant, activeSubmitDocument: activeDocument(), context: scope })).toThrowError(expect.objectContaining({ code: "OFFICIAL_GENERATION_PROTOCOL_INVALID" }));
  });
  it("checks pending local references through the exact active schema without reading or inventing IDs", () => {
    const body = legacyBody(); delete body.image;
    const material = (index: number) => ({ slot: "image", kind: "image" as const, reference: { id: `local-${index}`, filePath: "/not-read/secret.png", sha256: String(index) } as any });
    const selected = selectGenerationProtocol({ legacyBody: body, modelVariant: variant, activeSubmitDocument: activeDocument(), context, materials: [material(1)] });
    expect(selected.apiCode).toBe("generation_submit"); expect(Object.hasOwn(selected.body, "image")).toBe(false);
    expect(selectGenerationProtocol({ legacyBody: body, modelVariant: variant, activeSubmitDocument: activeDocument(), context,
      materials: [material(1), material(2), material(3)] })).toMatchObject({ apiCode: "t2v_session_task_create", body });
  });
  it("selects an exact active draft-finalization request without adding prompt, references or another event", () => {
    const body = { model_variant: variant, project_id: context.project_id, avp_session_id: context.avp_session_id,
      is_final_from_draft: true, original_task_id: 30, resolution: "1080p" };
    expect(selection(body)).toMatchObject({ apiCode: "generation_submit", body: { model: variant, original_task_id: 30, is_final_from_draft: true } });
    expect(Object.keys(selection(body).body).sort()).toEqual(["model", "project_id", "avp_session_id", "is_final_from_draft", "original_task_id", "resolution"].sort());
  });
});

describe("active receipts are protocol-tagged and cannot repair a legacy UNKNOWN", () => {
  it("accepts resolution-unit case on CREATE and exact-task queries without mutating the request", () => {
    const expectation = expected(), original = structuredClone(expectation), created = response(), detail = query();
    created.data.input_params = { resolution: "8k" };
    detail.data[0].input_params = { resolution: "8k" };
    expect(parseActiveGenerationReceipt(created, expectation)).toMatchObject({ taskId: 73 });
    expect(verifyActiveGenerationTaskReceipt(detail, { ...expectation, ids: { taskId: 73, eventId: 91 } })).toMatchObject({ taskId: 73 });
    expect(expectation).toEqual(original);
    for (const resolution of ["4K", "4320p", "8.0k", " 8k", null, 8]) {
      created.data.input_params.resolution = resolution;
      detail.data[0].input_params.resolution = resolution;
      expect(() => parseActiveGenerationReceipt(created, expectation)).toThrowError(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
      expect(() => verifyActiveGenerationTaskReceipt(detail, { ...expectation, ids: { taskId: 73, eventId: 91 } }))
        .toThrowError(expect.objectContaining({ code: "OFFICIAL_TASK_MISMATCH" }));
    }
  });
  it("requires exact task/project/model and returns existing shared receipt fields, with no unreturned event", () => {
    expect(parseActiveGenerationReceipt(response(), expected())).toEqual({ apiCode: "generation_submit", modelVariant: variant,
      taskId: 73, eventId: 91, projectId: context.project_id, contextSessionId: context.avp_session_id,
      conversationScope: "pro-local", targetVerification: "create-response" });
    const value = response(); delete value.data.event_id;
    expect(Object.hasOwn(parseActiveGenerationReceipt(value, expected()), "eventId")).toBe(false);
  });
  it.each(["legacy", "root-task", "nested-active", "base-task", "missing-project", "missing-model", "wrong-project", "wrong-model", "root-project", "root-model", "session", "input-project", "input-model", "input-prompt", "input-order", "input-type"])("rejects misplaced IDs or contradictory intent: %s", issue => {
    const value = response();
    if (issue === "legacy") value.data = { data: { base_task_id: 73 }, id: 91 };
    if (issue === "root-task") { value.task_id = 73; delete value.data.task_id; }
    if (issue === "nested-active") { value.data.data = { task_id: 73 }; delete value.data.task_id; }
    if (issue === "base-task") { value.data.base_task_id = 73; delete value.data.task_id; }
    if (issue === "missing-project") delete value.data.project_id;
    if (issue === "missing-model") { delete value.data.model; value.data.model_variant = variant; }
    if (issue === "wrong-project") value.data.project_id = "another-project";
    if (issue === "wrong-model") value.data.model = "another:txt2img";
    if (issue === "root-project") value.project_id = "another-project";
    if (issue === "root-model") value.model = "another:txt2img";
    if (issue === "session") value.data.avp_session_id = "another-session";
    if (issue.startsWith("input-")) value.data.input_params = structuredClone(expected().body);
    if (issue === "input-project") value.data.input_params.project_id = "another-project";
    if (issue === "input-model") value.data.input_params.model = "another:txt2img";
    if (issue === "input-prompt") value.data.input_params.prompt = null;
    if (issue === "input-order") value.data.input_params.image.reverse();
    if (issue === "input-type") value.data.input_params.image[0].material_id = "101";
    expect(() => parseActiveGenerationReceipt(value, expected())).toThrowError(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
  });
  it.each([0, -1, 1.5, "73", null, undefined, Number.MAX_SAFE_INTEGER + 1])("never coerces invalid task id %s", value => {
    const result = response(); result.data.task_id = value;
    expect(() => parseActiveGenerationReceipt(result, expected())).toThrowError(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
  });
  it.each([0, -1, 1.5, "91", null, undefined])("requires a valid optional event when explicitly present: %s", value => {
    const result = response(); result.data.event_id = value;
    expect(() => parseActiveGenerationReceipt(result, expected())).toThrow();
  });
  it.each(["root-code", "root-string-code", "data-code", "root-success", "data-status", "invalid-status"])("does not accept an otherwise plausible receipt with %s", issue => {
    const value = response();
    if (issue === "root-code") value.code = 503;
    if (issue === "root-string-code") value.code = "0";
    if (issue === "data-code") value.data.code = 7;
    if (issue === "root-success") value.success = false;
    if (issue === "data-status") value.data.status = "FAILED";
    if (issue === "invalid-status") value.status = { nested: "success" };
    expect(() => parseActiveGenerationReceipt(value, expected())).toThrow();
  });
  it("keeps missing input unknown, permits exact aspect normalization, and never follows poll/warning text", () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network"); }));
    const value = response(); value.data.input_params = { aspect: "1024x8192" };
    value.data.poll = { api_code: "generation_submit", args: { project_id: "another-project" }, hint: "secret raw text" };
    value.data.warnings = [{ message: "token=not-exported" }];
    const receipt = parseActiveGenerationReceipt(value, expected());
    expect(receipt.taskId).toBe(73); expect(JSON.stringify(receipt)).not.toMatch(/secret|token|poll|warning/); expect(fetch).not.toHaveBeenCalled();
    value.data.input_params.aspect = "1024x8191"; expect(() => parseActiveGenerationReceipt(value, expected())).toThrow();
  });
  it("does not admit old response bytes or body shape by opportunistically using the new parser", () => {
    expect(() => officialCreateIds(response())).toThrow();
    expect(() => parseActiveGenerationReceipt({ code: 0, data: { data: { base_task_id: 73 } } }, expected())).toThrow();
    expect(() => parseActiveGenerationReceipt(response(), { ...expected(), body: legacyBody() })).toThrowError(expect.objectContaining({ code: "OFFICIAL_GENERATION_PROTOCOL_INVALID" }));
  });
  it("rejects inherited envelope/identity fields instead of treating them as returned JSON", () => {
    const inherited = Object.create({ data: response().data }); inherited.code = 0;
    expect(() => parseActiveGenerationReceipt(inherited, expected())).toThrow();
    const value = response(); value.data = Object.assign(Object.create({ project_id: context.project_id, model: variant }), { task_id: 73 });
    expect(() => parseActiveGenerationReceipt(value, expected())).toThrow();
  });
});

describe("active task_status_query identity checks do not manufacture results", () => {
  it("validates the exact original task with absent optional echoes, preserving the returned state and IDs", () => {
    const value = query(), before = structuredClone(value);
    expect(verifyQuery(value)).toMatchObject({ apiCode: "generation_submit", taskId: 73, eventId: 91, targetVerification: "task-detail" });
    expect(value).toEqual(before);
    value.data[0].event_id = 101;
    expect(Object.hasOwn(verifyQuery(value, { ids: { taskId: 73 } }), "eventId")).toBe(false);
  });
  it.each(["wrong-task", "extra-task", "missing-task", "wrong-project", "wrong-model", "wrong-legacy-model", "wrong-event", "bad-event", "input-project", "input-model", "input-order", "invalid-input", "business-error"])("rejects query identity or fidelity contradiction: %s", issue => {
    const value = query(), task = value.data[0];
    if (issue === "wrong-task") task.task_id = 74;
    if (issue === "extra-task") value.data.push({ ...task });
    if (issue === "missing-task") delete task.task_id;
    if (issue === "wrong-project") task.project_id = "another-project";
    if (issue === "wrong-model") task.model = "another:txt2img";
    if (issue === "wrong-legacy-model") task.model_variant = "another:txt2img";
    if (issue === "wrong-event") task.event_id = 92;
    if (issue === "bad-event") task.event_id = "91";
    if (issue.startsWith("input-")) task.input_params = structuredClone(expected().body);
    if (issue === "input-project") task.input_params.project_id = "another-project";
    if (issue === "input-model") task.input_params.model = "another:txt2img";
    if (issue === "input-order") task.input_params.image.reverse();
    if (issue === "invalid-input") task.input_params = [];
    if (issue === "business-error") value.code = 503;
    expect(() => verifyQuery(value)).toThrowError(expect.objectContaining({ code: "OFFICIAL_TASK_MISMATCH" }));
  });
  it("does not create artifacts or convert a bare SUCCESS into a usable original", () => {
    const value = query(); value.data[0].status = "SUCCESS";
    const receipt = verifyQuery(value), task = job(); task.parameters.mode = "image-generation";
    expect(() => parseOfficialTaskResult(task, receipt, value, { status: "running", progressLabel: "waiting" })).toThrowError(expect.objectContaining({ code: "OFFICIAL_OUTPUT_UNAVAILABLE" }));
    value.data[0].artifacts = [{ state: "ready", media_type: "image", url: "https://example.invalid/original.png", width: 1024, height: 8192 }];
    expect(parseOfficialTaskResult(task, receipt, value, { status: "running", progressLabel: "waiting" }).outcome.status).toBe("completed");
  });
  it("leaves official FAIL for the existing safe failure parser and does not turn it into retry permission", () => {
    const value = query(); value.data[0].status = "FAIL"; value.data[0].error = { code: "content_policy", message: "审核未通过" };
    const receipt = verifyQuery(value), task = job(); task.parameters.mode = "image-generation";
    expect(parseOfficialTaskResult(task, receipt, value, { status: "running", progressLabel: "waiting" }).outcome).toMatchObject({ status: "failed", code: "PLATFORM_TASK_FAILED" });
  });
  it.each(["COMPLETED", "SUCCEEDED", "FAILED", "ERROR", "CANCELLED", "success", "fail", "NEW_FUTURE_STATE", "PROCESSING"])("treats nonterminal active state %s only as running, never a legacy terminal alias", status => {
    const value = query(); value.data[0].status = status;
    value.data[0].artifacts = [{ state: "ready", media_type: "image", url: "https://example.invalid/original.png", width: 1024, height: 1024 }];
    const before = structuredClone(value), input = { ...expected(), ids: { taskId: 73, eventId: 91 } };
    const normalized = readActiveGenerationTaskResult(value, input), task = job(); task.parameters.mode = "image-generation";
    expect(normalized.result.data[0]).toEqual({ ...value.data[0], status: "RUNNING" }); expect(normalized.receipt.taskId).toBe(73);
    expect(parseOfficialTaskResult(task, normalized.receipt, normalized.result, { status: "running", progressLabel: "waiting" }).outcome.status).toBe("running");
    expect(value).toEqual(before); expect(normalized.result).not.toBe(value);
  });
  it.each([undefined, null, "", " completed ", "RUNNING\n", "x".repeat(65), 3, {}, []])("rejects invalid active status rather than fabricating progress: %s", status => {
    const value = query(); value.data[0].status = status;
    expect(() => readActiveGenerationTaskResult(value, { ...expected(), ids: { taskId: 73 } })).toThrowError(expect.objectContaining({ code: "OFFICIAL_TASK_MISMATCH" }));
  });
  it("does not invent an event, task number or missing artifacts when normalizing a future running state", () => {
    const value = query(); value.data[0].status = "FUTURE_STATE";
    const normalized = readActiveGenerationTaskResult(value, { ...expected(), ids: { taskId: 73 } });
    expect(normalized.result).toEqual({ code: 0, data: [{ task_id: 73, status: "RUNNING" }] });
    expect(normalized.receipt).not.toHaveProperty("eventId"); expect(normalized.result.data[0]).not.toHaveProperty("artifacts");
    delete value.data[0].task_id;
    expect(() => readActiveGenerationTaskResult(value, { ...expected(), ids: { taskId: 73 } })).toThrow();
  });
});

describe("active receipt evidence is a separate bounded shared DTO, never acceptance", () => {
  it("keeps only fixed shapes, markers, positive IDs and match states, not raw strings or alternate paths", () => {
    const value = response(); value.message = "token=SECRET https://private.invalid/";
    value.data.poll = { hint: "api_key=SECRET" }; value.data.data = { base_task_id: 999 };
    const evidence = inspectActiveGenerationReceipt(value, expected());
    expect(evidence).toMatchObject({ apiCode: "generation_submit", confirmed: false, category: "task-number",
      taskId: { state: "positive", value: 73 }, eventId: { state: "positive", value: 91 }, target: { project: "match", model: "match" } });
    expect(safeActiveGenerationReceiptEvidence(evidence)).toEqual(evidence);
    expect(JSON.stringify(evidence)).not.toMatch(/SECRET|private|fixed-project|exact-model|base_task_id|999/);
    expect(safeOfficialCreateResponseInspection(evidence)).toBeNull();
    expect(safeActiveGenerationReceiptEvidence(inspectOfficialCreateResponse(value))).toBeNull();
  });
  it.each([null, [], "private raw value", 123, true, { data: { task_id: "73", project_id: 9, model: {} } }, { code: 503, data: { task_id: 73 } }])("summarizes malformed upstream data without throwing: %s", value => {
    const evidence = inspectActiveGenerationReceiptEvidence(value);
    expect(evidence.confirmed).toBe(false); expect(safeActiveGenerationReceiptEvidence(evidence)).toEqual(evidence);
    expect(JSON.stringify(evidence)).not.toContain("private raw value");
  });
  it.each(["extra-root", "wrong-api", "confirmed", "extra-id", "string-id", "invalid-number", "extra-target", "raw-project", "wrong-category", "unknown-enum"])("rejects persisted raw fields or tampering: %s", issue => {
    const value: any = structuredClone(inspectActiveGenerationReceipt(response(), expected()));
    if (issue === "extra-root") value.raw = "SECRET";
    if (issue === "wrong-api") value.apiCode = "t2v_session_task_create";
    if (issue === "confirmed") value.confirmed = true;
    if (issue === "extra-id") value.taskId.raw = "SECRET";
    if (issue === "string-id") value.taskId.value = "73";
    if (issue === "invalid-number") value.taskId.value = Number.MAX_SAFE_INTEGER + 1;
    if (issue === "extra-target") value.target.projectId = "SECRET";
    if (issue === "raw-project") value.target.project = "fixed-project";
    if (issue === "wrong-category") value.category = "missing-task-number";
    if (issue === "unknown-enum") value.envelopes.root = "success_approved";
    expect(safeActiveGenerationReceiptEvidence(value)).toBeNull();
  });
});
