import { describe, expect, it } from "vitest";
import { parseOfficialHistoryPage, localOfficialHistoryEntry } from "../src/main/official-mcp/conversation-history";
import { context, job, model, reference } from "./official-mcp-fixture";
import { historyDocument, historyPage, historyRecord } from "./official-history-fixture";
import { historySourceKey, historySourceMatches } from "../src/shared/conversation-history";
import { validateOfficialRequest, validateOfficialResponse } from "../src/main/official-mcp/request-contract";

describe("pure official history reader", () => {
  const read = (records: any[] = [], changes = {}, cursor?: string) => parseOfficialHistoryPage(historyDocument(), historyPage(records, changes), context, cursor);
  it("retains exact cloud IDs, explicit options, original/cover separation and real event cursor", () => {
    const page = read([historyRecord()], { has_more_before: true });
    expect(page).toMatchObject({ hasMore: true, beforeEventId: "100" });
    expect(page.entries[0]).toMatchObject({ eventId: "100", officialTaskId: 200, status: "completed", outputUrl: "https://media.example/result.mov",
      source: { materials: [{ officialMaterialId: 501, originalUrl: "https://media.example/original.png?signature=keep" }] },
      settings: { networkEnabled: false, autoPortraitAudit: true, smartBalance: false }, editUnavailableReason: "" });
  });
  it("accepts either witnessed task-parameter spelling, but never chooses between conflicting aliases", () => {
    const record: any = historyRecord(); record.task_create_params = record.task_create_parmas; delete record.task_create_parmas;
    expect(read([record]).entries[0].editUnavailableReason).toBe("");
    record.task_create_parmas = { ...record.task_create_params }; expect(read([record]).entries[0].settings.prompt).toBe(record.task_create_params.prompt);
    record.task_create_params = { ...record.task_create_params, prompt: "冲突" }; expect(() => read([record])).toThrow();
  });
  it.each(["video", "image"])("accepts a null optional background in %s history without losing explicit options", kind => {
    const record: any = historyRecord();
    Object.assign(record.task_create_parmas, { background_color: null, tools: [{ type: "web_search" }] });
    if (kind === "image") {
      record.txt2img_result = { ...record.img2video_result, result: { images: [{ cdn_url: "https://media.example/result.png" }] } };
      delete record.img2video_result;
      // The synthetic image record must not retain the source video's MOV
      // container: an unknown explicit image output format is not a default.
      Object.assign(record.task_create_parmas, { model_name: "Seedream 5.0 Pro", model_variant: "seedream5:txt2img", aspect: "1:1", resolution: "2K", output_format: null });
    }
    const entry = read([record]).entries[0];
    expect(entry.editUnavailableReason).toBe("");
    expect(entry.settings).toMatchObject({ imageBackground: "default", networkEnabled: true, autoPortraitAudit: true, promptOptimizer: false });
    expect(entry.source.materials[0].officialMaterialId).toBe(501);
    expect(entry.prompt).toBe(record.task_create_parmas.prompt);
  });
  it.each(["auto_portrait_audit", "prompt_optimizer", "is_draft", "enhance_video_hd", "tools"])("does not turn missing %s into a false/default setting", field => {
    const record: any = historyRecord(); delete record.task_create_parmas[field];
    expect(read([record]).entries[0].editUnavailableReason).toContain("高级选项");
  });
  it("uses an exact live model variant mapping when a snapshot lacks display name", () => {
    const record: any = historyRecord(); delete record.task_create_parmas.model_name;
    expect(read([record]).entries[0].editUnavailableReason).toContain("原模型");
    const page = parseOfficialHistoryPage(historyDocument(), historyPage([record]), context, undefined, [model]);
    expect(page.entries[0].settings.modelName).toBe(model.model_name); expect(page.entries[0].editUnavailableReason).toBe("");
  });
  it.each([
    () => historyPage([], { project_id: "other" }), () => historyPage([], { avp_session_id: "other" }),
    () => historyPage([historyRecord(), historyRecord()]), () => historyPage([historyRecord(0)]),
    () => historyPage([], { has_more_before: true }), () => ({ code: 400, data: null }),
    () => historyPage([{ ...historyRecord(), task_create_parmas: { ...historyRecord().task_create_parmas, project_id: "other" } }]),
  ])("rejects scope, duplicates, malformed paging or rejected responses", payload => {
    expect(() => parseOfficialHistoryPage(historyDocument(), payload() as any, context)).toThrow();
  });
  it("uses the original complete request/response contracts and refuses cursors that fail to advance", () => {
    expect(() => read([historyRecord(100)], {}, "100")).toThrow();
    expect(read([historyRecord(99)], {}, "100").beforeEventId).toBe("99");
    const document = historyDocument(); (document.request_schema.required as string[]).push("new_required_field");
    expect(() => parseOfficialHistoryPage(document, historyPage(), context)).toThrow();
    expect(() => read([], {}, "1e3")).toThrow();
  });
  it("does not impose the smaller paid-request size limit on an enriched history read", () => {
    const record: any = historyRecord(); record.task_create_parmas.source_info = { enrichment: "x".repeat(3 * 1024 * 1024) };
    const response = historyPage([record]), document = historyDocument();
    expect(validateOfficialRequest(document.response_schema, response)).not.toBeNull();
    expect(validateOfficialResponse(document.response_schema, response)).toBeNull();
    expect(parseOfficialHistoryPage(document, response, context).entries).toHaveLength(1);
    record.task_create_parmas.source_info.enrichment = "x".repeat(9 * 1024 * 1024);
    expect(validateOfficialResponse(document.response_schema, response)).not.toBeNull();
  });
  it("leaves a legacy URL-only record visible but does not infer an ID from the CDN filename", () => {
    const record: any = historyRecord(); delete record.task_create_parmas.image[0].material_id;
    record.task_create_parmas.image[0].cdn_url = "https://media.example/portrait-501.png";
    const entry = read([record]).entries[0]; expect(entry.source.materials[0].officialMaterialId).toBeUndefined();
    expect(entry.editUnavailableReason).toContain("唯一官方编号");
  });
  it.each([{ tools: [{ type: "other_tool" }] }, { tools: [{ type: "web_search", config: { search: "custom" } }] }, { tools: [{ type: "web_search" }, { type: "web_search" }] }, { tools: "web_search" }, { promptInspiration_dict: { style: ["cinematic"] } }, { image_generation_numbers: 4 }, { background_color: "unknown" }, { is_final_from_draft: true }])("never silently drops unsupported remote options %j", changes => {
    const record = historyRecord(); Object.assign(record.task_create_parmas, changes);
    expect(read([record]).entries[0].editUnavailableReason).toContain("未静默丢弃");
  });
  it("keeps real local task identity without inventing a website event or cursor", () => {
    const actor = "a".repeat(64), p = { ...job().parameters, networkEnabled: false, promptOptimizer: false, draftMode: false, inspiration: {},
      officialReceipt: { taskId: 200, projectId: context.project_id, contextSessionId: context.avp_session_id, conversationScope: "pro-local" },
      officialAttempt: { actor, state: "accepted", projectId: context.project_id, sessionId: context.avp_session_id, body: { prompt: job().promptSnapshot } } };
    const item = localOfficialHistoryEntry(job({ id: "local-job", status: "running", createdAt: "2026-12-02T02:00:00Z", parameters: p }), context, actor, () => null, () => false)!;
    expect(item.entry).toMatchObject({ eventId: "", officialTaskId: 200, source: { localJobId: "local-job", eventId: "" }, editUnavailableReason: "" });
    expect(historySourceKey(item.entry.source)).toBe("local:local-job");
    expect(historySourceMatches({ ...item.entry.source, bindingId: "b".repeat(64) }, job().parameters.platformUrl as string)).toBe(true);
    expect(historySourceMatches(item.entry.source, job().parameters.platformUrl as string)).toBe(false);
    expect(localOfficialHistoryEntry(job({ parameters: p }), context, "c".repeat(64), () => null, () => false)).toBeNull();
    const withUnknownMaterial = job({ parameters: p, references: [reference("image")] });
    expect(localOfficialHistoryEntry(withUnknownMaterial, context, actor, () => null, () => false)!.entry.editUnavailableReason).not.toBe("");
  });
  it.each([
    ["completed", "completed"], ["running", "running"], ["submitting", "running"], ["queued", "running"],
    ["failed", "failed"], ["cancelled", "failed"], ["needs-login", "unknown"], ["needs-human", "unknown"],
  ] as const)("maps local %s history to %s without changing the task", (state, expected) => {
    const actor = "a".repeat(64), original = job({ status: state });
    original.parameters = { ...original.parameters,
      officialReceipt: { taskId: 200, projectId: context.project_id, contextSessionId: context.avp_session_id, conversationScope: "pro-local" },
      officialAttempt: { actor, state: "accepted", projectId: context.project_id, sessionId: context.avp_session_id, body: { prompt: original.promptSnapshot } } };
    const snapshot = structuredClone(original);
    const item = localOfficialHistoryEntry(original, context, actor, () => null, () => false)!;
    expect(item.entry.status).toBe(expected); expect(original).toEqual(snapshot);
  });
  it.each([
    ["completed", "completed"], ["success", "completed"], ["SUCCEEDED", "completed"],
    ["processing", "running"], ["QUEUED", "running"], ["CANCELLED", "failed"], ["canceled", "failed"],
    ["undocumented-status", "unknown"],
  ])("normalizes the casing of official status %s without guessing unknown values", (state, expected) => {
    const record = { ...historyRecord(), task_status: state };
    expect(read([record]).entries[0].status).toBe(expected);
  });
});
