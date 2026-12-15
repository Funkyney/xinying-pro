import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationTargetService, projectGenerationTarget } from "../src/main/ai/generation-target";
import { platformProjectGroups } from "../src/shared/platform-project-groups";
import type { OfficialMcpProject, PlatformCatalogSnapshot, Project } from "../src/shared/contracts";

const actor = "synthetic-alias-account";
const accountScope = createHash("sha256").update(actor).digest("hex");
const context = { context_ref: "synthetic-confirmed-session", project_id: "synthetic-remote", avp_session_id: "synthetic-session", mode: "capability" };
const choice: OfficialMcpProject = { contextRef: "synthetic-workspace", projectId: context.project_id, projectName: "Synthetic project", groupId: "synthetic-group",
  groupName: "Synthetic organization", teamId: "synthetic-team", teamName: "Synthetic team", spaceType: "TEAM" };
const url = `https://blueaivideo.com/avpAgent?projectId=${context.project_id}&sessionId=${context.avp_session_id}`;

function aliasesCatalog(): PlatformCatalogSnapshot {
  const workspace = (id: string, index: number, personal = false) => ({ id, name: personal ? "Personal" : "Team", kind: personal ? "personal" as const : "team" as const,
    description: "Synthetic fixture", available: true, isCurrent: false, sortOrder: index, lastSeenAt: "before",
    officialIdentity: { teamId: personal ? "" : choice.teamId, groupId: choice.groupId, accountScope } });
  const project = (id: string, workspaceId: string, index: number, personal = false) => ({ id, workspaceId, name: "Synthetic project", shortId: id,
    remoteId: personal ? "synthetic-private" : choice.projectId, remoteTeamId: personal ? "" : choice.teamId, remoteGroupId: choice.groupId,
    homeUrl: `https://blueaivideo.com/home?projectId=${personal ? "synthetic-private" : choice.projectId}`,
    available: true, isCurrent: false, sortOrder: index, lastSeenAt: "before" });
  return { workspaces: [workspace("team-primary", 0), workspace("team-raw", 1), workspace("personal-primary", 2, true), workspace("personal-raw", 3, true)],
    projects: [project("catalog-primary", "team-primary", 0), project("catalog-raw", "team-raw", 1),
      project("private-primary", "personal-primary", 2, true), project("private-raw", "personal-raw", 3, true)],
    currentProjectId: "catalog-raw", currentWorkspaceId: "team-raw", customerOptions: [], creationTypeOptions: [], syncedAt: "before",
    officialDirectory: { checkedAt: "before", complete: true } };
}

describe("verified catalog aliases remain read-side identities for official and AI consumers", () => {
  let temporary: string, database: XinyingDatabase, core: XinyingService, official: OfficialMcpService;
  let store: AiStore, targets: AiGenerationTargetService, plans: AiGenerationPlanService;
  let callTool: ReturnType<typeof vi.fn>, current: typeof context;
  let runtime: { available: ReturnType<typeof vi.fn>; install: ReturnType<typeof vi.fn>; upload: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-alias-consumers-"));
    const paths = createAppPaths(temporary); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
    core.syncPlatformCatalog(aliasesCatalog()); current = { ...context };
    database.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), "before");
    runtime = { available: vi.fn(), install: vi.fn(), upload: vi.fn() };
    callTool = vi.fn(async (tool: string, args: Record<string, any> = {}): Promise<any> => {
      if (tool === "get_current_context") return { active_context: current };
      if (tool === "browse_contexts") {
        const items = [choice, { ...choice, projectId: "synthetic-private", contextRef: "synthetic-private-workspace", teamId: "", teamName: "", spaceType: "PRIVATE" }]
          .filter(item => !args.query || item.projectId === args.query).map(item => ({ context_ref: item.contextRef, project_id: item.projectId, project_name: item.projectName,
            group_id: item.groupId, group_name: item.groupName, team_id: item.teamId, team_name: item.teamName, space_type: item.spaceType }));
        return { items, page: args.page, page_size: args.page_size, total: items.length, has_more: false };
      }
      if (tool === "switch_context" && args.new_session === true) {
        current = { ...context, context_ref: "synthetic-new-confirmed", avp_session_id: "synthetic-new-session" };
        return { active_context: current };
      }
      throw Error(`No unapproved synthetic operation: ${tool}:${args.api_code ?? ""}`);
    });
    official = new OfficialMcpService(core, { store: { available: () => true, read: () => ({ clientId: actor }) }, connecting: false,
      connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() } as any, runtime as any, { callTool, reset: vi.fn() });
    store = new AiStore(database, { available: () => false, encrypt: value => value, decrypt: value => value });
    targets = new AiGenerationTargetService(store, core); plans = new AiGenerationPlanService(store, new AiWorkspaceService(store, database), core);
    targets.configure({ conversations: async () => [], open: async project => projectGenerationTarget(project), directory: {
      projects: async () => ({ items: [choice], total: 1, page: 1, pageSize: 200, hasMore: false }), selection: () => choice, accountScope: () => accountScope,
    } });
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("No real network is permitted in alias fixtures"); }));
  });

  afterEach(async () => {
    await targets.shutdown(); vi.restoreAllMocks(); vi.unstubAllGlobals(); database.close();
    const target = path.resolve(temporary);
    if (path.dirname(target) !== os.tmpdir() || !path.basename(target).startsWith("xinying-alias-consumers-")) throw Error("Unexpected cleanup target");
    fs.rmSync(target, { recursive: true, force: true });
  });

  function local(name = "Original draft", catalogId = "catalog-raw", workspaceId = "team-raw"): Project {
    return core.getProject(core.createProject({ name, prompt: "Keep my original prompt", mode: "text-to-video", platformProjectId: catalogId, platformWorkspaceId: workspaceId, platformUrl: url }).id);
  }
  function noGeneration(availabilityRead = false) {
    expect(core.listJobs()).toEqual([]); if (!availabilityRead) expect(runtime.available).not.toHaveBeenCalled();
    expect(runtime.install).not.toHaveBeenCalled(); expect(runtime.upload).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  }

  it("reuses a nonrepresentative raw draft on a canonical click and keeps its pinned AI proposal usable", async () => {
    const original = local(), id = store.create(original.id).conversation.id; targets.state(id);
    const plan = plans.save(id, { prompt: "Preserve this full proposal", count: 1, materials: [], settings: { mode: "text-to-video" } }, 0);
    await official.syncProjectCatalog();
    expect(platformProjectGroups(core.getPlatformCatalog()).map(group => group.projectIds)).toEqual([["catalog-primary", "catalog-raw"], ["private-primary", "private-raw"]]);
    const selected = await official.selectPlatformProject("catalog-primary");
    expect(selected).toMatchObject({ id: original.id, platformProjectId: "catalog-raw", platformWorkspaceId: "team-raw", prompt: original.prompt, platformUrl: original.platformUrl });
    expect(core.listProjects()).toHaveLength(1); expect(store.generationPlan(id)).toEqual(plan);
    expect(plans.assertCurrent(id, plan.revision)).toEqual(plan);
    expect(callTool.mock.calls.some(([tool]) => tool === "switch_context")).toBe(false); noGeneration();
  });

  it("accepts an explicit raw local owner when opening and using a canonical bound session", async () => {
    const original = local(); await official.syncProjectCatalog();
    expect(official.boundConversation("catalog-primary", original.id)).toMatchObject({ projectId: "catalog-primary", id: context.avp_session_id });
    expect(official.useBoundConversation("catalog-primary", context.avp_session_id, original.id)).toMatchObject({ id: original.id, platformProjectId: "catalog-raw", platformWorkspaceId: "team-raw" });
    const selected = await official.openPlatformConversation("catalog-primary", context.avp_session_id, original.id);
    expect(selected).toMatchObject({ id: original.id, platformProjectId: "catalog-raw", platformWorkspaceId: "team-raw" });
    expect(core.listProjects()).toHaveLength(1); expect(callTool.mock.calls.some(([tool, args]) => tool === "switch_context" && args.new_session)).toBe(false); noGeneration();
  });

  it("prefers the current alias draft and still requires explicit local ownership for ambiguous conversation opens", async () => {
    const first = local(), second = local("Second draft", "catalog-primary", "team-primary"); core.selectGenerationProject(first.id);
    expect((await official.selectPlatformProject("catalog-primary")).id).toBe(first.id);
    core.selectGenerationProject(second.id); expect((await official.selectPlatformProject("catalog-primary")).id).toBe(second.id);
    await expect(official.openPlatformConversation("catalog-primary", context.avp_session_id)).rejects.toThrow("多个本地草稿");
    expect(core.listProjects()).toHaveLength(2); noGeneration();
  });

  it("selects the original raw AI target without refreshing its pin or proposal", () => {
    const original = local(), id = store.create(original.id).conversation.id; targets.state(id);
    const plan = plans.save(id, { prompt: "An existing proposal", count: 1, materials: [], settings: { mode: "text-to-video" } }, 0);
    const result = targets.selectOfficialProject(id, choice.contextRef, 0);
    expect(result).toMatchObject({ revision: 0, target: { catalogProjectId: "catalog-raw", workspaceId: "team-raw" }, matchesWorkbench: true });
    expect(core.getProject(original.id)).toEqual(original); expect(store.generationPlan(id)).toEqual(plan); expect(plans.assertCurrent(id, plan.revision)).toEqual(plan);
    expect(core.listProjects()).toHaveLength(1); noGeneration();
  });

  it("retains the explicit-local requirement in AI when verified aliases own several drafts", () => {
    const original = local(), id = store.create(original.id).conversation.id; targets.state(id); local("Second", "catalog-primary", "team-primary");
    const before = store.getConversation(id), catalog = core.getPlatformCatalog();
    expect(() => targets.selectOfficialProject(id, choice.contextRef, 0)).toThrow("多个本地草稿");
    expect(store.getConversation(id)).toEqual(before); expect(core.getPlatformCatalog()).toEqual(catalog); expect(core.listProjects()).toHaveLength(2); noGeneration();
  });

  it("uses the verified representative for an explicitly requested first new conversation without inventing another catalog alias", async () => {
    await official.syncProjectCatalog(); const before = core.getPlatformCatalog();
    await official.createDirectoryConversation(choice.contextRef);
    expect(core.listProjects()).toHaveLength(1); expect(core.listProjects()[0]).toMatchObject({ platformProjectId: "catalog-primary", platformWorkspaceId: "team-primary" });
    expect(core.getPlatformCatalog()).toEqual(before); expect(callTool.mock.calls.filter(([tool]) => tool === "switch_context")).toHaveLength(1); noGeneration(true);
  });

  it.each(["owner", "url", "incomplete-third"])("does not consume unsafe %s aliases or mutate targets", async scenario => {
    const original = local(), id = store.create(original.id).conversation.id; targets.state(id);
    const catalog = core.getPlatformCatalog();
    if (scenario === "owner") catalog.workspaces.find(item => item.id === "team-raw")!.officialIdentity!.groupId = "foreign-group";
    if (scenario === "url") catalog.projects.find(item => item.id === "catalog-raw")!.homeUrl = "https://blueaivideo.com/home?projectId=foreign";
    if (scenario === "incomplete-third") catalog.projects.push({ ...catalog.projects[0], id: "unverified-third", remoteTeamId: undefined, remoteGroupId: undefined });
    core.syncPlatformCatalog(catalog); const before = core.getPlatformCatalog(), chat = store.getConversation(id);
    expect(official.boundConversation("catalog-primary", original.id)).toBeNull();
    await expect(official.selectPlatformProject("catalog-primary", original.id)).rejects.toThrow();
    expect(() => targets.selectOfficialProject(id, choice.contextRef, 0)).toThrow();
    expect(core.getProject(original.id)).toEqual(original); expect(store.getConversation(id)).toEqual(chat); expect(core.getPlatformCatalog()).toEqual(before);
    expect(callTool).not.toHaveBeenCalled(); noGeneration();
  });

  it.each(["catalog-primary", "catalog-raw"])("rejects a local draft with %s but the wrong raw workspace owner", async catalogId => {
    const original = local("Foreign owner", catalogId, "personal-raw"), before = core.getProject(original.id);
    await expect(official.selectPlatformProject("catalog-primary", original.id)).rejects.toThrow("不一致");
    await expect(official.selectPlatformProject("catalog-primary")).rejects.toThrow("未核实");
    expect(official.boundConversation("catalog-primary", original.id)).toBeNull();
    expect(core.getProject(original.id)).toEqual(before); expect(core.listProjects()).toHaveLength(1); expect(callTool).not.toHaveBeenCalled(); noGeneration();
  });
});
