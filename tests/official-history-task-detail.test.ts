import { describe, expect, it } from "vitest";
import { officialHistoryDetailTargets, supplementOfficialHistoryDetails } from "../src/main/official-mcp/history-task-detail";
import { parseOfficialHistoryPage } from "../src/main/official-mcp/conversation-history";
import { context } from "./official-mcp-fixture";
import { historyDocument, historyPage, historyRecord } from "./official-history-fixture";

export const taskDetailDocument = () => ({ api_code: "task_detail", operation: "query", request_schema: { type: "object", required: ["project_id", "task_ids"],
  properties: { project_id: { type: "string" }, task_ids: { type: "array", items: { type: "integer" } } }, additionalProperties: false },
  response_schema: { type: "object", required: ["data"], properties: { code: { type: "integer" }, data: { type: "array", items: { type: "object" } } } } });
const detail = (input: Record<string, unknown> = {}) => ({ code: 0, data: [{ task_id: 200, event_id: 100,
  task_type: "TASK_IMG2VIDEO_SEEDANCE_V2_5", input_params: { inner_task_type: "reference2video", ...input } }] });
const parse = (response: any) => parseOfficialHistoryPage(historyDocument(), response, context);
const enrich = (response: any, result: any) => supplementOfficialHistoryDetails(taskDetailDocument(), response, result, [200], context);

describe("official history task-detail supplementation", () => {
  it("does not request detail for complete records and batches exact unique incomplete task IDs", () => {
    const complete = historyPage([historyRecord()]); expect(officialHistoryDetailTargets(complete, parse(complete))).toEqual([]);
    const record = historyRecord(); delete (record.task_create_parmas as any).generateAudio;
    const response = historyPage([record]); expect(officialHistoryDetailTargets(response, parse(response))).toEqual([200]);
  });
  it("fills exact normalized audio/aspect/resolution/format without changing prompt, materials or original response", () => {
    const record = historyRecord(), p = record.task_create_parmas as any;
    delete p.generateAudio; delete p.aspect; delete p.resolution; delete p.output_format;
    const response = historyPage([record]), original = structuredClone(response);
    const result = enrich(response, detail({ generate_audio: true, aspect: "16:9", resolution: "720p", output_format: "mp4" }));
    expect(result.issues.size).toBe(0); expect(parse(result.response).entries[0].editUnavailableReason).toBe("");
    expect(result.response.data.grouped_records[0].task_create_parmas).toEqual(historyRecord().task_create_parmas);
    expect(response).toEqual(original);
  });
  it("does not infer network-off from tools:null or a missing tool list", () => {
    for (const input of [{ tools: null }, {}]) {
      const record = historyRecord(); delete (record.task_create_parmas as any).tools;
      const result = enrich(historyPage([record]), detail(input)); expect(parse(result.response).entries[0].settings.networkEnabled).toBeUndefined();
      expect(parse(result.response).entries[0].editUnavailableReason).toContain("高级选项");
    }
  });
  it("uses explicit empty tools and exact booleans but never fills prompt, duration, model or material identities", () => {
    const record = historyRecord(), p = record.task_create_parmas as any;
    delete p.tools; delete p.auto_portrait_audit; delete p.duration; delete p.prompt; delete p.model_name;
    const response = enrich(historyPage([record]), detail({ tools: [], auto_portrait_audit: true, duration: 9, prompt: "unrelated", model_name: "other", image: [{ material_id: 999 }] })).response;
    const snapshot = response.data.grouped_records[0].task_create_parmas;
    expect(snapshot).toMatchObject({ tools: [], auto_portrait_audit: true, image: [{ material_id: 501 }] });
    for (const name of ["duration", "prompt", "model_name"]) expect(snapshot).not.toHaveProperty(name);
    expect(parse(response).entries[0].editUnavailableReason).not.toBe("");
  });
  it.each(["project", "session", "model", "mode", "event", "parameter"])("preserves original data on task/snapshot contradiction: %s", failure => {
    const record = historyRecord(); delete (record.task_create_parmas as any).generateAudio;
    const response = historyPage([record]), result = detail({ generate_audio: true }) as any;
    if (failure === "project") result.data[0].input_params.project_id = "foreign";
    if (failure === "session") result.data[0].input_params.avp_session_id = "foreign";
    if (failure === "model") result.data[0].input_params.model_variant = "other:reference2video";
    if (failure === "mode") result.data[0].input_params.inner_task_type = "img2video";
    if (failure === "event") result.data[0].event_id = 101;
    if (failure === "parameter") result.data[0].input_params.resolution = "1080p";
    const enriched = enrich(response, result); expect(enriched.issues.get("100")).toContain("冲突");
    expect(enriched.response).toEqual(response);
  });
  it.each(["wrong-task", "duplicate-task", "foreign-project", "foreign-session", "rejected", "malformed", "schema"])("rejects an unsafe task response: %s", failure => {
    const response = historyPage([historyRecord()]), result = detail() as any, document = taskDetailDocument();
    if (failure === "wrong-task") result.data[0].task_id = 201;
    if (failure === "duplicate-task") result.data.push(result.data[0]);
    if (failure === "foreign-project") result.data[0].project_id = "foreign";
    if (failure === "foreign-session") result.data[0].avp_session_id = "foreign";
    if (failure === "rejected") result.code = 403;
    if (failure === "malformed") result.data = null;
    if (failure === "schema") (document.response_schema as any).required.push("new_required");
    expect(() => supplementOfficialHistoryDetails(document, response, result, [200], context)).toThrow();
  });
  it("keeps missing exact tasks uneditable and does not borrow another task by array position", () => {
    const response = historyPage([historyRecord()]), result = enrich(response, { code: 0, data: [] });
    expect(result.issues.get("100")).toContain("未返回"); expect(result.response).toEqual(response);
  });
  it("does not turn malformed normalized toggles into valid options", () => {
    const record = historyRecord(); delete (record.task_create_parmas as any).generateAudio;
    const response = enrich(historyPage([record]), detail({ generate_audio: "true" })).response;
    expect(parse(response).entries[0].editUnavailableReason).toContain("原视频参数");
  });
});
