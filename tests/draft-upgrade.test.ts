import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { planDraftUpgrade, validateDraftUpgradeInput } from "../src/main/official-mcp/draft-upgrade";
import { verifiedOptionReadbackFailure } from "../src/main/official-mcp/verified-generation-options";
import { JobWorker } from "../src/main/job-worker";
import { context, model } from "./official-mcp-fixture";

const input = { projectId: "local-project", taskId: 100, resolution: "4k" as const };
const fields = { model_variant: { type: "string" }, project_id: { type: "string" }, avp_session_id: { type: "string" },
  is_final_from_draft: { type: "boolean" }, original_task_id: { type: "integer" }, resolution: { type: "string" } };
const document = () => ({ operation: "create", request_schema: { type: "object", required: ["model_variant", "project_id"], additionalProperties: false, properties: structuredClone(fields) } });
const models = () => [{ ...structuredClone(model), code: "doubao-seedance-2-5-260628" }];
// Redacted equivalent of real MCP draft task_detail; no CDN credential URLs.
const detail = () => ({ code: 0, data: [{ task_id: 100, status: "SUCCESS", is_draft: true, current_draft_valid: true,
  input_params: { is_draft: true, inner_task_type: "reference2video", resolution: "480p", aspect: "9:16" },
  result: { id: "original-seedance-task", model: "doubao-seedance-2-5-260628", duration: 4 } }] });
const echo = (resolution = "4k") => ({ is_final_from_draft: true, resolution, seedance_draft_task_id: "original-seedance-task" });

describe("official draft upgrade request", () => {
  it.each(["1080p", "4k"] as const)("upgrades the exact original task directly to %s with no creative re-generation fields", resolution => {
    const plan = planDraftUpgrade({ ...input, resolution }, context, detail(), models(), document());
    expect(plan.body).toEqual({ model_variant: model.model_variant, project_id: context.project_id, avp_session_id: context.avp_session_id,
      is_final_from_draft: true, original_task_id: 100, resolution });
    for (const key of ["prompt", "image", "video", "audio", "is_draft", "enhance_video_hd"]) expect(plan.body).not.toHaveProperty(key);
  });
  it.each([null, {}, { ...input, resolution: "8k" }, { ...input, taskId: "100" }, { ...input, taskId: 0 }, { ...input, taskId: 1.5 }, { ...input, prompt: "injected" }])("rejects invalid/injected renderer input %j", value => {
    expect(() => validateDraftUpgradeInput(value as any)).toThrow();
  });
  it.each(["expired", "not-draft", "not-successful", "wrong-task", "wrong-project", "missing-source", "unsupported-resolution", "closed-schema", "missing-flag", "wrong-model"])("stops before dispatch when %s", scenario => {
    const d: any = detail(), m: any = models(), doc: any = document();
    if (scenario === "expired") d.data[0].current_draft_valid = false;
    if (scenario === "not-draft") d.data[0].is_draft = false;
    if (scenario === "not-successful") d.data[0].status = "FAIL";
    if (scenario === "wrong-task") d.data[0].task_id = 101;
    if (scenario === "wrong-project") d.data[0].project_id = "other-project";
    if (scenario === "missing-source") delete d.data[0].result.id;
    if (scenario === "unsupported-resolution") m[0].agent_schema.params.resolution.options = ["720p"];
    if (scenario === "closed-schema") doc.request_schema.properties.resolution.enum = ["1080p"];
    if (scenario === "missing-flag") delete doc.request_schema.properties.is_final_from_draft;
    if (scenario === "wrong-model") m[0].code = "other";
    expect(() => planDraftUpgrade(input, context, d, m, doc)).toThrow();
  });
  it.each(["create", "task-detail"] as const)("requires both original draft identity and selected resolution in %s readback", source => {
    const required = planDraftUpgrade(input, context, detail(), models(), document()).requiredReadback;
    const wrap = (value: unknown) => source === "create" ? { data: { data: { task_data: { input_params: value } } } } : { data: [{ input_params: value }] };
    expect(verifiedOptionReadbackFailure(required, wrap(echo()), source)).toBeNull();
    expect(verifiedOptionReadbackFailure(required, wrap(echo("1080p")), source)).toBe("contradictory");
    expect(verifiedOptionReadbackFailure(required, wrap({ ...echo(), seedance_draft_task_id: "other" }), source)).toBe("contradictory");
    expect(verifiedOptionReadbackFailure(required, wrap({ ...echo(), is_draft: true }), source)).toBe("contradictory");
    expect(verifiedOptionReadbackFailure(required, wrap({ resolution: "4k" }), source)).toBe("missing");
  });
  describe.each(["create", "task-detail"] as const)("resolution unit case in %s upgrade readback", source => {
    const wrap = (value: unknown) => source === "create" ? { data: { data: { task_data: { input_params: value } } } } : { data: [{ input_params: value }] };
    it.each([["4k", "4K"], ["1080p", "1080P"]] as const)("accepts only a unit-case change %s / %s without modifying the required receipt", (resolution, returned) => {
      const required = planDraftUpgrade({ ...input, resolution }, context, detail(), models(), document()).requiredReadback;
      const before = structuredClone(required);
      expect(verifiedOptionReadbackFailure(required, wrap(echo(returned)), source)).toBeNull();
      expect(required).toEqual(before);
      expect(verifiedOptionReadbackFailure(required, wrap({ ...echo(returned), seedance_draft_task_id: "other" }), source)).toBe("contradictory");
      expect(verifiedOptionReadbackFailure(required, wrap({ ...echo(returned), is_final_from_draft: "true" }), source)).toBe("contradictory");
      expect(verifiedOptionReadbackFailure(required, wrap({ ...echo(returned), is_draft: true }), source)).toBe("contradictory");
    });
    it.each(["2160p", "1080p", "4.0K", " 4K", "4K\n", "AUTO", null, 4])("still rejects non-case resolution change %s", returned => {
      const required = planDraftUpgrade(input, context, detail(), models(), document()).requiredReadback;
      expect(verifiedOptionReadbackFailure(required, wrap({ ...echo(), resolution: returned }), source)).toBe("contradictory");
    });
  });
});

describe("draft upgrade queue and actual official worker boundary", () => {
  let directory: string, db: XinyingDatabase, core: XinyingService;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-draft-upgrade-"));
    const paths = createAppPaths(directory); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), new Date().toISOString());
  });
  afterEach(() => { db.close(); if (path.dirname(directory) !== os.tmpdir() || !path.basename(directory).startsWith("xinying-draft-upgrade-")) throw Error("Unsafe fixture cleanup"); fs.rmSync(directory, { recursive: true, force: true }); });
  function harness(scenario = "normal") {
    const project = core.createProject({ name: "保留当前草稿", prompt: "不得改动当前工作台", modelName: model.model_name,
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" });
    let created = 0;
    const runtime = { available: vi.fn(async () => false), upload: vi.fn(), install: vi.fn() };
    const oauth = { store: { read: () => ({ clientId: "fixture-client" }), available: () => true }, connecting: false, accessToken: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
    const callTool = vi.fn(async (name: string, args: any) => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs") return { data: { ...(args.api_code === "t2v_session_task_create" ? document() : { operation: "query", request_schema: { type: "object", properties: args.api_code === "model_list" ? { select_tag_list: {} } : { project_id: {}, task_ids: {} } } }), api_code: args.api_code } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: models() } };
      if (name === "blue_exec_api" && args.api_code === "task_detail") {
        if (args.body.task_ids[0] === 100) return detail();
        return { data: [{ task_id: 200, status: "SUCCESS", input_params: echo(), artifacts: [{ state: "ready", media_type: "video", url: "https://media.example/upgraded.mp4", width: 2160, height: 3840 }] }] };
      }
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        created++;
        if (scenario === "lost-response") throw Error("lost response after paid dispatch");
        if (scenario === "alternate-response") return { data: { task_id: 200, message: "PRIVATE_RESPONSE" } };
        return { data: { id: null, data: { project_id: context.project_id, base_task_id: 200,
          task_data: { input_params: scenario === "missing-echo" ? {} : echo(scenario === "wrong-resolution" ? "1080p" : args.body.resolution) } } } };
      }
      throw Error(`Unexpected tool: ${name}:${args.api_code}`);
    });
    const official = new OfficialMcpService(core, oauth as any, runtime as any, { callTool, reset: vi.fn() });
    return { project, official, callTool, runtime, created: () => created };
  }
  it("only reads during preview; queues one immutable job, submits MCP once and publishes the upgraded result without overwriting the workbench", async () => {
    const h = harness(), original = core.getProject(h.project.id), value = { ...input, projectId: h.project.id };
    const preview = await h.official.prepareDraftUpgrade(value);
    expect(core.listJobs()).toEqual([]); expect(h.created()).toBe(0);
    const job = h.official.enqueueDraftUpgrade(preview.selectionId!);
    expect(job.status).toBe("queued"); expect(job.references).toEqual([]);
    const again = await h.official.prepareDraftUpgrade(value); expect(again.existingJob?.id).toBe(job.id);
    const worker = new JobWorker(core, h.official);
    try {
      await (worker as any).processQueue();
      expect(core.getJob(job.id)).toMatchObject({ status: "running", platformTaskId: "official:200" });
      await worker.refreshGenerationReceipts([job.id]);
      expect(core.getJob(job.id).status).toBe("completed");
      expect(core.listResults(h.project.id)).toEqual(expect.arrayContaining([expect.objectContaining({ jobId: job.id, outputUrl: "https://media.example/upgraded.mp4" })]));
      expect(core.getProject(h.project.id)).toEqual(original); expect(h.created()).toBe(1);
      expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.runtime.available).not.toHaveBeenCalled();
      expect(h.callTool.mock.calls.some(([name]) => ["switch_context", "create_runtime_lease"].includes(name))).toBe(false);
      db.close(); db = new XinyingDatabase(core.paths.databasePath); core = new XinyingService(db, core.paths);
      // The original queued receipt, not an in-memory click lock, owns dedupe.
      expect(core.getJob(job.id).parameters.draftUpgrade).toMatchObject({ sourceTaskId: 100, resolution: "4k" });
      const restarted = new OfficialMcpService(core, { store: { read: () => ({ clientId: "fixture-client" }), available: () => true } } as any,
        h.runtime as any, { callTool: h.callTool, reset: vi.fn() });
      const callsBeforeRestart = h.callTool.mock.calls.length;
      expect((await restarted.prepareDraftUpgrade(value)).existingJob?.id).toBe(job.id);
      expect(h.callTool.mock.calls).toHaveLength(callsBeforeRestart);
      expect(core.listJobs()).toHaveLength(1);
    } finally { worker.stop(); }
  });
  it.each(["lost-response", "wrong-resolution", "missing-echo", "alternate-response"])("never replays a paid/unknown CREATE after %s", async scenario => {
    const h = harness(scenario), preview = await h.official.prepareDraftUpgrade({ ...input, projectId: h.project.id });
    const job = h.official.enqueueDraftUpgrade(preview.selectionId!), worker = new JobWorker(core, h.official);
    try {
      await (worker as any).processQueue(); expect(core.getJob(job.id).status).toBe("needs-human");
      const attempt = core.getJob(job.id).parameters.officialAttempt;
      expect(attempt).toBeTruthy();
      if (scenario === "lost-response") expect(attempt.responseInspection).toBeUndefined();
      if (scenario === "alternate-response") {
        expect(attempt.responseInspection).toMatchObject({ confirmed: false, category: "alternate-task-number" });
        expect(attempt.returnedIdEvidence).toEqual({}); expect(attempt.returnedIds).toBeUndefined();
        expect(core.getJob(job.id).parameters.officialReceipt).toBeUndefined();
        expect(JSON.stringify(attempt.responseInspection)).not.toContain("PRIVATE_RESPONSE");
      }
      core.resumeJob(job.id); await (worker as any).processQueue(); expect(h.created()).toBe(1);
      expect((await h.official.prepareDraftUpgrade({ ...input, projectId: h.project.id })).existingJob?.id).toBe(job.id);
    } finally { worker.stop(); }
  });
  it("rejects a stale native approval without queueing or changing the target", async () => {
    const h = harness(), preview = await h.official.prepareDraftUpgrade({ ...input, projectId: h.project.id });
    core.updateProject(h.project.id, { name: "用户已切换草稿" });
    expect(() => h.official.enqueueDraftUpgrade(preview.selectionId!)).toThrow("变化");
    expect(core.listJobs()).toEqual([]); expect(h.created()).toBe(0);
  });
});
