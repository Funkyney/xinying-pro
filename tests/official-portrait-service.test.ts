import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { context } from "./official-mcp-fixture";
import { portraitDocument, portraitRecord, portraitWindow } from "./official-portrait-fixture";
import { workspaceAliasesCatalog } from "./fixtures/platform-workspace-aliases";

describe("official portrait sync and independently verified deletion", () => {
  let temp: string, db: XinyingDatabase, core: XinyingService, projectId: string;
  beforeEach(() => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-portraits-service-")); const paths = createAppPaths(temp); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    projectId = core.createProject({ name: "人像", platformWorkspaceId: "local-team", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" }).id;
    db.db.prepare("INSERT INTO settings(key,value_json,updated_at) VALUES(?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), "saved");
  });
  afterEach(() => { vi.restoreAllMocks(); db.close(); if (path.dirname(temp) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-portraits-service-")) throw Error("Unexpected test cleanup target"); fs.rmSync(temp, { recursive: true, force: true }); });
  function harness() {
    const state = { actor: "actor", rows: [portraitRecord()], hook: (_args: any) => {}, reply: null as ((args: any) => any) | null, noop: false, throwBeforeDelete: false, throwAfterDelete: false, deletions: 0 };
    const runtime = { available: vi.fn(), upload: vi.fn(), install: vi.fn() };
    const callTool = vi.fn(async (name: string, args: any): Promise<any> => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs") return { data: args.api_code === "portrait_list" ? portraitDocument() : { api_code: args.api_code,
        operation: args.api_code === "portrait_delete" ? "delete" : "query", request_schema: { type: "object", properties: args.api_code === "portrait_delete" ? { portrait_ids: { type: "array", items: { type: "string" } }, team_id: { type: "string" } } : { project_id: { type: "string" } }, additionalProperties: false } } };
      if (name === "blue_exec_api" && args.api_code === "portrait_list") { state.hook(args); return state.reply ? state.reply(args) : portraitWindow(state.rows); }
      if (name === "blue_exec_api" && args.api_code === "project_list") return { code: 0, data: [{ project_id: "foreign", team_id: "wrong" }, { project_id: context.project_id, project_name: "人像项目", app_domain: "VIDEO_PRODUCER", group_id: "official-group", team_id: "official-team", client_id: "client" }] };
      if (name === "blue_exec_api" && args.api_code === "portrait_delete") {
        state.deletions++; if (state.throwBeforeDelete) throw Error("response lost before remote mutation");
        if (!state.noop) state.rows = state.rows.filter(row => !args.body.portrait_ids.includes(row.portrait_id));
        if (state.throwAfterDelete) throw Error("response lost after remote mutation");
        return { code: 0, status: "success" };
      }
      throw Error(`Unexpected operation ${name}/${args.api_code}`);
    });
    const official = new OfficialMcpService(core, { store: { read: () => state.actor ? { clientId: state.actor } : null, available: () => true }, connecting: false, connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() } as any, runtime as any, { callTool, reset: vi.fn() });
    return { official, state, callTool, runtime };
  }
  it("syncs official IDs into stable local identities without uploading, website navigation or name-based local approval links", async () => {
    const h = harness(), [row] = await h.official.syncPortraits(projectId);
    expect(row).toMatchObject({ officialPortraitId: "portrait-one", platformAssetId: "asset-one", mediaKind: "image", ownerType: "team", available: true });
    const [again] = await h.official.syncPortraits(projectId); expect(again.id).toBe(row.id);
    expect(h.runtime.available).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  function sharedProject() {
    const catalog = workspaceAliasesCatalog(1, 1);
    catalog.projects[0] = { ...catalog.projects[0], remoteId: context.project_id, homeUrl: `https://blueaivideo.com/home?projectId=${context.project_id}` };
    core.updateProject(projectId, { platformWorkspaceId: catalog.workspaces[1].id, platformProjectId: catalog.projects[0].id });
    core.syncPlatformCatalog(catalog);
    return core.createProject({ name: "同团队尚未创建 MCP 对话的项目", platformWorkspaceId: catalog.workspaces[2].id, platformProjectId: catalog.projects[1].id,
      platformUrl: `https://blueaivideo.com/avpAgent?projectId=${catalog.projects[1].remoteId}` });
  }
  it.each(["owned", "public"])("reads %s portraits for a project-only selection using verified same-team authorization, without switching or creating", async kind => {
    const selected = sharedProject(), h = harness(), binding = db.db.prepare("SELECT value_json FROM settings WHERE key='official_mcp_context_v1'").get();
    if (kind === "public") h.state.rows = [portraitRecord("public", { owner_type: "public" })];
    const before = core.getProject(selected.id);
    const rows = kind === "public" ? (await h.official.publicPortraitPage(selected.id)).portraits : await h.official.syncPortraits(selected.id);
    expect(rows).toHaveLength(1); expect(rows[0].workspaceId).toBe(selected.platformWorkspaceId);
    expect(core.getProject(selected.id)).toEqual(before);
    expect(db.db.prepare("SELECT value_json FROM settings WHERE key='official_mcp_context_v1'").get()).toEqual(binding);
    expect(h.callTool.mock.calls.some(([name]) => ["switch_context", "browse_contexts"].includes(name))).toBe(false);
    expect(h.callTool.mock.calls.filter(([name]) => name === "blue_exec_api").every(([, args]) => args.body.project_id === context.project_id)).toBe(true);
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it.each(["team", "group", "unknown", "personal", "url"])("does not share portrait reads with an unverified or different %s", conflict => {
    const selected = sharedProject(), h = harness(), catalog = core.getPlatformCatalog(), entry = catalog.projects[1];
    if (conflict === "team") entry.remoteTeamId = "foreign";
    if (conflict === "group") entry.remoteGroupId = "foreign";
    if (conflict === "unknown") delete entry.remoteTeamId;
    if (conflict === "personal") catalog.workspaces[2].kind = "personal";
    if (conflict === "url") entry.homeUrl = "https://blueaivideo.com/home?projectId=foreign";
    core.syncPlatformCatalog(catalog);
    return expect(h.official.syncPortraits(selected.id)).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" }).then(() => {
      expect(h.callTool).not.toHaveBeenCalled(); expect(core.listPlatformPortraits()).toEqual([]);
    });
  });
  it("does not extend same-team read sharing to deletion", async () => {
    const selected = sharedProject(), h = harness();
    const [row] = await h.official.syncPortraits(selected.id); h.callTool.mockClear();
    await expect(h.official.deletePortraits(selected.id, [row.id])).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.state.deletions).toBe(0);
  });
  it("discards a same-team read if team evidence changes while awaiting the official response", async () => {
    const selected = sharedProject(), h = harness();
    h.state.hook = () => { const catalog = core.getPlatformCatalog(); catalog.projects[1].remoteTeamId = "foreign"; core.syncPlatformCatalog(catalog); };
    await expect(h.official.syncPortraits(selected.id)).rejects.toMatchObject({ code: "OFFICIAL_PORTRAITS_TARGET_CHANGED" });
    expect(core.listPlatformPortraits()).toEqual([]);
  });
  it("does not turn reviewing/failed records into selectable authorized portraits", async () => {
    const h = harness(); h.state.rows.push(portraitRecord("review", { liveness_status: "reviewing" }), portraitRecord("rejected", { liveness_status: "rejected" }));
    expect((await h.official.syncPortraits(projectId)).map(row => row.officialPortraitId)).toEqual(["portrait-one"]);
  });
  it("does not query or invalidate public cache during default owned sync", async () => {
    const h = harness(); h.state.rows = [portraitRecord("public", { owner_type: "public" })];
    const cached = await h.official.publicPortraitPage(projectId); h.callTool.mockClear(); h.state.rows = [portraitRecord()];
    const all = await h.official.syncPortraits(projectId);
    expect(all.some(row => row.id === cached.portraits[0].id)).toBe(true);
    expect(h.callTool.mock.calls.filter(([name]) => name === "blue_exec_api").map(([, args]) => args.body)).toEqual([
      { project_id: context.project_id, source: ["virtual"], owner_type: ["team", "user"] },
    ]);
  });
  it("merges public pages without replacing owned or preceding cached public rows", async () => {
    const h = harness(), [owned] = await h.official.syncPortraits(projectId);
    h.state.reply = args => portraitWindow([portraitRecord(args.body.after_portrait_id ? "last" : "first", { owner_type: "public" })],
      { total: 12084, after: true, before: Boolean(args.body.after_portrait_id) });
    const first = await h.official.publicPortraitPage(projectId), second = await h.official.publicPortraitPage(projectId, { afterPortraitId: first.nextCursor! });
    expect(first).toMatchObject({ total: 12084, hasMore: true, nextCursor: "portrait-first" });
    expect(second.portraits).toHaveLength(1); expect(second.portraits[0].sortOrder).toBe(1);
    expect(core.listPlatformPortraits().map(row => row.id)).toEqual(expect.arrayContaining([owned.id, first.portraits[0].id, second.portraits[0].id]));
    expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["actor", "project", "malformed"])("does not write late or invalid public data: %s", async scenario => {
    const h = harness(), before = await h.official.syncPortraits(projectId); h.state.rows = [portraitRecord("public", { owner_type: "public" })];
    h.state.hook = () => { if (scenario === "actor") h.state.actor = "another";
      if (scenario === "project") core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=changed" });
      if (scenario === "malformed") h.state.rows[0].portrait_id = "filename.png"; };
    await expect(h.official.publicPortraitPage(projectId)).rejects.toThrow(); expect(core.listPlatformPortraits()).toEqual(before);
  });
  it.each(["actor", "project", "malformed"])("preserves cache when a sync becomes invalid: %s", async failure => {
    const h = harness(), before = await h.official.syncPortraits(projectId);
    h.state.hook = () => { if (failure === "actor") h.state.actor = "another";
      else if (failure === "project") core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=another" });
      else h.state.rows[0].portrait_id = "bad.png"; };
    await expect(h.official.syncPortraits(projectId)).rejects.toThrow(); expect(core.listPlatformPortraits()).toEqual(before);
  });
  it("removes local rows only after exact official absence and uses independently read team ID", async () => {
    const h = harness(), [row] = await h.official.syncPortraits(projectId), events: any[] = [];
    core.updateProject(projectId, { portraitIds: [row.id], materialOrder: [`portrait:${row.id}`] });
    const result = await h.official.deletePortraits(projectId, [row.id], event => events.push(event));
    expect(result).toEqual({ requestedIds: [row.id], deletedIds: [row.id], alreadyAbsentIds: [] });
    expect(core.listPlatformPortraits()[0].available).toBe(false); expect(core.getProject(projectId).portraitIds).toEqual([]);
    const dispatch = h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "portrait_delete")![1];
    expect(dispatch.body).toEqual({ portrait_ids: ["portrait-one"], team_id: "official-team" }); expect(events.at(-1).status).toBe("completed");
  });
  it("does not trust generic success when the official list still contains the exact record", async () => {
    const h = harness(), [row] = await h.official.syncPortraits(projectId); h.state.noop = true;
    expect(await h.official.deletePortraits(projectId, [row.id])).toMatchObject({ deletedIds: [], failed: { id: row.id, message: expect.stringContaining("仍返回") } });
    expect(core.listPlatformPortraits()[0].available).toBe(true); expect(h.state.deletions).toBe(1);
    await expect(h.official.deletePortraits(projectId, [row.id])).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_DELETE_UNKNOWN" }); expect(h.state.deletions).toBe(1);
  });
  it("uses the current ID-only deletion contract without dropping independent team verification", async () => {
    const h = harness(), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      if (name === "blue_query_api_docs" && args.api_code === "portrait_delete") return { data: { api_code: "portrait_delete", operation: "delete",
        request_schema: { type: "object", additionalProperties: false, required: ["portrait_ids"],
          properties: { portrait_ids: { type: "array", minItems: 1, items: { type: "string" } } } } } };
      return original(name, args);
    });
    const [row] = await h.official.syncPortraits(projectId);
    expect(await h.official.deletePortraits(projectId, [row.id])).toMatchObject({ deletedIds: [row.id] });
    expect(h.callTool.mock.calls.find(([name, args]) => name === "blue_exec_api" && args.api_code === "portrait_delete")![1].body)
      .toEqual({ portrait_ids: ["portrait-one"] });
    expect(h.callTool.mock.calls.some(([name, args]) => name === "blue_exec_api" && args.api_code === "project_list")).toBe(true);
    expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("still refuses current ID-only deletion when the original team cannot be verified", async () => {
    const h = harness(), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      const result = await original(name, args);
      if (name === "blue_exec_api" && args.api_code === "project_list") delete result.data[1].team_id;
      if (name === "blue_query_api_docs" && args.api_code === "portrait_delete") delete result.data.request_schema.properties.team_id;
      return result;
    });
    const [row] = await h.official.syncPortraits(projectId);
    await expect(h.official.deletePortraits(projectId, [row.id])).rejects.toMatchObject({ code: "OFFICIAL_DIRECTORY_INVALID" });
    expect(h.state.deletions).toBe(0); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(core.listPlatformPortraits()[0].available).toBe(true);
  });
  it("resolves lost deletion receipts by readback only, never by repeating the mutation", async () => {
    const h = harness(), [row] = await h.official.syncPortraits(projectId); h.state.throwAfterDelete = true;
    expect(await h.official.deletePortraits(projectId, [row.id])).toMatchObject({ deletedIds: [row.id] }); expect(h.state.deletions).toBe(1);
  });
  it("retains an unknown deletion across SQLite reopen and a changed selection", async () => {
    const h = harness(), [row] = await h.official.syncPortraits(projectId); h.state.throwBeforeDelete = true;
    expect(await h.official.deletePortraits(projectId, [row.id])).toHaveProperty("failed");
    const paths = core.paths; db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const reopened = harness(); await expect(reopened.official.deletePortraits(projectId, [row.id])).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_DELETE_UNKNOWN" }); expect(reopened.state.deletions).toBe(0);
    reopened.state.rows = [];
    expect(await reopened.official.deletePortraits(projectId, [row.id])).toMatchObject({ deletedIds: [row.id], alreadyAbsentIds: [row.id] }); expect(reopened.state.deletions).toBe(0);
  });
  it("refuses public and newly reviewing targets before sending deletion", async () => {
    const h = harness(), [row] = await h.official.syncPortraits(projectId); h.state.rows[0].liveness_status = "reviewing";
    await expect(h.official.deletePortraits(projectId, [row.id])).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_DELETE_FORBIDDEN" }); expect(h.state.deletions).toBe(0);
    h.state.rows = [portraitRecord("public", { owner_type: "public" })]; const { portraits: rows } = await h.official.publicPortraitPage(projectId), publicRow = rows.find(item => item.officialPortraitId === "portrait-public")!;
    await expect(h.official.deletePortraits(projectId, [publicRow.id])).rejects.toThrow("没有删除"); expect(h.state.deletions).toBe(0);
  });
});
