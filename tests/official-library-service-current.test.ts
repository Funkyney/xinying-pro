import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { officialRejection } from "../src/main/official-mcp/rejection";
import { validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import type { JsonObject } from "../src/main/official-mcp/transport";
import { context } from "./official-mcp-fixture";

const readFixture = (name: string) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const materialDocument = readFixture("official-material-list-20261216.json");
const sessionDocument = readFixture("official-session-material-membership-20261216.json");
const item = (id: number, kind = "video", extra = {}): JsonObject => ({ material_id: id, material_type: kind,
  project_id: context.project_id, material_name: `Synthetic ${id}`, cdn_url: `https://blueai-video-global.bluemediacdn.com/synthetic/${id}.${kind === "image" ? "png" : "mp4"}?signature=keep%2Fexact`, ...extra });
const record = (event: number, ids: number[], kind: "image" | "video" = "image"): JsonObject => ({ event_id: event, task_status: "SUCCESS",
  badcase_feedback_status: { is_feedback: false }, task_create_parmas: { project_id: context.project_id, avp_session_id: context.avp_session_id },
  [kind === "image" ? "txt2img_result" : "img2video_result"]: { base_task_id: event + 100, base_task_status: "SUCCESS", material_ids: ids,
    prompt: `Synthetic exact prompt ${event}`, create_time: "2026-12-16T00:30:00Z",
    result: { [kind === "image" ? "images" : "videos"]: [], attachments: [{ material_id: 999, material_type: "image" }] } } });
const history = (records: JsonObject[] = []): JsonObject => ({ code: 0, status: "success", data: { project_id: context.project_id,
  avp_session_id: context.avp_session_id, grouped_records: records, has_more_before: false, has_more: false } });
const temporaryParent = fs.realpathSync(os.tmpdir());
let temporary: string, database: XinyingDatabase, core: XinyingService, projectId: string;

beforeEach(() => {
  temporary = fs.realpathSync(fs.mkdtempSync(path.join(temporaryParent, "xinying-current-library-service-")));
  const paths = createAppPaths(path.join(temporary, "synthetic-data")); database = new XinyingDatabase(paths.databasePath); core = new XinyingService(database, paths);
  projectId = core.createProject({ name: "Synthetic library integration", prompt: "Unchanged synthetic draft", platformProjectId: "synthetic-catalog",
    platformWorkspaceId: "synthetic-team", platformUrl: `https://blueaivideo.com/agentlab?projectId=${context.project_id}&sessionId=${context.avp_session_id}` }).id;
  database.db.prepare("INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), "synthetic-now");
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("No real HTTP is allowed in current library integration tests"); }));
});
afterEach(() => {
  vi.unstubAllGlobals(); vi.restoreAllMocks(); database.close();
  expect(path.dirname(temporary)).toBe(temporaryParent); expect(path.basename(temporary)).toMatch(/^xinying-current-library-service-/);
  expect(fs.lstatSync(temporary).isSymbolicLink()).toBe(false); expect(fs.realpathSync(temporary)).toBe(temporary);
  fs.rmSync(temporary, { recursive: true, force: true });
});

function harness() {
  const state = { connected: true, clientId: "synthetic-library-client", videos: [item(42)], images: [item(50, "image")],
    history: history([record(100, [50]), record(101, [42], "video")]), sessionError: null as unknown,
    failImage: false, afterQuery: (_code: string, _body: JsonObject) => {},
    materialDocuments: [structuredClone(materialDocument)], sessionDocuments: [structuredClone(sessionDocument)] };
  const oauth = { store: { available: () => true, read: () => state.connected ? { clientId: state.clientId } : null }, connecting: false,
    connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() };
  const runtime = { available: vi.fn(() => true), install: vi.fn(), upload: vi.fn() };
  const callTool = vi.fn(async (name: string, args: JsonObject = {}): Promise<JsonObject> => {
    if (name === "get_current_context") return { active_context: context };
    if (name === "blue_query_api_docs") {
      const documents = args.api_code === "material_list" ? state.materialDocuments : args.api_code === "t2v_session_task_query" ? state.sessionDocuments : null;
      if (!documents) throw Error(`Unexpected read document ${args.api_code}`);
      return { data: structuredClone(documents.length > 1 ? documents.shift() : documents[0]) };
    }
    if (name !== "blue_exec_api") throw Error(`Forbidden operation ${name}`);
    if (args.api_code === "t2v_session_task_query") {
      expect(validateOfficialRequest(sessionDocument.request_schema, args.body)).toBeNull();
      if (state.sessionError) throw state.sessionError;
      state.afterQuery(args.api_code, args.body); return structuredClone(state.history);
    }
    if (args.api_code !== "material_list") throw Error(`Forbidden generation/write operation ${args.api_code}`);
    expect(validateOfficialRequest(materialDocument.request_schema, args.body)).toBeNull();
    if (state.failImage && args.body.material_type === "image") throw Error("Synthetic image read failed");
    const rows = args.body.material_type === "video" ? state.videos : state.images, offset = (args.body.page - 1) * args.body.page_size;
    state.afterQuery(args.api_code, args.body);
    return { code: 0, data: { total: rows.length, page: args.body.page, page_size: args.body.page_size,
      has_more: offset + args.body.page_size < rows.length, items: structuredClone(rows.slice(offset, offset + args.body.page_size)) } };
  });
  const official = new OfficialMcpService(core, oauth as any, runtime as any, { callTool, reset: vi.fn() });
  const executions = (code?: string) => callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && (!code || args.api_code === code));
  const documents = (code?: string) => callTool.mock.calls.filter(([name, args]) => name === "blue_query_api_docs" && (!code || args.api_code === code));
  return { official, state, runtime, callTool, executions, documents };
}

describe("current official material library through real service and isolated SQLite", () => {
  it("synchronizes stable project pages of both media, preserving annotations, source dimensions and exact signed originals", async () => {
    const h = harness(); h.state.videos = Array.from({ length: 26 }, (_, index) => item(index + 1,
      "video", { width: 3840, height: 2160, tag_list: ["liked"] }));
    await h.official.syncResults(projectId, "project");
    const first = core.listResults(projectId).find(row => row.officialMaterial?.materialId === 1)!;
    core.markResults([first.id], true); core.setClipMarker(first.id, 1200, true);
    h.state.videos[0] = { ...h.state.videos[0], tag_list: undefined }; delete h.state.videos[0].tag_list;
    await h.official.syncResults(projectId, "project");
    expect(core.getResult(first.id)).toMatchObject({ marked: true, clipMarkersMs: [1200], platformMarked: true, outputUrl: h.state.videos[0].cdn_url,
      officialMaterial: { videoQuality: { resolution: "4k" } } });
    expect(h.executions("material_list").slice(0, 3).map(([, args]) => [args.body.material_type, args.body.page])).toEqual([["video", 1], ["video", 2], ["image", 1]]);
    expect((await h.official.status()).resultLibrarySync).toMatchObject({ projectId, source: "project", state: "complete" });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });

  it("leaves the full old cache and marks unchanged if a later media read fails", async () => {
    const h = harness(); await h.official.syncResults(projectId, "project");
    const first = core.listResults(projectId)[0]; core.markResults([first.id], true);
    const before = core.listResults(projectId), draft = core.getProject(projectId);
    h.state.videos = [item(9999)]; h.state.failImage = true;
    await expect(h.official.syncResults(projectId, "project")).rejects.toThrow("Synthetic image read failed");
    expect(core.listResults(projectId)).toEqual(before); expect(core.getProject(projectId)).toEqual(draft);
    expect((await h.official.status()).resultLibrarySync).toBeUndefined();
  });

  it("downloads the original exactly as returned rather than inventing a quality URL or using a cover", async () => {
    const h = harness(); h.state.videos = [item(42, "video", { post_cdn_url: "https://example.invalid/preview.jpg" })];
    await h.official.syncResults(projectId, "project");
    const result = core.listResults(projectId).find(row => row.mediaKind === "video")!, original = Buffer.from("\x00\x00\x00\x18ftypisomsynthetic original");
    const fetcher = vi.fn(async () => new Response(original, { headers: { "content-type": "video/mp4" } })); vi.stubGlobal("fetch", fetcher);
    const target = path.join(temporary, "synthetic-original.mp4"); await core.exportResult(result.id, target);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(new URL(h.state.videos[0].cdn_url), expect.objectContaining({ credentials: "omit", redirect: "manual" }));
    expect(fs.readFileSync(target)).toEqual(original); expect(core.getResult(result.id).outputUrl).toBe(h.state.videos[0].cdn_url);
  });

  it("proves personal membership from SUCCESS material_ids, includes all outputs, and intersects the project rather than attachments or other sessions", async () => {
    const h = harness(); h.state.videos = [item(42), item(43)]; h.state.images = [item(50, "image"), item(51, "image"), item(999, "image"), item(888, "image")];
    h.state.history = history([record(100, [50, 51]), record(101, [42], "video")]);
    await h.official.syncResults(projectId, "personal");
    const rows = core.listResults(projectId);
    expect(rows.map(row => row.officialMaterial?.materialId).sort()).toEqual([42, 50, 51]);
    expect(rows.every(row => row.source === "personal" && row.officialMaterial?.sessionId === context.avp_session_id)).toBe(true);
    expect(rows.filter(row => row.mediaKind === "image").map(row => row.prompt)).toEqual(["Synthetic exact prompt 100", "Synthetic exact prompt 100"]);
    expect(h.executions("t2v_session_task_query")[0][1].body).toEqual({ project_id: context.project_id, avp_session_id: context.avp_session_id, only_show_success: true });
    expect(h.executions().every(([, args]) => ["t2v_session_task_query", "material_list"].includes(args.api_code))).toBe(true);
  });

  it("reports partial membership when some successful outputs are missing from project materials, while preserving old marked results and not inventing siblings", async () => {
    const h = harness(); await h.official.syncResults(projectId, "personal");
    const oldVideo = core.listResults(projectId).find(row => row.officialMaterial?.materialId === 42)!;
    core.markResults([oldVideo.id], true); core.setClipMarker(oldVideo.id, 1200, true); const preserved = core.getResult(oldVideo.id);
    h.state.history = history([record(100, [50, 51, 52]), record(101, [42], "video")]);
    h.state.videos = [item(99)]; h.state.images = [item(50, "image"), item(51, "image"), item(999, "image")];
    h.callTool.mockClear(); await h.official.syncResults(projectId, "personal");
    const rows = core.listResults(projectId), feedback = (await h.official.status()).resultLibrarySync;
    expect(rows.map(row => row.officialMaterial?.materialId).sort()).toEqual([42, 50, 51]);
    expect(core.getResult(oldVideo.id)).toEqual(preserved);
    expect(feedback).toMatchObject({ projectId, source: "personal", state: "partial" });
    expect(feedback?.message).toContain("已刷新 2 项"); expect(feedback?.message).toContain("另有 2 项未在项目素材库返回");
    expect(rows.every(row => row.officialMaterial?.sessionId === context.avp_session_id)).toBe(true);
    expect(h.executions().map(([, args]) => args.api_code)).toEqual(["t2v_session_task_query", "material_list", "material_list"]);
    expect(core.listJobs()).toEqual([]); expect(h.runtime.upload).not.toHaveBeenCalled();
  });

  it("handles only exact API_DEPENDENCY_UNMET as local-only refresh, never creating a task or substituting all-project assets", async () => {
    const h = harness(); await h.official.syncResults(projectId, "personal");
    const old = core.listResults(projectId), originalIds = old.map(row => row.id); core.markResults([old[0].id], true);
    core.updateProject(projectId, { mode: "text-to-video", resolution: "720p", duration: 5 });
    const queued = core.submitGeneration(projectId);
    core.recordJobExecutionState(queued.id, { executionEngine: "official-mcp" });
    core.recordJobExecutionState(queued.id, { officialReceipt: { taskId: 901, eventId: 801, projectId: context.project_id, sessionId: context.avp_session_id },
      officialAttempt: { state: "accepted", actor: "a".repeat(64), projectId: context.project_id, sessionId: context.avp_session_id } },
    { status: "completed", platformTaskId: "official:901", outputUrl: "https://example.invalid/local-only-confirmed.mp4" });
    h.state.sessionError = officialRejection({ error: { code: "API_DEPENDENCY_UNMET" } }, "blue_exec_api", "t2v_session_task_query");
    expect(h.state.sessionError).toMatchObject({ code: "OFFICIAL_MCP_REJECTED", details: { officialFailure: { reason: "dependency", serverCode: "API_DEPENDENCY_UNMET" } } });
    h.callTool.mockClear(); await h.official.syncResults(projectId, "personal");
    const rows = core.listResults(projectId);
    expect(originalIds.every(id => rows.some(row => row.id === id))).toBe(true);
    expect(rows.some(row => row.jobId === queued.id)).toBe(true); expect(core.getResult(old[0].id).marked).toBe(true);
    expect((await h.official.status()).resultLibrarySync).toMatchObject({ projectId, source: "personal", state: "local-only" });
    expect(h.executions().map(([, args]) => args.api_code)).toEqual(["t2v_session_task_query"]);
    expect(core.listJobs()).toHaveLength(1); expect(h.runtime.upload).not.toHaveBeenCalled();
  });

  it.each(["unknown", "permission", "wrong-session"])("keeps the old cache and fails rather than using local-only for %s", async scenario => {
    const h = harness(); await h.official.syncResults(projectId, "personal"); const before = core.listResults(projectId); h.callTool.mockClear();
    if (scenario === "unknown") h.state.sessionError = officialRejection({ error: { code: "NEW_UNKNOWN_DEPENDENCY" } }, "blue_exec_api", "t2v_session_task_query");
    if (scenario === "permission") h.state.sessionError = officialRejection({ error: { code: "PERMISSION_DENIED" } }, "blue_exec_api", "t2v_session_task_query");
    if (scenario === "wrong-session") h.state.history.data.avp_session_id = "other-session";
    await expect(h.official.syncResults(projectId, "personal")).rejects.toThrow();
    expect(core.listResults(projectId)).toEqual(before); expect(h.executions("material_list")).toHaveLength(0);
    expect(h.documents("t2v_session_task_query")).toHaveLength(0); // The earlier valid doc stays cached; identity/errors do not refresh it.
    expect((await h.official.status()).resultLibrarySync).toBeUndefined();
  });

  it("does not turn a docs-stage dependency rejection into permission to perform a local-only personal sync", async () => {
    const beforeHarness = harness(); await beforeHarness.official.syncResults(projectId, "personal"); const before = core.listResults(projectId);
    const h = harness(), dispatch = h.callTool.getMockImplementation()!;
    const error = officialRejection({ error: { code: "API_DEPENDENCY_UNMET" } }, "blue_query_api_docs", "t2v_session_task_query");
    expect(error.details).toMatchObject({ officialFailure: { stage: "blue_query_api_docs", reason: "dependency", serverCode: "API_DEPENDENCY_UNMET" } });
    h.callTool.mockImplementation(async (name, args = {}) => {
      if (name === "blue_query_api_docs" && args.api_code === "t2v_session_task_query") throw error;
      return dispatch(name, args);
    });
    await expect(h.official.syncResults(projectId, "personal")).rejects.toBe(error);
    expect(core.listResults(projectId)).toEqual(before); expect(h.executions()).toHaveLength(0);
    expect((await h.official.status()).resultLibrarySync).toBeUndefined();
  });

  it("refreshes only an incompatible history document, never the already valid outer material declaration", async () => {
    const h = harness(), first = structuredClone(sessionDocument), second = structuredClone(sessionDocument);
    delete first.request_schema.properties.only_show_success; delete second.request_schema.properties.event_id;
    h.state.sessionDocuments = [first, second, structuredClone(sessionDocument)];
    await expect(h.official.syncResults(projectId, "personal")).rejects.toMatchObject({ code: "OFFICIAL_SESSION_MATERIAL_CONTRACT" });
    expect(h.documents("material_list")).toHaveLength(1); expect(h.documents("t2v_session_task_query")).toHaveLength(2);
    expect(h.executions()).toHaveLength(0); expect(core.listResults(projectId)).toEqual([]);
  });

  it("keeps cached path/quality for omitted original URLs but clears only the pointer when a new original is explicitly returned", async () => {
    const h = harness(); h.state.videos[0] = { ...h.state.videos[0], width: 3840, height: 2160 };
    await h.official.syncResults(projectId, "project");
    const first = core.listResults(projectId).find(row => row.mediaKind === "video")!, original = Buffer.from("\x00\x00\x00\x18ftypisomsynthetic retained original");
    const fetcher = vi.fn(async () => new Response(original, { headers: { "content-type": "video/mp4" } })); vi.stubGlobal("fetch", fetcher);
    await core.exportResult(first.id, path.join(temporary, "preserved-original.mp4"));
    const cached = core.getResult(first.id); expect(cached.outputPath).toBeTruthy();
    h.state.videos = [{ material_id: 42, material_type: "video", project_id: context.project_id, material_name: "URL temporarily omitted" }];
    await h.official.syncResults(projectId, "project");
    expect(core.getResult(first.id)).toMatchObject({ outputPath: cached.outputPath, outputUrl: cached.outputUrl, officialMaterial: { videoQuality: { resolution: "4k" } } });
    h.state.videos = [item(42, "video", { cdn_url: "https://blueai-video-global.bluemediacdn.com/synthetic/new-original.mp4?signature=new" })];
    await h.official.syncResults(projectId, "project");
    const replaced = core.getResult(first.id);
    expect(replaced.outputPath).toBeNull(); expect(replaced.officialMaterial?.videoQuality).toBeUndefined();
    expect(fs.readFileSync(cached.outputPath!)).toEqual(original); expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["account", "disconnect", "project", "session", "context"])("does not show a stale complete notice after %s changes", async change => {
    const h = harness(); await h.official.syncResults(projectId, "project"); expect((await h.official.status()).resultLibrarySync?.state).toBe("complete");
    if (change === "account") h.state.clientId = "another-synthetic-account";
    if (change === "disconnect") h.state.connected = false;
    if (change === "project") core.updateProject(projectId, { platformProjectId: "another-catalog-project" });
    if (change === "session") core.updateProject(projectId, { platformUrl: `https://blueaivideo.com/agentlab?projectId=${context.project_id}&sessionId=other-session` });
    if (change === "context") database.db.prepare("UPDATE settings SET value_json=? WHERE key='official_mcp_context_v1'").run(JSON.stringify({ ...context, avp_session_id: "other-session" }));
    expect((await h.official.status()).resultLibrarySync).toBeUndefined();
  });

  it("refreshes a stale unsupported material declaration once, in the same scope, before reading", async () => {
    const h = harness(), stale = structuredClone(materialDocument); delete stale.response_schema.properties.total;
    h.state.materialDocuments = [stale, structuredClone(materialDocument)];
    await h.official.syncResults(projectId, "project");
    expect(h.documents("material_list")).toHaveLength(2); expect(h.executions("material_list")).toHaveLength(2);
    expect(h.documents().every(([, args]) => args.context_ref === context.context_ref)).toBe(true);
  });

  it("does not retry the read when a refreshed declaration is byte-equivalent to the first one", async () => {
    const h = harness(), dispatch = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args = {}) => {
      const result = await dispatch(name, args);
      if (name === "blue_exec_api" && args.api_code === "material_list") result.data.page = 999;
      return result;
    });
    await expect(h.official.syncResults(projectId, "project")).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_INVALID" });
    expect(h.documents("material_list")).toHaveLength(2); expect(h.executions("material_list")).toHaveLength(1); expect(core.listResults(projectId)).toEqual([]);
  });

  it("refreshes an obsolete session-membership declaration once before personal reads, never bypassing that membership proof", async () => {
    const h = harness(), stale = structuredClone(sessionDocument); delete stale.request_schema.properties.only_show_success;
    h.state.sessionDocuments = [stale, structuredClone(sessionDocument)];
    await h.official.syncResults(projectId, "personal");
    expect(h.documents("t2v_session_task_query")).toHaveLength(2);
    expect(h.executions().map(([, args]) => args.api_code)).toEqual(["t2v_session_task_query", "material_list", "material_list"]);
    expect((await h.official.status()).resultLibrarySync?.state).toBe("complete");
  });

  it("does not refresh an identity conflict or re-query it as a schema problem", async () => {
    const h = harness(); h.state.videos[0].project_id = "another-project";
    await expect(h.official.syncResults(projectId, "project")).rejects.toMatchObject({ code: "OFFICIAL_LIBRARY_INVALID" });
    expect(h.documents("material_list")).toHaveLength(1); expect(h.executions("material_list")).toHaveLength(1); expect(core.listResults(projectId)).toEqual([]);
  });

  it("does not perform a third document fetch when the single refreshed declaration is still unsupported", async () => {
    const h = harness(), stale = structuredClone(materialDocument), other = structuredClone(materialDocument);
    delete stale.response_schema.properties.total; delete other.response_schema.properties.items;
    h.state.materialDocuments = [stale, other, structuredClone(materialDocument)];
    await expect(h.official.syncResults(projectId, "project")).rejects.toThrow();
    expect(h.documents("material_list")).toHaveLength(2); expect(h.executions()).toHaveLength(0);
  });
});
