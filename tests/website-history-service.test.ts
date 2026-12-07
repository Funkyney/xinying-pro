import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialHistoryBindings } from "../src/core/official-history-bindings";
import { WebsiteHistoryService } from "../src/main/website-history-service";
import type { WebsiteHistoryQuery } from "../src/main/website-history-bridge";
import { historyPage, historyRecord } from "./official-history-fixture";
import { historySourceMatches } from "../src/shared/conversation-history";
import { AppError } from "../src/core/errors";

const row = (session = "old-session") => ({ avp_session_id: session, session_title: `旧对话 ${session}`, project_id: "remote-project", updated_at: "2026-12-01T00:00:00Z" });
const overview = () => ({ projects: { enabled: true, groups: [], independent: [] }, runtime_groups: [], outside_sessions: { items: [row()], total: 1, has_more: false, next_offset: 1 } });
const actor = crypto.createHash("sha256").update("client").digest("hex");
let temp: string, db: XinyingDatabase, core: XinyingService, localId: string;
beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-web-history-")); const paths = createAppPaths(temp);
  db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
  core.syncPlatformCatalog({ workspaces: [{ id: "local-team-alias", name: "团队", kind: "team", available: true, description: "", isCurrent: true, sortOrder: 0, lastSeenAt: "" }],
    projects: [{ id: "catalog", workspaceId: "local-team-alias", remoteId: "remote-project", remoteTeamId: "actual-team", name: "广告", homeUrl: "https://blueaivideo.com/home?projectId=remote-project", shortId: "remote", available: true, isCurrent: true, sortOrder: 0, lastSeenAt: "" }],
    customerOptions: [], creationTypeOptions: [], currentWorkspaceId: "local-team-alias", currentProjectId: "catalog", syncedAt: "now" });
  localId = core.createProject({ name: "草稿", prompt: "保留的原稿", platformProjectId: "catalog", platformWorkspaceId: "local-team-alias",
    platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=mcp-session" }).id;
});
afterEach(() => {
  db.close();
  if (path.dirname(temp) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-web-history-")) throw Error("Unexpected cleanup target");
  fs.rmSync(temp, { recursive: true, force: true });
});
function harness() {
  const state = { uid: "42", afterHistory: () => {}, afterAccess: () => {}, overview: overview(), records: [historyRecord()] };
  const read = vi.fn(async (query: WebsiteHistoryQuery): Promise<unknown> => {
    if (query.kind === "account") return { uid: state.uid };
    if (query.kind === "overview") return state.overview;
    if (query.kind === "sessions") return { sessions: [row(), row("legacy")], total: 2 };
    if (query.kind === "history") { state.afterHistory(); return historyPage(state.records, { avp_session_id: query.sessionId }).data; }
    throw Error("Unexpected group");
  });
  const access = vi.fn(async () => {
    const snapshot = JSON.stringify(core.getProject(localId)); state.afterAccess();
    return { actor, target: { projectId: "remote-project", sessionId: "mcp-session" }, assertCurrent: () => {
      if (snapshot !== JSON.stringify(core.getProject(localId))) throw Error("changed draft");
    } };
  });
  return { state, read, access, service: new WebsiteHistoryService(core, read, { websiteHistoryReuseScope: access } as any) };
}
describe("independent website project conversations and generation history", () => {
  it("checks website login separately and returns no account identity, credentials or MCP state", async () => {
    const h = harness();
    expect(await h.service.status()).toEqual({ state: "authenticated", checkedAt: expect.any(String) });
    expect(h.read).toHaveBeenCalledExactlyOnceWith({ kind: "account" }); expect(h.access).not.toHaveBeenCalled();
    expect(core.listJobs()).toHaveLength(0);
  });
  it("checks current login afresh rather than treating a previous check or MCP authorization as login", async () => {
    const h = harness(); expect((await h.service.status()).state).toBe("authenticated");
    h.state.uid = ""; expect((await h.service.status()).state).toBe("login-required");
    h.state.uid = "42"; expect((await h.service.status()).state).toBe("authenticated");
    expect(h.access).not.toHaveBeenCalled();
  });
  it("does not turn arbitrary read errors or their wording into an expired-login diagnosis", async () => {
    const h = harness(); h.read.mockRejectedValueOnce(new Error("请先登录 / private-header=must-not-return"));
    expect(await h.service.status()).toEqual({ state: "unknown", checkedAt: expect.any(String) });
    h.read.mockRejectedValueOnce(new AppError("WEBSITE_HISTORY_LOGIN_REQUIRED", "登录检查"));
    expect((await h.service.status()).state).toBe("login-required");
  });
  it("copies a project with no local draft without using the active project's MCP target or creating a remote session", async () => {
    const h = harness(), before = core.getProject(localId);
    h.access.mockResolvedValue({ actor, target: { projectId: "different-project", sessionId: "different-session" }, assertCurrent: () => {} });
    const copied = await h.service.copy("catalog", "old-session", "100");
    expect(h.access).toHaveBeenCalledExactlyOnceWith(null, "42");
    expect(copied.id).not.toBe(localId); expect(core.getProject(localId)).toEqual(before);
    expect(copied).toMatchObject({ platformProjectId: "catalog", prompt: h.state.records[0].task_create_parmas.prompt,
      historySource: { needsTargetSelection: true, sessionId: "old-session", materials: [{ officialMaterialId: 501 }] } });
    expect(new URL(copied.platformUrl).searchParams.has("sessionId")).toBe(false);
    expect(historySourceMatches(copied.historySource!, copied.platformUrl)).toBe(false);
    expect(core.previewSubmission(copied.id).warnings.join()).toContain("请先在左侧选择或新建");
    expect(() => core.submitGeneration(copied.id)).toThrow();
    // Staged edits persist, but tampering with the pending-target seal cannot
    // turn the source historical session into an execution destination.
    const edited = core.updateProject(copied.id, { prompt: "修改后的草稿", historySource: { ...copied.historySource!, materialOrder: ["history:image:0"] } });
    expect(core.getProject(edited.id).prompt).toBe("修改后的草稿");
    expect(() => core.updateProject(copied.id, { historySource: { ...edited.historySource!, needsTargetSelection: undefined } })).toThrow();
    const rebound = new OfficialHistoryBindings(db).retarget(copied.id, edited.historySource!, actor, { remoteProjectId: "remote-project", sessionId: "chosen-mcp" });
    const ready = core.updateProject(copied.id, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=chosen-mcp", historySource: rebound });
    expect(ready.historySource?.needsTargetSelection).toBeUndefined(); expect(ready.historySource?.materialOrder).toEqual(["history:image:0"]);
    expect(historySourceMatches(ready.historySource!, ready.platformUrl)).toBe(true);
    expect(core.listJobs()).toHaveLength(0);
  });
  it("keeps a verified current destination, or stages an inactive local draft until explicit target selection", async () => {
    const h = harness(), before = core.getProject(localId);
    let copied = await h.service.copy("catalog", "old-session", "100", localId);
    expect(copied.id).toBe(localId); expect(copied.platformUrl).toBe(before.platformUrl);
    expect(copied.historySource?.reuseTarget?.sessionId).toBe("mcp-session"); expect(copied.historySource?.needsTargetSelection).toBeUndefined();
    h.access.mockResolvedValue({ actor, target: { projectId: "other-project", sessionId: "other-session" }, assertCurrent: () => {} });
    copied = await h.service.copy("catalog", "old-session", "100", localId);
    expect(copied.platformUrl).toBe(before.platformUrl); expect(copied.historySource?.needsTargetSelection).toBe(true);
    expect(core.listJobs()).toHaveLength(0);
  });
  it("offers legacy missing switches for explicit review without claiming they were false in the original", async () => {
    const h = harness();
    for (const key of ["auto_portrait_audit", "is_draft", "enhance_video_hd"]) delete (h.state.records[0].task_create_parmas as any)[key];
    const entry = (await h.service.page("catalog", "old-session")).entries[0];
    expect(entry.editUnavailableReason).toBe(""); expect(entry.editWarnings).toHaveLength(3);
    expect(entry.settings).toMatchObject({ autoPortraitAudit: true, draftMode: false, smartBalance: false, networkEnabled: false });
    const before = core.listProjects();
    await expect(h.service.copy("catalog", "old-session", "100")).rejects.toMatchObject({ code: "WEBSITE_HISTORY_DEFAULTS_CONFIRMATION_REQUIRED" });
    expect(core.listProjects()).toEqual(before);
    const copied = await h.service.copy("catalog", "old-session", "100", undefined, true);
    expect(copied).toMatchObject({ autoPortraitAudit: true, smartBalance: false, networkEnabled: false });
    expect(core.listJobs()).toHaveLength(0);
  });
  it("keeps malformed materials, unsupported tools and incomplete video specs blocked, even with defaults accepted", async () => {
    const h = harness(), before = core.listProjects();
    delete (h.state.records[0].task_create_parmas.image[0] as any).material_id;
    await expect(h.service.copy("catalog", "old-session", "100", undefined, true)).rejects.toMatchObject({ code: "WEBSITE_HISTORY_REUSE_UNAVAILABLE" });
    h.state.records = [historyRecord()]; (h.state.records[0].task_create_parmas as any).tools = [{ type: "unknown" }];
    await expect(h.service.copy("catalog", "old-session", "100", undefined, true)).rejects.toThrow();
    h.state.records = [historyRecord()]; delete (h.state.records[0].task_create_parmas as any).generateAudio;
    await expect(h.service.copy("catalog", "old-session", "100", undefined, true)).rejects.toThrow();
    expect(core.listProjects()).toEqual(before); expect(h.access).not.toHaveBeenCalled();
  });
  it("never writes a copied draft after account or original draft changes during verification", async () => {
    const h = harness(), before = core.listProjects();
    h.state.afterAccess = () => { h.state.uid = "43"; };
    await expect(h.service.copy("catalog", "old-session", "100", localId)).rejects.toThrow();
    expect(core.listProjects()).toEqual(before);
    h.state.uid = "42"; h.state.afterAccess = () => { core.updateProject(localId, { prompt: "用户刚刚修改" }); };
    await expect(h.service.copy("catalog", "old-session", "100", localId)).rejects.toThrow();
    expect(core.getProject(localId).prompt).toBe("用户刚刚修改");
    expect(db.db.prepare("SELECT key FROM settings WHERE key LIKE 'official_history_binding_v1:%'").all()).toHaveLength(0);
  });
  it("copies real-shape video history with a null optional background into the current MCP draft", async () => {
    const h = harness();
    Object.assign(h.state.records[0].task_create_parmas, { background_color: null, tools: [{ type: "web_search" }] });
    core.updateProject(localId, { imageBackground: "transparent" });
    const before = core.getProject(localId);
    expect((await h.service.page("catalog", "old-session")).entries[0].editUnavailableReason).toBe("");
    const updated = await h.service.reuse(localId, "old-session", "100");
    expect(updated).toMatchObject({ imageBackground: "default", networkEnabled: true, autoPortraitAudit: true, promptOptimizer: false, duration: 5,
      platformUrl: before.platformUrl, prompt: h.state.records[0].task_create_parmas.prompt });
    expect(updated.historySource).toMatchObject({ sessionId: "old-session", materials: [{ officialMaterialId: 501 }],
      reuseTarget: { remoteProjectId: "remote-project", sessionId: "mcp-session" } });
    expect(core.listJobs()).toHaveLength(0);
  });
  it("unions new and legacy directories, caches exact scopes and never changes the MCP draft", async () => {
    const h = harness(), before = core.getProject(localId);
    const result = await h.service.conversations("catalog");
    expect(result.complete).toBe(true); expect(result.items.map(r => r.id)).toEqual(["old-session", "legacy"]);
    expect(h.read).toHaveBeenCalledWith({ kind: "overview", projectId: "remote-project", teamId: "actual-team" });
    await h.service.conversations("catalog"); expect(h.read.mock.calls.filter(([q]) => q.kind === "overview")).toHaveLength(1);
    await h.service.conversations("catalog", true); expect(h.read.mock.calls.filter(([q]) => q.kind === "overview")).toHaveLength(2);
    expect(core.getProject(localId)).toEqual(before); expect(h.access).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
  });
  it("fully paginates exact groups and older generation-only conversations", async () => {
    const h = harness(), base = h.read.getMockImplementation()!;
    h.state.overview.outside_sessions = { items: [row()], total: 2, has_more: true, next_offset: 1 };
    h.read.mockImplementation(async q => q.kind === "group" ? { items: [row("more")], total: 2, has_more: false, next_offset: 2 }
      : q.kind === "sessions" ? { sessions: [row(q.page === 1 ? "legacy" : "legacy-older")], total: 2 } : base(q));
    const result = await h.service.conversations("catalog");
    expect(result.complete).toBe(true); expect(result.items).toHaveLength(4);
    expect(h.read).toHaveBeenCalledWith({ kind: "group", projectId: "remote-project", groupKey: "space:outside", offset: 1 });
    expect(h.read).toHaveBeenCalledWith({ kind: "sessions", projectId: "remote-project", page: 2 });
  });
  it("discards a failed directory branch and explicitly reports the remaining partial directory", async () => {
    const h = harness(); h.state.overview.outside_sessions = { items: [row("discard")], total: 2, has_more: true, next_offset: 1 };
    const result = await h.service.conversations("catalog");
    expect(result.complete).toBe(false); expect(result.warning).toContain("可能不全");
    expect(result.items.map(r => r.id)).not.toContain("discard");
  });
  it("resolves missing legacy team metadata by exact project read without changing the catalog or draft", async () => {
    const catalog = core.getPlatformCatalog(); delete catalog.projects[0].remoteTeamId; core.syncPlatformCatalog(catalog);
    const h = harness(), base = h.read.getMockImplementation()!, before = core.getProject(localId);
    h.read.mockImplementation(q => q.kind === "project" ? Promise.resolve({ projectId: "remote-project", teamId: "actual-team" }) : base(q));
    // Real 20261203110530 responses omit runtime_groups when it is empty.
    delete (h.state.overview as any).runtime_groups;
    Object.assign(h.state.overview.projects, { independent_total: 0, has_more: false, next_offset: 0 });
    const result = await h.service.conversations("catalog");
    expect(result.complete).toBe(true); expect(result.items.map(v => v.id)).toContain("old-session");
    expect(h.read).toHaveBeenCalledWith({ kind: "project", projectId: "remote-project" });
    expect(h.read).toHaveBeenCalledWith({ kind: "overview", projectId: "remote-project", teamId: "actual-team" });
    expect(core.getPlatformCatalog()).toEqual(catalog); expect(core.getProject(localId)).toEqual(before); expect(h.access).not.toHaveBeenCalled();
  });
  it.each([{ projectId: "foreign", teamId: "t" }, { projectId: "remote-project" }])("does not guess a team from an invalid project lookup: %j", async metadata => {
    const catalog = core.getPlatformCatalog(); delete catalog.projects[0].remoteTeamId; core.syncPlatformCatalog(catalog);
    const h = harness(), base = h.read.getMockImplementation()!;
    h.read.mockImplementation(q => q.kind === "project" ? Promise.resolve(metadata) : base(q));
    expect((await h.service.conversations("catalog")).complete).toBe(false);
    expect(h.read.mock.calls.some(([q]) => q.kind === "overview")).toBe(false);
  });
  it("does not cache an empty partial result or label unhandled independent pagination as complete", async () => {
    const h = harness(), base = h.read.getMockImplementation()!;
    Object.assign(h.state.overview.projects, { independent_total: 1, has_more: true });
    h.read.mockImplementation(q => q.kind === "sessions" ? Promise.resolve({ sessions: [], total: 0 }) : base(q));
    const result = await h.service.conversations("catalog");
    expect(result.items).toEqual([]); expect(result.complete).toBe(false); expect(result.warning).toContain("不代表需要重新登录");
    await h.service.conversations("catalog");
    expect(h.read.mock.calls.filter(([q]) => q.kind === "overview")).toHaveLength(2);
  });
  it.each(["overview", "sessions"])("preserves a real login-required failure from the %s branch", async kind => {
    const h = harness(), base = h.read.getMockImplementation()!;
    h.read.mockImplementation(q => q.kind === kind ? Promise.reject(new AppError("WEBSITE_HISTORY_LOGIN_REQUIRED", "请先登录")) : base(q));
    await expect(h.service.conversations("catalog")).rejects.toMatchObject({ code: "WEBSITE_HISTORY_LOGIN_REQUIRED" });
  });
  it("does not cache a failure as an empty successful directory", async () => {
    const h = harness(); h.read.mockImplementation(async q => { if (q.kind === "account") return { uid: "42" }; throw Error("offline"); });
    await expect(h.service.conversations("catalog")).rejects.toMatchObject({ code: "WEBSITE_HISTORY_INVALID" });
    await expect(h.service.conversations("catalog")).rejects.toThrow();
    expect(h.read.mock.calls.filter(([q]) => q.kind === "sessions")).toHaveLength(2);
  });
  it("verifies project directory membership before reading an arbitrary session", async () => {
    const h = harness(); await expect(h.service.page("catalog", "foreign")).rejects.toMatchObject({ code: "WEBSITE_HISTORY_SESSION_UNVERIFIED" });
    expect(h.read.mock.calls.some(([q]) => q.kind === "history")).toBe(false);
  });
  it("discards history if website account or project metadata changes while reading", async () => {
    const h = harness(); h.state.afterHistory = () => { h.state.uid = "43"; };
    await expect(h.service.page("catalog", "old-session")).rejects.toMatchObject({ code: "WEBSITE_HISTORY_ACCOUNT_CHANGED" });
    h.state.afterHistory = () => { const catalog = core.getPlatformCatalog(); catalog.projects[0].available = false; core.syncPlatformCatalog(catalog); };
    await expect(h.service.page("catalog", "old-session")).rejects.toMatchObject({ code: "WEBSITE_HISTORY_TARGET_CHANGED" });
  });
  it("freshly rereads only the selected event, copies immutable source into current MCP target, and allows reordering", async () => {
    const h = harness(), original = core.getProject(localId);
    h.state.records[0].task_create_parmas.image.push({ material_id: 502, material_name: "人物", cdn_url: "https://media.example/b.png" });
    const updated = await h.service.reuse(localId, "old-session", "100");
    expect(h.read).toHaveBeenCalledWith({ kind: "history", projectId: "remote-project", sessionId: "old-session", beforeEventId: undefined, eventId: "100" });
    expect(h.access).toHaveBeenCalledWith(localId, "42"); expect(updated.platformUrl).toBe(original.platformUrl);
    expect(updated.historySource).toMatchObject({ sessionId: "old-session", eventId: "100", reuseTarget: { remoteProjectId: "remote-project", sessionId: "mcp-session" } });
    expect(historySourceMatches(updated.historySource!, updated.platformUrl)).toBe(true);
    const reordered = core.updateProject(localId, { historySource: { ...updated.historySource!, materialOrder: ["history:image:1", "history:image:0"] } });
    expect(new OfficialHistoryBindings(db).assert(localId, reordered.historySource!, actor).source.materials.map(m => m.officialMaterialId)).toEqual([501, 502]);
    const changed = structuredClone(reordered.historySource!); changed.reuseTarget!.sessionId = "different";
    expect(() => core.updateProject(localId, { historySource: changed })).toThrow();
    expect(core.listJobs()).toHaveLength(0);
  });
  it("leaves the original draft unchanged if event metadata, MCP identity, or last website identity cannot be verified", async () => {
    const h = harness(), original = core.getProject(localId);
    delete (h.state.records[0].task_create_parmas as any).generateAudio;
    await expect(h.service.reuse(localId, "old-session", "100")).rejects.toMatchObject({ code: "WEBSITE_HISTORY_REUSE_UNAVAILABLE" });
    h.state.records = [historyRecord()]; h.access.mockRejectedValueOnce(Error("wrong account"));
    await expect(h.service.reuse(localId, "old-session", "100")).rejects.toThrow("wrong account");
    h.state.afterAccess = () => { h.state.uid = "99"; };
    await expect(h.service.reuse(localId, "old-session", "100")).rejects.toMatchObject({ code: "WEBSITE_HISTORY_ACCOUNT_CHANGED" });
    expect(core.getProject(localId)).toEqual(original);
    expect(db.db.prepare("SELECT key FROM settings WHERE key LIKE 'official_history_binding_v1:%'").all()).toHaveLength(0);
  });
  it("refuses original-session re-edit when MCP still points to another conversation, without registering a reuse binding", async () => {
    const h = harness(), original = core.getProject(localId);
    await expect(h.service.reuse(localId, "old-session", "100", true)).rejects.toMatchObject({ code: "WEBSITE_HISTORY_ORIGINAL_SESSION_REQUIRED" });
    expect(core.getProject(localId)).toEqual(original);
    expect(db.db.prepare("SELECT key FROM settings WHERE key LIKE 'official_history_binding_v1:%'").all()).toHaveLength(0);
    expect(core.listJobs()).toHaveLength(0);
  });
  it("re-edits in the verified original session without changing its target", async () => {
    const h = harness(); core.updateProject(localId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=old-session" });
    h.access.mockResolvedValue({ actor, target: { projectId: "remote-project", sessionId: "old-session" }, assertCurrent: () => {} });
    const updated = await h.service.reuse(localId, "old-session", "100", true);
    expect(updated.historySource?.sessionId).toBe("old-session");
    expect(updated.historySource?.reuseTarget?.sessionId).toBe("old-session");
    expect(new URL(updated.platformUrl).searchParams.get("sessionId")).toBe("old-session");
    expect(core.listJobs()).toHaveLength(0);
  });
  it("rejects non-boolean original-session flags before any read", async () => {
    const h = harness(); await expect(h.service.reuse(localId, "old-session", "100", "true" as any)).rejects.toThrow();
    expect(h.read).not.toHaveBeenCalled();
  });
});
