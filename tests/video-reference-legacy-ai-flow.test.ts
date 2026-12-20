import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";
import { AiAttachmentService } from "../src/main/ai/attachments";
import { AiAttachmentArchive } from "../src/main/ai/attachment-archive";
import { AiMediaProcessor } from "../src/main/ai/media";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { JobWorker } from "../src/main/job-worker";
import { runDirectorManifest } from "../src/cli/director-run";
import { portraitReviewRecovery } from "../src/shared/portrait-review-recovery";
import type { AiMessage } from "../src/shared/ai-contracts";
import type { Job, PlatformCatalogSnapshot, PortraitAsset } from "../src/shared/contracts";
import { context, model, properties, normalizedOfficialGenerationInput } from "./official-mcp-fixture";
import { materialDetailDoc } from "./official-material-fixture";
import { portraitDocument, portraitRecord, portraitWindow } from "./official-portrait-fixture";

// Real local stores, archive copies, SQLite reopen and executors; all remote
// responses and video probing are synthetic. This is not official moderation.
const createDoc = () => ({ api_code: "portrait_create", operation: "create", request_schema: {
  type: "object", required: ["project_id", "items", "agreement_confirmed"], additionalProperties: false,
  properties: { project_id: { type: "string" }, owner_type: { type: "string" }, team_id: { type: "string" },
    agreement_confirmed: { type: "boolean" }, application_scope_list: { type: "array", items: { enum: ["seedance", "seedance_overseas"] } },
    items: { type: "array", items: { type: "object", required: ["material_id"], properties: {
      material_id: { type: "integer" }, display_name: { type: "string", maxLength: 50 }, gender: { type: "string" },
      age_group: { type: "string" }, ethnicity: { type: "string" }, second_start: { type: "number" }, second_end: { type: "number" },
    } } },
  },
}, response_schema: { type: "object", properties: { code: { type: "integer" }, status: { type: "string" }, data: {
  type: "object", properties: { project_id: { type: "string" }, items: { type: "array" } },
} } } });
const queryDoc = () => ({ api_code: "portrait_query", operation: "query", request_schema: {
  type: "object", required: ["task_ids"], additionalProperties: false,
  properties: { task_ids: { type: "array", minItems: 1, maxItems: 300, items: { type: "integer" } } },
}, response_schema: null });
const reviewedPortrait = () => portraitRecord("201", { owner_type: "user", application_scope: "seedance", material_type: "video", asset_type: "Video",
  cdn_url: "https://media.bluemediacdn.com/201.mp4" });
const stablePortrait = (portrait: PortraitAsset) => ({ id: portrait.id, name: portrait.name, displayName: portrait.displayName, filePath: portrait.filePath,
  mimeType: portrait.mimeType, consentConfirmed: portrait.consentConfirmed, gender: portrait.gender, ageGroup: portrait.ageGroup,
  ethnicity: portrait.ethnicity, applicationScope: portrait.applicationScope, createdAt: portrait.createdAt });

describe("new trusted AI video use recovers an exact legacy unsent preflight through the real local chain", () => {
  let root: string, db: XinyingDatabase, core: XinyingService, projectId: string, video: string;
  let store: AiStore, workspace: AiWorkspaceService, plans: AiGenerationPlanService, archive: AiAttachmentArchive;
  let conversationId: string;
  const reviews = () => core.listJobsByKind("portrait-review");
  const paths = () => createAppPaths(path.join(root, "data"));
  const target = () => {
    const project = core.getProject(projectId);
    return { workspaceId: project.platformWorkspaceId, catalogId: project.platformProjectId, url: project.platformUrl };
  };

  beforeEach(() => {
    vi.spyOn(AiMediaProcessor.prototype, "probe").mockResolvedValue({ kind: "video", format: "mov,mp4", durationSeconds: 3,
      frameRate: 24, width: 720, height: 1280, hasAudio: false, warnings: [] });
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-legacy-ai-video-"));
    db = new XinyingDatabase(paths().databasePath); core = new XinyingService(db, paths());
    projectId = core.createProject({ name: "AI 当前个人项目", prompt: "@视频1 参考动作", platformWorkspaceId: "personal-workspace", platformProjectId: "personal-catalog",
      platformUrl: `https://blueaivideo.com/agentlab?projectId=${context.project_id}&sessionId=${context.avp_session_id}`,
      modelName: model.model_name, mode: "reference-to-video", duration: 5, resolution: "720p", networkEnabled: false, smartBalance: true }).id;
    const accountScope = crypto.createHash("sha256").update("synthetic-actor").digest("hex"), at = "2026-12-20T00:00:00Z";
    const catalog: PlatformCatalogSnapshot = { workspaces: [{ id: "personal-workspace", name: "个人空间", kind: "personal", description: "",
      available: true, isCurrent: true, sortOrder: 0, lastSeenAt: at, officialIdentity: { teamId: "", groupId: "official-group", accountScope } }],
    projects: [{ id: "personal-catalog", workspaceId: "personal-workspace", name: "AI 当前个人项目", shortId: "personal", remoteId: context.project_id,
      remoteTeamId: "", remoteGroupId: "official-group", homeUrl: `https://blueaivideo.com/home?projectId=${context.project_id}`,
      available: true, isCurrent: true, sortOrder: 0, lastSeenAt: at }],
    currentWorkspaceId: "personal-workspace", currentProjectId: "personal-catalog", customerOptions: [], creationTypeOptions: [], syncedAt: at,
    officialDirectory: { checkedAt: at, complete: true } };
    core.syncPlatformCatalog(catalog);
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), at);
    video = path.join(root, "reference.mp4"); fs.writeFileSync(video, "synthetic exact legacy AI video bytes; never sent to a server");
  });
  afterEach(async () => {
    await workspace?.drainPending(); await archive?.drainStorageMaintenance();
    db.close(); vi.restoreAllMocks();
    const resolved = fs.realpathSync(root);
    if (resolved !== root || path.dirname(resolved) !== fs.realpathSync(os.tmpdir()) || !path.basename(resolved).startsWith("xinying-legacy-ai-video-")) throw Error("Unsafe test cleanup target");
    await fs.promises.rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });

  function persistedLegacyFailure() {
    // The old registration predates videoReferenceAuthorization. It has a
    // consented independent snapshot but definitely no upload/write checkpoint.
    const portrait = core.addPortraits([video], true)[0];
    core.updatePortraitMetadata(portrait.id, { displayName: "原视频角色", applicationScope: "domestic" });
    const queued = core.submitPortraitReview(portrait.id, projectId);
    core.updateJob(queued.id, { status: "needs-human", errorCode: "OFFICIAL_PORTRAIT_PROJECT_UNVERIFIED",
      errorMessage: "送审前检查未完成：官方回执中未找到当前项目；尚未上传或提交审核，请刷新项目资料后重试" });
    const old = core.getJob(queued.id), portraitBefore = stablePortrait(core.getPortrait(portrait.id));
    expect(old.parameters.videoReferenceAuthorization).toBeUndefined(); expect(portraitReviewRecovery(old)).toBe("not-sent");
    const snapshotBytes = fs.readFileSync(old.references[0].filePath), portraitBytes = fs.readFileSync(portraitBefore.filePath);
    db.close(); db = new XinyingDatabase(paths().databasePath); core = new XinyingService(db, paths());
    core.videoAuthorizations.enable(); core.recoverInterruptedJobs();
    expect(core.getJob(old.id)).toEqual(old);
    expect(stablePortrait(core.getPortrait(portrait.id))).toEqual(portraitBefore);
    expect(fs.readFileSync(old.references[0].filePath)).toEqual(snapshotBytes);
    return { old, portraitBefore, snapshotBytes, portraitBytes };
  }

  function ai(upload: boolean) {
    store = new AiStore(db, { available: () => false, encrypt: value => value, decrypt: value => value });
    conversationId = store.create(projectId).conversation.id;
    workspace = new AiWorkspaceService(store, db);
    workspace.grant(conversationId, { root, mode: "workspace-write", cloudAnalysis: true, platformUpload: upload });
    plans = new AiGenerationPlanService(store, workspace, core); archive = new AiAttachmentArchive(store, workspace);
  }

  async function saveAttachment() {
    const attachments = new AiAttachmentService(store, workspace); attachments.add(conversationId, [video]);
    const messageId = crypto.randomUUID(), stage = await archive.stage(conversationId, messageId, attachments.forSend(conversationId), new AbortController().signal, () => undefined);
    const message: AiMessage = { id: messageId, conversationId, role: "user", text: "@视频1 请使用这个视频生成", status: "completed",
      attachments: stage.attachments, createdAt: new Date().toISOString() };
    stage.commit(() => store.saveMessage(message)); store.update(conversationId, { draftAttachments: [] });
    const attachment = archive.attachment(conversationId, message.id, message.attachments![0].id);
    const archivedPath = path.join(path.dirname(paths().databasePath), "ai-chat-attachments", message.id, `${attachment.id}${path.extname(attachment.name)}`);
    expect(fs.readFileSync(archivedPath)).toEqual(fs.readFileSync(video));
    expect(attachment.archive!.sha256).toBe(crypto.createHash("sha256").update(fs.readFileSync(video)).digest("hex"));
    return { archivedPath, messageId: message.id, attachmentId: attachment.id };
  }

  function officialHarness() {
    const state = { uploads: 0, registrations: [] as any[], generations: [] as any[], directoryReads: 0, projectReads: 0 };
    const submissions = new AiGenerationSubmissionService(store, workspace, plans, core, { ensureAppReady: async () => ({ ready: true }) });
    const guard = vi.fn((job: Job) => submissions.assertJobAllowed(job));
    const earlyGuard = vi.spyOn(core.videoAuthorizations, "assertAllowed");
    const runtime = { available: vi.fn(async () => true), install: vi.fn(), upload: vi.fn(async () => { state.uploads++; return 101; }) };
    const callTool = vi.fn(async (name: string, args: any): Promise<any> => {
      if (["get_current_context", "create_runtime_lease", "blue_query_api_docs", "blue_exec_api"].includes(name)) expect(args.context_ref).toBe(context.context_ref);
      if (name === "get_current_context") return { active_context: context };
      if (name === "browse_contexts") {
        state.directoryReads++; expect(args).toEqual({ query: context.project_id, page: 1, page_size: 200 });
        return { items: [{ context_ref: "synthetic-fresh-private-directory-ref", project_id: context.project_id, project_name: "当前个人项目",
          group_id: "official-group", team_id: "", space_type: "PRIVATE" }], total: 1, page: 1, page_size: 200, has_more: false };
      }
      if (name === "create_runtime_lease") return { synthetic: "isolated" };
      if (name === "blue_query_api_docs") {
        if (args.api_code === "portrait_create") return { data: createDoc() };
        if (args.api_code === "portrait_query") return { data: queryDoc() };
        if (args.api_code === "portrait_list") return { data: portraitDocument() };
        if (args.api_code === "material_detail") return { data: materialDetailDoc() };
        if (args.api_code === "t2v_session_task_create") return { data: { api_code: args.api_code, operation: "create", request_schema: { type: "object", properties } } };
        if (args.api_code === "model_list") return { data: { api_code: args.api_code, operation: "query", request_schema: { type: "object", properties: { select_tag_list: {} } } } };
        return { data: { api_code: args.api_code, operation: "query", request_schema: { type: "object", properties: { project_id: { type: "string" } } } } };
      }
      if (name === "blue_exec_api") {
        if (args.api_code === "project_list") {
          state.projectReads++; expect(args.body).toEqual({ project_id: context.project_id });
          return { code: 0, data: [{ project_id: "unrelated-team-project", team_id: "unrelated-team", group_id: "official-group" }] };
        }
        if (args.api_code === "model_list") return { data: { models: [model] } };
        if (args.api_code === "material_detail") return { data: { material_id: 101, material_type: "video", material_name: "synthetic", cdn_url: "https://media.bluemediacdn.com/source.mp4", source_info: {} } };
        if (args.api_code === "portrait_list") return portraitWindow([reviewedPortrait()]);
        if (args.api_code === "portrait_create") {
          state.registrations.push(args.body);
          return { code: 0, status: "success", data: { project_id: context.project_id, items: [{ portrait_id: "portrait-201", base_task_id: 201,
            liveness_status: "reviewing", application_scope: "seedance" }] } };
        }
        if (args.api_code === "portrait_query") return { code: 0, status: "success", data: { tasks: [{ task_id: 201, material_id: 101,
          status: "SUCCESS", fail_reason: null, portrait: reviewedPortrait() }] } };
        if (args.api_code === "t2v_session_task_create") {
          state.generations.push(args.body);
          const ordered = Object.fromEntries(["image", "video"].map(slot => [`${slot}_items_ordered`, (args.body[slot] ?? []).map((item: any) => ({ type: item.source_asset_id ? "asset" : "normal", ...item }))]));
          return { data: { data: { project_id: context.project_id, base_task_id: 900,
            task_data: { input_params: { ...normalizedOfficialGenerationInput(args.body), ...ordered } } } } };
        }
      }
      throw Error(`Unexpected mock-only official call: ${name}/${args.api_code}`);
    });
    const official = new OfficialMcpService(core, { store: { read: () => ({ clientId: "synthetic-actor" }), available: () => true },
      connecting: false, connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() } as any, runtime as any, { callTool, reset: vi.fn() }, guard);
    return { official, state, runtime, callTool, submissions, guard, earlyGuard };
  }

  function assertOriginalSnapshot(current: Job, old: Job) {
    expect(current.id).toBe(old.id); expect(current.portraitId).toBe(old.portraitId); expect(current.projectId).toBe(old.projectId);
    expect(current.references).toEqual(old.references); expect(current.parameters.portraitReviewSnapshot).toEqual(old.parameters.portraitReviewSnapshot);
    for (const [key, value] of Object.entries(old.parameters)) expect(current.parameters[key]).toEqual(value);
  }

  it.each(["original", "archived-export"] as const)("recovers the same old job only on a new AI save using %s same-SHA bytes, then authorizes before exactly one generation", async source => {
    const { old, portraitBefore, snapshotBytes, portraitBytes } = persistedLegacyFailure(), originalTarget = target();
    ai(true); const h = officialHarness(), worker = new JobWorker(core, h.official, h.guard);
    expect(store.getConversation(conversationId).workspace?.platformUpload).toBe(true);
    // Merely reopening the application, granting access, mounting a fresh AI
    // panel or polling a saved error cannot resurrect an old upload owner.
    await plans.videoReferences(conversationId, [video]); await plans.videoReferences(conversationId, [video]); await worker.processQueue();
    expect(core.getJob(old.id)).toEqual(old); expect(h.callTool).not.toHaveBeenCalled();
    const savedAttachment = await saveAttachment();
    expect(core.getJob(old.id)).toEqual(old); expect(reviews()).toHaveLength(1);
    // Private archive paths are intentionally not model-selected generation
    // inputs. Exercise the real human export path for a same-byte file alias.
    expect(() => workspace.generationSource(conversationId, savedAttachment.archivedPath)).toThrow("默认禁止访问");
    const sourcePath = source === "original" ? video : (await archive.export(conversationId, savedAttachment.messageId,
      savedAttachment.attachmentId, path.join(root, "reference-exported-from-chat.mp4"))).path;
    const plan = await plans.saveAsync(conversationId, { prompt: "@视频1 按这个视频的动作生成", materials: [{ kind: "file", path: sourcePath, containsPerson: true }],
      settings: { mode: "reference-to-video", modelName: model.model_name, duration: 5, resolution: "720p", networkEnabled: false, smartBalance: true } }, 0);
    const resumed = core.getJob(old.id);
    expect(resumed).toMatchObject({ status: "queued", retryCount: old.retryCount + 1 });
    expect(resumed.parameters.videoReferenceAuthorization).toBeDefined(); assertOriginalSnapshot(resumed, old);
    expect(reviews()).toHaveLength(1); expect(core.listPortraits()).toHaveLength(1); expect(target()).toEqual(originalTarget);
    expect(stablePortrait(core.getPortrait(old.portraitId!))).toEqual(portraitBefore);
    expect(fs.readFileSync(resumed.references[0].filePath)).toEqual(snapshotBytes); expect(fs.readFileSync(portraitBefore.filePath)).toEqual(portraitBytes);
    expect(core.listJobEvents(old.id).some(event => event.code === "VIDEO_REFERENCE_AUTHORIZATION_ADOPTED")).toBe(true);
    expect(core.listJobEvents(old.id).some(event => event.code === "VIDEO_REFERENCE_METADATA_PREFLIGHT_RESUMED")).toBe(true);
    expect(core.videoAuthorizations.assertAllowed(resumed)).toBe(true); expect(core.listReferences(projectId)).toHaveLength(0);
    expect(h.state).toMatchObject({ uploads: 0, registrations: [], generations: [] });

    expect(store.submissionsForJob(old.id)).toEqual([]); // No active AI batch is invented to own early authorization.
    h.earlyGuard.mockClear();
    await worker.processQueue();
    expect(core.getJob(old.id)).toMatchObject({ status: "running", parameters: { officialPortraitReceipt: { ownerType: "user" } } });
    expect(h.guard.mock.calls.some(([job]) => job.id === old.id && job.kind === "portrait-review")).toBe(true);
    expect(h.earlyGuard.mock.results.some(result => result.type === "return" && result.value === true)).toBe(true);
    expect(h.state.projectReads).toBe(1); expect(h.state.directoryReads).toBe(1); expect(h.state.uploads).toBe(1); expect(h.state.registrations).toHaveLength(1);
    expect(h.state.registrations[0]).toMatchObject({ project_id: context.project_id, owner_type: "user", agreement_confirmed: true });
    expect(h.state.registrations[0]).not.toHaveProperty("team_id");
    await (worker as any).monitorRunning();
    const states = await plans.videoReferences(conversationId, [sourcePath]);
    expect(states[sourcePath].status).toBe("authorized"); expect(core.getJob(old.id).status).toBe("completed");
    expect(core.listJobsByKind("generation")).toHaveLength(0); expect(h.state.generations).toHaveLength(0);
    expect(store.generationPlan(conversationId)).toEqual(plan);

    const result = await runDirectorManifest(core, plan.manifest, { requestId: `legacy-ai-${source}-one-generation`, timeoutMs: 5000,
      ensureAppReady: async () => ({ ready: true }), sleep: async () => { await worker.processQueue(); } });
    expect(result.successBoundary).toBe("heart-generating");
    expect(h.state.uploads).toBe(1); expect(h.state.registrations).toHaveLength(1); expect(h.state.generations).toHaveLength(1);
    expect(h.state.generations[0].video).toEqual([{ source_asset_id: "asset-201", cdn_url: "https://media.bluemediacdn.com/201.mp4" }]);
    expect(core.listJobsByKind("generation")).toHaveLength(1); expect(reviews()).toHaveLength(1); expect(core.listPortraits()).toHaveLength(1);
    expect(core.listJobsByKind("generation")[0]).toMatchObject({ projectId, status: "running", platformTaskId: "official:900" });
    expect(target()).toEqual(originalTarget); assertOriginalSnapshot(core.getJob(old.id), old);
    expect(fs.readFileSync(old.references[0].filePath)).toEqual(snapshotBytes); expect(fs.readFileSync(portraitBefore.filePath)).toEqual(portraitBytes);
    expect(h.callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
  });

  it("does not adopt or resume a legacy preflight merely by archiving and saving a plan without platform-upload permission", async () => {
    const { old } = persistedLegacyFailure(); ai(false); const h = officialHarness(), worker = new JobWorker(core, h.official, h.guard);
    await saveAttachment();
    await plans.saveAsync(conversationId, { prompt: "@视频1 仅保存未授权方案", materials: [{ kind: "file", path: video, containsPerson: true }] }, 0);
    await worker.processQueue();
    expect(core.getJob(old.id)).toEqual(old); expect(reviews()).toHaveLength(1); expect(h.callTool).not.toHaveBeenCalled();
    expect(core.listJobEvents(old.id).some(event => event.code === "VIDEO_REFERENCE_AUTHORIZATION_ADOPTED")).toBe(false);
    expect(core.listJobsByKind("generation")).toHaveLength(0);
  });
});
