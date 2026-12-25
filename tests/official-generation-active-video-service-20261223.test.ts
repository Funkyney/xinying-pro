import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { JobWorker } from "../src/main/job-worker";
import { replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import { context } from "./official-mcp-fixture";

// Full saved official model/function/slot schemas; transport responses and
// resulting media are synthetic. No user files or actual generation are used.
const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/official-generation-model-update-20261223.json"), "utf8"));
const protocol = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/official-generation-protocol-20261223.json"), "utf8"));
const variant = "magi-2:reference2video";
const magi = fixture.models.find((model: any) => model.model_variant === variant);
const prompt = "Synthetic stable camera: a blue geometric sculpture slowly rotates above a plain white platform.";
const outputUrl = "https://example.invalid/synthetic-magi-original.mp4";

function syntheticOfficialService(core: XinyingService) {
  let dispatchedBody: any;
  const runtime = { available: vi.fn(async () => true), upload: vi.fn(async () => { throw Error("No uploads"); }), install: vi.fn(async () => { throw Error("No runtime installation"); }) };
  const callTool = vi.fn(async (tool: string, args: any = {}) => {
    if (tool === "get_current_context") return { active_context: context };
    if (tool === "blue_query_api_docs") {
      const document = args.api_code === "t2v_session_task_create" ? fixture.createDocument
        : args.api_code === "generation_submit" ? fixture.submitDocument : args.api_code === "task_status_query" ? protocol.taskStatusQuery
          : args.api_code === "model_list" ? { api_code: "model_list", operation: "query", request_schema: { type: "object", additionalProperties: false, properties: { select_tag_list: { type: "array" } } } }
            : args.api_code === "model_catalog_list" ? { api_code: "model_catalog_list", operation: "query", request_schema: { type: "object", additionalProperties: false, properties: { category: {}, detail: {}, id: {}, project_id: {} } } } : undefined;
      if (!document) throw Error(`Unexpected synthetic document: ${args.api_code}`); return { data: structuredClone(document) };
    }
    if (tool === "blue_exec_api" && args.api_code === "model_list") return { data: { models: structuredClone(fixture.models) } };
    if (tool === "blue_exec_api" && args.api_code === "model_catalog_list") {
      const items = fixture.catalog.filter((item: any) => !args.body.id || args.body.id === item.id);
      return { code: 0, data: { total: items.length, items: structuredClone(items) } };
    }
    if (tool === "blue_exec_api" && args.api_code === "generation_submit") {
      dispatchedBody = structuredClone(args.body);
      return { code: 0, data: { task_id: 71001, event_id: 71002, project_id: context.project_id, model: variant, input_params: structuredClone(args.body) } };
    }
    if (tool === "blue_exec_api" && args.api_code === "task_status_query") {
      expect(args.body).toEqual({ task_ids: [71001], project_id: context.project_id });
      return { code: 0, data: [{ task_id: 71001, event_id: 71002, project_id: context.project_id, model: variant,
        status: "SUCCESS", input_params: structuredClone(dispatchedBody), artifacts: [{ state: "ready", media_type: "video", url: outputUrl, width: 2520, height: 1080, duration: 7 }] }] };
    }
    throw Error(`Unexpected synthetic operation; legacy CREATE is forbidden: ${tool}/${args.api_code}`);
  });
  const official = new OfficialMcpService(core, { store: { available: () => true, read: () => ({ clientId: "synthetic-magi-active-account" }) }, connecting: false } as any,
    runtime as any, { callTool, reset: vi.fn() });
  return { official, runtime, callTool, get dispatchedBody() { return dispatchedBody; } };
}

describe("non-Seedance active video service and worker persistence, entirely synthetic", () => {
  let temporary: string, database: XinyingDatabase, core: XinyingService, worker: JobWorker | undefined;
  let serviceFixture: ReturnType<typeof syntheticOfficialService>;
  let catalog: Awaited<ReturnType<OfficialMcpService["refreshGenerationModels"]>>;
  beforeEach(async () => {
    replaceDynamicModelProfiles(null, []);
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-active-video-service-"));
    const paths = createAppPaths(temporary); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    database.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), "synthetic-only");
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No actual network, upload or paid generation in this test"); }));
    // Discover and validate the complete saved 58-model catalog before the
    // measured submit/query scenario. This prepares only the synthetic fixture.
    serviceFixture = syntheticOfficialService(core);
    catalog = await serviceFixture.official.refreshGenerationModels();
  });
  afterEach(async () => {
    worker?.stop(); await worker?.drain(); worker = undefined;
    replaceDynamicModelProfiles(null, []); vi.unstubAllGlobals(); vi.restoreAllMocks(); database.close();
    const target = fs.realpathSync.native(temporary), parent = fs.realpathSync.native(os.tmpdir());
    if (path.dirname(target) !== parent || !path.basename(target).startsWith("xinying-active-video-service-") || fs.lstatSync(temporary).isSymbolicLink()) throw Error("Unsafe synthetic cleanup target");
    fs.rmSync(target, { recursive: true, force: true });
  });
  it("submits exact Magi-2 text-to-video once through generation_submit and persists its original video via task_status_query", async () => {
    // This exact official model explicitly declares pure text video support;
    // no required reference is omitted and no fake material ID is inserted.
    expect(magi.model_tags).toContain("文生视频");
    expect(magi.agent_schema.input_slots.filter((slot: any) => slot.slot !== "prompt").every((slot: any) => !slot.required && !(slot.min_count > 0))).toBe(true);
    expect(magi.agent_schema.params.duration.options).toContain(7);
    expect(magi.agent_schema.params.aspect.options).toContain("21:9");
    expect(magi.agent_schema.params.resolution.options).toEqual(["1080p"]);
    expect(magi.function_list[0].outputConfig.prompt_optimizer).toMatchObject({ supported: true, default: true });
    const { official, runtime, callTool } = serviceFixture;
    expect(catalog.items).toHaveLength(58);
    expect(catalog.items.find(item => item.name === magi.model_name)).toMatchObject({ status: "compatible", verifiedGeneration: false,
      modes: expect.arrayContaining(["text-to-video"]), profile: { officialModelVariant: variant, officialApiCode: "generation_submit" } });
    const project = core.createProject({ name: "Synthetic Magi active video", mode: "text-to-video", modelName: magi.model_name, prompt,
      aspectRatio: "21:9", duration: 7, resolution: "1080p", audioEnabled: true, networkEnabled: false, smartBalance: false,
      promptOptimizer: true, autoPortraitAudit: false, draftMode: false, videoFormat: "mp4",
      platformUrl: `https://blueaivideo.com/avpAgent?projectId=${context.project_id}&sessionId=${context.avp_session_id}` });
    const savedProject = structuredClone(core.getProject(project.id)), job = core.submitGeneration(project.id);
    expect(job.references).toEqual([]);
    worker = new JobWorker(core, official); await (worker as any).processQueue();
    const dispatchedBody = serviceFixture.dispatchedBody;
    const running = core.getJob(job.id);
    expect(running).toMatchObject({ status: "running", platformTaskId: "official:71001" });
    expect(running.parameters.officialAttempt).toMatchObject({ apiCode: "generation_submit", modelVariant: variant, state: "accepted" });
    expect(running.parameters.officialReceipt).toMatchObject({ apiCode: "generation_submit", modelVariant: variant, taskId: 71001, eventId: 71002, projectId: context.project_id });
    expect(dispatchedBody).toEqual({ project_id: context.project_id, avp_session_id: context.avp_session_id, model: variant,
      prompt, aspect: "21:9", duration: 7, resolution: "1080p", generateAudio: true });
    // Magi's optimizer true is its explicit official default. The interface has
    // no standalone optimizer field; the saved choice stays true, not reset.
    expect(running.parameters.promptOptimizer).toBe(true); expect(dispatchedBody).not.toHaveProperty("prompt_optimizer");
    for (const slot of ["image", "video", "audio", "firstFrame", "tailFrame"]) expect(dispatchedBody).not.toHaveProperty(slot);
    await worker.refreshGenerationReceipts([job.id]);
    expect(core.getJob(job.id)).toMatchObject({ status: "completed", outputUrl, parameters: { officialOutputs: [{ url: outputUrl, mediaKind: "video" }] } });
    expect(core.listResults(project.id)).toEqual([expect.objectContaining({ jobId: job.id, mediaKind: "video", outputUrl, prompt })]);
    expect(core.getProject(project.id)).toEqual(savedProject);
    await (worker as any).processQueue();
    const creates = callTool.mock.calls.filter(([tool, args]) => tool === "blue_exec_api" && ["generation_submit", "t2v_session_task_create"].includes(args.api_code));
    expect(creates).toHaveLength(1); expect(creates[0][1].api_code).toBe("generation_submit");
    expect(callTool.mock.calls.filter(([tool, args]) => tool === "blue_exec_api" && args.api_code === "task_status_query")).toHaveLength(1);
    expect(callTool.mock.calls.some(([tool, args]) => ["switch_context", "create_runtime_lease"].includes(tool) || args.api_code === "task_detail")).toBe(false);
    expect(runtime.available).not.toHaveBeenCalled(); expect(runtime.upload).not.toHaveBeenCalled(); expect(runtime.install).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
    worker.stop(); await worker.drain(); worker = undefined;
    const receipt = structuredClone(core.getJob(job.id).parameters.officialReceipt), paths = core.paths;
    database.close(); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    expect(core.getJob(job.id).parameters.officialReceipt).toEqual(receipt);
    expect(core.listResults(project.id)).toEqual([expect.objectContaining({ jobId: job.id, mediaKind: "video", outputUrl, prompt })]);
  });
});
