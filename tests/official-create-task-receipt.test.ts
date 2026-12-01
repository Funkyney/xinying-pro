import { describe, expect, it } from "vitest";
import { verifyOfficialTaskDetailReceipt } from "../src/main/official-mcp/create-receipt";
import { parseOfficialTaskResult } from "../src/main/official-mcp/results";
import { context } from "./official-mcp-fixture";
import type { JsonObject } from "../src/main/official-mcp/transport";

const body = { model_variant: "synthetic:txt2img", prompt: "原样保留", text: "原样保留", aspect: "16:9", image: [{ material_id: 9 }, { material_id: 2 }] };
// Live-shape regression: actual task_detail normalizes input and omits the
// original request's prompt/model/project/session. This is not a full echo.
const detail = (): JsonObject => ({ code: 0, data: [{ task_id: 81, event_id: null, status: "SUCCESS",
  input_params: { base_image_list: [], image_size: "2K", aspect: "16:9", image_generation_numbers: 1 },
  artifacts: [{ media_type: "image", state: "ready", url: "https://media.example/original.png" }] }] });
const check = (result: JsonObject) => verifyOfficialTaskDetailReceipt(result, context, { taskId: 81 }, body, () => undefined);
describe("exact task detail receipt recovery", () => {
  it("recovers exact task ID without inventing a website event/session or echoed settings", () => {
    const result = detail(), original = structuredClone(result);
    expect(check(result)).toEqual({ taskId: 81, projectId: context.project_id, contextSessionId: context.avp_session_id,
      conversationScope: "pro-local", targetVerification: "task-detail" });
    expect(result).toEqual(original);
  });
  it.each([
    { label: "another task", change: (r: JsonObject) => { r.data[0].task_id = 82; } },
    { label: "coerced ID", change: (r: JsonObject) => { r.data[0].task_id = "81"; } },
    { label: "duplicate", change: (r: JsonObject) => { r.data.push(structuredClone(r.data[0])); } },
    { label: "empty", change: (r: JsonObject) => { r.data = []; } },
    { label: "project conflict", change: (r: JsonObject) => { r.data[0].project_id = "different"; } },
    { label: "snapshot project conflict", change: (r: JsonObject) => { r.data[0].input_params.project_id = "different"; } },
    { label: "prompt conflict", change: (r: JsonObject) => { r.data[0].input_params.prompt = "changed"; } },
    { label: "returned aspect conflict", change: (r: JsonObject) => { r.data[0].input_params.aspect = "9:16"; } },
    { label: "material order conflict", change: (r: JsonObject) => { r.data[0].input_params.image = [...body.image].reverse(); } },
    { label: "coerced material ID", change: (r: JsonObject) => { r.data[0].input_params.image = [{ material_id: "9" }, { material_id: 2 }]; } },
    { label: "business failure", change: (r: JsonObject) => { r.code = 10004; } },
    { label: "unknown state", change: (r: JsonObject) => { r.data[0].status = "unknown"; } },
  ])("keeps $label unknown", ({ change }) => {
    const r = detail(); change(r); expect(() => check(r)).toThrow(expect.objectContaining({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }));
  });
  it("does not equate a UUID with an optional legacy primary key", () => {
    const avpEventId = "3f1d317c-0fd8-45d7-861c-0c2d4768beb7", r = detail();
    r.data[0].event_id = 71; r.data[0].avp_event_id = avpEventId;
    const receipt = verifyOfficialTaskDetailReceipt(r, context, { taskId: 81, avpEventId }, body, () => undefined);
    const job = { parameters: { mode: "image-generation" }, platformTaskId: "official:81" } as any;
    const running = { status: "running", platformTaskId: "official:81", message: "accepted" } as any;
    expect(parseOfficialTaskResult(job, receipt, r, running).outcome.status).toBe("completed");
    expect(() => parseOfficialTaskResult(job, { ...receipt, eventId: 72 }, r, running)).toThrow();
  });
});
