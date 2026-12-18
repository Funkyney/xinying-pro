import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { inspectGenerationModelCatalog } from "../src/main/official-mcp/generation-model-adapter";
import { parseOfficialPortraitRecord, platformPortraitRows } from "../src/main/official-mcp/portrait-library";
import { assertNativeMaterialConstraints } from "../src/main/official-mcp/native-material-constraints";
import { officialOrderedMaterialReadbackFailure, officialPortraitAssetValue } from "../src/main/official-mcp/portrait-generation";
import { replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import { AiMediaProcessor } from "../src/main/ai/media";
import type { OfficialMaterial } from "../src/main/official-mcp/plan";
import type { JsonObject } from "../src/main/official-mcp/transport";
import full from "./fixtures/official-generation-models-20261218.json";
import create from "./fixtures/official-generation-create-20261218.json";
import detail from "./fixtures/official-material-detail-capabilities-v1-20261218.json";
import omniReadback from "./fixtures/official-omnihuman-normalized-image-readback-20261218.json";
import { context } from "./official-mcp-fixture";
import { portraitDocument, portraitRecord, portraitWindow } from "./official-portrait-fixture";

const models = Object.values(full.data.model_config_list).flat() as JsonObject[];
const selected = (variant: string) => models.find(model => model.model_variant === variant)!;
const publicImage = () => portraitRecord("public-character", { owner_type: "public", application_scope: "", display_name: "公共角色",
  source_asset_id: "exact-public-asset", thumbnail_url: "https://media.bluemediacdn.com/public-character.png" });
const response = (input: JsonObject) => ({ data: { data: { task_data: { input_params: input } } } });
let root: string | undefined, db: XinyingDatabase | undefined;
afterEach(() => {
  vi.restoreAllMocks(); replaceDynamicModelProfiles(null, []); db?.close(); db = undefined;
  if (root) { if (path.dirname(root) !== os.tmpdir() || !path.basename(root).startsWith("dedicated-asset-")) throw Error("invalid cleanup target"); fs.rmSync(root, { recursive: true, force: true }); root = undefined; }
});

describe("exact dedicated portrait asset protocols, not normal-image authorization", () => {
  it.each(["MiniMax-H3:reference2video", "omnihuman-2.0:img2video"])("requires complete exact ordered asset fields for %s readback", variant => {
    const asset = officialPortraitAssetValue(parseOfficialPortraitRecord(publicImage()), "image");
    const body = { model_variant: variant, image: [{ material_id: 7 }, asset] };
    expect(Object.isFrozen(asset)).toBe(true);
    expect(officialOrderedMaterialReadbackFailure(body, response({ image: structuredClone(body.image) }), "create")).toBeNull();
    expect(officialOrderedMaterialReadbackFailure(body, response({}), "create")).toBe("missing");
    expect(officialOrderedMaterialReadbackFailure(body, response({ image: [{ material_id: 7 }, { source_asset_id: asset.source_asset_id }] }), "create")).toBe("missing");
    for (const actual of [[asset, { material_id: 7 }], [{ material_id: 7 }, { ...asset, thumbnail_url: "https://media.example/wrong.png" }],
      [{ material_id: 7 }, { ...asset, material_id: 99 }], [{ material_id: 7 }, { ...asset, type: "normal" }]]) {
      expect(officialOrderedMaterialReadbackFailure(body, response({ image: actual }), "create")).toBe("contradictory");
    }
    const exact = { image_items_ordered: [{ type: "normal", material_id: 7 }, { type: "asset", ...asset }] };
    expect(officialOrderedMaterialReadbackFailure(body, response({ ...exact, image: [{ material_id: 7 }, { ...asset, source_asset_id: "wrong" }] }), "create")).toBe("contradictory");
    expect(officialOrderedMaterialReadbackFailure({ ...body, model_variant: "doubao-seedance-2-5-260628:reference2video" }, response({ image: body.image }), "create")).toBe("missing");
  });
  it("keeps asset handling bound to immutable official provenance and complete slot rules", async () => {
    const asset = officialPortraitAssetValue(parseOfficialPortraitRecord(publicImage()), "image");
    const raw = selected("MiniMax-H3:reference2video"), material: OfficialMaterial = { slot: "image", value: asset };
    const report = await assertNativeMaterialConstraints([material], raw, () => {}, { probe: vi.fn() });
    expect(report.deferredAssetChecks).toEqual([{ slot: "image", kind: "image" }]);
    for (const value of [{ ...asset }, JSON.parse(JSON.stringify(asset))]) {
      await expect(assertNativeMaterialConstraints([{ ...material, value }], raw, () => {}, { probe: vi.fn() })).rejects.toThrow("云素材缺少已核实");
    }
    await expect(assertNativeMaterialConstraints([material], { ...raw, model_variant: "MiniMax-H3:unknown" }, () => {}, { probe: vi.fn() })).rejects.toThrow();
    const omni = selected("omnihuman-2.0:img2video");
    await expect(assertNativeMaterialConstraints([material], omni, () => {}, { probe: vi.fn() })).rejects.toThrow("audio");
  });
  it("uses the same verified image asset protocol for all ten exact Seedance variants", async () => {
    const variants = models.filter(model => /^(?:doubao|dreamina)-seedance-2-/.test(model.model_variant));
    expect(variants).toHaveLength(10);
    const asset = officialPortraitAssetValue(parseOfficialPortraitRecord(publicImage()), "image");
    for (const raw of variants) {
      const slot = raw.model_variant.endsWith(":img2video") ? "firstFrame" : "image";
      const report = await assertNativeMaterialConstraints([{ slot, value: asset }], raw, () => {}, { probe: vi.fn() });
      expect(report.deferredAssetChecks, raw.model_variant).toEqual([{ slot, kind: "image" }]);
    }
  });
  it("accepts witnessed Omni normalized image URL content/order only with a fresh immutable asset proof", () => {
    const asset = officialPortraitAssetValue(parseOfficialPortraitRecord(portraitRecord("public-omni-fixture", { owner_type: "public", application_scope: "",
      source_asset_id: omniReadback.verified_public_asset.source_asset_id, thumbnail_url: omniReadback.verified_public_asset.thumbnail_url })), "image");
    const body = { model_variant: "omnihuman-2.0:img2video", image: [asset] }, result = omniReadback.create_response;
    expect(officialOrderedMaterialReadbackFailure(body, result, "create")).toBeNull();
    for (const untrusted of [{ ...asset }, JSON.parse(JSON.stringify(asset))]) {
      expect(officialOrderedMaterialReadbackFailure({ ...body, image: [untrusted] }, result, "create")).toBe("missing");
    }
    for (const variant of ["MiniMax-H3:reference2video", "doubao-seedance-2-5-260628:reference2video", "unknown:img2video"]) {
      expect(officialOrderedMaterialReadbackFailure({ ...body, model_variant: variant }, result, "create")).toBe("missing");
    }
    for (const extra of [{ reference_images: [] }, { reference_images: ["https://media.example.com/wrong"] },
      { source_asset_id: "wrong-asset" }, { image: [{ ...asset, source_asset_id: "wrong-asset" }] },
      { image_items_ordered: [{ type: "asset", ...asset, source_asset_id: "wrong-asset" }] }, { inner_task_type: "reference2video" }]) {
      const input = { ...result.data.data.task_data.input_params, ...extra };
      expect(officialOrderedMaterialReadbackFailure(body, response(input), "create")).toBe("contradictory");
    }
  });
});

describe("formal current-model service asset preflight, no network or real submit", () => {
  function harness(variant: string) {
    const raw = selected(variant), entry = inspectGenerationModelCatalog([raw], create)[0];
    expect(entry, entry.reason).toHaveProperty("status", "compatible");
    replaceDynamicModelProfiles("a".repeat(64), [entry.profile!], { projectId: context.project_id, sessionId: context.avp_session_id });
    root = fs.mkdtempSync(path.join(os.tmpdir(), "dedicated-asset-")); const paths = createAppPaths(root); db = new XinyingDatabase(paths.databasePath);
    const core = new XinyingService(db, paths), params = raw.agent_schema.params;
    const project = core.createProject({ name: "正式资产协议离线验收", modelName: raw.model_name, mode: "reference-to-video", prompt: "@图1 角色展示",
      aspectRatio: "自适应", resolution: params.resolution.default, duration: params.duration.default, videoFormat: "mp4", audioEnabled: false,
      autoPortraitAudit: false, promptOptimizer: params.prompt_optimizer?.default === true, smartBalance: false, networkEnabled: false,
      platformWorkspaceId: "team", platformProjectId: "catalog", platformUrl: `https://blueaivideo.com/avpAgent?projectId=${context.project_id}&sessionId=${context.avp_session_id}` });
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), "saved");
    const portrait = core.syncPlatformPortraits(platformPortraitRows([parseOfficialPortraitRecord(publicImage())], "team"), "team", false, { linkLocalByName: false })[0];
    core.updateProject(project.id, { portraitIds: [portrait.id], materialOrder: [`portrait:${portrait.id}`] });
    if (variant.startsWith("omnihuman")) { const audio = path.join(root, "synthetic.mp3"); fs.writeFileSync(audio, "synthetic audio fixture"); core.addReferences(project.id, [audio]); }
    vi.spyOn(AiMediaProcessor.prototype, "probe").mockResolvedValue({ kind: "audio", format: "mp3", durationSeconds: 5, warnings: [] });
    const state = { row: publicImage() as JsonObject | null, creates: [] as JsonObject[], missingEcho: false, wrongEcho: false, normalizedOmni: false, listReads: 0, taskReads: 0 };
    const normalized = (body: JsonObject): JsonObject => ({ inner_task_type: "img2video", reference_images: body.image.map((item: JsonObject) => item.thumbnail_url),
      reference_audios: ["https://media.example.com/audio/fixture-original.mp3"], resolution: "720p", enable_watermark: false });
    const runtime = { available: vi.fn(async () => true), upload: vi.fn(async () => 88), install: vi.fn() };
    const callTool = vi.fn(async (name: string, args: JsonObject = {}): Promise<any> => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "create_runtime_lease") return { runtime_endpoint: "offline", runtime_lease: "offline-fixture" };
      if (name === "blue_query_api_docs") return { data: args.api_code === "portrait_list" ? portraitDocument()
        : args.api_code === "t2v_session_task_create" ? create : args.api_code === "material_detail" ? detail
        : { api_code: args.api_code, operation: "query", request_schema: { type: "object", properties: args.api_code === "model_list" ? { select_tag_list: {} }
          : args.api_code === "task_detail" ? { project_id: { type: "string" }, task_ids: { type: "array", items: { type: "integer" } } } : {} } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [raw] } };
      if (name === "blue_exec_api" && args.api_code === "portrait_list") { state.listReads++; expect(args.body).toMatchObject({ project_id: context.project_id, around_portrait_id: "portrait-public-character" }); return portraitWindow(state.row ? [state.row as any] : []); }
      if (name === "blue_exec_api" && args.api_code === "material_detail") return { code: 0, data: { material_id: 88, material_type: "audio", is_ai_generated: false, duration: 5, format: "mp3" } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        state.creates.push(structuredClone(args.body)); const input = state.missingEcho ? {} : state.normalizedOmni ? normalized(args.body) : structuredClone(args.body);
        if (state.wrongEcho) input.image[0].source_asset_id = "another-asset";
        return { code: 0, status: "success", data: { id: null, data: { base_task_id: 500, project_id: context.project_id, task_data: { input_params: input } } } };
      }
      if (name === "blue_exec_api" && args.api_code === "task_detail") {
        state.taskReads++; return { code: 0, data: [{ task_id: 500, project_id: context.project_id, status: "RUNNING", input_params: normalized(state.creates[0]) }] };
      }
      throw Error(`Unexpected offline API ${name}/${args.api_code}`);
    });
    const make = () => new OfficialMcpService(core, { store: { read: () => ({ clientId: "fixture-client" }), available: () => true }, connecting: false } as any, runtime as any, { callTool, reset: vi.fn() });
    const official = make();
    const submit = () => official.submitIfSupported(core.updateJob(core.submitGeneration(project.id).id, { status: "submitting" }));
    return { core, official, state, runtime, callTool, submit, make };
  }
  it.each(["MiniMax-H3:reference2video", "omnihuman-2.0:img2video"])("uses %s's exact official public image asset, without Seedance registration or scope guessing", async variant => {
    const h = harness(variant); await expect(h.submit()).resolves.toMatchObject({ status: "running", platformTaskId: "official:500" });
    expect(h.state.listReads).toBe(2); expect(h.state.creates).toHaveLength(1);
    expect(h.state.creates[0].image).toEqual([{ source_asset_id: "exact-public-asset", thumbnail_url: "https://media.bluemediacdn.com/public-character.png" }]);
    expect(h.callTool.mock.calls.some(([, args]) => ["portrait_create", "portrait_query", "portrait_register"].includes(args?.api_code))).toBe(false);
    expect(h.core.listJobsByKind("portrait-review")).toEqual([]);
    expect(h.runtime.upload).toHaveBeenCalledTimes(variant.startsWith("omnihuman") ? 1 : 0);
  });
  it.each(["missing", "inactive", "kind"])("does not substitute another record when the exact official asset is %s", async mode => {
    const h = harness("MiniMax-H3:reference2video");
    if (mode === "missing") h.state.row = null;
    if (mode === "inactive") h.state.row!.liveness_status = "reviewing";
    if (mode === "kind") Object.assign(h.state.row!, { material_type: "video", asset_type: "Video" });
    await expect(h.submit()).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_NOT_ACTIVE" }); expect(h.state.creates).toHaveLength(0);
    expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("keeps missing asset readback pending under the returned task ID without repeating CREATE", async () => {
    const h = harness("MiniMax-H3:reference2video"); h.state.missingEcho = true;
    await expect(h.submit()).rejects.toMatchObject({ code: "OFFICIAL_OPTION_READBACK_PENDING" });
    const job = h.core.listJobsByKind("generation")[0]; expect(job.parameters.officialAttempt).toHaveProperty("returnedIds.taskId", 500);
    await expect(h.official.submitIfSupported(job)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }); expect(h.state.creates).toHaveLength(1);
  });
  it("retains a contradictory dedicated asset echo as rejected evidence instead of accepting the task", async () => {
    const h = harness("MiniMax-H3:reference2video"); h.state.wrongEcho = true;
    await expect(h.submit()).rejects.toMatchObject({ code: "OFFICIAL_OPTION_READBACK_MISMATCH" });
    const job = h.core.listJobsByKind("generation")[0]; expect(job.parameters.officialAttempt).toHaveProperty("receiptRejected", true);
    expect(job.parameters.officialAttempt).toHaveProperty("returnedIds.taskId", 500);
    await expect(h.official.submitIfSupported(job)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }); expect(h.state.creates).toHaveLength(1);
  });
  it("accepts real-shape Omni normalized URL readback and describes content evidence, not an asset-ID echo", async () => {
    const h = harness("omnihuman-2.0:img2video"); h.state.normalizedOmni = true;
    await expect(h.submit()).resolves.toMatchObject({ status: "running", platformTaskId: "official:500" });
    const job = h.core.listJobsByKind("generation")[0];
    expect(h.core.listJobEvents(job.id).find(event => event.code === "OFFICIAL_OMNI_IMAGE_CONTENT_READBACK")?.message).toContain("未宣称 CREATE 回显了资产编号");
    expect(h.state.creates).toHaveLength(1); expect(h.state.listReads).toBe(2);
  });
  it("rechecks the original exact portrait ID after restart to recover a normalized pending task without rewriting or re-submitting", async () => {
    const h = harness("omnihuman-2.0:img2video"); h.state.missingEcho = true;
    await expect(h.submit()).rejects.toMatchObject({ code: "OFFICIAL_OPTION_READBACK_PENDING" });
    let job = h.core.listJobsByKind("generation")[0]; const original = structuredClone(job.parameters.officialAttempt) as JsonObject;
    expect(original.historyMaterials[0]).toMatchObject({ portraitId: "portrait-public-character", sourceAssetId: "exact-public-asset" });
    job = h.core.updateJob(job.id, { status: "needs-human" });
    const recovered = await h.make().recoverKnownReceipt(job.id);
    expect(recovered).toMatchObject({ status: "running", platformTaskId: "official:500" });
    expect((recovered!.parameters.officialAttempt as JsonObject).body).toEqual(original.body);
    expect((recovered!.parameters.officialAttempt as JsonObject).requestDigest).toBe(original.requestDigest);
    expect(h.state.creates).toHaveLength(1); expect(h.runtime.upload).toHaveBeenCalledTimes(1); expect(h.state.taskReads).toBe(1); expect(h.state.listReads).toBe(3);
  });
  it.each(["missing-source", "changed-asset", "changed-url"])("does not guess %s during normalized Omni recovery", async mode => {
    const h = harness("omnihuman-2.0:img2video"); h.state.missingEcho = true;
    await expect(h.submit()).rejects.toMatchObject({ code: "OFFICIAL_OPTION_READBACK_PENDING" });
    const job = h.core.updateJob(h.core.listJobsByKind("generation")[0].id, { status: "needs-human" });
    const attempt = structuredClone(job.parameters.officialAttempt) as JsonObject;
    if (mode === "missing-source") { delete attempt.historyMaterials[0].portraitId; h.core.recordJobExecutionState(job.id, { officialAttempt: attempt }); }
    if (mode === "changed-asset") h.state.row!.source_asset_id = "another-asset";
    if (mode === "changed-url") h.state.row!.thumbnail_url = "https://media.example.com/another-image";
    await expect(h.make().recoverKnownReceipt(job.id)).rejects.toThrow();
    expect(h.state.creates).toHaveLength(1); expect(h.runtime.upload).toHaveBeenCalledTimes(1); expect(h.state.taskReads).toBe(0);
    expect(h.core.getJob(job.id).parameters.officialReceipt).toBeUndefined();
  });
});
