import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { OfficialConversations } from "../src/main/official-mcp/conversations";
import { OfficialHistoryBindings } from "../src/core/official-history-bindings";
import { historySourceMatches } from "../src/shared/conversation-history";
import { officialSelectedMaterials } from "../src/main/official-mcp/history-materials";
import { AppError } from "../src/core/errors";
import type { Job } from "../src/shared/contracts";
import type { PlatformProjectCreateInput } from "../src/shared/contracts";
import { legacyWebsiteWorkspaceCatalog } from "./fixtures/platform-workspace-migration";

const context = { context_ref: "opaque-confirmed.original-session", project_id: "remote-project", avp_session_id: "original-session", mode: "capability", project_name: "原项目" };
const item = (id = "remote-project") => ({ context_ref: `workspace-${id}`, project_id: id, project_name: `项目 ${id}`,
  group_id: "group", group_name: "组织", team_id: "team", team_name: "团队", space_type: "TEAM" });
const page = (items = [item()], number = 1, size = 200, total = items.length, has_more = false) => ({ items, page: number, page_size: size, total, has_more });
const metadata = (id = context.project_id, name = "原项目") => ({ project_id: id, project_name: name, app_domain: "VIDEO_PRODUCER", group_id: "group", team_id: "team", client_id: "customer-id", client_name: "客户甲" });
const listDoc = { api_code: "project_list", operation: "query", request_schema: { type: "object", properties: { project_id: { type: "string" }, group_id: { type: "string" }, team_id: { type: "string" } }, additionalProperties: false } };
const createDoc = { api_code: "project_create", operation: "create", request_schema: { type: "object", required: ["project_name"],
  properties: Object.fromEntries(["project_name", "app_domain", "group_id", "team_id", "client_id"].map(key => [key, { type: "string" }])), additionalProperties: false } };
const KEY = "official_mcp_context_v1";

describe("pure official project directory and conversation entry points", () => {
  let temp: string, db: XinyingDatabase, core: XinyingService;
  const save = (value: unknown) => db.db.prepare("INSERT OR REPLACE INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run(KEY, JSON.stringify(value), "before");
  const saved = () => db.db.prepare("SELECT value_json FROM settings WHERE key=?").get(KEY);
  beforeEach(() => { temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-directory-test-")); const paths = createAppPaths(temp); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); save(context); });
  afterEach(() => { vi.restoreAllMocks(); db.close(); if (path.dirname(temp) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-directory-test-")) throw Error("Unexpected test cleanup target"); fs.rmSync(temp, { recursive: true, force: true }); });
  function harness() {
    const state = { actor: "client-one", current: { ...context }, createCount: 0, directoryHook: () => {},
      directory: (_args: any) => page(), projectCreateHook: () => {}, metadataHook: (_args: any) => {} };
    const runtime = { available: vi.fn(async () => true), install: vi.fn(), upload: vi.fn() };
    const callTool = vi.fn(async (name: string, args: any = {}): Promise<any> => {
      if (name === "get_current_context") return { active_context: state.current };
      if (name === "browse_contexts") { state.directoryHook(); return state.directory(args); }
      if (name === "blue_query_api_docs") return { data: args.api_code === "project_list" ? listDoc : createDoc };
      if (name === "blue_exec_api" && args.api_code === "project_list") { state.metadataHook(args); return { code: 0, data: [metadata("foreign", "不能取第一条"), metadata(), metadata("created-project", "新项目")] }; }
      if (name === "blue_exec_api" && args.api_code === "project_create") { state.createCount++; state.projectCreateHook(); return { code: 0, data: { project_id: "created-project" } }; }
      if (name === "switch_context") {
        if (args.new_session !== true) {
          if (args.context_ref === context.context_ref) state.current = { ...context };
          return { active_context: state.current };
        }
        state.current = { ...context, project_id: args.context_ref === "workspace-created-project" ? "created-project" : context.project_id, avp_session_id: "new-session", context_ref: "server-issued.new-session" }; return { active_context: state.current };
      }
      throw Error(`Unexpected platform operation ${name}`);
    });
    const official = new OfficialMcpService(core, { store: { read: () => state.actor ? { clientId: state.actor } : null, available: () => true }, connecting: false,
      connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() } as any, runtime as any, { callTool, reset: vi.fn() });
    return { official, runtime, callTool, state };
  }
  const local = () => { const p = core.createProject({ name: "原草稿", prompt: "保持原稿", platformProjectId: "remote-project", platformWorkspaceId: "team",
    platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=original-session" }); return core.getProject(p.id); };

  it("scopes private alias verification to the current authorization and rechecks exact projects after reauthorization", async () => {
    const h = harness(); core.syncPlatformCatalog(legacyWebsiteWorkspaceCatalog());
    h.state.directory = () => page(["new-private", "old-private"].map(id => ({ ...item(id), group_id: "official-group", team_id: "", team_name: "", space_type: "PRIVATE" })));
    const first = await h.official.syncProjectCatalog();
    expect(first.workspaces.find(workspace => workspace.id === "legacy-personal-hash")?.officialIdentity)
      .toEqual({ teamId: "", groupId: "official-group", accountScope: crypto.createHash("sha256").update("client-one").digest("hex") });
    expect(first.projects.find(project => project.remoteId === "new-private")?.workspaceId).toBe("legacy-personal-hash");
    h.state.actor = "client-two";
    const second = await h.official.syncProjectCatalog();
    expect(second.workspaces.map(workspace => workspace.id)).toEqual(first.workspaces.map(workspace => workspace.id));
    expect(second.workspaces.find(workspace => workspace.id === "legacy-personal-hash")?.officialIdentity?.accountScope)
      .toBe(crypto.createHash("sha256").update("client-two").digest("hex"));
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["browse_contexts", "browse_contexts"]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });

  it("selects an existing project with a verified session, preserving drafts and never requesting a new session", async () => {
    const p = local(), h = harness(); await h.official.syncProjectCatalog(); h.callTool.mockClear();
    const selected = await h.official.selectPlatformProject(p.platformProjectId, p.id);
    expect(selected.prompt).toBe(p.prompt); expect(selected.id).toBe(p.id);
    expect(new URL(selected.platformUrl).searchParams.get("sessionId")).toBe(context.avp_session_id);
    expect(core.currentGenerationProject()?.id).toBe(p.id);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    expect(core.currentGenerationProject()?.id).toBe(p.id);
  });
  it("discovers an existing MCP session by an exact read for a project without a local draft", async () => {
    const h = harness(); await h.official.syncProjectCatalog(); save(null); h.callTool.mockClear();
    const selected = await h.official.selectPlatformProject("remote-project");
    expect(new URL(selected.platformUrl).searchParams.get("sessionId")).toBe(context.avp_session_id);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["browse_contexts", "get_current_context"]);
    expect(core.listProjects()).toHaveLength(1); expect(core.currentGenerationProject()?.id).toBe(selected.id);
    expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("keeps an established catalog alias when explicitly creating the first local MCP draft", async () => {
    const h = harness(); const initial = await h.official.syncProjectCatalog();
    core.syncPlatformCatalog({ ...initial, projects: initial.projects.map(entry => ({ ...entry, id: "stable-catalog-alias", workspaceId: "stable-workspace" })),
      workspaces: initial.workspaces.map(entry => ({ ...entry, id: "stable-workspace" })), currentProjectId: "stable-catalog-alias", currentWorkspaceId: "stable-workspace" });
    await h.official.createDirectoryConversation("workspace-remote-project");
    expect(core.listProjects()).toHaveLength(1);
    expect(core.listProjects()[0]).toMatchObject({ platformProjectId: "stable-catalog-alias", platformWorkspaceId: "stable-workspace" });
    expect((await h.official.syncProjectCatalog()).projects[0].id).toBe("stable-catalog-alias");
  });
  it("reuses an established team workspace for a newly chosen project's first local MCP conversation", async () => {
    const h = harness(), initial = await h.official.syncProjectCatalog();
    core.syncPlatformCatalog({ ...initial, projects: initial.projects.map(entry => ({ ...entry, workspaceId: "legacy-team" })),
      workspaces: initial.workspaces.map(entry => ({ ...entry, id: "legacy-team" })), currentWorkspaceId: "legacy-team" });
    const before = core.getPlatformCatalog();
    h.state.directory = () => page([item("created-project")]);
    await h.official.projects("created-project", 1);
    await h.official.createDirectoryConversation("workspace-created-project");
    expect(core.listProjects()).toHaveLength(1);
    expect(core.listProjects()[0]).toMatchObject({ platformProjectId: "created-project", platformWorkspaceId: "legacy-team" });
    expect(core.getPlatformCatalog()).toEqual(before);
    expect(h.callTool.mock.calls.filter(([name]) => name === "switch_context")).toHaveLength(1);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("selects project-only when the official read explicitly reports no session, without creating one", async () => {
    const h = harness(); await h.official.syncProjectCatalog(); save(null);
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => name === "get_current_context" ? { active_context: null } : original(name, args));
    const selected = await h.official.selectPlatformProject("remote-project");
    expect(new URL(selected.platformUrl).searchParams.get("sessionId")).toBeNull();
    expect(core.currentGenerationProject()?.id).toBe(selected.id);
    expect(h.callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
    expect(core.listJobs()).toEqual([]);
  });
  it("keeps the old shared target and both drafts when official project verification fails", async () => {
    const p = local(), h = harness(); await h.official.syncProjectCatalog(); core.selectGenerationProject(p.id);
    const before = core.getProject(p.id), catalog = core.getPlatformCatalog(), binding = saved();
    h.state.current = { ...context, project_id: "unexpected-project" };
    await expect(h.official.selectPlatformProject(p.platformProjectId, p.id)).rejects.toThrow();
    expect(core.currentGenerationProject()).toEqual(before); expect(core.getPlatformCatalog()).toEqual(catalog); expect(saved()).toEqual(binding);
    expect(h.callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
  });
  it("reconciles only proven draft aliases atomically and leaves saved jobs untouched", async () => {
    const p = local(), h = harness(); await h.official.syncProjectCatalog();
    core.updateProject(p.id, { platformProjectId: "stale-alias", mode: "text-to-video" });
    const before = core.getProject(p.id), job = core.submitGeneration(p.id);
    db.db.prepare("INSERT INTO platform_results (id,project_id,platform_project_id,source,name,created_at,last_seen_at) VALUES (?,?,?,'team','保留的全员素材','before','before')")
      .run("cached-team-result", p.id, "stale-alias");
    const catalog = await h.official.syncProjectCatalog();
    expect(catalog.projects[0].id).toBe("remote-project");
    expect(core.getProject(p.id)).toEqual({ ...before, platformProjectId: "remote-project" });
    expect(core.getJob(job.id)).toEqual(job);
    expect(core.listOfficialProjectResults("remote-project").map(item => item.id)).toContain("cached-team-result");
    core.updateProject(p.id, { platformProjectId: "another-stale-alias" });
    const rollback = core.getProject(p.id), oldCatalog = core.getPlatformCatalog();
    vi.spyOn(core, "syncPlatformCatalog").mockImplementationOnce(() => { throw Error("模拟存储失败"); });
    await expect(h.official.syncProjectCatalog()).rejects.toThrow("模拟存储失败");
    expect(core.getProject(p.id)).toEqual(rollback); expect(core.getPlatformCatalog()).toEqual(oldCatalog);
  });

  it.each(["select", "new", "bound"])("preserves edited history, replacement order and provenance on explicit MCP target %s", async operation => {
    const p = local(), h = harness(), actor = crypto.createHash("sha256").update(h.state.actor).digest("hex");
    const registry = new OfficialHistoryBindings(db);
    const file = path.join(temp, "replacement.png");
    fs.writeFileSync(file, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZVAAAAABJRU5ErkJggg==", "base64"));
    const [replacement] = core.addReferences(p.id, [file]);
    const sealed = registry.register(p.id, actor, { remoteProjectId: context.project_id, sessionId: "website-old-session", eventId: "100", prompt: "原始历史提示词",
      materials: [{ key: "image:0", kind: "image", name: "保留的官网原图", previewUrl: null, label: "@图1", officialMaterialId: 501 },
        { key: "image:1", kind: "image", name: "被替换的旧图", previewUrl: null, label: "@图2", officialMaterialId: 502 }],
      reuseTarget: { remoteProjectId: context.project_id, sessionId: context.avp_session_id } }, [501]);
    const order = [`reference:${replacement.id}`, "history:image:0"];
    const before = core.updateProject(p.id, { prompt: "用户改好的提示词，不得恢复原文", duration: 12, aspectRatio: "9:16",
      historySource: { ...sealed, materialOrder: order } });
    const destination = { ...context, context_ref: "server-issued.new-session", avp_session_id: "new-session" };
    if (operation === "new") await h.official.createConversation(p.id);
    else {
      h.state.current = destination;
      new OfficialConversations(db, actor).remember(destination);
      if (operation === "bound") { save(destination); h.official.useBoundConversation(p.platformProjectId, destination.avp_session_id, p.id); }
      else await h.official.openPlatformConversation(p.platformProjectId, destination.avp_session_id, p.id);
    }
    const after = core.getProject(p.id), source = after.historySource!;
    expect(after).toMatchObject({ prompt: before.prompt, duration: 12, aspectRatio: "9:16" });
    expect(new URL(after.platformUrl).searchParams.get("sessionId")).toBe("new-session");
    expect(source).toMatchObject({ sessionId: "website-old-session", eventId: "100", prompt: "原始历史提示词", materialOrder: order,
      reuseTarget: { remoteProjectId: context.project_id, sessionId: "new-session" } });
    expect(source.materials).toEqual(sealed.materials); expect(source.bindingId).not.toBe(sealed.bindingId);
    expect(registry.assert(p.id, source, actor).personFreeMaterialIds).toEqual([501]);
    expect(registry.assert(p.id, sealed, actor).source.sessionId).toBe("website-old-session");
    expect(historySourceMatches(source, after.platformUrl)).toBe(true);
    const selected = officialSelectedMaterials({ parameters: { conversationHistorySource: source }, references: core.listReferences(p.id) } as Job);
    expect(selected.map(item => item.key)).toEqual(order);
    expect(selected[0].reference?.id).toBe(replacement.id); expect(selected[1].cloud?.officialMaterialId).toBe(501);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
    expect(h.callTool.mock.calls.filter(([name]) => name === "switch_context")).toHaveLength(operation === "bound" ? 0 : 1);
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    expect(core.getProject(p.id)).toEqual(after);
    expect(new OfficialHistoryBindings(db).assert(p.id, core.getProject(p.id).historySource!, actor).personFreeMaterialIds).toEqual([501]);
    expect(core.listReferences(p.id).map(item => item.id)).toContain(replacement.id);
  });

  it("preserves an explicitly empty edited selection when retargeting history", async () => {
    const p = local(), h = harness(), actor = crypto.createHash("sha256").update(h.state.actor).digest("hex");
    const source = new OfficialHistoryBindings(db).register(p.id, actor, { remoteProjectId: context.project_id, sessionId: "website-old", eventId: "100", prompt: "原文",
      materials: [{ key: "image:0", kind: "image", name: "已移除图片", previewUrl: null, label: "@图1", officialMaterialId: 501 }],
      reuseTarget: { remoteProjectId: context.project_id, sessionId: context.avp_session_id } });
    core.updateProject(p.id, { historySource: { ...source, materialOrder: [] } });
    await h.official.createConversation(p.id);
    const after = core.getProject(p.id);
    expect(after.historySource?.materialOrder).toEqual([]);
    expect(officialSelectedMaterials({ parameters: { conversationHistorySource: after.historySource }, references: [] } as unknown as Job)).toEqual([]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });

  it("keeps edited history and its target when the selected remembered MCP conversation is unavailable", async () => {
    const p = local(), h = harness(), actor = crypto.createHash("sha256").update(h.state.actor).digest("hex");
    const source = new OfficialHistoryBindings(db).register(p.id, actor, { remoteProjectId: context.project_id, sessionId: "website-old", eventId: "100", prompt: "原文",
      materials: [{ key: "image:0", kind: "image", name: "原图", previewUrl: null, label: "@图1", officialMaterialId: 501 }],
      reuseTarget: { remoteProjectId: context.project_id, sessionId: context.avp_session_id } });
    const before = core.updateProject(p.id, { prompt: "已修改的创作", historySource: { ...source, materialOrder: [] } }), binding = saved();
    new OfficialConversations(db, actor).remember({ ...context, context_ref: "unavailable-context", avp_session_id: "unavailable-session" });
    await expect(h.official.openPlatformConversation(p.platformProjectId, "unavailable-session", p.id)).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect(core.getProject(p.id)).toEqual(before); expect(saved()).toEqual(binding);
    expect(h.callTool.mock.calls).toEqual([["switch_context", { context_ref: "unavailable-context", mode: "capability" }]]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });

  it("rejects retargeting history across project/account boundaries or with forged source identities", () => {
    const p = local(), actor = crypto.createHash("sha256").update("client-one").digest("hex"), registry = new OfficialHistoryBindings(db);
    const source = registry.register(p.id, actor, { remoteProjectId: context.project_id, sessionId: context.avp_session_id, eventId: "100", prompt: "原文", materials: [] });
    expect(() => registry.retarget(p.id, source, actor, { remoteProjectId: "other-project", sessionId: "next" })).toThrow();
    expect(() => registry.retarget(p.id, source, "0".repeat(64), { remoteProjectId: context.project_id, sessionId: "next" })).toThrow();
    expect(() => registry.retarget(p.id, { ...source, eventId: "999" }, actor, { remoteProjectId: context.project_id, sessionId: "next" })).toThrow();
    expect(core.getProject(p.id)).toEqual(p); expect(core.listJobs()).toEqual([]);
  });

  it("syncs all official pages once before atomic commit, without switching, uploads or draft changes", async () => {
    const p = local(), h = harness(); const first = Array.from({ length: 200 }, (_, i) => item(`project-${i}`)); first[0] = item();
    h.state.directory = args => args.page === 1 ? page(first, 1, 200, 201, true) : page([item("last")], 2, 200, 201, false);
    const catalog = await h.official.syncProjectCatalog();
    expect(catalog.projects).toHaveLength(201); expect(catalog.currentProjectId).toBe(p.platformProjectId); expect(core.getProject(p.id)).toEqual(p);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["browse_contexts", "browse_contexts"]); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("syncs a complete 124-project directory with two padded display names and keeps the active binding and drafts", async () => {
    const p = local(), h = harness(), binding = saved();
    const items = Array.from({ length: 124 }, (_, index) => item(index === 0 ? "remote-project" : `project-${index}`));
    items[28].project_name = " 带前置空格的项目"; items[31].project_name = "带后置空格的项目 ";
    const upstream = structuredClone(items);
    h.state.directory = args => page(items, args.page, args.page_size, 124, false);
    const catalog = await h.official.syncProjectCatalog();
    expect(catalog.projects).toHaveLength(124); expect(catalog.officialDirectory?.complete).toBe(true);
    expect(catalog.projects.find(project => project.remoteId === items[28].project_id)?.name).toBe("带前置空格的项目");
    expect(catalog.projects.find(project => project.remoteId === items[31].project_id)?.name).toBe("带后置空格的项目");
    expect(core.getProject(p.id)).toEqual(p); expect(saved()).toEqual(binding); expect(items).toEqual(upstream);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["browse_contexts"]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it.each(["changed-total", "duplicate", "missing-tail", "late-local-change", "late-identity-change", "rejected-page"])("does not commit a partial directory: %s", async failure => {
    local(); const h = harness(), original = core.getPlatformCatalog();
    const first = Array.from({ length: 200 }, (_, i) => item(`project-${i}`));
    h.state.directory = args => {
      if (args.page === 1) return page(first, 1, 200, 201, true);
      if (failure === "rejected-page") throw Error("official read rejected");
      if (failure === "late-local-change") core.syncPlatformCatalog({ ...original, syncedAt: "newer-local-value" });
      if (failure === "late-identity-change") h.state.actor = "client-two";
      return page(failure === "missing-tail" ? [] : [failure === "duplicate" ? first[0] : item("last")], 2, 200, failure === "changed-total" ? 202 : 201, false);
    };
    await expect(h.official.syncProjectCatalog()).rejects.toThrow();
    expect(core.getPlatformCatalog()).toEqual(failure === "late-local-change" ? { ...original, syncedAt: "newer-local-value" } : original);
    expect((await h.official.status()).busy).toBe(false); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("follows a server-capped page size across all pages and commits exactly once", async () => {
    const p = local(), h = harness(), binding = saved(), original = core.getPlatformCatalog();
    const commit = vi.spyOn(core, "syncPlatformCatalog"), items = Array.from({ length: 126 }, (_, i) => item(i ? `p-${i}` : "remote-project"));
    items[35].project_name = "项目\n第二行\t";
    h.state.directory = args => {
      expect(core.getPlatformCatalog()).toEqual(original);
      expect(args.page_size).toBe(args.page === 1 ? 200 : 25);
      return page(items.slice((args.page - 1) * 25, args.page * 25), args.page, 25, 126, args.page < 6);
    };
    const result = await h.official.syncProjectCatalog();
    expect(result.projects).toHaveLength(126); expect(result.projects[35].name).toBe("项目 第二行");
    expect(commit).toHaveBeenCalledTimes(1); expect(h.callTool).toHaveBeenCalledTimes(6);
    expect(h.callTool.mock.calls.every(([name]) => name === "browse_contexts")).toBe(true);
    expect(core.getProject(p.id)).toEqual(p); expect(saved()).toEqual(binding); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["size-changed", "short-page", "invalid-name", "duplicate"])("keeps the complete old catalog after a capped directory failure: %s", async failure => {
    const p = local(), h = harness(), original = core.getPlatformCatalog(), binding = saved();
    const items = Array.from({ length: 25 }, (_, i) => item(`p-${i}`));
    h.state.directory = args => args.page === 1 ? page(items, 1, 25, 26, true)
      : page(failure === "short-page" ? [] : [failure === "duplicate" ? items[0] : failure === "invalid-name" ? { ...item("last"), project_name: "private\u0000name" } : item("last")], 2, failure === "size-changed" ? 20 : 25, 26, false);
    await expect(h.official.syncProjectCatalog()).rejects.toThrow();
    expect(core.getPlatformCatalog()).toEqual(original); expect(core.getProject(p.id)).toEqual(p); expect(saved()).toEqual(binding);
    expect((await h.official.status()).busy).toBe(false); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("retains new server-issued contexts across database reopen, scoped to OAuth identity", async () => {
    const p = local(), h = harness(); await h.official.createConversation(p.id);
    expect(h.official.knownConversations(p.platformProjectId, p.id).map(item => item.id)).toContain("new-session");
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const reopened = harness(); reopened.callTool.mockClear();
    expect(reopened.official.knownConversations(p.platformProjectId, p.id).map(item => item.id)).toContain("new-session");
    expect(reopened.callTool).not.toHaveBeenCalled();
    reopened.state.actor = "different-account"; save(null);
    expect(reopened.official.knownConversations(p.platformProjectId, p.id)).toEqual([]);
  });
  it("prepares a local conversation target without remote IO, and permits exactly one explicit execution", async () => {
    const p = local(), h = harness(), before = core.getProject(p.id), binding = saved();
    const prepared = h.official.prepareConversationCreation("local", p.id);
    expect(prepared).toMatchObject({ projectName: p.name, currentProjectName: "原项目", projectId: "remote-project" });
    expect(h.callTool).not.toHaveBeenCalled(); expect(core.getProject(p.id)).toEqual(before); expect(saved()).toEqual(binding);
    expect(await prepared.create()).toMatchObject({ sessionId: "new-session" });
    const calls = h.callTool.mock.calls.length;
    await expect(prepared.create()).rejects.toMatchObject({ code: "OFFICIAL_CONVERSATION_CONFIRMATION_CHANGED" });
    expect(h.callTool).toHaveBeenCalledTimes(calls); expect(h.callTool.mock.calls.filter(([name]) => name === "switch_context")).toHaveLength(1);
  });
  it.each((["local", "directory"] as const).flatMap(kind => ["draft", "material", "actor", "binding"].map(change => ({ kind, change }))))("does not reinterpret $kind confirmation after $change changes", async ({ kind, change }) => {
      const p = local(), h = harness();
      if (kind === "directory") await h.official.projects("", 1);
      const prepared = h.official.prepareConversationCreation(kind, kind === "local" ? p.id : item().context_ref);
      if (change === "draft") core.updateProject(p.id, { prompt: "确认期间的新提示词" });
      if (change === "material") {
        const file = path.join(temp, `pending-${kind}.png`);
        fs.writeFileSync(file, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZVAAAAABJRU5ErkJggg==", "base64")); core.addReferences(p.id, [file]);
      }
      if (change === "actor") h.state.actor = "different-client";
      if (change === "binding") save({ ...context, avp_session_id: "different-session" });
      const current = core.getProject(p.id), binding = saved(); h.callTool.mockClear();
      await expect(prepared.create()).rejects.toMatchObject({ code: "OFFICIAL_CONVERSATION_CONFIRMATION_CHANGED" });
      expect(h.callTool).not.toHaveBeenCalled(); expect(core.getProject(p.id)).toEqual(current); expect(saved()).toEqual(binding);
  });
  it("will not adopt a newly-added local draft when the approved directory target was unbound", async () => {
    const h = harness(); await h.official.projects("", 1);
    const prepared = h.official.prepareConversationCreation("directory", item().context_ref); local(); h.callTool.mockClear();
    await expect(prepared.create()).rejects.toMatchObject({ code: "OFFICIAL_CONVERSATION_CONFIRMATION_CHANGED" }); expect(h.callTool).not.toHaveBeenCalled();
  });
  it("expires unused creation confirmation without changing bindings or creating remotely", async () => {
    const p = local(), h = harness(), now = Date.now(); const prepared = h.official.prepareConversationCreation("local", p.id);
    vi.spyOn(Date, "now").mockReturnValue(now + 11 * 60_000);
    await expect(prepared.create()).rejects.toMatchObject({ code: "OFFICIAL_CONVERSATION_CONFIRMATION_CHANGED" });
    expect(h.callTool).not.toHaveBeenCalled(); expect(core.getProject(p.id)).toEqual(p);
  });
  it("refuses an unconfirmed website session after read-only exact-target discovery, without local mutation", async () => {
    const p = local(), h = harness(), before = saved();
    await expect(h.official.openPlatformConversation(p.platformProjectId, "guessed-website-session", p.id)).rejects.toMatchObject({ code: "OFFICIAL_CONVERSATION_UNVERIFIED" });
    expect(core.getProject(p.id)).toEqual(p); expect(saved()).toEqual(before);
    expect(h.callTool.mock.calls).toEqual([["browse_contexts", { query: "remote-project", page: 1, page_size: 200 }], ["get_current_context", { context_ref: "workspace-remote-project" }]]);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("verifies even the currently saved conversation before reporting selection success", async () => {
    const p = local(), h = harness(); h.state.current.avp_session_id = "unexpected";
    await expect(h.official.openPlatformConversation(p.platformProjectId, "original-session", p.id)).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect(core.getProject(p.id)).toEqual(p); expect(h.callTool.mock.calls).toEqual([["get_current_context", { context_ref: context.context_ref }]]);
  });
  it("does not clear re-edit materials when re-verifying the same selected session", async () => {
    const p = local(), h = harness(), update = vi.spyOn(core, "updateProject");
    await h.official.openPlatformConversation(p.platformProjectId, "original-session", p.id);
    expect(update).toHaveBeenCalledExactlyOnceWith(p.id, { platformUrl: p.platformUrl, historySource: null });
    expect(h.callTool.mock.calls).toEqual([["get_current_context", { context_ref: context.context_ref }]]);
  });
  it.each([true, false])("adopts an unremembered exact server-issued session with existing local draft: %s", async hasLocal => {
    const p = hasLocal ? local() : undefined, h = harness(); await h.official.syncProjectCatalog();
    h.state.current = { ...context, avp_session_id: "server-existing", context_ref: "fresh-server-issued" }; h.callTool.mockClear();
    const result = await h.official.openPlatformConversation("remote-project", "server-existing", p?.id);
    expect(new URL(result.platformUrl).searchParams.get("sessionId")).toBe("server-existing");
    expect(result.prompt).toBe(hasLocal ? "保持原稿" : "");
    expect(h.callTool.mock.calls).toEqual([["browse_contexts", { query: "remote-project", page: 1, page_size: 200 }], ["get_current_context", { context_ref: "workspace-remote-project" }]]);
    expect(h.official.knownConversations("remote-project", result.id).some(row => row.id === "server-existing")).toBe(true);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it.each(["different-session", "different-project", "wrong-mode", "missing-context", "identity-changed", "draft-changed", "binding-changed"])("does not accept an unknown session on %s", async failure => {
    const p = local(), h = harness(), original = saved();
    const implementation = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      if (name !== "get_current_context") return implementation(name, args);
      if (failure === "identity-changed") h.state.actor = "another-client";
      if (failure === "draft-changed") core.updateProject(p.id, { prompt: "刚写的新提示词" });
      if (failure === "binding-changed") save({ ...context, avp_session_id: "externally-selected" });
      return { active_context: failure === "missing-context" ? null : { ...context, context_ref: "server-existing-ref", avp_session_id: failure === "different-session" ? "other" : "server-existing", project_id: failure === "different-project" ? "foreign" : context.project_id, mode: failure === "wrong-mode" ? "skill" : "capability" } };
    });
    await expect(h.official.openPlatformConversation("remote-project", "server-existing", p.id)).rejects.toThrow();
    expect(core.getProject(p.id).platformUrl).toBe(p.platformUrl);
    expect(core.getProject(p.id).prompt).toBe(failure === "draft-changed" ? "刚写的新提示词" : p.prompt);
    if (failure !== "binding-changed") expect(saved()).toEqual(original);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["browse_contexts", "get_current_context"]);
    expect(core.listJobs()).toEqual([]); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["", null, 0, false, "bad/session"])("rejects invalid session %j rather than interpreting it as new-conversation consent", async invalid => {
    const p = local(), h = harness();
    await expect(h.official.openPlatformConversation("remote-project", invalid as any, p.id)).rejects.toThrow();
    expect(h.callTool).not.toHaveBeenCalled(); expect(core.getProject(p.id)).toEqual(p);
  });
  it("does not use a partial project directory to infer an unknown conversation", async () => {
    const p = local(), h = harness(), original = saved();
    h.state.directory = () => page(Array.from({ length: 200 }, (_, i) => item(i === 0 ? "remote-project" : `other-${i}`)), 1, 200, 201, true);
    await expect(h.official.openPlatformConversation("remote-project", "server-existing", p.id)).rejects.toThrow("未完整且唯一确认");
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["browse_contexts"]); expect(saved()).toEqual(original); expect(core.getProject(p.id)).toEqual(p);
  });
  it.each(["missing-tail", "duplicate", "different-project", "actor-changed", "binding-changed"])("does not infer an exact session from an invalid or stale directory: %s", async failure => {
    const p = local(), h = harness(), original = saved();
    h.state.directory = () => {
      if (failure === "actor-changed") h.state.actor = "another-client";
      if (failure === "binding-changed") save({ ...context, avp_session_id: "externally-selected" });
      return failure === "missing-tail" ? page([item()], 1, 200, 2, false) : failure === "duplicate" ? page([item(), item()])
        : failure === "different-project" ? page([item("other")]) : page();
    };
    await expect(h.official.openPlatformConversation("remote-project", "server-existing", p.id)).rejects.toThrow();
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["browse_contexts"]);
    expect(core.getProject(p.id)).toEqual(p); if (failure !== "binding-changed") expect(saved()).toEqual(original);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("rolls back the official binding when saving the verified local target fails", async () => {
    const p = local(), h = harness(), original = saved();
    h.state.current = { ...context, avp_session_id: "server-existing", context_ref: "fresh-server-issued" };
    vi.spyOn(core, "updateProject").mockImplementation(() => { throw Error("模拟本地保存失败"); });
    await expect(h.official.openPlatformConversation("remote-project", "server-existing", p.id)).rejects.toThrow("模拟本地保存失败");
    expect(saved()).toEqual(original); expect(core.getProject(p.id)).toEqual(p);
    expect(h.official.knownConversations("remote-project", p.id).some(row => row.id === "server-existing")).toBe(false);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("resumes a remembered old context with its exact issued reference before independent readback", async () => {
    const p = local(), h = harness(); await h.official.resolveConversation(p.id, "original-session");
    await h.official.createConversation(p.id); const current = core.getProject(p.id);
    h.state.current = { ...context }; h.callTool.mockClear();
    const result = await h.official.openPlatformConversation(p.platformProjectId, "original-session", p.id);
    expect(result.prompt).toBe(current.prompt); expect(result.platformUrl).toBe(p.platformUrl);
    expect(h.callTool.mock.calls).toEqual([["switch_context", { context_ref: context.context_ref, mode: "capability" }], ["get_current_context", { context_ref: context.context_ref }]]);
    expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("does not change a local draft or binding when a remembered session is no longer valid", async () => {
    const p = local(), h = harness(); await h.official.resolveConversation(p.id, "original-session"); await h.official.createConversation(p.id);
    const before = core.getProject(p.id), contextBefore = saved(); h.callTool.mockClear();
    const implementation = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => name === "switch_context" ? { active_context: h.state.current } : implementation(name, args));
    await expect(h.official.openPlatformConversation(p.platformProjectId, "original-session", p.id)).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect(core.getProject(p.id)).toEqual(before); expect(saved()).toEqual(contextBefore);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["switch_context"]);
  });
  it("binds a remembered exact old session in a project without a local draft, without creating a remote session", async () => {
    const h = harness(); await h.official.syncProjectCatalog();
    new OfficialConversations(db, crypto.createHash("sha256").update(h.state.actor).digest("hex")).remember(context);
    save({ ...context, avp_session_id: "another-current", context_ref: "server-issued.another-current" });
    h.callTool.mockClear();
    const result = await h.official.openPlatformConversation("remote-project", "original-session");
    expect(new URL(result.platformUrl).searchParams.get("sessionId")).toBe("original-session");
    expect(core.listProjects()).toHaveLength(1); expect(core.listJobs()).toEqual([]);
    expect(h.callTool.mock.calls).toEqual([["switch_context", { context_ref: context.context_ref, mode: "capability" }], ["get_current_context", { context_ref: context.context_ref }]]);
    expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["binding", "actor", "draft"])("does not adopt an unbound project's delayed old-session read after %s changes", async change => {
    const h = harness(); await h.official.syncProjectCatalog();
    new OfficialConversations(db, crypto.createHash("sha256").update(h.state.actor).digest("hex")).remember(context);
    save({ ...context, avp_session_id: "another-current", context_ref: "server-issued.another-current" });
    const implementation = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      const response = await implementation(name, args);
      if (name === "get_current_context") {
        if (change === "actor") h.state.actor = "other-actor";
        if (change === "binding") save({ ...context, avp_session_id: "newer" });
        if (change === "draft") local();
      }
      return response;
    });
    await expect(h.official.openPlatformConversation("remote-project", "original-session")).rejects.toThrow();
    expect(core.listProjects()).toHaveLength(change === "draft" ? 1 : 0);
    expect(core.listJobs()).toEqual([]); expect(h.callTool.mock.calls.filter(([name]) => name === "switch_context")).toHaveLength(1);
  });

  it("switches A -> B -> A -> B even when inactive refs cannot be read, without creating or guessing sessions", async () => {
    const p = local(), h = harness(), actor = crypto.createHash("sha256").update(h.state.actor).digest("hex");
    const other = { ...context, context_ref: "opaque-issued-for-B", avp_session_id: "session-B" };
    new OfficialConversations(db, actor).remember(context);
    new OfficialConversations(db, actor).remember(other);
    const issued = new Map([[context.context_ref, context], [other.context_ref, other]]);
    let active = context, revision = 0;
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "switch_context") {
        expect(args).not.toHaveProperty("new_session");
        const target = issued.get(args.context_ref); if (!target) throw Error("Invented reference");
        active = { ...target, context_ref: `renewed-reference-${++revision}` }; issued.set(active.context_ref, active);
        return { active_context: active };
      }
      if (name === "get_current_context") {
        if (args.context_ref !== active.context_ref) throw new AppError("OFFICIAL_MCP_REJECTED", "Inactive references must be resumed before reading");
        return { active_context: active };
      }
      throw Error("Unexpected create/upload/directory/API operation");
    });
    for (const id of [other.avp_session_id, context.avp_session_id, other.avp_session_id]) {
      const result = await h.official.openPlatformConversation(p.platformProjectId, id, p.id);
      expect(new URL(result.platformUrl).searchParams.get("sessionId")).toBe(id);
      expect(result.prompt).toBe(p.prompt); expect(JSON.parse((saved() as any).value_json).avp_session_id).toBe(id);
    }
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(Array(3).fill(["switch_context", "get_current_context"]).flat());
    expect(h.state.createCount).toBe(0); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });

  it.each(["other-project", "no-binding"])("does not rotate or archive sessions when selecting an existing target with %s", async scope => {
    const p = local(), h = harness(), actor = crypto.createHash("sha256").update(h.state.actor).digest("hex");
    new OfficialConversations(db, actor).remember(context);
    save(scope === "no-binding" ? null : { ...context, project_id: "different-project", avp_session_id: "different-session", context_ref: "issued-elsewhere" });
    const binding = saved();
    h.callTool.mockImplementation(async () => { throw new AppError("OFFICIAL_MCP_REJECTED", "Official exact read refused"); });
    await expect(h.official.openPlatformConversation(p.platformProjectId, context.avp_session_id, p.id)).rejects.toMatchObject({ code: "OFFICIAL_MCP_REJECTED" });
    expect(h.callTool.mock.calls).toEqual([["get_current_context", { context_ref: context.context_ref }]]);
    expect(core.getProject(p.id)).toEqual(p); expect(saved()).toEqual(binding);
    expect(core.listJobs()).toEqual([]); expect(h.runtime.upload).not.toHaveBeenCalled();
  });

  it.each(["switch", "readback"])("never repeats an uncertain resume during %s, nor commits the unverified target", async stage => {
    const p = local(), h = harness(), before = saved();
    const other = { ...context, context_ref: "saved-B", avp_session_id: "session-B" };
    new OfficialConversations(db, crypto.createHash("sha256").update(h.state.actor).digest("hex")).remember(other);
    h.callTool.mockImplementation(async name => {
      if (name === (stage === "switch" ? "switch_context" : "get_current_context")) throw new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "Response lost");
      return { active_context: other };
    });
    await expect(h.official.openPlatformConversation(p.platformProjectId, other.avp_session_id, p.id)).rejects.toMatchObject({ code: "OFFICIAL_MCP_TRANSPORT_INTERRUPTED" });
    expect(core.getProject(p.id)).toEqual(p); expect(saved()).toEqual(before);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(stage === "switch" ? ["switch_context"] : ["switch_context", "get_current_context"]);
    expect((await h.official.status()).busy).toBe(false);
  });
  it("never repeats an unknown new-session request, including after database reopen", async () => {
    const p = local(), h = harness(), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => { if (name === "switch_context") throw Error("unknown new session"); return original(name, args); });
    await expect(h.official.createConversation(p.id)).rejects.toThrow("unknown new session");
    h.callTool.mockClear(); await expect(h.official.createConversation(p.id)).rejects.toMatchObject({ code: "OFFICIAL_CONVERSATION_CREATE_UNKNOWN" });
    expect(h.callTool).not.toHaveBeenCalled(); expect(core.getProject(p.id)).toEqual(p);
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); const reopened = harness();
    await expect(reopened.official.createConversation(p.id)).rejects.toMatchObject({ code: "OFFICIAL_CONVERSATION_CREATE_UNKNOWN" }); expect(reopened.callTool).not.toHaveBeenCalled();
  });
  it("does not call an unchanged old session newly created", async () => {
    const p = local(), h = harness(), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => name === "switch_context" ? { active_context: context } : original(name, args));
    await expect(h.official.createConversation(p.id)).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect(core.getProject(p.id)).toEqual(p); expect(JSON.parse((saved() as any).value_json)).toEqual(context);
    expect(h.callTool.mock.calls.filter(([name]) => name === "switch_context")).toHaveLength(1);
  });
  it.each(["draft", "material", "actor"])("does not adopt late new-session responses after %s changes", async change => {
    const p = local(), h = harness(), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      const result = await original(name, args);
      if (name === "switch_context") {
        if (change === "draft") core.updateProject(p.id, { prompt: "另一个窗口刚编辑的提示词" });
        if (change === "material") {
          const file = path.join(temp, "changed.png"); fs.writeFileSync(file, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZVAAAAABJRU5ErkJggg==", "base64"));
          core.addReferences(p.id, [file]);
        }
        if (change === "actor") h.state.actor = "other-client";
      }
      return result;
    });
    await expect(h.official.createConversation(p.id)).rejects.toMatchObject({ code: "OFFICIAL_DIRECTORY_CHANGED" });
    expect(core.getProject(p.id).platformUrl).toBe(p.platformUrl); expect(JSON.parse((saved() as any).value_json)).toEqual(context);
    if (change === "draft") expect(core.getProject(p.id).prompt).toBe("另一个窗口刚编辑的提示词");
  });

  const createInput = (): PlatformProjectCreateInput => ({ workspaceId: "team", name: "新项目", customer: "客户甲", creationType: "", requestId: "7bb44665-cb99-4eeb-830e-ddbcdf9e038e" });
  async function creationHarness() {
    const p = local(), h = harness(); await h.official.syncProjectCatalog();
    h.state.directory = args => page([item(args.query || "remote-project")], args.page, args.page_size);
    h.callTool.mockClear(); return { ...h, p };
  }
  it("creates with independently verified workspace/customer IDs, checks the exact returned project, and creates one conversation", async () => {
    const h = await creationHarness(), original = core.getProject(h.p.id), request = createInput();
    const created = await h.official.createPlatformProject(request);
    expect(created.platformProjectId).toBe("created-project"); expect(created.platformUrl).toContain("sessionId=new-session");
    expect(core.getProject(h.p.id)).toEqual(original); expect(h.state.createCount).toBe(1);
    const call = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "project_create")!;
    expect(call[1].body).toEqual({ project_name: "新项目", app_domain: "VIDEO_PRODUCER", group_id: "group", team_id: "team", client_id: "customer-id" });
    expect(h.callTool.mock.calls.filter(([name]) => name === "switch_context")).toHaveLength(1); expect(h.runtime.upload).not.toHaveBeenCalled();
    h.callTool.mockClear(); expect(await h.official.createPlatformProject(request)).toEqual(created); expect(h.callTool).not.toHaveBeenCalled();
  });
  it("does not recreate after an interrupted create or after restart", async () => {
    const h = await creationHarness(); h.state.projectCreateHook = () => { throw Error("response interrupted"); };
    await expect(h.official.createPlatformProject(createInput())).rejects.toThrow("interrupted"); expect(h.state.createCount).toBe(1);
    h.callTool.mockClear(); await expect(h.official.createPlatformProject(createInput())).rejects.toMatchObject({ code: "OFFICIAL_PROJECT_CREATE_UNKNOWN" }); expect(h.callTool).not.toHaveBeenCalled();
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); const reopened = harness();
    await expect(reopened.official.createPlatformProject(createInput())).rejects.toMatchObject({ code: "OFFICIAL_PROJECT_CREATE_UNKNOWN" }); expect(reopened.callTool).not.toHaveBeenCalled();
  });
  it.each(["bad-json", "null", "array", "bad-state"])("does not treat corrupt persisted creation intent as an absent request: %s", async corrupt => {
    const h = await creationHarness(), key = `official_project_create_v1:${createInput().requestId}`;
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run(key, corrupt === "bad-json" ? "{" : JSON.stringify(corrupt === "null" ? null : corrupt === "array" ? [] : { state: "not-valid" }), "before");
    await expect(h.official.createPlatformProject(createInput())).rejects.toMatchObject({ code: "OFFICIAL_PROJECT_CREATE_UNKNOWN" }); expect(h.callTool).not.toHaveBeenCalled(); expect(h.state.createCount).toBe(0);
  });
  it("does not create a second project when the subsequent session creation is interrupted", async () => {
    const h = await creationHarness(), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => { if (name === "switch_context") throw Error("session response interrupted"); return original(name, args); });
    await expect(h.official.createPlatformProject(createInput())).rejects.toThrow("interrupted"); expect(h.state.createCount).toBe(1);
    expect(core.getPlatformCatalog().projects.some(item => item.remoteId === "created-project")).toBe(true);
    h.callTool.mockClear(); await expect(h.official.createPlatformProject(createInput())).rejects.toMatchObject({ code: "OFFICIAL_PROJECT_CREATE_UNKNOWN" }); expect(h.callTool).not.toHaveBeenCalled();
  });
  it.each(["customer", "creation-type", "wrong-team", "missing-exact-id", "draft-scope-change"])("stops before project creation when metadata is unverified: %s", async failure => {
    const h = await creationHarness(), request = createInput();
    if (failure === "customer") request.customer = "相似名称";
    if (failure === "creation-type") request.creationType = "不能默默忽略";
    const original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      const result = await original(name, args);
      if (name === "blue_exec_api" && args.api_code === "project_list") {
        if (failure === "missing-exact-id") result.data = [metadata("foreign")];
        if (failure === "wrong-team") result.data = [{ ...metadata(), team_id: "other-team" }];
        if (failure === "draft-scope-change") save({ ...context, avp_session_id: "other" });
      }
      return result;
    });
    await expect(h.official.createPlatformProject(request)).rejects.toThrow(); expect(h.state.createCount).toBe(0); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
});
