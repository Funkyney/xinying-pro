import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { JobWorker } from "../src/main/job-worker";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { officialPortraitRegistration, parseOfficialPortraitCreate, parseOfficialPortraitQuery } from "../src/main/official-mcp/portrait-review";
import { context, model, properties, normalizedOfficialGenerationInput } from "./official-mcp-fixture";
import { materialDetailDoc } from "./official-material-fixture";
import { portraitDocument, portraitRecord, portraitWindow } from "./official-portrait-fixture";
import { officialAuthBoundaryFixture } from "./official-auth-fixture";
import { AppError } from "../src/core/errors";
import { pngImageFixture } from "./fixtures/png-image";
import sharp from "sharp";
import { AiMediaProcessor } from "../src/main/ai/media";
import { runDirectorManifest } from "../src/cli/director-run";
import type { PlatformCatalogSnapshot } from "../src/shared/contracts";

// Typed projections of the real 2026-12-02 independent registration/query.
const createDoc = () => ({
  api_code: "portrait_create", operation: "create",
  request_schema: {
    type: "object", required: ["project_id", "items", "agreement_confirmed"], additionalProperties: false,
    properties: {
      project_id: { type: "string" },
      items: { type: "array", items: { type: "object", required: ["material_id"], properties: {
        material_id: { type: "integer" }, display_name: { type: "string", maxLength: 50 }, gender: { type: "string" }, age_group: { type: "string" }, ethnicity: { type: "string" },
        second_start: { type: "number" }, second_end: { type: "number" },
      } } },
      owner_type: { type: "string" }, team_id: { type: "string" }, agreement_confirmed: { type: "boolean" },
      application_scope_list: { type: "array", items: { enum: ["seedance", "seedance_overseas"] } },
    },
  },
  response_schema: { type: "object", properties: { code: { type: "integer" }, status: { type: "string" }, data: {
    type: "object", properties: { project_id: { type: "string" }, items: { type: "array" } },
  } } },
});
const queryDoc = () => ({ api_code: "portrait_query", operation: "query", request_schema: { type: "object", required: ["task_ids"], properties: { task_ids: { type: "array", minItems: 1, maxItems: 300, items: { type: "integer" } } }, additionalProperties: false }, response_schema: null });
const created = (scope = "seedance", task = 201) => ({ portrait_id: `portrait-${task}`, base_task_id: task, liveness_status: "reviewing", application_scope: scope });
const queried = (task = 201, scope = "seedance", kind = "image") => ({ task_id: task, material_id: 101, status: "SUCCESS", fail_reason: null,
  portrait: portraitRecord(String(task), { application_scope: scope, material_type: kind, asset_type: kind === "video" ? "Video" : "Image",
    ...(kind === "video" ? { cdn_url: `https://media.bluemediacdn.com/${task}.mp4` } : {}) }) });

describe("pure official standalone portrait authorization", () => {
  let temp: string, db: XinyingDatabase, core: XinyingService, projectId: string;
  beforeEach(() => {
    // Synthetic video bytes here test queue/receipt identity, not decoding.
    vi.spyOn(AiMediaProcessor.prototype, "probe").mockResolvedValue({ kind: "video", format: "mov,mp4", durationSeconds: 3, frameRate: 24, width: 720, height: 1280, hasAudio: false, warnings: [] });
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-portrait-review-")); const paths = createAppPaths(temp); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "独立授权", platformWorkspaceId: "local-team", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" }).id;
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), "saved");
  });
  afterEach(() => { vi.restoreAllMocks(); db.close(); if (path.dirname(temp) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-portrait-review-")) throw Error("Unexpected cleanup target"); fs.rmSync(temp, { recursive: true, force: true }); });
  function prepare(kind = "image", scope = "domestic", bytes = pngImageFixture()) {
    const file = path.join(temp, kind === "video" ? "portrait.mp4" : "portrait.png"); fs.writeFileSync(file, kind === "image" ? bytes : `synthetic ${kind}`);
    const portrait = core.addPortraits([file], true)[0]; core.updatePortraitMetadata(portrait.id, { applicationScope: scope as any });
    return core.submitPortraitReview(portrait.id, projectId);
  }
  function harness() {
    const state = { actor: "actor", material: 101, creates: 0, uploads: 0, responseLost: false, queryRows: [queried()], hook: (_name: string, _args: any) => {}, createReply: null as any,
      projectReply: undefined as unknown, projectOperation: "query", createDocument: null as any, generationBodies: [] as any[], directoryPages: [] as any[], directoryReads: 0 };
    const runtime = { available: vi.fn(async () => true), install: vi.fn(), upload: vi.fn(async () => { state.uploads++; return state.material; }) };
    const callTool = vi.fn(async (name: string, args: any): Promise<any> => {
      state.hook(name, args);
      if (name === "get_current_context") return { active_context: context };
      if (name === "browse_contexts") { state.directoryReads++; return state.directoryPages[args.page - 1] ?? { items: [], total: 0, page: args.page, page_size: args.page_size, has_more: false }; }
      if (name === "create_runtime_lease") return { fake: "isolated" };
      if (name === "blue_query_api_docs" && args.api_code === "t2v_session_task_create") return { data: { api_code: args.api_code, operation: "create", request_schema: { type: "object", properties } } };
      if (name === "blue_query_api_docs" && args.api_code === "model_list") return { data: { api_code: args.api_code, operation: "query", request_schema: { type: "object", properties: { select_tag_list: {} } } } };
      if (name === "blue_query_api_docs" && args.api_code === "portrait_list") return { data: portraitDocument() };
      if (name === "blue_query_api_docs") return { data: args.api_code === "portrait_create" ? state.createDocument ?? createDoc() : args.api_code === "portrait_query" ? queryDoc() : args.api_code === "material_detail" ? materialDetailDoc() : { api_code: args.api_code, operation: args.api_code === "project_list" ? state.projectOperation : "query", request_schema: { type: "object", properties: { project_id: { type: "string" } } } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
      if (name === "blue_exec_api" && args.api_code === "portrait_list") return portraitWindow(state.queryRows.map(row => row.portrait));
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        state.generationBodies.push(args.body);
        const ordered = Object.fromEntries(["image", "video"].map(slot => [`${slot}_items_ordered`, (args.body[slot] ?? []).map((item: any) => ({ type: item.source_asset_id ? "asset" : "normal", ...item }))]));
        return { data: { data: { project_id: context.project_id, base_task_id: 900, task_data: { input_params: { ...normalizedOfficialGenerationInput(args.body), ...ordered } } } } };
      }
      if (name === "blue_exec_api" && args.api_code === "project_list") return state.projectReply === undefined ? { code: 0, data: [{ project_id: context.project_id, project_name: "官方项目", app_domain: "VIDEO_PRODUCER", group_id: "official-group", team_id: "official-team", client_id: "client" }] } : state.projectReply;
      if (name === "blue_exec_api" && args.api_code === "material_detail") return { data: { material_id: state.material, material_type: state.queryRows[0]?.portrait.material_type ?? "image", material_name: "synthetic", cdn_url: "https://media.bluemediacdn.com/a", source_info: {} } };
      if (name === "blue_exec_api" && args.api_code === "portrait_create") { state.creates++; if (state.responseLost) throw Error("Lost registration response"); return state.createReply ?? { code: 0, status: "success", data: { project_id: context.project_id, items: args.body.application_scope_list.map((scope: string, i: number) => created(scope, 201 + i)) } }; }
      if (name === "blue_exec_api" && args.api_code === "portrait_query") return { code: 0, status: "success", data: { tasks: state.queryRows } };
      throw Error(`Unexpected ${name}/${args.api_code}`);
    });
    const official = new OfficialMcpService(core, { store: { read: () => state.actor ? { clientId: state.actor } : null, available: () => true }, connecting: false, connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() } as any, runtime as any, { callTool, reset: vi.fn() });
    return { official, state, runtime, callTool };
  }
  function submitting(id: string) { return core.updateJob(id, { status: "submitting" }); }
  function ownerDirectoryPage() {
    return { items: [{ context_ref: "server-issued-personal-directory-reference", project_id: context.project_id, project_name: "官方个人项目",
      group_id: "official-group", group_name: "组", team_id: "", team_name: "", space_type: "PRIVATE" }], total: 1, page: 1, page_size: 200, has_more: false };
  }
  function personalCatalog(legacy?: { id: string }): PlatformCatalogSnapshot {
    const accountScope = crypto.createHash("sha256").update("actor").digest("hex"), at = "2026-12-20T00:00:00Z";
    const catalog: PlatformCatalogSnapshot = { workspaces: [{ id: "local-team", name: "个人空间", kind: "personal", description: "", available: true,
      isCurrent: true, sortOrder: 0, lastSeenAt: at, officialIdentity: { teamId: "", groupId: "official-group", accountScope } }],
      projects: [{ id: "catalog", workspaceId: "local-team", name: "当前项目", shortId: "current", remoteId: context.project_id,
        remoteTeamId: "", remoteGroupId: "official-group", homeUrl: `https://blueaivideo.com/home?projectId=${context.project_id}`,
        available: true, isCurrent: true, sortOrder: 0, lastSeenAt: at }], currentWorkspaceId: "local-team", currentProjectId: "catalog",
      customerOptions: [], creationTypeOptions: [], syncedAt: at };
    if (legacy) {
      catalog.workspaces.push({ id: "legacy-team", name: "旧团队", kind: "team", description: "", available: true, isCurrent: false, sortOrder: 1, lastSeenAt: at,
        officialIdentity: { teamId: "official-team", groupId: "official-group", accountScope } });
      catalog.projects.push({ id: "legacy-catalog", workspaceId: "legacy-team", name: "旧项目", shortId: "legacy", remoteId: "legacy-remote", remoteTeamId: "official-team",
        remoteGroupId: "official-group", homeUrl: "https://blueaivideo.com/home?projectId=legacy-remote", available: true, isCurrent: false, sortOrder: 1, lastSeenAt: at });
    }
    core.syncPlatformCatalog(catalog); return catalog;
  }
  it.each([null, ""])("automatically registers a verified personal video with explicit empty team=%j and approves only a matching user receipt", async team_id => {
    personalCatalog(); const file = path.join(temp, "personal.mp4"); fs.writeFileSync(file, "synthetic personal video");
    core.videoAuthorizations.enable(); const [ref] = core.addReferences(projectId, [file]), h = harness();
    h.state.projectReply = { code: 0, data: [{ project_id: context.project_id, group_id: "official-group", team_id }] };
    h.state.queryRows = [{ ...queried(201, "seedance", "video"), portrait: { ...queried(201, "seedance", "video").portrait, owner_type: "user" } }];
    const worker = new JobWorker(core, h.official); await worker.processQueue();
    const job = core.listJobsByKind("portrait-review")[0];
    expect(job).toMatchObject({ status: "running", parameters: { officialPortraitReceipt: { ownerType: "user" } } });
    expect(job.parameters.officialPortraitReceipt).not.toHaveProperty("teamId");
    const body = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "portrait_create")![1].body;
    expect(body).toMatchObject({ owner_type: "user", agreement_confirmed: true }); expect(body).not.toHaveProperty("team_id");
    await (worker as any).monitorRunning();
    expect(core.videoAuthorizations.state(projectId, ref.filePath).status).toBe("authorized");
    expect(core.listPlatformPortraits()[0]).toMatchObject({ ownerType: "personal", workspaceId: "local-team", mediaKind: "video" });
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1); expect(h.state.generationBodies).toHaveLength(0);
  });
  it("takes the workbench's exact legacy unsent video job through fresh private ownership and approval without creating a duplicate job", async () => {
    personalCatalog(); const manual = prepare("video");
    core.updateJob(manual.id, { status: "needs-human", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED", errorMessage: "Synthetic old project-list preflight failure" });
    const before = core.getJob(manual.id), previousEvents = core.listJobEvents(manual.id), file = core.getPortrait(manual.portraitId!).filePath;
    expect(before.parameters.videoReferenceAuthorization).toBeUndefined();
    core.videoAuthorizations.enable(); core.listPortraits(); core.listReferences(projectId);
    expect(core.getJob(manual.id)).toEqual(before);
    core.addReferences(projectId, [file]);
    const adopted = core.getJob(manual.id);
    expect(adopted).toMatchObject({ status: "queued", retryCount: 1 });
    expect(adopted.parameters.videoReferenceAuthorization).toMatchObject({ sha256: before.references[0].sha256 });
    expect(adopted.parameters.portraitReviewSnapshot).toEqual(before.parameters.portraitReviewSnapshot);
    expect(adopted.references).toEqual(before.references);
    expect(core.listJobEvents(manual.id).slice(0, previousEvents.length)).toEqual(previousEvents);
    expect(core.listJobsByKind("portrait-review").map(j => j.id)).toEqual([manual.id]);
    const h = harness(); h.state.projectReply = { code: 0, data: [{ project_id: "legacy-team-only", team_id: "official-team" }] };
    h.state.directoryPages = [ownerDirectoryPage()];
    h.state.queryRows = [{ ...queried(201, "seedance", "video"), portrait: { ...queried(201, "seedance", "video").portrait, owner_type: "user" } }];
    const worker = new JobWorker(core, h.official); await worker.processQueue();
    expect(core.listReferences(projectId)[0].videoAuthorization).toMatchObject({ status: "authorizing", jobId: manual.id, label: "官方审核中" });
    await (worker as any).monitorRunning();
    expect(core.listReferences(projectId)[0].videoAuthorization?.status).toBe("authorized");
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1); expect(h.state.directoryReads).toBe(1);
    expect(h.state.generationBodies).toHaveLength(0);
    core.addReferences(projectId, [file]); await worker.processQueue();
    expect(core.listJobsByKind("portrait-review").map(j => j.id)).toEqual([manual.id]);
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1);
    expect(h.callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
  });
  it("takes the personal video through generation when the deprecated list omits it but the fresh native directory proves ownership, preserving the legacy team task", async () => {
    const file = path.join(temp, "shared-video.mp4"); fs.writeFileSync(file, "synthetic shared video");
    const legacy = core.createProject({ name: "旧团队项目", platformWorkspaceId: "legacy-team", platformProjectId: "legacy-catalog",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=legacy-remote&sessionId=legacy-session" });
    const portrait = core.addPortraits([file], true)[0], previous = core.submitPortraitReview(portrait.id, legacy.id);
    core.approvePortraitFromPlatform(portrait.id, { id: "legacy-approved", officialPortraitId: "portrait-legacy", platformAssetId: "legacy-asset", displayName: "旧视频",
      workspaceId: "legacy-team", ownerType: "team", mediaKind: "video", previewUrl: "https://media.bluemediacdn.com/legacy.png", available: true,
      sortOrder: 0, deleteSortOrder: 0, canDelete: true, lastSeenAt: "before" }, "旧授权", previous.references[0].sha256);
    core.updateJob(previous.id, { status: "needs-human", platformTaskId: "portrait:legacy", errorCode: "AI_SUBMISSION_PERMISSION_CHANGED" });
    const old = core.getJob(previous.id); personalCatalog(legacy);
    core.updateProject(projectId, { modelName: model.model_name, prompt: "@视频1 参考动作", mode: "reference-to-video", duration: 5, resolution: "720p", networkEnabled: false, smartBalance: true });
    core.videoAuthorizations.enable(); core.addReferences(projectId, [file]);
    const h = harness(); h.state.projectReply = { code: 0, data: [{ project_id: "unrelated-team-project", team_id: "official-team", group_id: "official-group" }] };
    h.state.directoryPages = [ownerDirectoryPage()];
    h.state.queryRows = [{ ...queried(201, "seedance", "video"), portrait: { ...queried(201, "seedance", "video").portrait, owner_type: "user" } }];
    const order: string[] = []; h.state.hook = (name, args) => { if (name === "blue_exec_api") order.push(args.api_code); };
    const worker = new JobWorker(core, h.official);
    const result = await runDirectorManifest(core, { version: 1, projectId, prompt: "@视频1 参考动作", count: 1, replaceMaterials: true,
      materials: [{ kind: "file", path: file, containsPerson: true, authorizeAsPortrait: true }],
      settings: { mode: "reference-to-video", modelName: model.model_name, duration: 5, resolution: "720p", networkEnabled: false, smartBalance: true } }, {
      requestId: "personal-video-complete-flow", timeoutMs: 5000, ensureAppReady: async () => ({ ready: true }), sleep: async () => {
        await worker.processQueue();
        if (core.listJobsByKindAndStatus("portrait-review", "running").length) await (worker as any).monitorRunning();
      },
    });
    expect(result.successBoundary).toBe("heart-generating");
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1); expect(h.state.generationBodies).toHaveLength(1);
    expect(h.state.directoryReads).toBe(1);
    expect(h.callTool.mock.calls.find(([name]) => name === "browse_contexts")![1]).toEqual({ query: context.project_id, page: 1, page_size: 200 });
    expect(h.state.generationBodies[0].video).toEqual([{ source_asset_id: "asset-201", cdn_url: "https://media.bluemediacdn.com/201.mp4" }]);
    expect(order.indexOf("portrait_query")).toBeLessThan(order.indexOf("t2v_session_task_create"));
    expect(core.getJob(old.id)).toEqual(old); expect(core.listJobsByKind("portrait-review")).toHaveLength(2);
    expect(core.listJobsByKind("generation")[0]).toMatchObject({ status: "running", platformTaskId: "official:900" });
  });
  it.each(["missing-team", "wrong-owner", "wrong-group", "missing-project", "duplicate-project", "incomplete-page", "actor-changed", "binding-proof-changed"])("does not turn a fresh directory %s into approval or a write", async scenario => {
    const catalog = personalCatalog(), job = prepare("video"), h = harness(), page = ownerDirectoryPage();
    h.state.projectReply = { code: 0, data: [{ project_id: "old-team-project", team_id: "official-team" }] };
    if (scenario === "missing-team") delete (page.items[0] as any).team_id;
    if (scenario === "wrong-owner") { page.items[0].team_id = "official-team"; page.items[0].space_type = "TEAM"; }
    if (scenario === "wrong-group") page.items[0].group_id = "other-group";
    if (scenario === "missing-project") page.items[0].project_id = "other-project";
    if (scenario === "duplicate-project") { page.items.push({ ...page.items[0], context_ref: "other-reference" }); page.total = 2; }
    if (scenario === "incomplete-page") { page.total = 2; page.page_size = 1; page.has_more = true; }
    h.state.directoryPages = [page];
    h.state.hook = name => {
      if (name !== "browse_contexts") return;
      if (scenario === "actor-changed") h.state.actor = "changed-actor";
      if (scenario === "binding-proof-changed") { catalog.workspaces[0].officialIdentity!.accountScope = "b".repeat(64); core.syncPlatformCatalog(catalog); }
    };
    await new JobWorker(core, h.official).processQueue();
    expect(core.getJob(job.id).status).toBe("needs-human");
    expect(core.getJob(job.id).parameters.officialUploadPending).toBeUndefined();
    expect(core.getJob(job.id).parameters.officialPortraitAttempt).toBeUndefined();
    expect(h.state.uploads).toBe(0); expect(h.state.creates).toBe(0); expect(h.state.generationBodies).toHaveLength(0);
    expect(h.callTool.mock.calls.some(([name]) => ["create_runtime_lease", "switch_context"].includes(name))).toBe(false);
  });
  it("completes all exact-search directory pages before accepting a matching personal project", async () => {
    personalCatalog(); const job = prepare("video"), h = harness(), first = ownerDirectoryPage(), last = ownerDirectoryPage();
    h.state.projectReply = { code: 0, data: [] };
    first.items[0].project_id = "other-project"; first.items[0].context_ref = "unrelated-reference";
    first.total = 2; first.page_size = 1; first.has_more = true;
    last.total = 2; last.page = 2; last.page_size = 1;
    h.state.directoryPages = [first, last];
    h.state.queryRows = [{ ...queried(201, "seedance", "video"), portrait: { ...queried(201, "seedance", "video").portrait, owner_type: "user" } }];
    await new JobWorker(core, h.official).processQueue();
    expect(core.getJob(job.id)).toMatchObject({ status: "running", parameters: { officialPortraitReceipt: { ownerType: "user" } } });
    expect(h.state.directoryReads).toBe(2); expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1);
    expect(h.callTool.mock.calls.filter(([name]) => name === "browse_contexts").map(([, args]) => args)).toEqual([
      { query: context.project_id, page: 1, page_size: 200 }, { query: context.project_id, page: 2, page_size: 1 }]);
  });
  it("never uses directory discovery to override a conflicting exact legacy ownership row", async () => {
    personalCatalog(); const job = prepare("video"), h = harness(); h.state.directoryPages = [ownerDirectoryPage()];
    h.state.projectReply = { code: 0, data: [{ project_id: context.project_id, team_id: "other-team" }] };
    await new JobWorker(core, h.official).processQueue();
    expect(core.getJob(job.id)).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED" });
    expect(h.state.directoryReads).toBe(0); expect(h.state.uploads).toBe(0); expect(h.state.creates).toBe(0);
  });
  it("recovers the same unsent personal preflight on fresh use when the native directory becomes verifiable, without duplicate uploads or registrations", async () => {
    personalCatalog(); const file = path.join(temp, "personal-missing-legacy.mp4"); fs.writeFileSync(file, "synthetic personal video");
    core.videoAuthorizations.enable(); core.addReferences(projectId, [file]);
    const original = core.listJobsByKind("portrait-review")[0], h = harness(), worker = new JobWorker(core, h.official);
    h.state.projectReply = { code: 0, data: [{ project_id: "unrelated-team-project", team_id: "official-team" }] };
    h.state.queryRows = [{ ...queried(201, "seedance", "video"), portrait: { ...queried(201, "seedance", "video").portrait, owner_type: "user" } }];
    await worker.processQueue();
    expect(core.getJob(original.id)).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED" });
    expect(h.state.uploads).toBe(0); expect(h.state.creates).toBe(0);
    h.state.directoryPages = [ownerDirectoryPage()];
    core.listReferences(projectId); await worker.processQueue();
    expect(core.getJob(original.id).status).toBe("needs-human");
    core.addReferences(projectId, [file]); await worker.processQueue(); await (worker as any).monitorRunning();
    expect(core.listJobsByKind("portrait-review").map(j => j.id)).toEqual([original.id]);
    expect(core.listReferences(projectId)[0].videoAuthorization?.status).toBe("authorized");
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1); expect(h.state.generationBodies).toHaveLength(0);
  });
  it.each(["team-only-contract", "missing-owner-contract", "wrong-response-owner", "rejected", "owner-proof-changed", "receipt-intent-changed"])("stops personal %s without claiming approval or submitting a generation", async scenario => {
    const catalog = personalCatalog(), job = prepare("video"), h = harness();
    h.state.projectReply = { code: 0, data: [{ project_id: context.project_id, team_id: "", group_id: "official-group" }] };
    h.state.queryRows = [{ ...queried(201, "seedance", "video"), portrait: { ...queried(201, "seedance", "video").portrait,
      owner_type: scenario === "wrong-response-owner" ? "team" : "user" } }];
    if (scenario === "team-only-contract") {
      h.state.createDocument = createDoc(); h.state.createDocument.request_schema.properties.owner_type = { type: "string", enum: ["team"] };
    }
    if (scenario === "missing-owner-contract") {
      h.state.createDocument = createDoc(); delete h.state.createDocument.request_schema.properties.owner_type;
    }
    if (scenario === "rejected") h.state.queryRows[0].status = "FAIL";
    h.state.hook = (name, args) => {
      if (scenario === "owner-proof-changed" && name === "create_runtime_lease") {
        catalog.workspaces[0].officialIdentity!.accountScope = "b".repeat(64); core.syncPlatformCatalog(catalog);
      }
      if (scenario === "receipt-intent-changed" && name === "blue_exec_api" && args.api_code === "portrait_query") {
        const current = core.getJob(job.id), attempt = structuredClone(current.parameters.officialPortraitAttempt as any);
        attempt.body.owner_type = "team"; attempt.body.team_id = "foreign-team";
        core.recordJobExecutionState(job.id, { officialPortraitAttempt: attempt });
      }
    };
    const worker = new JobWorker(core, h.official); await worker.processQueue();
    if (core.getJob(job.id).status === "running") await (worker as any).monitorRunning();
    expect(core.getJob(job.id).status).not.toBe("completed");
    expect(core.getPortrait(job.portraitId!).platformStatus).not.toBe("approved");
    expect(h.state.generationBodies).toHaveLength(0); expect(core.listJobsByKind("generation")).toHaveLength(0);
    if (["team-only-contract", "missing-owner-contract", "owner-proof-changed"].includes(scenario)) {
      expect(h.state.uploads).toBe(0); expect(h.state.creates).toBe(0);
    } else { expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1); }
  });
  it("keeps an uncertain upload checkpoint when personal ownership changes during upload, without registering or re-uploading", async () => {
    const catalog = personalCatalog(), job = prepare("video"), h = harness();
    h.state.projectReply = { code: 0, data: [{ project_id: context.project_id, team_id: null, group_id: "official-group" }] };
    h.runtime.upload.mockImplementationOnce(async () => {
      h.state.uploads++; catalog.workspaces[0].officialIdentity!.accountScope = "b".repeat(64); core.syncPlatformCatalog(catalog); return 101;
    });
    const worker = new JobWorker(core, h.official); await worker.processQueue();
    expect(core.getJob(job.id)).toMatchObject({ status: "needs-human", parameters: { officialUploadPending: { returnedMaterialId: 101 } } });
    expect(core.getJob(job.id).parameters.officialPortraitAttempt).toBeUndefined();
    expect(() => core.resumeJob(job.id)).toThrow("上传");
    await worker.processQueue(); expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(0); expect(h.state.generationBodies).toHaveLength(0);
  });
  it.each(["actor", "material", "sha", "kind", "project", "agreement", "state", "context", "item-material", "item-count", "job-target"])("rejects an initially inconsistent new personal registration %s before querying or adopting an approval", async scenario => {
    personalCatalog(); const job = prepare("video"), h = harness();
    h.state.projectReply = { code: 0, data: [{ project_id: context.project_id, team_id: "", group_id: "official-group" }] };
    h.state.queryRows = [{ ...queried(201, "seedance", "video"), portrait: { ...queried(201, "seedance", "video").portrait, owner_type: "user" } }];
    await h.official.submitPortraitReview(submitting(job.id));
    const accepted = core.getJob(job.id), attempt = structuredClone(accepted.parameters.officialPortraitAttempt as any);
    if (scenario === "actor") attempt.actor = "foreign-actor";
    if (scenario === "material") attempt.materialId = 999;
    if (scenario === "sha") attempt.sha256 = "f".repeat(64);
    if (scenario === "kind") attempt.kind = "image";
    if (scenario === "project") attempt.body.project_id = "foreign-project";
    if (scenario === "agreement") attempt.body.agreement_confirmed = false;
    if (scenario === "state") attempt.state = "sending";
    if (scenario === "context") attempt.context.avp_session_id = "foreign-session";
    if (scenario === "item-material") attempt.body.items[0].material_id = 999;
    if (scenario === "item-count") attempt.body.items.push({ material_id: 999 });
    core.recordJobExecutionState(job.id, { officialPortraitAttempt: attempt });
    if (scenario === "job-target") {
      // Public execution updates cannot change this frozen target. Model a
      // corrupt persisted snapshot directly inside this synthetic database.
      const current = core.getJob(job.id);
      db.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify({ ...current.parameters,
        platformUrl: "https://blueaivideo.com/agentlab?projectId=foreign-project&sessionId=foreign-session" }), job.id);
    }
    const before = core.getJob(job.id);
    await expect(h.official.inspectPortraitReviews([before])).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_RECEIPT_INVALID" });
    expect(h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "portrait_query")).toHaveLength(0);
    expect(core.getJob(job.id)).toEqual(before); expect(core.getPortrait(job.portraitId!).platformStatus).not.toBe("approved");
    expect(core.listPlatformPortraits()).toHaveLength(0); expect(core.listJobsByKind("generation")).toHaveLength(0);
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1); expect(h.state.generationBodies).toHaveLength(0);
  });
  it("keeps an accepted legacy team receipt queryable without the new ownership/attempt metadata", async () => {
    const job = prepare("video"), h = harness(); h.state.queryRows = [queried(201, "seedance", "video")];
    await h.official.submitPortraitReview(submitting(job.id));
    const accepted = core.getJob(job.id), receipt = structuredClone(accepted.parameters.officialPortraitReceipt as any);
    delete receipt.ownerType; delete receipt.teamId;
    core.recordJobExecutionState(job.id, { officialPortraitReceipt: receipt, officialPortraitAttempt: null });
    const legacy = core.getJob(job.id), outcomes = await h.official.inspectPortraitReviews([legacy]);
    expect(outcomes.get(job.id)).toMatchObject({ status: "completed", platformPortrait: { ownerType: "team" } });
    expect(core.getJob(job.id)).toEqual(legacy);
    expect(h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "portrait_query")).toHaveLength(1);
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1); expect(h.state.generationBodies).toHaveLength(0);
  });
  it.each([0, "0"])("authorizes a video using exact project/team identity with code %j, regardless of unrelated project fields", async code => {
    const job = prepare("video"), h = harness(); h.state.queryRows = [queried(201, "seedance", "video")];
    h.state.projectReply = { code, data: [{ project_id: "another-project", team_id: "another-team" },
      { project_id: context.project_id, team_id: "verified-team", project_name: "\n 项目\t名称 ", app_domain: null, group_id: null }] };
    const worker = new JobWorker(core, h.official); await worker.processQueue();
    expect(core.getJob(job.id)).toMatchObject({ status: "running", platformTaskId: "official-portrait:201" });
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "portrait_create")![1];
    expect(sent.body).toMatchObject({ project_id: context.project_id, team_id: "verified-team", owner_type: "team" });
    await (worker as any).monitorRunning();
    expect(core.getPortrait(job.portraitId!).platformStatus).toBe("approved");
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1);
  });
  it.each(["missing-project", "duplicate-project", "missing-team", "invalid-team", "invalid-response"])("stops %s before lease/upload/registration and reports a preflight failure", async scenario => {
    const job = prepare("video"), h = harness(), row = { project_id: context.project_id, team_id: "team", project_name: "private-project-name" };
    h.state.projectReply = scenario === "invalid-response" ? { code: 1, data: [row] }
      : { code: 0, data: scenario === "missing-project" ? [{ ...row, project_id: "other" }]
        : scenario === "duplicate-project" ? [row, { ...row, team_id: "other-team" }]
        : [{ ...row, team_id: scenario === "missing-team" ? null : " team " }] };
    const worker = new JobWorker(core, h.official); await worker.processQueue();
    const stopped = core.getJob(job.id);
    expect(stopped).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED", platformTaskId: null });
    expect(stopped.errorMessage).toContain("尚未上传或提交审核");
    expect(stopped.errorMessage).not.toMatch(/private-project-name|目录同步未完成/);
    expect(stopped.parameters.officialUploadPending).toBeUndefined();
    expect(stopped.parameters.officialPortraitAttempt).toBeUndefined();
    expect(stopped.parameters.officialPortraitReceipt).toBeUndefined();
    expect(h.state.uploads).toBe(0); expect(h.state.creates).toBe(0);
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
  });
  it("never invokes a non-query project-list declaration during portrait preflight", async () => {
    const job = prepare("video"), h = harness(); h.state.projectOperation = "create";
    await expect(h.official.submitPortraitReview(submitting(job.id))).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_CONTRACT" });
    expect(h.callTool.mock.calls.some(([name, args]) => name === "blue_exec_api" && args.api_code === "project_list")).toBe(false);
    expect(h.state.uploads).toBe(0); expect(h.state.creates).toBe(0);
  });
  it("automatically takes an added reference video through upload, official registration and verified approval", async () => {
    const file = path.join(temp, "reference.mp4"); fs.writeFileSync(file, "synthetic reference video");
    core.videoAuthorizations.enable(); const [reference] = core.addReferences(projectId, [file]);
    const h = harness(); h.state.queryRows = [queried(201, "seedance", "video")];
    h.state.projectReply = { code: "0", data: [{ project_id: context.project_id, team_id: "official-team" }] };
    expect(reference.videoAuthorization?.status).toBe("authorizing");
    const worker = new JobWorker(core, h.official); await worker.processQueue();
    expect(core.listReferences(projectId)[0].videoAuthorization).toMatchObject({ status: "authorizing", label: "官方审核中" });
    await (worker as any).monitorRunning();
    expect(core.listReferences(projectId)[0].videoAuthorization).toMatchObject({ status: "authorized" });
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1);
    expect(core.listJobsByKind("generation")).toHaveLength(0);
  });
  it("resumes the same never-sent preflight on fresh reference use, without duplicate upload or registration", async () => {
    const file = path.join(temp, "retry-reference.mp4"); fs.writeFileSync(file, "synthetic reference video");
    core.videoAuthorizations.enable(); core.addReferences(projectId, [file]);
    const original = core.listJobsByKind("portrait-review")[0], h = harness(), worker = new JobWorker(core, h.official);
    h.state.queryRows = [queried(201, "seedance", "video")];
    h.state.projectReply = { code: 0, data: [{ project_id: context.project_id, team_id: null }] };
    await worker.processQueue();
    expect(core.listReferences(projectId)[0].videoAuthorization).toMatchObject({ status: "needs-human", label: "送审前检查未完成" });
    expect(h.state.uploads).toBe(0); expect(h.state.creates).toBe(0);
    h.state.projectReply = { code: 0, data: [{ project_id: context.project_id, team_id: "official-team" }] };
    core.listReferences(projectId); await worker.processQueue();
    expect(core.getJob(original.id).status).toBe("needs-human"); // A read never grants retry authority.
    core.addReferences(projectId, [file]); await worker.processQueue(); await (worker as any).monitorRunning();
    expect(core.listJobsByKind("portrait-review").map(job => job.id)).toEqual([original.id]);
    expect(core.listReferences(projectId)[0].videoAuthorization?.status).toBe("authorized");
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1);
    expect(core.listJobsByKind("generation")).toHaveLength(0);
  });
  it("rechecks a restored caller's upload permission after project readback and stops before any remote write", async () => {
    const file = path.join(temp, "revoked-reference.mp4"); fs.writeFileSync(file, "synthetic reference video");
    core.videoAuthorizations.enable(); const [reference] = core.addReferences(projectId, [file]);
    const job = core.listJobsByKind("portrait-review")[0];
    core.updateJob(job.id, { status: "needs-human", errorCode: "OFFICIAL_DIRECTORY_INVALID" });
    core = new XinyingService(db, core.paths); core.videoAuthorizations.enable();
    let permitted = true;
    core.authorizeReference(reference.id, projectId, true, () => { if (!permitted) throw Error("Upload permission revoked"); });
    const h = harness(); h.state.queryRows = [queried(201, "seedance", "video")];
    h.state.hook = (name, args) => { if (name === "blue_exec_api" && args.api_code === "project_list") permitted = false; };
    await new JobWorker(core, h.official).processQueue();
    expect(core.getJob(job.id)).toMatchObject({ status: "needs-human", errorCode: "VIDEO_AUTHORIZATION_SELECTION_CHANGED" });
    expect(h.state.uploads).toBe(0); expect(h.state.creates).toBe(0);
    expect(h.callTool.mock.calls.some(([name]) => name === "create_runtime_lease")).toBe(false);
    expect(core.getJob(job.id).parameters.officialUploadPending).toBeUndefined();
    expect(core.getJob(job.id).parameters.officialPortraitAttempt).toBeUndefined();
  });
  async function lostVideoApplication() {
    const queued = prepare("video"), h = harness(); h.state.queryRows = [queried(201, "seedance", "video")];
    h.state.responseLost = true;
    const worker = new JobWorker(core, h.official); await worker.processQueue(); h.state.responseLost = false;
    const parent = core.getJob(queued.id);
    expect(parent.status).toBe("needs-human"); expect(parent.parameters.officialPortraitReceipt).toBeUndefined();
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1);
    return { parent, h, worker };
  }
  it("requires explicit separate consent and a stable request ID before reapplying an unknown video", async () => {
    const { parent } = await lostVideoApplication(), before = db.db.serialize(), id = crypto.randomUUID();
    expect(() => core.reapplyPortraitReview(parent.id, id, false)).toThrow(/必须明确同意/);
    expect(() => core.reapplyPortraitReview(parent.id, "", true)).toThrow(/固定 UUID/);
    expect(db.db.serialize()).toEqual(before);
  });
  it("keeps the old unknown request immutable, reuses its upload once and completes an independently approved video application", async () => {
    const { parent, h, worker } = await lostVideoApplication(), events = core.listJobEvents(parent.id), requestId = crypto.randomUUID();
    const next = core.reapplyPortraitReview(parent.id, requestId, true);
    expect(next.id).not.toBe(parent.id); expect(next.status).toBe("queued");
    expect(next.parameters.officialPortraitAttempt).toBeUndefined(); expect(next.parameters.officialPortraitReceipt).toBeUndefined();
    expect(next.parameters.officialPortraitReapplication).toMatchObject({ parentJobId: parent.id, requestId, materialId: 101 });
    expect(next.references[0].sha256).toBe(parent.references[0].sha256); expect(next.references[0].filePath).not.toBe(parent.references[0].filePath);
    expect(core.reapplyPortraitReview(parent.id, requestId.toUpperCase(), true).id).toBe(next.id);
    expect(() => core.reapplyPortraitReview(parent.id, crypto.randomUUID(), true)).toThrow(/已有另一条申请/);
    await worker.processQueue();
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(2); // one old unknown + one explicitly new
    const writes = h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "portrait_create");
    expect(writes.at(-1)![1].body.items).toMatchObject([{ material_id: 101, second_start: 0, second_end: 3 }]);
    await worker.monitorRunning(); expect(core.getJob(next.id).status).toBe("completed");
    expect(core.getPortrait(parent.portraitId!).platformStatus).toBe("approved");
    expect(core.reapplyPortraitReview(parent.id, requestId, true).id).toBe(next.id);
    expect(core.getJob(parent.id)).toEqual(parent); expect(core.listJobEvents(parent.id)).toEqual(events);
    expect(core.listJobsByKind("generation")).toEqual([]);
  });
  it.each(["actor", "project", "cache", "parent", "intent", "request-receipt"] as const)("refuses %s drift before a new registration, never falling back to upload", async change => {
    const { parent, h, worker } = await lostVideoApplication();
    const next = core.reapplyPortraitReview(parent.id, crypto.randomUUID(), true), attempt = parent.parameters.officialPortraitAttempt as any;
    if (change === "actor") h.state.actor = "other-client";
    if (change === "project") db.db.prepare("UPDATE settings SET value_json=? WHERE key='official_mcp_context_v1'").run(JSON.stringify({ ...context, project_id: "other" }));
    if (change === "cache") db.db.prepare("DELETE FROM settings WHERE key=?").run(`official_upload:${attempt.actor}:${context.project_id}:${attempt.sha256}`);
    if (change === "parent") core.recordJobExecutionState(parent.id, { officialPortraitAttempt: { ...attempt, materialId: 102 } });
    if (change === "intent") {
      const patch = { officialPortraitReapplication: { ...(next.parameters.officialPortraitReapplication as any), materialId: 102 } };
      expect(() => core.recordJobExecutionState(next.id, patch)).toThrow(/不能修改任务的生成参数快照/);
      // Simulate independent storage corruption, not an allowed app mutation.
      db.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify({ ...next.parameters, ...patch }), next.id);
    }
    if (change === "request-receipt") db.db.prepare("DELETE FROM settings WHERE key LIKE 'portrait_review_reapplication_v1:%'").run();
    await worker.processQueue();
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1);
    expect(core.getJob(next.id).parameters.officialPortraitAttempt).toBeUndefined();
    expect(core.getJob(next.id).status).not.toBe("completed");
  });
  it("does not allocate a new request after loss of its durable receipt, even after its child is cancelled", async () => {
    const { parent } = await lostVideoApplication(), requestId = crypto.randomUUID();
    const next = core.reapplyPortraitReview(parent.id, requestId, true);
    core.updateJob(next.id, { status: "cancelled" });
    db.db.prepare("DELETE FROM settings WHERE key LIKE 'portrait_review_reapplication_v1:%'").run();
    expect(() => core.reapplyPortraitReview(parent.id, requestId, true)).toThrow(/已有另一条申请/);
    expect(core.listJobsByKind("portrait-review")).toHaveLength(2);
  });
  it("uses the newly approved exact-content reference instead of an older unknown observer, without resuming it", async () => {
    const file = path.join(temp, "linked.mp4"); fs.writeFileSync(file, "synthetic linked video");
    const reference = core.addReferences(projectId, [file])[0], original = core.authorizeReference(reference.id, projectId, true), h = harness();
    h.state.queryRows = [queried(201, "seedance", "video")]; h.state.responseLost = true;
    const worker = new JobWorker(core, h.official); await worker.processQueue(); h.state.responseLost = false;
    const parent = core.getJob(original.id), next = core.reapplyPortraitReview(parent.id, crypto.randomUUID(), true);
    await worker.processQueue(); await worker.monitorRunning();
    expect(core.getJob(next.id).status).toBe("completed");
    expect(core.authorizeReference(reference.id, projectId, true).id).toBe(next.id);
    expect(core.getJob(parent.id)).toEqual(parent); expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(2);
  });
  it("also scales oversized standalone portrait images without changing their approved original-content identity", async () => {
    const bytes = pngImageFixture("portrait-wide", 6200, 500), queued = prepare("image", "domestic", bytes), h = harness();
    const job = submitting(queued.id), source = job.references[0];
    expect(await h.official.submitPortraitReview(job)).toMatchObject({ status: "running" });
    const uploadedPath = (h.runtime.upload.mock.calls as unknown as string[][])[0][0];
    expect(uploadedPath).not.toBe(source.filePath); expect(await sharp(uploadedPath).metadata()).toMatchObject({ width: 6000, height: 484 });
    const saved = core.getJob(job.id);
    expect(saved.parameters.officialPortraitReceipt).toMatchObject({ sha256: source.sha256, materialId: 101 });
    expect(saved.parameters.officialImageUploadCopies).toMatchObject([{ referenceId: source.id, sourceSha256: source.sha256, width: 6000 }]);
    expect(saved.references).toEqual(job.references); expect(fs.readFileSync(source.filePath)).toEqual(bytes);
    expect(h.state.uploads).toBe(1); expect(h.state.creates).toBe(1);
  });
  it("atomically pauses the portrait card with a rejected registration and preserves its upload and intent without automatic replay", async () => {
    const queued = prepare(), h = harness();
    h.state.hook = (name, args) => { if (name === "blue_exec_api" && args.api_code === "portrait_create") {
      throw new AppError("OFFICIAL_MCP_REJECTED", "官方注册拒绝，原因待核实");
    } };
    const worker = new JobWorker(core, h.official);
    const observed: string[] = [];
    const unsubscribe = core.onJobsChanged(ids => { if (ids.includes(queued.id) && core.getJob(queued.id).status === "needs-human") observed.push(core.getPortrait(queued.portraitId!).platformStatus); });
    await (worker as any).processQueue(); await Promise.resolve(); unsubscribe();
    const saved = core.getJob(queued.id);
    expect(saved).toMatchObject({ status: "needs-human", errorCode: "OFFICIAL_MCP_REJECTED", parameters: {
      officialPortraitAttempt: { materialId: 101, state: "sending" } }, progressLabel: "官方提交回执待核验，不会自动重提" });
    expect(core.getPortrait(queued.portraitId!)).toMatchObject({ platformStatus: "needs-human", reviewNote: "官方注册拒绝，原因待核实" });
    expect(observed.length).toBeGreaterThan(0); expect(observed.every(status => status === "needs-human")).toBe(true);
    const before = h.callTool.mock.calls.length;
    await (worker as any).processQueue(); expect(h.callTool).toHaveBeenCalledTimes(before);
    expect(h.state.uploads).toBe(1); expect(saved.parameters.officialPortraitReceipt).toBeUndefined();
  });
  it.each(["needs-human", "needs-login"] as const)("repairs legacy queued cards at startup for %s without touching original IDs or calling MCP", status => {
    const queued = prepare();
    const pending = { state: "sending", materialId: 101 };
    core.recordJobExecutionState(queued.id, { officialPortraitAttempt: pending }, { status, errorMessage: "原注册待核实", platformTaskId: `official-portrait-pending:${queued.id}` });
    const before = core.getJob(queued.id);
    core.recoverInterruptedJobs(); core.recoverInterruptedJobs();
    expect(core.getJob(queued.id)).toEqual(before);
    expect(core.getPortrait(queued.portraitId!)).toMatchObject({ platformStatus: "needs-human", reviewNote: "原注册待核实" });
  });
  it("does not overwrite verified approval or crash on legacy orphan portrait jobs during startup repair", () => {
    const queued = prepare(); core.updateJob(queued.id, { status: "needs-human" });
    core.updatePortraitReviewState(queued.portraitId!, "approved", "独立核验已通过");
    core.recoverInterruptedJobs(); expect(core.getPortrait(queued.portraitId!).platformStatus).toBe("approved");
    db.db.prepare("UPDATE jobs SET portrait_id = NULL WHERE id = ?").run(queued.id);
    expect(() => core.recoverInterruptedJobs()).not.toThrow();
  });
  it.each(["failed", "cancelled"] as const)("does not let local %s create a second unknown portrait registration", status => {
    const queued = prepare();
    core.recordJobExecutionState(queued.id, { officialPortraitAttempt: { state: "sending", materialId: 101 } }, { status });
    expect(() => core.submitPortraitReview(queued.portraitId!, projectId)).toThrow(/原人像上传或注册回执仍待核实/);
    expect(core.removeJob(queued.id)).toMatchObject({ removedIds: [], skipped: [{ id: queued.id, status }] });
    expect(() => core.removePortrait(queued.portraitId!)).toThrow(/原人像上传或注册回执待核实/);
    expect(core.listJobs()).toHaveLength(1);
  });
  it.each(["revoked", "post-dispatch-loss"] as const)("preserves the confirmed upload and handles real OAuth/register dispatch correctly across restart (%s)", async failure => {
    const job = prepare(), h = harness(), auth = officialAuthBoundaryFixture({ clientId: "actor", createCode: "portrait_create",
      expiresAfter: "material_detail", failure, business: h.callTool });
    const browser = { submitPortraitReview: vi.fn(), inspectPortraitReview: vi.fn(), submitGeneration: vi.fn() };
    const official = new OfficialMcpService(core, auth.oauth, h.runtime, auth.transport());
    const worker = new JobWorker(core, official);
    await (worker as any).processQueue(); await (worker as any).processQueue();
    const sent = failure === "post-dispatch-loss", original = core.getJob(job.id);
    expect(original.status).toBe(sent ? "needs-human" : "needs-login");
    expect(original.parameters.officialPortraitAttempt ?? null).toEqual(sent ? expect.objectContaining({ state: "sending" }) : null);
    expect(original.platformTaskId).toBe(sent ? `official-portrait-pending:${job.id}` : null);
    expect(auth.state.toolCreates).toBe(sent ? 1 : 0); expect(h.state.uploads).toBe(1);
    expect(core.listJobEvents(job.id).filter(event => event.code === "OFFICIAL_CREATE_NOT_DISPATCHED")).toHaveLength(sent ? 0 : 1);
    expect(JSON.stringify(core.listJobEvents(job.id))).not.toContain("fixture-private-secret");
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    expect(core.getJob(job.id)).toEqual(original); auth.restoreSameIdentity();
    const restored = new OfficialMcpService(core, auth.oauth, h.runtime, auth.transport());
    const next = new JobWorker(core, restored);
    await (next as any).processQueue(); expect(auth.state.toolCreates).toBe(sent ? 1 : 0);
    if (sent) {
      expect(() => core.resumeJob(job.id)).toThrow("正式审核回执");
      expect(core.getJob(job.id)).toEqual(original);
    } else { core.resumeJob(job.id); await (next as any).processQueue(); }
    expect(auth.state.toolCreates).toBe(1); expect(h.state.uploads).toBe(1); // Reuse verified upload, never re-register an uncertain write.
    expect(core.getJob(job.id)).toMatchObject(sent ? { status: "needs-human", errorCode: original.errorCode }
      : { status: "running", platformTaskId: "official-portrait:201" });
    expect(auth.store.clear).not.toHaveBeenCalled(); expect(auth.browser).not.toHaveBeenCalled();
    for (const method of Object.values(browser)) expect(method).not.toHaveBeenCalled();
  });
  it.each(["image", "video"])("uploads an immutable %s snapshot, registers once and approves only the exact active official ID", async kind => {
    const job = prepare(kind), h = harness(); h.state.queryRows = [queried(201, "seedance", kind)];
    const adapter = new Proxy({}, { get: () => vi.fn(() => { throw Error("No browser operation allowed"); }) });
    const worker = new JobWorker(core, h.official);
    const snapshot = job.references[0]; expect(path.dirname(snapshot.filePath)).toBe(path.join(core.paths.jobSnapshotsDir, job.id));
    fs.writeFileSync(core.getPortrait(job.portraitId!).filePath, "edited original after queuing");
    await (worker as any).processQueue(); expect(core.getJob(job.id).status).toBe("running"); expect(h.state.creates).toBe(1);
    const sent = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "portrait_create")![1];
    expect(sent.body).toEqual({ project_id: context.project_id, items: [{ material_id: 101, display_name: "portrait", ...(kind === "video" ? { second_start: 0, second_end: 3 } : {}) }], owner_type: "team", team_id: "official-team", agreement_confirmed: true, application_scope_list: ["seedance"] });
    expect(core.getPortrait(job.portraitId!).platformStatus).toBe("reviewing");
    await (worker as any).monitorRunning(); expect(core.getJob(job.id).status).toBe("completed");
    expect(core.getPortrait(job.portraitId!)).toMatchObject({ platformStatus: "approved", platformAssetId: "asset-201" });
    expect(core.listPlatformPortraits()[0]).toMatchObject({ officialPortraitId: "portrait-201", mediaKind: kind }); expect(h.state.creates).toBe(1); expect(h.state.uploads).toBe(1);
    const changed = core.getPortrait(job.portraitId!);
    const next = core.prepareDirectorRun({ version: 1, projectId, prompt: "参考人物", count: 1, replaceMaterials: true, settings: { autoPortraitAudit: false },
      materials: [{ kind: "file", path: changed.filePath, containsPerson: true, authorizeAsPortrait: true }] });
    expect(next.authorizationReferenceIds).toHaveLength(1);
    expect(next.materials[0].platformPortraitId).toBeNull(); // Approval belongs to queued bytes, not the externally changed original.
  });
  it("preserves a lost registration intent across a database reopen without registering or uploading twice", async () => {
    const job = prepare(), h = harness(); h.state.responseLost = true;
    await expect(h.official.submitPortraitReview(submitting(job.id))).rejects.toThrow(); expect(h.state.creates).toBe(1);
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); core.recoverInterruptedJobs();
    const again = harness(); await expect(again.official.submitPortraitReview(submitting(job.id))).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_SUBMISSION_UNKNOWN" });
    expect(again.state.creates).toBe(0); expect(again.state.uploads).toBe(0);
  });
  it("restores accepted audit queries after restart, without creating another portrait", async () => {
    const job = prepare(), h = harness(); await h.official.submitPortraitReview(submitting(job.id));
    core.recoverInterruptedJobs(); expect(core.getJob(job.id).status).toBe("running");
    const next = harness(); expect((await next.official.inspectPortraitReviews([core.getJob(job.id)])).get(job.id)).toMatchObject({ status: "completed", platformPortrait: { officialPortraitId: "portrait-201" } }); expect(next.state.creates).toBe(0); expect(next.state.uploads).toBe(0);
  });
  it("resumes an existing receipt directly as read-only monitoring, without an expired AI write owner", async () => {
    const job = prepare(), h = harness(); await h.official.submitPortraitReview(submitting(job.id));
    core.updateJob(job.id, { status: "needs-human", errorCode: "AI_SUBMISSION_PERMISSION_CHANGED", errorMessage: "old owner ended" });
    const resumed = core.resumeJob(job.id);
    expect(resumed).toMatchObject({ status: "running", automationStage: "monitoring", errorCode: null });
    const guard = vi.fn(() => { throw Error("No new upload consent after restart"); });
    const worker = new JobWorker(core, h.official, guard);
    await (worker as any).processQueue(); expect(h.state.creates).toBe(1);
    await (worker as any).monitorRunning(); expect(core.getJob(job.id).status).toBe("completed");
    expect(guard).not.toHaveBeenCalled(); expect(h.state.creates).toBe(1); expect(h.state.uploads).toBe(1);
  });
  it("requires both independent scopes before approving a both-scope request", async () => {
    const job = prepare("image", "both"), h = harness(); await h.official.submitPortraitReview(submitting(job.id));
    h.state.queryRows = [queried(), { ...queried(202, "seedance_overseas"), status: "PROCESSING", portrait: null as any }];
    expect((await h.official.inspectPortraitReviews([core.getJob(job.id)])).get(job.id)?.status).toBe("running"); expect(core.listPlatformPortraits()).toEqual([]);
    h.state.queryRows[1] = queried(202, "seedance_overseas");
    expect((await h.official.inspectPortraitReviews([core.getJob(job.id)])).get(job.id)?.status).toBe("completed"); expect(core.listPlatformPortraits()).toHaveLength(2);
  });
  it.each(["snapshot", "actor", "target", "no-consent"])("stops %s mismatch without registration", async scenario => {
    const job = prepare(), h = harness();
    if (scenario === "snapshot") fs.writeFileSync(job.references[0].filePath, "different bytes");
    if (scenario === "actor") h.state.hook = (name, args) => { if (name === "blue_exec_api" && args.api_code === "material_detail") h.state.actor = "another"; };
    if (scenario === "target") db.db.prepare("UPDATE settings SET value_json=? WHERE key=?").run(JSON.stringify({ ...context, avp_session_id: "elsewhere" }), "official_mcp_context_v1");
    if (scenario === "no-consent") { const p = { ...job.parameters, portraitReviewSnapshot: { ...(job.parameters.portraitReviewSnapshot as any), consentConfirmed: false } }; db.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify(p), job.id); }
    await expect(h.official.submitPortraitReview(submitting(job.id))).rejects.toThrow(); expect(h.state.creates).toBe(0);
  });
  it("reuses only actor/project/hash-scoped confirmed uploads but still revalidates material identity", async () => {
    const job = prepare(), h = harness(), actor = crypto.createHash("sha256").update("actor").digest("hex");
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run(`official_upload:${actor}:${context.project_id}:${job.references[0].sha256}`, "101", "saved");
    await h.official.submitPortraitReview(submitting(job.id)); expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(h.callTool.mock.calls.some(([name, args]) => name === "blue_exec_api" && args.api_code === "material_detail")).toBe(true);
  });
  it.each(["before-checkpoint", "after-checkpoint"])("atomically retains the returned upload receipt when portrait confirmation fails %s", async failure => {
    const job = prepare(), h = harness(), original = core.recordJobExecutionState.bind(core), observedClears: string[] = [];
    const unsubscribe = core.onJobsChanged(ids => {
      for (const id of ids) if (core.getJob(id).parameters.officialUploadPending === null) observedClears.push(id);
    });
    const save = vi.spyOn(core, "recordJobExecutionState").mockImplementation((id, patch, status) => {
      if (patch.officialUploadPending !== null) return original(id, patch, status);
      if (failure === "after-checkpoint") original(id, patch, status);
      throw new Error("fixture portrait confirmation save failed");
    });
    await expect(h.official.submitPortraitReview(submitting(job.id))).rejects.toThrow("fixture portrait confirmation save failed");
    await Promise.resolve(); unsubscribe(); save.mockRestore();
    expect(observedClears).toEqual([]); expect(h.state.creates).toBe(0); expect(h.state.uploads).toBe(1);
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const saved = core.getJob(job.id), resumed = harness();
    expect(db.db.prepare("SELECT key FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual([]);
    expect(saved.parameters.officialUploadPending).toEqual({ sha256: job.references[0].sha256, projectId: context.project_id, returnedMaterialId: 101 });
    expect(saved.parameters.officialPortraitAttempt).toBeUndefined();
    await expect(resumed.official.submitPortraitReview(saved)).rejects.toMatchObject({ code: "OFFICIAL_UPLOAD_UNKNOWN" });
    expect(resumed.runtime.upload).not.toHaveBeenCalled(); expect(resumed.callTool).not.toHaveBeenCalled();
  });
  it("commits video upload confirmation and its wake notification before registration", async () => {
    const job = prepare("video"), h = harness(), observed: boolean[] = [];
    h.state.queryRows = [queried(201, "seedance", "video")];
    const unsubscribe = core.onJobsChanged(ids => {
      if (ids.includes(job.id) && core.getJob(job.id).parameters.officialUploadPending === null) {
        const rows = db.db.prepare("SELECT value_json FROM settings WHERE key LIKE 'official_upload:%'").all();
        observed.push(JSON.stringify(rows) === JSON.stringify([{ value_json: "101" }]));
      }
    });
    await h.official.submitPortraitReview(submitting(job.id)); await Promise.resolve(); unsubscribe();
    expect(observed.length).toBeGreaterThan(0); expect(observed.every(Boolean)).toBe(true);
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    expect(core.getJob(job.id).parameters.officialUploadPending).toBeNull();
    expect(core.getJob(job.id).parameters.officialPortraitReceipt).toMatchObject({ materialId: 101 });
    expect(db.db.prepare("SELECT value_json FROM settings WHERE key LIKE 'official_upload:%'").all()).toEqual([{ value_json: "101" }]);
    expect(h.state.creates).toBe(1); expect(h.state.uploads).toBe(1);
  });
  it("stops the actual 30.05s shape locally, before MCP discovery, lease, upload or registration", async () => {
    vi.mocked(AiMediaProcessor.prototype.probe).mockResolvedValue({ kind: "video", format: "mov,mp4", durationSeconds: 30.05, frameRate: 24, width: 1920, height: 1080, hasAudio: true, warnings: [] });
    const queued = prepare("video"), h = harness(), worker = new JobWorker(core, h.official), before = fs.readFileSync(queued.references[0].filePath);
    await (worker as any).processQueue();
    expect(core.getJob(queued.id)).toMatchObject({ status: "failed", errorCode: "OFFICIAL_PORTRAIT_VIDEO_CONSTRAINT", platformTaskId: null, requiresHumanReason: null });
    expect(core.getPortrait(queued.portraitId!).platformStatus).toBe("local");
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.state.creates).toBe(0);
    expect(fs.readFileSync(queued.references[0].filePath)).toEqual(before);
    expect(core.getJob(queued.id).parameters.officialPortraitAttempt).toBeUndefined();
    // A deterministic local rejection must not leave a phantom live audit
    // blocking the user from managing this local file.
    expect(() => core.removePortrait(queued.portraitId!)).not.toThrow();
  });
  it("does not inspect or normalize a video whose registration receipt is already uncertain", async () => {
    const queued = prepare("video"), h = harness();
    core.recordJobExecutionState(queued.id, { officialPortraitAttempt: { state: "sending", materialId: 101 } });
    await expect(h.official.submitPortraitReview(submitting(queued.id))).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_SUBMISSION_UNKNOWN" });
    expect(AiMediaProcessor.prototype.probe).not.toHaveBeenCalled(); expect(h.callTool).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["task", "portrait", "material", "scope", "kind", "duplicate", "missing"])("rejects %s query identity corruption without approval", async scenario => {
    const job = prepare(), h = harness(); await h.official.submitPortraitReview(submitting(job.id));
    if (scenario === "task") h.state.queryRows[0].task_id = 999;
    if (scenario === "portrait") h.state.queryRows[0].portrait.portrait_id = "portrait-foreign";
    if (scenario === "material") h.state.queryRows[0].material_id = 999;
    if (scenario === "scope") h.state.queryRows[0].portrait.application_scope = "seedance_overseas";
    if (scenario === "kind") h.state.queryRows[0] = queried(201, "seedance", "video");
    if (scenario === "duplicate") h.state.queryRows.push(queried());
    if (scenario === "missing") h.state.queryRows = [];
    await expect(h.official.inspectPortraitReviews([core.getJob(job.id)])).rejects.toThrow(); expect(core.listPlatformPortraits()).toEqual([]); expect(core.getPortrait(job.portraitId!).platformStatus).not.toBe("approved"); expect(h.state.creates).toBe(1);
  });
  it("does not treat SUCCESS with a disabled/reviewing asset as approval", () => {
    const row = queried(); row.portrait.liveness_status = "reviewing";
    expect(parseOfficialPortraitQuery({ code: 0, status: "success", data: { tasks: [row] } }, [{ taskId: 201, portraitId: "portrait-201", scope: "seedance" }], 101, "image").state).toBe("running");
  });
  it("projects the real minimum-pixel failure without echoing arbitrary server text or approving a rejected video", () => {
    const result = { code: 0, status: "success", data: { tasks: [{ task_id: 201, material_id: 101, status: "FAIL", portrait: null,
      fail_reason: "分辨率过低，总像素需 ≥ 409600（约 640×640）" }] } };
    const expected = [{ taskId: 201, portraitId: "portrait-201", scope: "seedance" }];
    expect(parseOfficialPortraitQuery(result, expected, 101, "video")).toMatchObject({ state: "failed", records: [], failureReason: expect.stringContaining("409,600") });
    result.data.tasks[0].fail_reason = "https://example.com?token=secret sk-private-credential";
    expect(parseOfficialPortraitQuery(result, expected, 101, "video")).not.toHaveProperty("failureReason");
  });
  it("does not accept obsolete tasks[] registration or a generic success", () => {
    const job = prepare(), body = officialPortraitRegistration(job, 101, "team"); body.project_id = context.project_id;
    expect(() => parseOfficialPortraitCreate(createDoc(), { code: 0, status: "success", data: { project_id: context.project_id, tasks: [{ task_id: 201 }] } }, body)).toThrow();
  });
});
