import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { officialPortraitAssetValue, officialOrderedMaterialReadbackFailure } from "../src/main/official-mcp/portrait-generation";
import { parseOfficialPortraitRecord, platformPortraitRows } from "../src/main/official-mcp/portrait-library";
import { localOfficialHistoryEntry } from "../src/main/official-mcp/conversation-history";
import { context, model, properties, normalizedOfficialGenerationInput } from "./official-mcp-fixture";
import { portraitDocument, portraitRecord, portraitWindow } from "./official-portrait-fixture";

const record = (kind = "video") => portraitRecord("registered", { material_type: kind, asset_type: kind === "video" ? "Video" : "Image", cdn_url: `https://media.example/original.${kind === "video" ? "mp4" : "png"}?signature=exact` });
const echo = (body: any) => Object.fromEntries(["image", "video"].map(slot => [`${slot}_items_ordered`, (body[slot] ?? []).map((item: any) => ({ type: item.source_asset_id ? "asset" : "normal", ...item }))]));

describe("documented portrait asset generation", () => {
  it("uses the official original video URL, never its image thumbnail", () => {
    const parsed = parseOfficialPortraitRecord(record());
    expect(officialPortraitAssetValue(parsed, "video")).toEqual({ source_asset_id: "asset-registered", cdn_url: "https://media.example/original.mp4?signature=exact" });
    expect(() => officialPortraitAssetValue({ ...parsed, originalUrl: null }, "video")).toThrow("原视频地址");
    expect(() => officialPortraitAssetValue({ ...parsed, active: false }, "video")).toThrow("未确认可用");
    expect(() => officialPortraitAssetValue(parsed, "image")).toThrow("媒体类型");
  });
  it("uses the separately declared image asset channel without a fake portrait/material ID", () => {
    expect(officialPortraitAssetValue(parseOfficialPortraitRecord(record("image")), "image")).toEqual({ source_asset_id: "asset-registered", thumbnail_url: "https://media.bluemediacdn.com/registered.png" });
  });
  it.each(["create", "task-detail"] as const)("requires exact mixed order and authorized asset echo on %s", source => {
    const body = { video: [{ material_id: 9 }, { source_asset_id: "asset-real", cdn_url: "https://media.example/a.mp4" }] };
    const response = (input: any) => source === "create" ? { data: { data: { task_data: { input_params: input } } } } : { data: [{ input_params: input }] };
    expect(officialOrderedMaterialReadbackFailure(body, response(echo(body)), source)).toBeNull();
    expect(officialOrderedMaterialReadbackFailure(body, response({}), source)).toBe("missing");
    for (const mutate of [
      (items: any[]) => items.reverse(), (items: any[]) => items.pop(), (items: any[]) => { items[1].source_asset_id = "other"; },
      (items: any[]) => { items[1].cdn_url += "changed"; }, (items: any[]) => { items[1].material_id = 7; },
      (items: any[]) => { items[1].type = "normal"; },
    ]) { const input = echo(body); mutate(input.video_items_ordered); expect(officialOrderedMaterialReadbackFailure(body, response(input), source)).toBe("contradictory"); }
  });
});

describe("fresh registration-query binding when official list omits the approved portrait", () => {
  let temp: string, db: XinyingDatabase, core: XinyingService, projectId: string;
  const actor = crypto.createHash("sha256").update("fixture-client").digest("hex");
  beforeEach(() => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-portrait-generation-")); const paths = createAppPaths(temp); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "资产验收", modelName: model.model_name, mode: "reference-to-video", prompt: "@视频1 参考动作", networkEnabled: false, smartBalance: true,
      duration: 5, resolution: "720p", platformWorkspaceId: "team", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" }).id;
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), "saved");
  });
  afterEach(() => { vi.restoreAllMocks(); db.close(); if (path.dirname(temp) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-portrait-generation-")) throw Error("Unexpected cleanup target"); fs.rmSync(temp, { recursive: true, force: true }); });
  function harness(kind = "video") {
    const file = path.join(temp, kind === "video" ? "synthetic.mp4" : "synthetic.png"); fs.writeFileSync(file, `synthetic-${kind}`);
    const local = core.addPortraits([file], true)[0], review = core.submitPortraitReview(local.id, projectId), source = review.references[0];
    const receipt = { actor, context, materialId: 50, kind, sha256: source.sha256, items: [{ taskId: 201, portraitId: "portrait-registered", scope: "seedance" }] };
    core.recordJobExecutionState(review.id, { executionEngine: "official-mcp", officialPortraitReceipt: receipt,
      officialPortraitAttempt: { state: "accepted", actor, materialId: 50, sha256: source.sha256, kind, body: { project_id: context.project_id,
        owner_type: "team", team_id: "official-team", agreement_confirmed: true, items: [{ material_id: 50 }] } } }, { status: "completed" });
    const [selected] = core.syncPlatformPortraits(platformPortraitRows([parseOfficialPortraitRecord(record(kind))], "team"), "team", false, { linkLocalByName: false });
    core.updateProject(projectId, { prompt: kind === "image" ? "@图片1 参考人物" : "@视频1 参考动作", portraitIds: [selected.id], materialOrder: [`portrait:${selected.id}`] });
    const state = { rows: [record(kind)], queryStatus: "SUCCESS", material: 50, queries: 0, creates: [] as any[], missingEcho: false, changedAsset: false, deleted: false, deletions: 0, deleteNoop: false };
    const runtime = { available: vi.fn(), upload: vi.fn(), install: vi.fn() };
    const callTool = vi.fn(async (name: string, args: any = {}): Promise<any> => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs" && args.api_code === "portrait_delete") return { data: { api_code: "portrait_delete", operation: "delete", request_schema: {
        type: "object", properties: { portrait_ids: { type: "array", items: { type: "string" } }, team_id: { type: "string" } }, additionalProperties: false,
      } } };
      if (name === "blue_query_api_docs") return { data: args.api_code === "portrait_list" ? portraitDocument() : { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query",
        request_schema: { type: "object", properties: args.api_code === "model_list" ? { select_tag_list: {} } : args.api_code === "portrait_query" ? { task_ids: { type: "array", items: { type: "integer" } } } : properties } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
      if (name === "blue_exec_api" && args.api_code === "portrait_list") return portraitWindow([]);
      if (name === "blue_exec_api" && args.api_code === "project_list") return { code: 0, data: [{ project_id: context.project_id, project_name: "资产项目", app_domain: "VIDEO_PRODUCER", group_id: "group", team_id: "official-team", client_id: "client" }] };
      if (name === "blue_exec_api" && args.api_code === "portrait_delete") { state.deletions++; if (!state.deleteNoop) state.deleted = true; return { code: 0, status: "success" }; }
      if (name === "blue_exec_api" && args.api_code === "portrait_query") { state.queries++; const portrait = { ...state.rows[0] }; if (state.changedAsset && state.queries > 1) portrait.source_asset_id = "asset-replaced";
        return { code: 0, status: "success", data: { tasks: [{ task_id: 201, material_id: state.material, status: state.queryStatus, portrait: state.deleted ? null : portrait }] } }; }
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") { state.creates.push(args.body); return { data: { id: null, data: { project_id: context.project_id, base_task_id: 500,
        task_data: { input_params: state.missingEcho ? {} : { ...normalizedOfficialGenerationInput(args.body), ...echo(args.body) } } } } }; }
      throw Error(`Unexpected ${name}/${args.api_code}`);
    });
    const official = new OfficialMcpService(core, { store: { read: () => ({ clientId: "fixture-client" }), available: () => true }, connecting: false } as any, runtime as any, { callTool, reset: vi.fn() });
    const submit = () => official.submitIfSupported(core.updateJob(core.submitGeneration(projectId).id, { status: "submitting" }));
    return { official, review, receipt, selected, state, runtime, callTool, submit };
  }
  it.each(["image", "video"])("requeries an exact accepted %s receipt, sends the true asset and preserves editable local provenance", async kind => {
    const h = harness(kind); await expect(h.submit()).resolves.toMatchObject({ status: "running", platformTaskId: "official:500" });
    expect(h.state.queries).toBe(2); expect(h.state.creates).toHaveLength(1); expect(h.state.creates[0][kind]).toEqual([officialPortraitAssetValue(parseOfficialPortraitRecord(record(kind)), kind)]);
    expect(h.state.creates[0][kind][0]).not.toHaveProperty("portrait_id"); expect(h.state.creates[0][kind][0]).not.toHaveProperty("material_id");
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.callTool.mock.calls.some(([, args]) => args.api_code === "portrait_create")).toBe(false);
    const job = core.listJobs().find(job => job.kind === "generation")!;
    const entry = localOfficialHistoryEntry(job, context, actor, () => null, () => false);
    expect(entry?.entry).toMatchObject({ editUnavailableReason: "", source: { materials: [{ officialPortraitId: "portrait-registered", kind }] } });
  });
  it("revalidates a personal video receipt at generation dispatch instead of demanding a team approval", async () => {
    const h = harness(), original = core.getJob(h.review.id), attempt = structuredClone(original.parameters.officialPortraitAttempt as any);
    attempt.body.owner_type = "user"; delete attempt.body.team_id;
    core.recordJobExecutionState(original.id, { officialPortraitAttempt: attempt, officialPortraitReceipt: { ...h.receipt, ownerType: "user" } });
    h.state.rows[0].owner_type = "user";
    await expect(h.submit()).resolves.toMatchObject({ status: "running", platformTaskId: "official:500" });
    expect(h.state.queries).toBe(2); expect(h.state.creates).toHaveLength(1);
    expect(h.state.creates[0].video).toEqual([officialPortraitAssetValue(parseOfficialPortraitRecord(h.state.rows[0]), "video")]);
    expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("does not accept a team-owned query result for an immutable personal video application", async () => {
    const h = harness(), original = core.getJob(h.review.id), attempt = structuredClone(original.parameters.officialPortraitAttempt as any);
    attempt.body.owner_type = "user"; delete attempt.body.team_id;
    core.recordJobExecutionState(original.id, { officialPortraitAttempt: attempt, officialPortraitReceipt: { ...h.receipt, ownerType: "user" } });
    await expect(h.submit()).rejects.toThrow();
    expect(h.state.creates).toHaveLength(0); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["actor", "project", "consent", "missing-original", "wrong-material", "rejected", "changed-asset"])("stops %s without reauthorization, uploading or CREATE", async scenario => {
    const h = harness();
    if (["actor", "project", "consent"].includes(scenario)) {
      const original = core.getJob(h.review.id), receipt = structuredClone(h.receipt), attempt = structuredClone(original.parameters.officialPortraitAttempt as any);
      if (scenario === "actor") receipt.actor = "other"; if (scenario === "project") receipt.context = { ...context, project_id: "other" }; if (scenario === "consent") attempt.body.agreement_confirmed = false;
      db.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify({ ...original.parameters, officialPortraitReceipt: receipt, officialPortraitAttempt: attempt }), original.id);
    }
    if (scenario === "missing-original") delete h.state.rows[0].cdn_url;
    if (scenario === "wrong-material") h.state.material = 999;
    if (scenario === "rejected") h.state.queryStatus = "FAIL";
    if (scenario === "changed-asset") h.state.changedAsset = true;
    await expect(h.submit()).rejects.toThrow(); expect(h.state.creates).toHaveLength(0); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(h.callTool.mock.calls.some(([, args]) => args.api_code === "portrait_create")).toBe(false);
  });
  it("keeps an unknown asset echo under the original task ID and cannot repeat CREATE", async () => {
    const h = harness(); h.state.missingEcho = true;
    await expect(h.submit()).rejects.toMatchObject({ code: "OFFICIAL_OPTION_READBACK_PENDING" });
    const job = core.listJobs().find(job => job.kind === "generation")!;
    expect(job.parameters.officialAttempt).toMatchObject({ returnedIds: { taskId: 500 } });
    await expect(h.official.submitIfSupported(job)).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" }); expect(h.state.creates).toHaveLength(1);
  });
  it("validates the resolved video asset against a closed original request schema, not a fabricated portrait_id field", async () => {
    const h = harness(), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      if (name === "blue_query_api_docs" && args.api_code === "t2v_session_task_create") return { data: { api_code: args.api_code, operation: "create", request_schema: { type: "object", properties: { ...properties,
        video: { type: "array", items: { type: "object", required: ["source_asset_id", "cdn_url"], additionalProperties: false, properties: { source_asset_id: { type: "string" }, cdn_url: { type: "string" } } } },
      } } } };
      return original(name, args);
    });
    await expect(h.submit()).resolves.toMatchObject({ status: "running" }); expect(h.state.creates).toHaveLength(1);
  });
  it("does not retire a locally approved video merely because the complete official list omits it", async () => {
    const h = harness(); await h.official.syncPortraits(projectId);
    expect(core.listPlatformPortraits().find(row => row.id === h.selected.id)?.available).toBe(true);
  });
  it("deletes an unlisted registered video remotely, then verifies portrait:null by its exact original audit task", async () => {
    const h = harness();
    expect(await h.official.deletePortraits(projectId, [h.selected.id])).toMatchObject({ deletedIds: [h.selected.id], alreadyAbsentIds: [] });
    expect(h.state.deletions).toBe(1); expect(h.state.queries).toBe(2); expect(core.listPlatformPortraits()[0].available).toBe(false);
    expect(h.callTool.mock.calls.find(([, args]) => args.api_code === "portrait_delete" && args.body)?.[1].body).toEqual({ portrait_ids: ["portrait-registered"], team_id: "official-team" });
  });
  it("cannot claim deletion from generic success plus a list that never contained the video", async () => {
    const h = harness(); h.state.deleteNoop = true;
    expect(await h.official.deletePortraits(projectId, [h.selected.id])).toMatchObject({ deletedIds: [], failed: { id: h.selected.id } });
    expect(core.listPlatformPortraits()[0].available).toBe(true); expect(h.state.deletions).toBe(1);
    await expect(h.official.deletePortraits(projectId, [h.selected.id])).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_DELETE_UNKNOWN" }); expect(h.state.deletions).toBe(1);
  });
  it("accepts exact null deletion readback but cannot reuse that SUCCESS registration as authorization", async () => {
    const h = harness(); h.state.deleted = true;
    await expect(h.submit()).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_NOT_ACTIVE" }); expect(h.state.creates).toHaveLength(0);
    expect(await h.official.deletePortraits(projectId, [h.selected.id])).toMatchObject({ alreadyAbsentIds: [h.selected.id] }); expect(h.state.deletions).toBe(0);
  });
  it("does not hide an unlisted video with no valid original registration receipt", async () => {
    const h = harness(), job = core.getJob(h.review.id);
    db.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify({ ...job.parameters, officialPortraitReceipt: null }), job.id);
    await expect(h.official.deletePortraits(projectId, [h.selected.id])).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_DELETE_UNVERIFIED" });
    expect(core.listPlatformPortraits()[0].available).toBe(true); expect(h.state.deletions).toBe(0);
  });
});
