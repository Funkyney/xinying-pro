import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { parseOfficialTaskResult } from "../src/main/official-mcp/results";
import { JobWorker } from "../src/main/job-worker";
import { context, job, model, properties, normalizedOfficialGenerationInput } from "./official-mcp-fixture";
import { invalidOfficialTargets, legacyOfficialTarget } from "./official-target-fixture";

// Minimal task_detail projection freshly checked read-only on 2026-11-28.
// These are fixtures, not real platform tasks, identities, URLs or charges.
const receipt = { taskId: 201, eventId: 101, projectId: context.project_id, sessionId: context.avp_session_id };
const running = { status: "running" as const, platformTaskId: "official:201", message: "accepted" };
const artifact = (patch: Record<string, any> = {}) => ({ state: "ready", media_type: "video", url: "https://media.example/original.mp4", ...patch });
const detail = (patch: Record<string, any> = {}) => ({ data: [{ task_id: 201, event_id: 101, status: "SUCCESS", artifacts: [artifact()], ...patch }] });

describe("normalized official generation artifacts", () => {
  it("uses normalized video originals, never input/preview or generic status URLs", () => {
    const parsed = parseOfficialTaskResult(job(), receipt, detail({ output_video: "https://media.example/preview.mp4", result: { preview_url: "https://media.example/preview.mp4" }, input_params: { image: ["https://media.example/input.png"] } }), running);
    expect(parsed).toMatchObject({ outcome: { status: "completed", outputUrl: "https://media.example/original.mp4" }, outputs: [{ url: "https://media.example/original.mp4", mediaKind: "video" }] });
  });
  it("does not call SUCCESS complete while original delivery is pending", () => {
    expect(parseOfficialTaskResult(job(), receipt, detail({ artifacts: [artifact(), artifact({ state: "pending", url: "" })] }), running)).toMatchObject({ outcome: { status: "running", progressLabel: expect.stringContaining("原视频仍在准备") } });
  });
  it("preserves every ready original and explicitly reports partial failures", () => {
    const parsed = parseOfficialTaskResult(job(), receipt, detail({ artifacts: [artifact(), artifact({ url: "https://media.example/original-2.mov" }), artifact({ state: "failed", url: null })] }), running);
    expect(parsed.outputs).toHaveLength(2); expect(parsed.outcome).toMatchObject({ status: "completed", message: expect.stringContaining("另有产物失败") });
  });
  it.each(["FAIL", "FAILED", "CANCELED", "CANCELLED"])("preserves terminal %s without making a replacement", status => {
    expect(parseOfficialTaskResult(job(), receipt, detail({ status }), running)).toMatchObject({ outcome: { status: "failed" } });
  });
  it("displays the documented normalized automatic portrait-review failure instead of an ambiguous generic red error", () => {
    const parsed = parseOfficialTaskResult(job(), receipt, detail({ status: "FAIL", artifacts: [],
      error: { code: "unknown", message: "自动图片人像审核失败，请前往角色库查看具体原因" } }), running);
    expect(parsed.outcome).toMatchObject({ status: "failed", code: "PLATFORM_TASK_FAILED", message: expect.stringContaining("自动图片人像审核失败") });
    expect(parsed.outcome.message).toContain("未重新生成");
  });
  it("recognizes the exact legacy portrait failure without echoing arbitrary raw vendor text", () => {
    expect(parseOfficialTaskResult(job(), receipt, detail({ status: "FAIL", err_msg: "自动图片人像审核失败，请前往角色库查看具体原因" }), running).outcome.message).toContain("自动图片人像审核失败");
    expect(parseOfficialTaskResult(job(), receipt, detail({ status: "FAIL", err_msg: "raw internal database payload" }), running).outcome.message).not.toContain("raw internal");
  });
  it.each(["Bearer secret-value", "https://private.example/signed?token=abc", "C:\\Users\\private\\input.png", "<script>bad</script>", "raw\nheaders", "api_key=abc", "/home/private/file", "x".repeat(513)])("does not expose sensitive, raw or oversized normalized failure text %#", message => {
    const parsed = parseOfficialTaskResult(job(), receipt, detail({ status: "FAIL", error: { code: "unknown", message } }), running);
    expect(parsed.outcome.message).not.toContain(message);
    expect(parsed.outcome.message).toContain("未返回可安全展示");
  });
  it("does not confuse a known cancellation with generation failure or expose errors before task identity validation", () => {
    expect(parseOfficialTaskResult(job(), receipt, detail({ status: "CANCELLED" }), running).outcome.message).toContain("已取消");
    expect(() => parseOfficialTaskResult(job(), receipt, detail({ task_id: 999, status: "FAIL", error: { code: "unknown", message: "other task" } }), running)).toThrow("原任务");
  });
  it("does not invent a usable result when every artifact failed", () => {
    expect(parseOfficialTaskResult(job(), receipt, detail({ artifacts: [artifact({ state: "failed", url: null })] }), running)).toMatchObject({ outcome: { status: "failed" } });
  });
  it.each(["NEW", "WAITING", "PROCESSING", "RUNNING"])("keeps %s as running without claiming artifacts", status => {
    expect(parseOfficialTaskResult(job(), receipt, detail({ status, artifacts: null }), running)).toEqual({ outcome: running });
  });
  it.each([
    detail({ task_id: "201" }), detail({ event_id: 999 }), { data: [] }, { data: [detail().data[0], detail().data[0]] },
    detail({ status: null }), detail({ status: "SOMETHING_NEW" }), detail({ artifacts: null }), detail({ artifacts: [] }),
    detail({ artifacts: Array.from({ length: 101 }, () => artifact()) }),
    detail({ artifacts: [null] }), detail({ artifacts: [artifact({ state: "preview" })] }),
    detail({ artifacts: [artifact({ media_type: "image" })] }), detail({ artifacts: [artifact({ media_type: "audio" })] }),
    detail({ artifacts: [artifact({ url: "" })] }), detail({ artifacts: [artifact({ url: "http://media.example/a.mp4" })] }),
    detail({ artifacts: [artifact({ url: "https://user:secret@media.example/a.mp4" })] }),
  ])("rejects mismatched, unknown or unverifiable result contract %#", response => {
    expect(() => parseOfficialTaskResult(job(), receipt, response, running)).toThrow();
  });
  it("applies the same original-only contract to images", () => {
    const task = job(); task.parameters.mode = "image-generation";
    expect(parseOfficialTaskResult(task, receipt, detail({ artifacts: [artifact({ media_type: "image", url: "https://media.example/original.png" })] }), running)).toMatchObject({ outputs: [{ mediaKind: "image" }] });
    expect(() => parseOfficialTaskResult(task, receipt, detail(), running)).toThrow();
  });
  it("preserves dimensions separately for every image artifact without copying input or preview sizes", () => {
    const task = job(); task.parameters.mode = "image-generation";
    const parsed = parseOfficialTaskResult(task, receipt, detail({ artifacts: [
      artifact({ media_type: "image", url: "https://media.example/1.png", width: 2048, height: 1152 }),
      artifact({ media_type: "image", url: "https://media.example/2.png", width: 1024, height: 1536 }),
      artifact({ media_type: "image", url: "https://media.example/3.png", width: "4096", height: 4096 }),
    ] }), running);
    expect(parsed.outputs).toEqual([{ url: "https://media.example/1.png", mediaKind: "image", width: 2048, height: 1152 }, { url: "https://media.example/2.png", mediaKind: "image", width: 1024, height: 1536 }, { url: "https://media.example/3.png", mediaKind: "image" }]);
  });
  it.each([[2160, 3840], [3840, 2160], [2880, 2880]])("accepts verified 4K draft-upgrade dimensions %s × %s", (width, height) => {
    const task = job(); task.parameters.draftUpgrade = { resolution: "4k" };
    expect(parseOfficialTaskResult(task, receipt, detail({ artifacts: [artifact({ width, height })] }), running).outcome.status).toBe("completed");
  });
  it.each([[undefined, undefined], [1920, 1080], [480, 854], [2160.5, 3840], [0, 3840]])("does not label unverifiable or preview dimensions %s × %s as upgraded 4K", (width, height) => {
    const task = job(); task.parameters.draftUpgrade = { resolution: "4k" };
    expect(() => parseOfficialTaskResult(task, receipt, detail({ artifacts: [artifact({ width, height })] }), running)).toThrow("尺寸可核实");
  });
  it("validates 1080p delivery independently of the 4K tier", () => {
    const task = job(); task.parameters.draftUpgrade = { resolution: "1080p" };
    expect(parseOfficialTaskResult(task, receipt, detail({ artifacts: [artifact({ width: 1080, height: 1920 })] }), running).outcome.status).toBe("completed");
    expect(() => parseOfficialTaskResult(task, receipt, detail({ artifacts: [artifact({ width: 720, height: 1280 })] }), running)).toThrow("尺寸可核实");
  });
});

describe("accepted result queries pinned to their original context", () => {
  let temporary: string, db: XinyingDatabase, core: XinyingService;
  beforeEach(() => { temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-official-results-")); const paths = createAppPaths(temporary); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); db.close(); if (path.dirname(temporary) === os.tmpdir() && path.basename(temporary).startsWith("xinying-official-results-")) fs.rmSync(temporary, { recursive: true, force: true }); });
  const selected = () => JSON.parse((db.db.prepare("SELECT value_json FROM settings WHERE key = 'official_mcp_context_v1'").get() as any).value_json);
  const select = (value: unknown) => db.db.prepare("UPDATE settings SET value_json = ? WHERE key = 'official_mcp_context_v1'").run(JSON.stringify(value));
  const other = { ...context, context_ref: "another-project-context", project_id: "another-project", avp_session_id: "another-session", project_name: "另一项目" };
  function harness() {
    let client = "fixture-client", connected = true, creates = 0, queries = 0;
    let reply: Record<string, any> = detail(), remote: any = context;
    let onContext: (() => void) | undefined, onDocs: (() => void) | undefined, onQuery: (() => void) | undefined;
    const oauth = { store: { available: () => true, read: () => connected ? { clientId: client } : null }, connecting: false };
    const runtime = { available: vi.fn(async () => true), upload: vi.fn(), install: vi.fn() };
    const callTool = vi.fn(async (name: string, args: Record<string, any> = {}) => {
      if (name === "get_current_context") { onContext?.(); return { active_context: remote }; }
      if (name === "blue_query_api_docs") { onDocs?.(); return { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { properties: args.api_code === "model_list" ? { select_tag_list: {} } : args.api_code === "task_detail" ? { project_id: {}, task_ids: {} } : properties } } }; }
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: [model] } };
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") {
        expect(core.getJob(task.id).parameters.officialAttempt).toMatchObject({ contextRef: context.context_ref, state: "sending" });
        creates++; return { data: { id: 100 + creates, data: { base_task_id: 200 + creates, project_id: context.project_id, avp_session_id: context.avp_session_id,
          task_data: { input_params: normalizedOfficialGenerationInput(args.body) } } } };
      }
      if (name === "blue_exec_api" && args.api_code === "task_detail") { queries++; onQuery?.(); return reply; }
      throw Error(`Unexpected fixture tool ${name}:${args.api_code}`);
    });
    const official = new OfficialMcpService(core, oauth as any, runtime as any, { callTool, reset: vi.fn() });
    const web = { submitGeneration: vi.fn(), inspectGenerationJobs: vi.fn() };
    const worker = new JobWorker(core, official);
    const project = core.createProject({ name: "原任务项目", prompt: "  原始提示词\n", modelName: model.model_name, mode: "text-to-video", duration: 5, resolution: "720p", smartBalance: true, networkEnabled: false,
      platformWorkspaceId: "fixture-space", platformProjectId: "fixture-catalog", platformUrl: `https://blueaivideo.com/avpAgent?projectId=${context.project_id}&sessionId=${context.avp_session_id}` });
    const task = core.submitGeneration(project.id);
    return { official, worker, web, runtime, callTool, project, task, client: (value: string) => { client = value; }, disconnect: () => { connected = false; }, remote: (value: any) => { remote = value; }, reply: (value: any) => { reply = value; },
      contextHook: (fn: () => void) => { onContext = fn; }, docsHook: (fn: () => void) => { onDocs = fn; }, queryHook: (fn: () => void) => { onQuery = fn; }, counts: () => ({ creates, queries }) };
  }
  async function accepted(h: ReturnType<typeof harness>) { await (h.worker as any).processQueue(); core.updateJob(h.task.id, { lastCheckedAt: new Date(Date.now() - 20_000).toISOString() }); return core.getJob(h.task.id); }
  it.each(invalidOfficialTargets)("rejects an invalid $name result snapshot locally without new remote reads", async ({ url }) => {
    const h = harness(); await accepted(h);
    const task = legacyOfficialTarget(core, h.task.id, url), before = core.getProject(h.project.id);
    h.callTool.mockClear();
    expect(h.official.canInspectInBackground(task)).toBe(false);
    await expect(h.official.inspect(task)).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect(h.callTool).not.toHaveBeenCalled(); expect(core.getJob(task.id)).toEqual(task);
    expect(core.getProject(h.project.id)).toEqual(before); expect(h.counts()).toEqual({ creates: 1, queries: 0 });
  });
  it("stores the exact observed context before dispatch and retains it on acceptance", async () => {
    const h = harness(), task = await accepted(h);
    expect(task.parameters.officialAttempt).toMatchObject({ contextRef: context.context_ref, projectId: context.project_id, sessionId: context.avp_session_id, state: "accepted" });
    expect(h.counts()).toEqual({ creates: 1, queries: 0 });
  });
  it("persists a specific official failure into the task and events, without retrying an accepted generation", async () => {
    const h = harness(); await accepted(h);
    h.reply(detail({ status: "FAIL", artifacts: [], error: { code: "unknown", message: "自动图片人像审核失败，请前往角色库查看具体原因" } }));
    await (h.worker as any).monitorRunning();
    expect(core.getJob(h.task.id)).toMatchObject({ status: "failed", errorCode: "PLATFORM_TASK_FAILED", retryCount: 0,
      errorMessage: expect.stringContaining("自动图片人像审核失败"), parameters: { officialReceipt: { taskId: 201 } } });
    expect(core.listJobEvents(h.task.id).at(-1)).toMatchObject({ code: "PLATFORM_TASK_FAILED", message: expect.stringContaining("自动图片人像审核失败") });
    await (h.worker as any).processQueue(); expect(h.counts()).toEqual({ creates: 1, queries: 1 });
  });
  it("collects an old project's video after selection changes without rebinding the selected context or draft", async () => {
    const h = harness(); await accepted(h); select(other);
    const draft = core.updateProject(h.project.id, { prompt: "后来正在编辑的新草稿", platformUrl: h.project.platformUrl.replace(context.avp_session_id, "later-workbench-session") });
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("NO DOWNLOAD"); })); h.callTool.mockClear();
    expect(h.official.canInspectInBackground(core.getJob(h.task.id))).toBe(true);
    await (h.worker as any).monitorRunning();
    expect(core.getJob(h.task.id)).toMatchObject({ status: "completed", outputUrl: "https://media.example/original.mp4", outputPath: null });
    expect(core.listResults(h.project.id)).toMatchObject([{ mediaKind: "video", outputUrl: "https://media.example/original.mp4" }]);
    expect(selected()).toEqual(other); expect(core.getProject(h.project.id)).toEqual(draft);
    expect(h.callTool).toHaveBeenCalledWith("get_current_context", { context_ref: context.context_ref });
    expect(h.callTool).toHaveBeenCalledWith("blue_exec_api", { api_code: "task_detail", context_ref: context.context_ref, body: { project_id: context.project_id, task_ids: [201] } });
    expect(h.callTool.mock.calls.some(([name, args]) => name === "switch_context" || name === "browse_contexts" || args.api_code === "task_status")).toBe(false);
    expect(fetch).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.web.inspectGenerationJobs).not.toHaveBeenCalled(); expect(h.counts()).toEqual({ creates: 1, queries: 1 });
  });
  it("also works after service restart and keeps each original video independently exportable", async () => {
    const h = harness(); await accepted(h); select(other);
    h.reply(detail({ artifacts: [artifact({ url: "https://test.bluemediacdn.com/original.mp4" }), artifact({ url: "https://test.bluemediacdn.com/original-two.mov" })] }));
    const official = new OfficialMcpService(core, { store: { available: () => true, read: () => ({ clientId: "fixture-client" }) }, connecting: false } as any, h.runtime as any, { callTool: h.callTool, reset: vi.fn() });
    const worker = new JobWorker(core, official);
    await worker.refreshGenerationJobs([h.task.id]);
    const results = core.listResults(h.project.id); expect(results).toHaveLength(2); expect(results.every(result => result.mediaKind === "video")).toBe(true);
    const firstBytes = Buffer.from("\x00\x00\x00\x18ftypisomFIRST ORIGINAL VIDEO"), secondBytes = Buffer.from("\x00\x00\x00\x18ftypqt  SECOND ORIGINAL VIDEO");
    const fetch = vi.fn(async (url: unknown) => new Response(String(url).endsWith("two.mov") ? secondBytes : firstBytes)); vi.stubGlobal("fetch", fetch);
    const second = results.find(result => result.outputUrl?.endsWith("two.mov"))!, first = results.find(result => result.id === `job:${h.task.id}`)!;
    expect(second.name.endsWith(".mov")).toBe(true);
    await core.exportResult(second.id, path.join(temporary, "second.mov"));
    await core.exportResult(first.id, path.join(temporary, "first.mp4"));
    expect(fs.readFileSync(path.join(temporary, "second.mov"))).toEqual(secondBytes);
    expect(fs.readFileSync(path.join(temporary, "first.mp4"))).toEqual(firstBytes);
    expect(h.counts()).toEqual({ creates: 1, queries: 1 }); expect(selected()).toEqual(other);
  });
  it.each([null, other, { ...context, context_ref: "rotated-unknown-reference" }, { ...context, mode: "runner" }])("does not substitute a missing or changed original remote context %#", async remote => {
    const h = harness(), task = await accepted(h); select(other); h.remote(remote); h.callTool.mockClear();
    await expect(h.official.inspect(task)).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect(h.counts()).toEqual({ creates: 1, queries: 0 }); expect(selected()).toEqual(other); expect(core.listResults()).toHaveLength(0);
    expect(h.callTool).toHaveBeenCalledExactlyOnceWith("get_current_context", { context_ref: context.context_ref });
  });
  it.each(["different-client", "disconnected"])("rejects %s before a result query, even an explicit refresh", async identity => {
    const h = harness(), task = await accepted(h); h.callTool.mockClear();
    if (identity === "disconnected") h.disconnect(); else h.client(identity);
    expect(h.official.canInspectInBackground(task)).toBe(false); await expect(h.official.inspect(task)).rejects.toThrow();
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.counts().queries).toBe(0);
  });
  it("keeps legacy tasks current-context-only without guessing the lost reference", async () => {
    const h = harness(); await accepted(h);
    const attempt = { ...(core.getJob(h.task.id).parameters.officialAttempt as any) }; delete attempt.contextRef;
    const task = core.recordJobExecutionState(h.task.id, { officialAttempt: attempt });
    expect(h.official.canInspectInBackground(task)).toBe(true);
    select(other); h.callTool.mockClear(); expect(h.official.canInspectInBackground(task)).toBe(false);
    await expect(h.official.inspect(task)).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" }); expect(h.callTool).not.toHaveBeenCalled();
    select(context); await h.worker.refreshGenerationJobs([task.id]); expect(core.getJob(task.id).status).toBe("completed");
  });
  it.each(["projectId", "sessionId", "actor", "state", "contextRef"])("does not read a damaged %s receipt scope", async key => {
    const h = harness(); await accepted(h);
    const attempt = { ...(core.getJob(h.task.id).parameters.officialAttempt as any), [key]: key === "contextRef" ? "" : "not-original" };
    const task = core.recordJobExecutionState(h.task.id, { officialAttempt: attempt }); h.callTool.mockClear();
    expect(h.official.canInspectInBackground(task)).toBe(false); await expect(h.official.inspect(task)).rejects.toThrow(); expect(h.callTool).not.toHaveBeenCalled();
  });
  it.each(["platformTaskId", "platformExecutionId"])("rejects a mismatched local %s before remote access", async field => {
    const h = harness(); await accepted(h); const task = core.updateJob(h.task.id, { [field]: "another-task" }); h.callTool.mockClear();
    expect(h.official.canInspectInBackground(task)).toBe(false); await expect(h.official.inspect(task)).rejects.toMatchObject({ code: "OFFICIAL_TASK_MISMATCH" }); expect(h.callTool).not.toHaveBeenCalled();
  });
  it.each(["context", "docs", "query"])("discards late data if the original connection changes during %s", async phase => {
    const h = harness(), task = await accepted(h), change = () => h.client("new-client");
    if (phase === "context") h.contextHook(change); else if (phase === "docs") h.docsHook(change); else h.queryHook(change);
    await expect(h.official.inspect(task)).rejects.toMatchObject({ code: "OFFICIAL_RESULT_IDENTITY_MISMATCH" });
    expect(core.getJob(task.id).parameters.officialOutputs).toBeUndefined(); expect(core.getJob(task.id).status).toBe("running"); expect(core.listResults()).toHaveLength(0);
    expect(h.counts()).toEqual({ creates: 1, queries: phase === "query" ? 1 : 0 });
  });
  it("discards a late result after cancellation without attaching outputs or changing the cancellation", async () => {
    const h = harness(), task = await accepted(h); h.queryHook(() => core.updateJob(task.id, { status: "cancelled" }));
    await expect(h.official.inspect(task)).rejects.toThrow(); expect(core.getJob(task.id)).toMatchObject({ status: "cancelled" }); expect(core.getJob(task.id).parameters.officialOutputs).toBeUndefined();
  });
  it("discards a response after the original receipt changes during the query", async () => {
    const h = harness(), task = await accepted(h);
    h.queryHook(() => core.recordJobExecutionState(task.id, { officialReceipt: { ...receipt, eventId: 888 } }));
    await expect(h.official.inspect(task)).rejects.toMatchObject({ code: "OFFICIAL_RESULT_CHANGED" });
    expect(core.getJob(task.id).parameters.officialOutputs).toBeUndefined(); expect(core.listResults()).toHaveLength(0);
  });
  it.each(["operation", "project_id", "task_ids"])("refuses incompatible task_detail %s documentation before execution", async key => {
    const h = harness(), task = await accepted(h), original = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      const value = await original(name, args);
      if (name === "blue_query_api_docs" && args.api_code === "task_detail") {
        if (key === "operation") value.data.operation = "create";
        else delete value.data.request_schema.properties[key];
      }
      return value;
    });
    await expect(h.official.inspect(task)).rejects.toMatchObject({ code: "OFFICIAL_RESULT_QUERY_UNSUPPORTED" });
    expect(h.counts()).toEqual({ creates: 1, queries: 0 }); expect(core.listResults()).toHaveLength(0);
  });
  it("leaves original delivery pending and never switches to generic status or a browser", async () => {
    const h = harness(); await accepted(h); h.reply(detail({ artifacts: [artifact({ state: "pending", url: null })] }));
    await h.worker.refreshGenerationJobs([h.task.id]); expect(core.getJob(h.task.id)).toMatchObject({ status: "running", progressLabel: expect.stringContaining("原视频仍在准备") });
    expect(core.listResults()).toHaveLength(0); expect(h.counts()).toEqual({ creates: 1, queries: 1 });
  });
});
