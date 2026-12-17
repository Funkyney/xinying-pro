import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AppError } from "../src/core/errors";
import { createAppPaths } from "../src/core/paths";
import { XinyingService } from "../src/core/service";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { JobWorker } from "../src/main/job-worker";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import type { Job } from "../src/shared/contracts";
import { pngImageFixture } from "./fixtures/png-image";
import { materialDetailDoc, materialDetailResult, materialDetailRootDoc, materialDetailRootResult } from "./official-material-fixture";
import { context, model, normalizedOfficialGenerationInput, properties } from "./official-mcp-fixture";
import observedMaterialDetail from "./fixtures/official-material-detail-20261217.json";
import { historyRecord } from "./official-history-fixture";
import { libraryDocument, libraryItem, libraryPage } from "./official-library-fixture";

type JsonObject = Record<string, any>;
type DetailShape = "current" | "legacy";

// All business IDs, files, URLs, receipts and model responses in this file are
// synthetic. The current protocol fixture mirrors a read-only declaration; no
// test is evidence of an actual upload, paid generation or account permission.
const imageModel = {
  model_name: "GPT Image 2 稳定版", model_variant: "gpt-image-2:txt2img",
  agent_schema: { input_slots: [{ slot: "prompt", required: true }, { slot: "image", required: false, max_count: 16 }],
    params: { aspect: { options: ["16:9", "1:1"] }, resolution: { options: ["2K"] }, image_generation_numbers: { supported: true, options: [1], default: 1 } } },
  function_list: [{ inner_task_type: "txt2img", inputConfig: { imageValidation: { maxSize: 15, formats: ["jpeg", "jpg", "png"] } },
    outputConfig: { toolList: [{ type: "web_search", supported: false, default: false }], prompt_optimizer: { supported: false, default: null } } }],
};

describe("current material-detail protocol → actual shared generation executor (zero network)", () => {
  let root: string, db: XinyingDatabase, core: XinyingService;
  const runs: AiGenerationSubmissionService[] = [], workers: JobWorker[] = [];
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-current-detail-test-"));
    const paths = createAppPaths(path.join(root, "app-data"));
    db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("Synthetic material regression must never access a real service"); }));
  });
  afterEach(async () => {
    for (const run of runs.splice(0)) await run.shutdown();
    for (const worker of workers.splice(0)) worker.stop();
    db.close(); vi.unstubAllGlobals(); vi.restoreAllMocks();
    const target = path.resolve(root);
    if (path.dirname(target) !== os.tmpdir() || !path.basename(target).startsWith("xinying-current-detail-test-")) throw Error("Unexpected owned regression cleanup path");
    fs.rmSync(target, { recursive: true, force: true });
  });

  function project(image = false) {
    return core.createProject({ name: "Synthetic current material contract", prompt: "@图1 保留构图，镜头缓慢推进。", mode: image ? "image-generation" : "reference-to-video",
      modelName: image ? imageModel.model_name : model.model_name, resolution: image ? "2K" : "720p", duration: 5,
      aspectRatio: "16:9", smartBalance: !image, autoPortraitAudit: !image, networkEnabled: false, audioEnabled: false,
      platformWorkspaceId: "synthetic-team", platformProjectId: "synthetic-catalog-project",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" });
  }
  function referenceFile() {
    const file = path.join(root, "synthetic-reference.png"); fs.writeFileSync(file, pngImageFixture("current-detail-single-image")); return file;
  }
  function task(image = false) {
    const p = project(image); core.addReferences(p.id, [referenceFile()]);
    return core.updateJob(core.submitGeneration(p.id).id, { status: "submitting" });
  }
  function harness(options: { shape?: DetailShape; image?: boolean; guard?: (job: Job) => void } = {}) {
    const state = { actor: "synthetic-current-detail-client", shape: options.shape ?? "current" as DetailShape,
      documents: [] as JsonObject[], documentReads: 0, detailReads: 0, creates: 0,
      detail: null as null | ((id: number) => JsonObject), onDocument: null as null | ((count: number) => void) };
    const runtime = { available: vi.fn(async () => true), install: vi.fn(async () => undefined), upload: vi.fn(async () => 501) };
    const oauth = { store: { available: () => true, read: () => ({ clientId: state.actor }) }, connecting: false };
    const createProperties: JsonObject = { ...properties, text: {}, project_id: {}, avp_session_id: {}, image_generation_numbers: {},
      output_format: {}, tools: {}, enhance_video_hd: {}, auto_portrait_audit: {},
      image: { type: "array", minItems: 1, maxItems: 16, items: { type: "object", required: ["material_id"],
        properties: { material_id: { type: "integer", minimum: 1 } }, additionalProperties: false } } };
    const callTool = vi.fn(async (name: string, args: JsonObject = {}): Promise<JsonObject> => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs" && args.api_code === "material_detail") {
        state.documentReads++; state.onDocument?.(state.documentReads);
        const fallback = state.shape === "legacy" ? materialDetailDoc() : observedMaterialDetail;
        return { data: structuredClone(state.documents[Math.min(state.documentReads - 1, state.documents.length - 1)] ?? fallback) };
      }
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code,
        operation: args.api_code === "t2v_session_task_create" ? "create" : "query",
        request_schema: { type: "object", properties: args.api_code === "model_list" ? { select_tag_list: {} }
          : args.api_code === "t2v_session_task_create" ? createProperties : { task_ids: {}, project_id: {} } } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [structuredClone(options.image ? imageModel : model)] } };
      if (name === "blue_exec_api" && args.api_code === "material_detail") {
        state.detailReads++;
        return state.detail ? state.detail(args.body.material_id) : state.shape === "legacy"
          ? materialDetailResult(args.body.material_id, "image")
          : { code: 0, status: "success", message: "synthetic protocol envelope", data: materialDetailRootResult(args.body.material_id, "ai_image") };
      }
      if (name === "create_runtime_lease") return { runtime_endpoint: "https://www.blueaivideo.com/runtime", runtime_lease: "synthetic-never-real" };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        state.creates++;
        const input = options.image ? { ...args.body } : { ...normalizedOfficialGenerationInput(args.body), prompt: args.body.prompt, aspect: args.body.aspect };
        return { data: { id: 100 + state.creates, data: { base_task_id: 200 + state.creates,
          project_id: context.project_id, avp_session_id: context.avp_session_id,
          auto_portrait_audit: args.body.auto_portrait_audit === true ? { enabled: true } : null,
          task_data: { input_params: input } } } };
      }
      throw Error(`Unexpected synthetic operation ${name}:${String(args.api_code)}`);
    });
    const official = new OfficialMcpService(core, oauth as any, runtime, { callTool, reset: vi.fn() }, options.guard);
    return { state, runtime, oauth, callTool, official };
  }
  function sentBody(h: ReturnType<typeof harness>) {
    return h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args?.api_code === "t2v_session_task_create")?.[1]?.body;
  }
  function expectNoWrites(h: ReturnType<typeof harness>) {
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.state.creates).toBe(0);
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
  }

  it.each(["current", "legacy"] as const)("submits Seedance 2.5 with one PNG through %s material declarations, preserving original bytes and audit", async shape => {
    const original = task(), bytes = fs.readFileSync(original.references[0].filePath), h = harness({ shape });
    expect(await h.official.submitIfSupported(original)).toMatchObject({ status: "running" });
    expect(sentBody(h)).toMatchObject({ model_variant: model.model_variant, prompt: original.promptSnapshot,
      image: [{ material_id: 501 }], auto_portrait_audit: true, duration: 5, resolution: "720p" });
    expect(sentBody(h).image[0]).toEqual({ material_id: 501 });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.state.creates).toBe(1); expect(h.state.detailReads).toBe(1);
    expect(fs.readFileSync(original.references[0].filePath)).toEqual(bytes);
    expect(core.getJob(original.id).parameters.officialReceipt).toMatchObject({ taskId: 201 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("also accepts an explicitly declared direct payload without looking for arbitrary nested identities", async () => {
    const original = task(), h = harness(); h.state.detail = id => materialDetailRootResult(id, "image");
    expect(await h.official.submitIfSupported(original)).toMatchObject({ status: "running" });
    expect(sentBody(h).image).toEqual([{ material_id: 501 }]); expect(h.state.creates).toBe(1);
    expect(h.runtime.upload).toHaveBeenCalledOnce();
  });

  it("keeps a one-image AI Director plan on the existing official shared worker with the current payload contract", async () => {
    const p = project(), file = referenceFile(), store = new AiStore(db, { available: () => false, encrypt: value => value, decrypt: value => value });
    const conversation = store.create(p.id).conversation.id, workspace = new AiWorkspaceService(store, db);
    workspace.grant(conversation, { root, mode: "read-only", cloudAnalysis: false, platformUpload: true });
    const plans = new AiGenerationPlanService(store, workspace, core);
    const plan = plans.save(conversation, { prompt: "@图1 保持人物和构图，生成5秒短片。", count: 1,
      materials: [{ kind: "file", path: file }], settings: { mode: "reference-to-video", modelName: model.model_name, autoPortraitAudit: true } }, 0);
    let submissions: AiGenerationSubmissionService;
    const h = harness({ guard: job => submissions.assertJobAllowed(job) });
    const worker = new JobWorker(core, h.official, job => submissions.assertJobAllowed(job)); workers.push(worker);
    submissions = new AiGenerationSubmissionService(store, workspace, plans, core, { ensureAppReady: async () => ({ ready: true }),
      timeoutMs: 2000, sleep: async () => { await (worker as any).processQueue(); } }); runs.push(submissions);
    const started = submissions.start(conversation, plan.revision, true); await submissions.drain();
    expect(submissions.latest(conversation)).toMatchObject({ id: started.id, status: "submitted", successBoundary: "heart-generating", count: 1 });
    expect(sentBody(h)).toMatchObject({ model_variant: model.model_variant, image: [{ material_id: 501 }], auto_portrait_audit: true });
    expect(core.listJobsByKind("generation")).toHaveLength(1); expect(h.state.creates).toBe(1); expect(h.runtime.upload).toHaveBeenCalledOnce();
    expect(submissions.start(conversation, plan.revision, true).id).toBe(started.id);
    expect(h.state.creates).toBe(1); expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the same current material identity for native image generation without inheriting video-only controls", async () => {
    const original = task(true), h = harness({ image: true });
    expect(await h.official.submitIfSupported(original)).toMatchObject({ status: "running" });
    const body = sentBody(h);
    expect(body).toMatchObject({ model_variant: imageModel.model_variant, image: [{ material_id: 501 }], image_generation_numbers: 1 });
    expect(body).not.toHaveProperty("duration"); expect(body).not.toHaveProperty("generateAudio"); expect(body).not.toHaveProperty("auto_portrait_audit");
    expect(h.state.creates).toBe(1); expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["wrong-id", "string-id", "wrong-kind", "missing-kind", "failed-envelope"])("rejects %s after upload without a paid intent and retains the confirmed upload", async fault => {
    const original = task(), h = harness();
    h.state.detail = id => {
      const result: JsonObject = { code: 0, status: "success", data: materialDetailRootResult(id, "image") };
      if (fault === "wrong-id") result.data.material_id = id + 1;
      if (fault === "string-id") result.data.material_id = String(id);
      if (fault === "wrong-kind") result.data.material_type = "video";
      if (fault === "missing-kind") delete result.data.material_type;
      if (fault === "failed-envelope") result.code = 503;
      return result;
    };
    await expect(h.official.submitIfSupported(original)).rejects.toMatchObject({ code: "OFFICIAL_MATERIAL_DETAIL_INVALID" });
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.state.creates).toBe(0);
    expect(core.getJob(original.id).parameters.officialAttempt).toBeUndefined();
    expect(core.getJob(original.id).parameters.officialUploadPending).toBeNull();
    const actor = crypto.createHash("sha256").update(h.state.actor).digest("hex");
    const key = `official_upload:${actor}:${context.project_id}:${original.references[0].sha256}`;
    expect(db.db.prepare("SELECT value_json FROM settings WHERE key=?").get(key)).toEqual({ value_json: "501" });
  });

  it("fails closed before upload when repeated documents cannot declare material type", async () => {
    const original = task(), h = harness(), bad: JsonObject = materialDetailRootDoc();
    delete bad.response_schema.properties.material_type; h.state.documents = [bad];
    await expect(h.official.submitIfSupported(original)).rejects.toMatchObject({ code: "OFFICIAL_ROUTE_UNAVAILABLE" });
    expectNoWrites(h); expect(h.state.documentReads).toBeLessThanOrEqual(2);
    expect(core.getJob(original.id).parameters.officialAttempt).toBeUndefined();
  });

  it("refreshes a cached incompatible document once in the same scope before the first upload", async () => {
    const original = task(), h = harness(), stale: JsonObject = materialDetailRootDoc();
    delete stale.response_schema.properties.material_type;
    h.state.documents = [stale, materialDetailRootDoc()];
    await (h.official as any).apiDocs("material_detail", context);
    expect(h.state.documentReads).toBe(1); expectNoWrites(h);
    expect(await h.official.submitIfSupported(original)).toMatchObject({ status: "running" });
    expect(h.state.documentReads).toBe(2); expect(h.state.creates).toBe(1); expect(h.runtime.upload).toHaveBeenCalledOnce();
    expect(h.callTool.mock.calls.filter(([name, args]) => name === "blue_query_api_docs" && args?.api_code === "material_detail")
      .every(([, args]) => args.context_ref === context.context_ref)).toBe(true);
    expect(h.callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
  });

  it.each(["cancelled", "identity"] as const)("stops a %s change during read-only document refresh before any write", async change => {
    const original = task(), h = harness(), stale: JsonObject = materialDetailRootDoc();
    delete stale.response_schema.properties.material_type; h.state.documents = [stale, materialDetailRootDoc()];
    await (h.official as any).apiDocs("material_detail", context);
    h.state.onDocument = count => { if (count === 2) { if (change === "cancelled") core.updateJob(original.id, { status: "cancelled" }); else h.state.actor = "different-synthetic-actor"; } };
    await expect(h.official.submitIfSupported(original)).rejects.toMatchObject({ code: change === "cancelled" ? "OFFICIAL_JOB_CANCELLED" : "OFFICIAL_CAPABILITY_INSPECTION_CHANGED" });
    expect(h.state.documentReads).toBe(2); expectNoWrites(h); expect(core.getJob(original.id).parameters.officialAttempt).toBeUndefined();
  });

  it("keeps an uploaded ID through detail failure and explicit restart/resume, without a second upload or lease", async () => {
    const original = task(), initial = harness();
    initial.state.detail = () => { throw new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "synthetic detail unavailable"); };
    await expect(initial.official.submitIfSupported(original)).rejects.toMatchObject({ code: "OFFICIAL_MATERIAL_DETAIL_UNAVAILABLE" });
    expect(initial.runtime.upload).toHaveBeenCalledOnce(); expect(initial.state.creates).toBe(0);
    core.updateJob(original.id, { status: "needs-human", errorCode: "OFFICIAL_MATERIAL_DETAIL_UNAVAILABLE", errorMessage: "synthetic detail unavailable" });
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    core.resumeJob(original.id); const restored = harness(); restored.runtime.available.mockResolvedValue(false);
    const worker = new JobWorker(core, restored.official); workers.push(worker); await (worker as any).processQueue();
    expect(core.getJob(original.id)).toMatchObject({ status: "running", platformTaskId: "official:201" });
    expect(restored.runtime.upload).not.toHaveBeenCalled(); expect(restored.state.creates).toBe(1);
    expect(restored.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    const accepted = core.getJob(original.id); await restored.official.submitIfSupported(accepted);
    expect(restored.state.creates).toBe(1); expect(restored.runtime.upload).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["image", "video"] as const)("restores a project-library %s result from the current detail payload, without borrowing workbench values or generating", async kind => {
    const p = project(kind === "image"), h = harness({ image: kind === "image" });
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)")
      .run("official_mcp_context_v1", JSON.stringify(context), "synthetic saved context");
    const originalProject = core.getProject(p.id), snapshot: JsonObject = structuredClone(historyRecord().task_create_parmas);
    snapshot.prompt = "@图1 synthetic original creation, never the current workbench prompt";
    if (kind === "image") Object.assign(snapshot, { model_name: "Seedream 5.0 Pro", model_variant: "seedream5:txt2img", aspect: "1:1", resolution: "2K", output_format: null });
    const output = `https://example.invalid/synthetic-original.${kind === "image" ? "png" : "mp4"}`;
    const record = { id: "synthetic-current-result", projectId: p.id, platformProjectId: p.platformProjectId, platformTaskId: "material:remote-project:42", jobId: null,
      source: "project" as const, mediaKind: kind, officialMaterial: { materialId: 42, remoteProjectId: context.project_id },
      name: "Synthetic project result", prompt: "", outputUrl: output, previewUrl: null, outputPath: null,
      marked: false, available: true, createdAt: "2026-12-17T00:00:00Z", lastSeenAt: "synthetic" };
    core.syncPlatformResults(p.id, [record], "project", { authoritative: false, exactOriginalUrls: true });
    const results = core.listResults(), originalCall = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args: JsonObject = {}) => {
      if (name === "blue_query_api_docs" && args.api_code === "material_list") {
        const doc: JsonObject = libraryDocument(); doc.request_schema.properties.material_id = { type: "integer" }; return { data: doc };
      }
      if (name === "blue_exec_api" && args.api_code === "material_list") {
        const page = libraryPage([{ ...libraryItem(42, `ai_${kind}`), is_ai_generated: true }]);
        return { ...page, data: { ...page.data, project_id: context.project_id } };
      }
      return originalCall(name, args);
    });
    h.state.detail = id => ({ code: 0, status: "success", data: { ...materialDetailRootResult(id, `ai_${kind}`),
      cdn_url: output, format: kind === "image" ? "png" : "mp4", task_create_parmas: snapshot } });
    const preview = await h.official.prepareResultHistoryEdit(record.id);
    expect(preview.entry.source).toMatchObject({ remoteProjectId: context.project_id, resultMaterialId: 42 });
    expect(preview.entry.settings.prompt).toBe(snapshot.prompt);
    const draft = h.official.copyResultHistoryEdit(preview.selectionId);
    expect(draft).toMatchObject({ prompt: snapshot.prompt, mode: kind === "image" ? "image-generation" : "reference-to-video",
      historySource: { resultMaterialId: 42, needsTargetSelection: true } });
    expect(draft.historySource?.materials.map(material => material.officialMaterialId)).toEqual([501]);
    expect(core.getProject(p.id)).toEqual(originalProject); expect(core.listResults()).toEqual(results);
    expect(core.listJobs()).toEqual([]); expectNoWrites(h);
    expect(h.callTool.mock.calls.filter(([name]) => name === "blue_exec_api").map(([, args]) => args?.api_code)).toEqual(["material_list", "material_detail"]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([false, true])("verifies the current payload before standalone portrait registration (wrong media type=%s)", async wrongType => {
    const p = project(), file = referenceFile(), portrait = core.addPortraits([file], true)[0];
    core.updatePortraitMetadata(portrait.id, { applicationScope: "domestic" });
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)")
      .run("official_mcp_context_v1", JSON.stringify(context), "synthetic saved context");
    const queued = core.submitPortraitReview(portrait.id, p.id), review = core.updateJob(queued.id, { status: "submitting" }), h = harness();
    let registrations = 0, reviewQueries = 0;
    const originalCall = h.callTool.getMockImplementation()!;
    const createDocument = {
      api_code: "portrait_create", operation: "create", request_schema: { type: "object", additionalProperties: false,
        required: ["project_id", "items", "agreement_confirmed"], properties: {
          project_id: { type: "string" }, items: { type: "array", minItems: 1, items: { type: "object", required: ["material_id"], properties: {
            material_id: { type: "integer" }, display_name: { type: "string" }, gender: { type: "string" }, age_group: { type: "string" }, ethnicity: { type: "string" },
          } } }, owner_type: { type: "string" }, team_id: { type: "string" }, agreement_confirmed: { const: true },
          application_scope_list: { type: "array", items: { enum: ["seedance", "seedance_overseas"] } },
        } }, response_schema: { type: "object", required: ["code", "status", "data"], properties: { code: { type: "integer" }, status: { type: "string" },
        data: { type: "object", required: ["project_id", "items"], properties: { project_id: { type: "string" }, items: { type: "array" } } } } },
    };
    h.callTool.mockImplementation(async (name, args: JsonObject = {}) => {
      if (name === "blue_query_api_docs" && args.api_code === "portrait_create") return { data: createDocument };
      if (name === "blue_query_api_docs" && args.api_code === "portrait_query") return { data: { api_code: "portrait_query", operation: "query",
        request_schema: { type: "object", required: ["task_ids"], properties: { task_ids: { type: "array", items: { type: "integer" } } } }, response_schema: null } };
      if (name === "blue_exec_api" && args.api_code === "project_list") return { code: 0, data: [{ project_id: context.project_id,
        project_name: "Synthetic official project", app_domain: "VIDEO_PRODUCER", group_id: "synthetic-group", team_id: "synthetic-team", client_id: "synthetic-client" }] };
      if (name === "blue_exec_api" && args.api_code === "portrait_create") {
        registrations++;
        return { code: 0, status: "success", data: { project_id: context.project_id, items: [{ portrait_id: "portrait-201", base_task_id: 201,
          liveness_status: "reviewing", application_scope: "seedance" }] } };
      }
      if (name === "blue_exec_api" && args.api_code === "portrait_query") {
        reviewQueries++;
        return { code: 0, status: "success", data: { tasks: [{ task_id: 201, material_id: 501, status: "PROCESSING" }] } };
      }
      return originalCall(name, args);
    });
    h.state.detail = id => ({ code: 0, status: "success", data: materialDetailRootResult(id, wrongType ? "video" : "image") });
    if (wrongType) {
      await expect(h.official.submitPortraitReview(review)).rejects.toMatchObject({ code: "OFFICIAL_MATERIAL_DETAIL_INVALID" });
      expect(registrations).toBe(0); expect(core.getJob(review.id).parameters.officialPortraitAttempt).toBeUndefined();
      expect(core.getJob(review.id).parameters.officialPortraitReceipt).toBeUndefined();
    } else {
      expect(await h.official.submitPortraitReview(review)).toMatchObject({ status: "running", platformTaskId: "official-portrait:201" });
      const saved = core.getJob(review.id);
      expect(saved.parameters.officialPortraitReceipt).toMatchObject({ materialId: 501, kind: "image", items: [{ taskId: 201, portraitId: "portrait-201", scope: "seedance" }] });
      const body = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args?.api_code === "portrait_create")?.[1]?.body;
      expect(body).toMatchObject({ agreement_confirmed: true, application_scope_list: ["seedance"], items: [{ material_id: 501 }] });
      core.updateJob(review.id, { status: "running" });
      expect(await h.official.submitPortraitReview(core.getJob(review.id))).toMatchObject({ status: "running" });
      expect(registrations).toBe(1); expect(reviewQueries).toBe(1);
      expect(core.getPortrait(portrait.id).platformStatus).not.toBe("approved");
    }
    expect(h.runtime.upload).toHaveBeenCalledOnce(); expect(h.state.creates).toBe(0); expect(fetch).not.toHaveBeenCalled();
  });
});
