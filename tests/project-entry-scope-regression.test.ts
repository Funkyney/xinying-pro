import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { DEFAULT_XINYING_MODEL, dynamicModelTargetMatches, isDynamicGenerationModel, replaceDynamicModelProfiles } from "../src/shared/model-profiles";
import type { Project } from "../src/shared/contracts";
import { catalogCreateDocument, catalogVideoModel, catalogListDocument, catalogActiveResponse } from "./generation-model-catalog-fixture";

const contextKey = "official_mcp_context_v1";
const contextA = { context_ref: "synthetic-issued-a", project_id: "synthetic-project-a", avp_session_id: "synthetic-session-a", mode: "capability" };
const contextB = { context_ref: "synthetic-issued-b", project_id: "synthetic-project-b", avp_session_id: "synthetic-session-b", mode: "capability" };
const generationUrl = (projectId: string, sessionId?: string) => `https://blueaivideo.com/avpAgent?projectId=${projectId}${sessionId ? `&sessionId=${sessionId}` : ""}`;
const directoryItem = (projectId: string) => ({ context_ref: `workspace-${projectId}`, project_id: projectId, project_name: `Synthetic ${projectId}`,
  group_id: "synthetic-group", group_name: "Synthetic organization", team_id: "synthetic-team", team_name: "Synthetic team", space_type: "TEAM" });

describe("entering official projects while scoped model declarations are active", () => {
  let temporary: string, database: XinyingDatabase, core: XinyingService, official: OfficialMcpService;
  let projectA: Project, projectB: Project, bHasSession: boolean;
  let directoryItems: ReturnType<typeof directoryItem>[];
  let callTool: ReturnType<typeof vi.fn>, runtime: { available: ReturnType<typeof vi.fn>; install: ReturnType<typeof vi.fn>; upload: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    replaceDynamicModelProfiles(null, []);
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-project-entry-scope-"));
    const paths = createAppPaths(temporary);
    database = new XinyingDatabase(paths.databasePath);
    core = new XinyingService(database, paths);
    database.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run(contextKey, JSON.stringify(contextA), "synthetic-fixture");
    const localProject = (remoteId: string, prompt: string, sessionId?: string) => core.createProject({
      name: `Draft ${remoteId}`, prompt, modelName: DEFAULT_XINYING_MODEL, mode: "text-to-video", duration: 8, resolution: "720p", aspectRatio: "16:9",
      audioEnabled: false, networkEnabled: false, platformProjectId: remoteId, platformWorkspaceId: "synthetic-team", platformUrl: generationUrl(remoteId, sessionId),
    });
    projectA = localProject(contextA.project_id, "Keep A's edited prompt exactly", contextA.avp_session_id);
    projectB = localProject(contextB.project_id, "Keep B's edited prompt exactly");
    bHasSession = false;
    directoryItems = [directoryItem(contextA.project_id), directoryItem(contextB.project_id)];
    runtime = { available: vi.fn(async () => true), install: vi.fn(), upload: vi.fn() };
    const sameNameDeclaration = { ...catalogVideoModel(), model_name: DEFAULT_XINYING_MODEL };
    callTool = vi.fn(async (tool: string, args: Record<string, any> = {}): Promise<any> => {
      if (tool === "browse_contexts") {
        const items = directoryItems.filter(item => !args.query || item.project_id === args.query);
        return { items, page: args.page, page_size: args.page_size, total: items.length, has_more: false };
      }
      if (tool === "get_current_context") {
        if ([contextA.context_ref, `workspace-${contextA.project_id}`].includes(args.context_ref)) return { active_context: contextA };
        if ([contextB.context_ref, `workspace-${contextB.project_id}`].includes(args.context_ref)) return { active_context: bHasSession ? contextB : null };
        throw Error("No invented project or session references are permitted");
      }
      if (tool === "blue_query_api_docs" && args.api_code === "t2v_session_task_create") return { data: catalogCreateDocument() };
      if (tool === "blue_query_api_docs" && args.api_code === "model_list") return { data: { api_code: "model_list", operation: "query", request_schema: {
        type: "object", properties: { select_tag_list: { type: "array", items: { type: "string" } } },
      } } };
      if (tool === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [structuredClone(sameNameDeclaration)] } };
      if (tool === "blue_query_api_docs" && args.api_code === "model_catalog_list") return { data: catalogListDocument() };
      if (tool === "blue_exec_api" && args.api_code === "model_catalog_list") return catalogActiveResponse([sameNameDeclaration], args.body.id);
      throw Error(`Only read-only directory/context/model operations are allowed, not ${tool}:${args.api_code ?? ""}`);
    });
    official = new OfficialMcpService(core, { store: { available: () => true, read: () => ({ clientId: "synthetic-project-entry-account" }) }, connecting: false,
      connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() } as any, runtime as any, { callTool, reset: vi.fn() });
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No actual network is allowed in project-entry regression tests"); }));
    await official.syncProjectCatalog();
    const directory = await official.refreshGenerationModels();
    expect(directory.items).toEqual([expect.objectContaining({ name: DEFAULT_XINYING_MODEL, status: "compatible", verifiedGeneration: false })]);
    expect(isDynamicGenerationModel(DEFAULT_XINYING_MODEL)).toBe(true);
    expect(dynamicModelTargetMatches(DEFAULT_XINYING_MODEL, projectA.platformUrl)).toBe(true);
    callTool.mockClear();
  });

  afterEach(() => {
    replaceDynamicModelProfiles(null, []);
    vi.restoreAllMocks(); vi.unstubAllGlobals(); database.close();
    const target = path.resolve(temporary);
    if (path.dirname(target) !== os.tmpdir() || !path.basename(target).startsWith("xinying-project-entry-scope-")) throw Error("Unexpected fixture cleanup target");
    fs.rmSync(target, { recursive: true, force: true });
  });

  function expectNoRemoteWritesOrJobs() {
    expect(callTool.mock.calls.every(([tool, args]) => tool === "browse_contexts" || tool === "get_current_context" || tool === "blue_query_api_docs"
      || tool === "blue_exec_api" && ["model_list", "model_catalog_list"].includes(args.api_code))).toBe(true);
    expect(runtime.available).not.toHaveBeenCalled(); expect(runtime.install).not.toHaveBeenCalled(); expect(runtime.upload).not.toHaveBeenCalled();
    expect(core.listJobs()).toEqual([]); expect(fetch).not.toHaveBeenCalled();
  }

  it("selects a project-only B despite A's dynamic declaration shadowing the built-in default, without creating a session", async () => {
    const beforeA = core.getProject(projectA.id), beforeB = core.getProject(projectB.id);
    const selected = await official.selectPlatformProject(projectB.platformProjectId, projectB.id);
    expect(selected).toMatchObject({ id: beforeB.id, prompt: beforeB.prompt, modelName: beforeB.modelName, mode: beforeB.mode,
      duration: beforeB.duration, resolution: beforeB.resolution, aspectRatio: beforeB.aspectRatio, portraitIds: beforeB.portraitIds, materialOrder: beforeB.materialOrder });
    expect(new URL(selected.platformUrl).searchParams.get("projectId")).toBe(contextB.project_id);
    expect(new URL(selected.platformUrl).searchParams.get("sessionId")).toBeNull();
    expect(core.getProject(projectA.id)).toEqual(beforeA); expect(core.currentGenerationProject()?.id).toBe(beforeB.id);
    expect(callTool.mock.calls.map(([tool]) => tool)).toEqual(["browse_contexts", "get_current_context"]);
    expect(JSON.parse((database.db.prepare("SELECT value_json FROM settings WHERE key=?").get(contextKey) as { value_json: string }).value_json)).toEqual(contextA);
    expect(core.previewSubmission(selected.id)).toMatchObject({ ready: false, warnings: expect.arrayContaining([expect.stringContaining("当前项目与对话")]) });
    expect(() => core.validateDirectorRun({ version: 1, projectId: selected.id, prompt: selected.prompt, count: 1, materials: [] })).toThrow("当前项目与对话");
    expect(() => core.submitGeneration(selected.id)).toThrow("项目尚未达到提交条件");
    expectNoRemoteWritesOrJobs();
  });

  it("preserves A and B drafts on A -> B -> A, while rejecting generation against the other target's declaration", async () => {
    bHasSession = true;
    const enteredB = await official.selectPlatformProject(projectB.platformProjectId, projectB.id);
    expect(new URL(enteredB.platformUrl).searchParams.get("projectId")).toBe(contextB.project_id);
    expect(new URL(enteredB.platformUrl).searchParams.get("sessionId")).toBe(contextB.avp_session_id);
    await official.refreshGenerationModels();
    expect(dynamicModelTargetMatches(DEFAULT_XINYING_MODEL, enteredB.platformUrl)).toBe(true);
    expect(dynamicModelTargetMatches(DEFAULT_XINYING_MODEL, projectA.platformUrl)).toBe(false);
    const editedA = core.updateProject(projectA.id, { name: "A renamed while B is active", prompt: "A's pending edit survives navigation" });
    expect(editedA).toMatchObject({ platformUrl: projectA.platformUrl, modelName: projectA.modelName, duration: projectA.duration, resolution: projectA.resolution });
    expect(core.previewSubmission(projectA.id).ready).toBe(false);
    expect(() => core.validateDirectorRun({ version: 1, projectId: projectA.id, prompt: editedA.prompt, count: 1, materials: [] })).toThrow("当前项目与对话");
    expect(() => core.submitGeneration(projectA.id)).toThrow("项目尚未达到提交条件");
    const editedB = core.updateProject(projectB.id, { prompt: "B's own edited prompt also survives navigation" });
    const returnedA = await official.selectPlatformProject(projectA.platformProjectId, projectA.id);
    expect(returnedA).toMatchObject({ name: editedA.name, prompt: editedA.prompt, platformUrl: projectA.platformUrl, modelName: projectA.modelName,
      mode: projectA.mode, duration: projectA.duration, resolution: projectA.resolution, aspectRatio: projectA.aspectRatio });
    expect(core.getProject(projectB.id)).toEqual(editedB);
    expect(core.currentGenerationProject()?.id).toBe(projectA.id);
    expect(dynamicModelTargetMatches(DEFAULT_XINYING_MODEL, returnedA.platformUrl)).toBe(true);
    expect(core.previewSubmission(projectA.id).ready).toBe(true);
    expectNoRemoteWritesOrJobs();
  });

  it("synchronizes a colleague's split space/project aliases without migrating the raw draft or queued job, then reuses that draft from the representative", async () => {
    const previous = core.getPlatformCatalog();
    const originalA = previous.projects.find(project => project.id === projectA.platformProjectId)!;
    const originalB = previous.projects.find(project => project.id === projectB.platformProjectId)!;
    const workspace = (id: string, kind: "personal" | "team", sortOrder: number) => ({ id, kind, sortOrder,
      name: kind === "personal" ? "个人空间" : "Synthetic team", description: "Synthetic organization", available: true, isCurrent: false, lastSeenAt: "before-migration" });
    const privateId = "synthetic-private-project";
    const privateProject = (id: string, workspaceId: string, sortOrder: number) => ({ ...originalA, id, workspaceId, sortOrder,
      remoteId: privateId, remoteTeamId: "", remoteGroupId: "synthetic-group", name: "Synthetic private project", shortId: id,
      homeUrl: `https://blueaivideo.com/home?projectId=${privateId}`, isCurrent: false });
    core.syncPlatformCatalog({ ...previous,
      workspaces: [workspace("legacy-personal-hash", "personal", 0), workspace("legacy-team-hash", "team", 1),
        workspace("official-private:synthetic-group", "personal", 2), workspace("synthetic-team", "team", 3)],
      projects: [{ ...originalA, id: "legacy-catalog-a", workspaceId: "legacy-team-hash", sortOrder: 0 }, { ...originalA, sortOrder: 1 },
        { ...originalB, sortOrder: 2 }, privateProject("legacy-private-catalog", "legacy-personal-hash", 3),
        privateProject("official-private-catalog", "official-private:synthetic-group", 4)],
      currentProjectId: projectA.platformProjectId, currentWorkspaceId: projectA.platformWorkspaceId,
    });
    directoryItems = [directoryItem(contextA.project_id), directoryItem(contextB.project_id),
      { ...directoryItem(privateId), team_id: "", team_name: "", space_type: "PERSONAL" }];
    core.selectGenerationProject(projectA.id);
    const queued = core.submitGeneration(projectA.id);
    const beforeA = core.getProject(projectA.id), beforeB = core.getProject(projectB.id), beforeJob = core.getJob(queued.id);
    const identities = () => core.getPlatformCatalog().projects.map(project => ({ id: project.id, workspaceId: project.workspaceId,
      remoteId: project.remoteId, homeUrl: project.homeUrl })).sort((left, right) => left.id.localeCompare(right.id));
    const beforeIdentities = identities(), beforeWorkspaceIds = core.getPlatformCatalog().workspaces.map(item => item.id);
    const synchronized = await official.syncProjectCatalog();
    expect(synchronized.projects).toHaveLength(5); expect(synchronized.workspaces.map(item => item.id)).toEqual(beforeWorkspaceIds);
    expect(synchronized.projects.every(project => project.available)).toBe(true);
    expect(identities()).toEqual(beforeIdentities);
    expect(core.getProject(projectA.id)).toEqual(beforeA); expect(core.getProject(projectB.id)).toEqual(beforeB);
    expect(core.getJob(queued.id)).toEqual(beforeJob); expect(core.listProjects()).toHaveLength(2);
    const selected = await official.selectPlatformProject("legacy-catalog-a");
    expect(selected).toMatchObject({ id: beforeA.id, name: beforeA.name, prompt: beforeA.prompt, modelName: beforeA.modelName,
      platformProjectId: beforeA.platformProjectId, platformWorkspaceId: beforeA.platformWorkspaceId, platformUrl: beforeA.platformUrl,
      duration: beforeA.duration, resolution: beforeA.resolution, materialOrder: beforeA.materialOrder });
    expect(core.currentGenerationProject()?.id).toBe(beforeA.id); expect(core.listProjects()).toHaveLength(2);
    expect(core.getProject(projectB.id)).toEqual(beforeB); expect(core.getJob(queued.id)).toEqual(beforeJob); expect(core.listJobs()).toHaveLength(1);
    expect(callTool.mock.calls.every(([tool]) => tool === "browse_contexts" || tool === "get_current_context")).toBe(true);
    expect(runtime.available).not.toHaveBeenCalled(); expect(runtime.install).not.toHaveBeenCalled(); expect(runtime.upload).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
