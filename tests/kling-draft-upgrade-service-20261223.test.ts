import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { JobWorker } from "../src/main/job-worker";
import { context } from "./official-mcp-fixture";

const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/official-generation-model-update-20261223.json"), "utf8"));
const variant = "kling-v4-5-preview:img2video";
const kling = fixture.models.find((model: any) => model.model_variant === variant);
const queryDocument = { operation: "query", request_schema: { type: "object", additionalProperties: false,
  properties: { project_id: { type: "string" }, task_ids: { type: "array", items: { type: "integer" } } }, required: ["project_id", "task_ids"] } };
const original = () => ({ code: 0, data: [{ task_id: 100, status: "SUCCESS", is_draft: true, current_draft_valid: true,
  input_params: { model: variant, project_id: context.project_id, is_draft: true, aspect: "16:9", resolution: "480p" } }] });

describe("Kling draft worker uses only its frozen active protocol", () => {
  let directory: string, db: XinyingDatabase, core: XinyingService;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-kling-draft-"));
    const paths = createAppPaths(directory); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), new Date().toISOString());
  });
  afterEach(() => {
    db.close();
    if (path.dirname(directory) !== os.tmpdir() || !path.basename(directory).startsWith("xinying-kling-draft-")) throw Error("Unsafe fixture cleanup");
    fs.rmSync(directory, { recursive: true, force: true });
  });
  function harness(scenario: "normal" | "lost-response" | "wrong-model" = "normal") {
    const project = core.createProject({ name: "Existing manual workbench", prompt: "PRESERVE_WORKBENCH", modelName: kling.model_name,
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" });
    let creates = 0;
    const runtime = { available: vi.fn(async () => false), upload: vi.fn(), install: vi.fn() };
    const oauth = { store: { read: () => ({ clientId: "offline-client" }), available: () => true }, connecting: false, accessToken: vi.fn() };
    const callTool = vi.fn(async (name: string, args: any) => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, ...(args.api_code === "generation_submit" ? fixture.submitDocument
        : args.api_code === "model_list" ? { operation: "query", request_schema: { type: "object", properties: { select_tag_list: {} } } } : queryDocument) } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [kling] } };
      if (name === "blue_exec_api" && ["task_detail", "task_status_query"].includes(args.api_code)) {
        if (args.body.task_ids[0] === 100) return original();
        throw Error("This fixture does not poll or synthesize a completed generation");
      }
      if (name === "blue_exec_api" && args.api_code === "generation_submit") {
        creates++;
        if (scenario === "lost-response") throw Error("OFFLINE_PAID_RESPONSE_LOST");
        return { code: 0, data: { task_id: 200, event_id: 201, project_id: context.project_id,
          model: scenario === "wrong-model" ? "different:model" : variant, input_params: structuredClone(args.body) } };
      }
      throw Error(`Unexpected offline tool: ${name}:${args.api_code}`);
    });
    const official = new OfficialMcpService(core, oauth as any, runtime as any, { callTool, reset: vi.fn() });
    return { project, official, runtime, callTool, creates: () => creates };
  }
  it("previews with reads, queues the exact source once, and dispatches a single 1080p active upgrade", async () => {
    const h = harness(), before = core.getProject(h.project.id);
    const preview = await h.official.prepareDraftUpgrade({ projectId: h.project.id, taskId: 100, resolution: "1080p" });
    expect(h.creates()).toBe(0); expect(core.listJobs()).toEqual([]);
    const job = h.official.enqueueDraftUpgrade(preview.selectionId!);
    expect(job.parameters.draftUpgrade).toMatchObject({ sourceTaskId: 100, apiCode: "generation_submit", queryApiCode: "task_status_query", modelVariant: variant, resolution: "1080p" });
    expect(job.parameters.draftUpgrade).not.toHaveProperty("engineId");
    const worker = new JobWorker(core, h.official);
    try {
      await (worker as any).processQueue();
      const saved = core.getJob(job.id), attempt = saved.parameters.officialAttempt;
      expect(saved.status).toBe("running");
      expect(saved.parameters.officialReceipt).toMatchObject({ apiCode: "generation_submit", modelVariant: variant, taskId: 200, projectId: context.project_id });
      expect(attempt).toMatchObject({ apiCode: "generation_submit", queryApiCode: "task_status_query", state: "accepted", returnedIds: { taskId: 200, eventId: 201 }, activeResponseInspection: { confirmed: false } });
      expect(attempt).not.toHaveProperty("returnedIdEvidence"); expect(attempt).not.toHaveProperty("responseInspection");
      expect(attempt.requestDigest).toBe(createHash("sha256").update(JSON.stringify({ project: context.project_id, session: context.avp_session_id, apiCode: "generation_submit", body: attempt.body })).digest("hex"));
      expect(attempt.body).toEqual({ model: variant, project_id: context.project_id, avp_session_id: context.avp_session_id,
        is_final_from_draft: true, original_task_id: 100, resolution: "1080p" });
      expect(h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "generation_submit")).toHaveLength(1);
      expect(h.callTool.mock.calls.some(([name, args]) => ["switch_context", "create_runtime_lease"].includes(name) || args.api_code === "t2v_session_task_create")).toBe(false);
      expect(h.callTool.mock.calls.some(([name, args]) => name === "blue_exec_api" && args.api_code === "model_list" && args.body.select_tag_list[0] === "全部")).toBe(true);
      expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
      expect(core.getProject(h.project.id)).toEqual(before); expect(h.creates()).toBe(1);
    } finally { worker.stop(); }
  });
  it.each(["lost-response", "wrong-model"] as const)("does not reinterpret or replay a paid active request after %s", async scenario => {
    const h = harness(scenario), input = { projectId: h.project.id, taskId: 100, resolution: "1080p" as const };
    const preview = await h.official.prepareDraftUpgrade(input), job = h.official.enqueueDraftUpgrade(preview.selectionId!);
    const worker = new JobWorker(core, h.official);
    try {
      await (worker as any).processQueue();
      const saved = core.getJob(job.id);
      expect(saved.status).toBe("needs-human"); expect(saved.parameters.officialReceipt).toBeUndefined();
      expect(saved.parameters.officialAttempt.apiCode).toBe("generation_submit");
      expect(saved.parameters.officialAttempt).not.toHaveProperty("returnedIdEvidence");
      core.resumeJob(job.id); await (worker as any).processQueue();
      expect(h.creates()).toBe(1); expect((await h.official.prepareDraftUpgrade(input)).existingJob?.id).toBe(job.id);
    } finally { worker.stop(); }
  });
});
