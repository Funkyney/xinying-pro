import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialHistoryBindings } from "../src/core/official-history-bindings";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { historySourceKey, historySourceMatches } from "../src/shared/conversation-history";
import { historyMaterialOrder } from "../src/shared/history-material-order";
import { officialJobRouteFailure } from "../src/main/official-mcp/plan";
import { libraryDocument, libraryItem, libraryPage } from "./official-library-fixture";
import { materialDetailDoc } from "./official-material-fixture";
import { historyRecord } from "./official-history-fixture";
import { context } from "./official-mcp-fixture";

let temp: string, db: XinyingDatabase, core: XinyingService, projectId: string;
const actor = crypto.createHash("sha256").update("result-history-client").digest("hex");
beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-result-history-")); const paths = createAppPaths(temp);
  db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
  projectId = core.createProject({ name: "全员项目", prompt: "不应被覆盖或混入的工作台内容", duration: 12,
    platformWorkspaceId: "space", platformProjectId: "catalog", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=remote-session" }).id;
  db.db.prepare("INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), "now");
});
afterEach(() => {
  vi.useRealTimers(); vi.restoreAllMocks(); db.close();
  if (path.dirname(temp) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-result-history-")) throw Error("Unexpected cleanup target");
  fs.rmSync(temp, { recursive: true, force: true });
});
function harness(kind: "image" | "video" = "video") {
  const snapshot: any = structuredClone(historyRecord().task_create_parmas);
  snapshot.image.push({ material_id: 502, material_name: "人物", cdn_url: "https://media.example/person.png" });
  if (kind === "image") Object.assign(snapshot, { model_name: "Seedream 5.0 Pro", model_variant: "seedream5:txt2img", aspect: "1:1", resolution: "2K", output_format: null });
  const state = { connected: true, clientId: "result-history-client", snapshot, memberId: 42, memberProject: "remote-project", generated: true,
    memberGenerated: true, responseId: 42, responseKind: `ai_${kind}`, afterDetail: () => {}, membershipCount: 1,
    output: `https://media.example/original.${kind === "image" ? "png" : "mp4"}`, schemaChanged: false, includeNeighbours: false };
  const record = { id: "all-result", projectId, platformProjectId: "catalog", platformTaskId: "material:remote-project:42", jobId: null,
    source: "project" as const, mediaKind: kind, officialMaterial: { materialId: 42, remoteProjectId: "remote-project" },
    name: "同事生成的结果", prompt: "", outputUrl: state.output, previewUrl: null, outputPath: null,
    marked: false, available: true, createdAt: "2026-12-01T00:00:00Z", lastSeenAt: "now" };
  core.syncPlatformResults(projectId, [record], "project", { authoritative: false, exactOriginalUrls: true });
  const oauth = { store: { available: () => true, read: () => state.connected ? { clientId: state.clientId } : null }, connecting: false,
    connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() };
  const runtime = { available: vi.fn(), upload: vi.fn(), install: vi.fn() };
  const callTool = vi.fn(async (name: string, args: any = {}) => {
    if (name === "get_current_context") return { active_context: context };
    if (name === "blue_query_api_docs") {
      if (args.api_code === "material_list") { const doc = libraryDocument() as any; if (!state.schemaChanged) doc.request_schema.properties.material_id = { type: "integer" }; return { data: doc }; }
      if (args.api_code === "material_detail") return { data: materialDetailDoc() };
      throw Error("Unexpected API document");
    }
    if (name === "blue_exec_api" && args.api_code === "material_list") {
      const items = Array.from({ length: state.membershipCount }, () => ({ ...libraryItem(state.memberId, `ai_${kind}`), is_ai_generated: state.memberGenerated }));
      if (state.includeNeighbours) items.unshift({ ...libraryItem(43, `ai_${kind}`), is_ai_generated: true });
      return { ...libraryPage(items), data: { ...libraryPage(items).data, project_id: state.memberProject } };
    }
    if (name === "blue_exec_api" && args.api_code === "material_detail") {
      state.afterDetail();
      return { code: 0, data: { material_id: state.responseId, material_type: state.responseKind, material_name: "原结果", cdn_url: state.output,
        is_ai_generated: state.generated, task_create_parmas: state.snapshot } };
    }
    throw Error(`Forbidden call ${name}/${args.api_code}`);
  });
  return { state, runtime, callTool, official: new OfficialMcpService(core, oauth as any, runtime as any, { callTool, reset: vi.fn() }) };
}

describe("project-wide results restore original plans, not live workbench defaults", () => {
  it.each(["image", "video"] as const)("restores a colleague's %s when the official ID filter returns neighbours too", async kind => {
    const h = harness(kind); h.state.includeNeighbours = true;
    const preview = await h.official.prepareResultHistoryEdit("all-result");
    expect(preview.entry.source.resultMaterialId).toBe(42);
    expect(preview.entry.settings.prompt).toBe(h.state.snapshot.prompt);
    expect(h.official.copyResultHistoryEdit(preview.selectionId).historySource?.materials.map(item => item.officialMaterialId)).toEqual([501, 502]);
    expect(core.listJobs()).toHaveLength(0); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["image", "video"] as const)("restores a %s asset with no original event/session and opens an isolated editable draft", async kind => {
    const h = harness(kind), before = core.getProject(projectId), results = core.listResults();
    const preview = await h.official.prepareResultHistoryEdit("all-result");
    expect(preview.entry.source).toMatchObject({ sessionId: "", eventId: "", resultMaterialId: 42 });
    expect(preview.entry.settings).toMatchObject({ prompt: h.state.snapshot.prompt, duration: 5, networkEnabled: false });
    expect(preview.entry.source.materials.map(item => item.officialMaterialId)).toEqual([501, 502]);
    expect(core.listProjects()).toHaveLength(1); // Preparing is entirely read-only.
    const copied = h.official.copyResultHistoryEdit(preview.selectionId);
    expect(copied.id).not.toBe(projectId); expect(core.getProject(projectId)).toEqual(before); expect(core.listResults()).toEqual(results);
    expect(copied).toMatchObject({ mode: kind === "image" ? "image-generation" : "reference-to-video", duration: 5,
      prompt: h.state.snapshot.prompt, historySource: { needsTargetSelection: true, resultMaterialId: 42 } });
    expect(new URL(copied.platformUrl).searchParams.has("sessionId")).toBe(false);
    expect(historySourceMatches(copied.historySource!, copied.platformUrl)).toBe(false);
    expect(historySourceKey(copied.historySource!)).toBe("material:42");
    expect(() => core.submitGeneration(copied.id)).toThrow();
    const registry = new OfficialHistoryBindings(db);
    const selected = { ...copied.historySource!, materialOrder: historyMaterialOrder(copied.historySource!).reverse() };
    const rebound = registry.retarget(copied.id, selected, actor, { remoteProjectId: "remote-project", sessionId: "chosen-session" });
    const ready = core.updateProject(copied.id, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=chosen-session", historySource: rebound });
    expect(ready.historySource?.materialOrder).toEqual(["history:image:1", "history:image:0"]);
    expect(historySourceMatches(ready.historySource!, ready.platformUrl)).toBe(true);
    expect(officialJobRouteFailure({ parameters: { platformUrl: ready.platformUrl, conversationHistorySource: ready.historySource } } as any,
      { ...context, avp_session_id: "chosen-session" })).toBeNull();
    expect(() => registry.assert(copied.id, { ...rebound, resultMaterialId: 43 }, actor)).toThrow();
    expect(() => registry.retarget(copied.id, rebound, actor, { remoteProjectId: "another-project", sessionId: "session" })).toThrow();
    expect(core.listJobs()).toHaveLength(0); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(h.callTool.mock.calls.filter(([name]) => name === "blue_exec_api").map(([,args]) => args.api_code)).toEqual(["material_list", "material_detail"]);
  });
  it("treats repeated copies of one opaque selection as the same local draft, even after the user edits it", async () => {
    const h = harness(), preview = await h.official.prepareResultHistoryEdit("all-result");
    const draft = h.official.copyResultHistoryEdit(preview.selectionId);
    core.updateProject(draft.id, { prompt: "用户已修改" });
    expect(h.official.copyResultHistoryEdit(preview.selectionId).prompt).toBe("用户已修改"); expect(core.listProjects()).toHaveLength(2);
  });
  it("keeps an actual old source session without treating it as a generation destination", async () => {
    const h = harness(); h.state.snapshot.avp_session_id = "old-website-session";
    const p = await h.official.prepareResultHistoryEdit("all-result"), draft = h.official.copyResultHistoryEdit(p.selectionId);
    expect(draft.historySource?.sessionId).toBe("old-website-session"); expect(draft.historySource?.needsTargetSelection).toBe(true);
    expect(new URL(draft.platformUrl).searchParams.get("sessionId")).toBeNull();
  });
  it("requires review only for genuinely missing switches, preserving explicit false values", async () => {
    const h = harness(); delete h.state.snapshot.auto_portrait_audit; delete h.state.snapshot.tools;
    const p = await h.official.prepareResultHistoryEdit("all-result");
    expect(p.entry.editWarnings).toHaveLength(2); expect(p.entry.settings).toMatchObject({ networkEnabled: true, autoPortraitAudit: true, draftMode: false });
    expect(() => h.official.copyResultHistoryEdit(p.selectionId)).toThrow("确认"); expect(core.listProjects()).toHaveLength(1);
    expect(h.official.copyResultHistoryEdit(p.selectionId, true).networkEnabled).toBe(true);
  });
  it.each(["wrong-member", "wrong-project", "missing", "duplicate", "wrong-detail-id", "wrong-kind", "uploaded", "conflicting-generated", "wrong-snapshot-project", "bad-source-session", "missing-material-id", "unsupported-tools", "missing-duration", "changed-contract"])("does not invent a plan when %s", async scenario => {
    const h = harness();
    if (scenario === "wrong-member") h.state.memberId = 43;
    if (scenario === "wrong-project") h.state.memberProject = "other-project";
    if (scenario === "missing") h.state.membershipCount = 0;
    if (scenario === "duplicate") h.state.membershipCount = 2;
    if (scenario === "wrong-detail-id") h.state.responseId = 43;
    if (scenario === "wrong-kind") h.state.responseKind = "image";
    if (scenario === "uploaded") h.state.generated = false;
    if (scenario === "conflicting-generated") h.state.memberGenerated = false;
    if (scenario === "wrong-snapshot-project") h.state.snapshot.project_id = "other-project";
    if (scenario === "bad-source-session") h.state.snapshot.avp_session_id = { invalid: true };
    if (scenario === "missing-material-id") delete h.state.snapshot.image[0].material_id;
    if (scenario === "unsupported-tools") h.state.snapshot.tools = [{ type: "unadapted" }];
    if (scenario === "missing-duration") delete h.state.snapshot.duration;
    if (scenario === "changed-contract") h.state.schemaChanged = true;
    const before = core.listProjects();
    await expect(h.official.prepareResultHistoryEdit("all-result")).rejects.toThrow();
    expect(core.listProjects()).toEqual(before); expect(core.listJobs()).toEqual([]); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it.each(["actor", "project", "logout", "asset", "expiry"])("rejects a stale selection after %s changes", async scenario => {
    const h = harness(), p = await h.official.prepareResultHistoryEdit("all-result");
    if (scenario === "actor") h.state.clientId = "different-client";
    if (scenario === "logout") h.state.connected = false;
    if (scenario === "project") core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=other-project&sessionId=other" });
    if (scenario === "asset") db.db.prepare("UPDATE platform_results SET output_url=? WHERE id=?").run("https://media.example/changed.mp4", "all-result");
    if (scenario === "expiry") vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60_000);
    expect(() => h.official.copyResultHistoryEdit(p.selectionId)).toThrow(); expect(core.listProjects()).toHaveLength(1);
  });
  it("discards detail readback if the target changed during the request", async () => {
    const h = harness(); h.state.afterDetail = () => core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=new" });
    await expect(h.official.prepareResultHistoryEdit("all-result")).rejects.toThrow(); expect(core.listProjects()).toHaveLength(1);
  });
  it("reports genuinely missing official and local snapshots without borrowing workbench defaults", async () => {
    const h = harness(); h.state.snapshot = null;
    await expect(h.official.prepareResultHistoryEdit("all-result")).rejects.toMatchObject({ code: "RESULT_HISTORY_SNAPSHOT_MISSING" });
    expect(core.getProject(projectId).prompt).toContain("不应被覆盖"); expect(core.listProjects()).toHaveLength(1);
  });
  it("recovers a task-only MCP result from its exact accepted local request when the official event snapshot is null", async () => {
    const h = harness(); h.state.snapshot = null;
    core.updateProject(projectId, { mode: "text-to-video", prompt: "真实原任务提示词", smartBalance: false });
    const job = core.submitGeneration(projectId);
    core.recordJobExecutionState(job.id, { executionEngine: "official-mcp" });
    core.recordJobExecutionState(job.id, { officialReceipt: { taskId: 901, projectId: context.project_id, contextSessionId: "remote-session", conversationScope: "pro-local" },
      officialAttempt: { state: "accepted", actor, projectId: context.project_id, sessionId: "remote-session", body: { model_variant: "seedance:text2video", prompt: "真实原任务提示词" } },
      officialOutputs: [{ url: h.state.output, mediaKind: "video" }] }, { status: "completed", outputUrl: h.state.output, platformTaskId: "official:901" });
    core.updateProject(projectId, { prompt: "现在的工作台内容绝不能混入" });
    const preview = await h.official.prepareResultHistoryEdit("all-result");
    expect(preview.entry.source).toMatchObject({ localJobId: job.id, resultMaterialId: 42, eventId: "" });
    expect(h.official.copyResultHistoryEdit(preview.selectionId).prompt).toBe("真实原任务提示词");
    expect(core.listJobs()).toHaveLength(1); expect(h.runtime.upload).not.toHaveBeenCalled();
    h.state.clientId = "someone-else";
    await expect(h.official.prepareResultHistoryEdit("all-result")).rejects.toThrow();
  });
});
