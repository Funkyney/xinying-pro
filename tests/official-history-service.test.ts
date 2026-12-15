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
import { context, model, properties, normalizedOfficialGenerationInput } from "./official-mcp-fixture";
import { materialDetailDoc, materialDetailResult } from "./official-material-fixture";
import { historyDocument, historyPage, historyRecord } from "./official-history-fixture";
import { portraitDocument, portraitRecord, portraitWindow } from "./official-portrait-fixture";
import type { ConversationHistorySource } from "../src/shared/contracts";
import { pngImageFixture } from "./fixtures/png-image";

describe("official history → mixed re-edit → same official submit engine", () => {
  let temp: string, db: XinyingDatabase, service: XinyingService, projectId: string;
  const actor = crypto.createHash("sha256").update("client").digest("hex");
  beforeEach(() => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-history-test-")); const paths = createAppPaths(temp);
    db = new XinyingDatabase(paths.databasePath); service = new XinyingService(db, paths);
    projectId = service.createProject({ name: "history", prompt: "静止镜头", modelName: model.model_name, mode: "reference-to-video", duration: 5, resolution: "720p", networkEnabled: false,
      platformProjectId: "catalog", platformWorkspaceId: "team", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" }).id;
    db.db.prepare("INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)").run("official_mcp_context_v1", JSON.stringify(context), new Date().toISOString());
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); db.close();
    if (path.dirname(temp) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-history-test-")) throw Error("Unexpected cleanup target");
    fs.rmSync(temp, { recursive: true, force: true }); });
  function harness() {
    const state = { clientId: "client", records: [] as any[], models: [model] as any[], creates: [] as any[], wrongType: false, detailKinds: {} as Record<number, string>,
      taskDetails: [] as any[], afterDetail: () => {}, afterQuery: () => {} };
    const runtime = { available: vi.fn(async () => true), install: vi.fn(), upload: vi.fn(async () => 800 + runtime.upload.mock.calls.length) };
    const oauth = { store: { available: () => true, read: () => ({ clientId: state.clientId }) }, connecting: false, connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() };
    const callTool = vi.fn(async (name: string, args: any = {}) => {
      if (name === "get_current_context") return { active_context: context, user: { uid: 42 } };
      if (name === "create_runtime_lease") return { runtime_endpoint: "https://www.blueaivideo.com/runtime", runtime_lease: "test-only" };
      if (name === "blue_query_api_docs" && args.api_code === "portrait_list") return { data: portraitDocument() };
      if (name === "blue_query_api_docs" && args.api_code === "task_detail") return { data: { api_code: "task_detail", operation: "query",
        request_schema: { type: "object", required: ["project_id", "task_ids"], properties: { project_id: { type: "string" }, task_ids: { type: "array", items: { type: "integer" } } } },
        response_schema: { type: "object", required: ["data"], properties: { data: { type: "array", items: { type: "object" } } } } } };
      if (name === "blue_exec_api" && args.api_code === "portrait_list") return portraitWindow([portraitRecord("authorized-video", { asset_type: "Video", material_type: "video", cdn_url: "https://media.example/authorized.mp4" })]);
      if (name === "blue_query_api_docs") return { data: args.api_code === "material_detail" ? materialDetailDoc() : args.api_code === "t2v_session_task_query" ? historyDocument()
        : { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query", request_schema: { type: "object", properties: args.api_code === "model_list" ? { select_tag_list: {} } : { ...properties, auto_portrait_audit: {}, enhance_video_hd: {}, image_generation_numbers: {} } } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") return { data: { models: state.models } };
      if (name === "blue_exec_api" && args.api_code === "material_detail") return materialDetailResult(args.body.material_id, state.wrongType ? "video" : state.detailKinds[args.body.material_id] ?? "image");
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_query") { state.afterQuery(); return historyPage(state.records); }
      if (name === "blue_exec_api" && args.api_code === "task_detail") { state.afterDetail(); return { code: 0, data: state.taskDetails.filter(task => args.body.task_ids.includes(task.task_id)) }; }
      if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") { state.creates.push(args.body); return { data: { id: null, data: { base_task_id: 200 + state.creates.length, project_id: context.project_id,
        task_data: { input_params: { ...normalizedOfficialGenerationInput(args.body), video_items_ordered: (args.body.video ?? []).map((item: any) => ({ type: item.source_asset_id ? "asset" : "normal", ...item })) } } } } }; }
      throw Error(`Unexpected ${name}/${args.api_code}`);
    });
    return { state, runtime, callTool, official: new OfficialMcpService(service, oauth as any, runtime as any, { callTool, reset: vi.fn() }) };
  }
  const add = (name: string) => { const file = path.join(temp, `${name}.png`); fs.writeFileSync(file, pngImageFixture(name)); return service.addReferences(projectId, [file]).find(item => item.name === `${name}.png`)!; };
  const submit = async (h: ReturnType<typeof harness>) => {
    const queued = service.submitGeneration(projectId), job = service.updateJob(queued.id, { status: "submitting" });
    const outcome = await h.official.submitIfSupported(job);
    if (outcome.status === "running") service.updateJob(job.id, { status: "running", platformTaskId: outcome.platformTaskId });
    return service.getJob(job.id);
  };
  function holdChannel(h: ReturnType<typeof harness>) {
    let release!: () => void, markReady!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { markReady = resolve; });
    const dispatch = h.callTool.getMockImplementation()!;
    h.callTool.mockImplementation(async (name, args) => {
      if (name !== "blue_list_apis") return dispatch(name, args);
      markReady(); await gate;
      return { data: { apis: [{ api_code: "t2v_session_task_query" }] } };
    });
    return { release, ready, done: h.official.capabilities() };
  }
  const historyCalls = (h: ReturnType<typeof harness>) => h.callTool.mock.calls
    .filter(([name, args]) => name === "blue_exec_api" && args.api_code === "t2v_session_task_query");
  it("reads sealed local receipts and their original order without network even while a remote operation owns the channel", async () => {
    const h = harness(); add("first"); add("second"); const original = await submit(h);
    const held = holdChannel(h); await held.ready;
    h.callTool.mockClear(); h.runtime.upload.mockClear(); h.runtime.available.mockClear();
    const beforeProject = service.getProject(projectId), beforeJobs = service.listJobs();
    const page = h.official.localConversationHistory(projectId, context.avp_session_id);
    expect(page).toMatchObject({ sessionId: context.avp_session_id, hasMore: false, beforeEventId: null });
    expect(page.entries).toHaveLength(1);
    const entry = page.entries[0];
    expect(entry).toMatchObject({ eventId: "", source: { localJobId: original.id }, editUnavailableReason: "" });
    expect(entry.source.materials.map(item => [item.name, item.officialMaterialId])).toEqual([["first.png", 801], ["second.png", 802]]);
    expect(entry.source.bindingId).toMatch(/^[a-f0-9]{64}$/);
    expect(new OfficialHistoryBindings(db).assert(projectId, entry.source, actor).actor).toBe(actor);
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.runtime.available).not.toHaveBeenCalled();
    expect(h.official.isBusy()).toBe(true); expect(service.getProject(projectId)).toEqual(beforeProject); expect(service.listJobs()).toEqual(beforeJobs);
    held.release(); await held.done; expect(h.official.isBusy()).toBe(false);
  });
  it("keeps local receipts editable when the explicit remote history query is denied, without hiding the remote failure", async () => {
    const h = harness(); add("only"); const original = await submit(h);
    h.state.afterQuery = () => { throw Error("synthetic official access denied"); };
    await expect(h.official.conversationHistory(projectId, context.avp_session_id)).rejects.toThrow("synthetic official access denied");
    h.callTool.mockClear();
    const local = h.official.localConversationHistory(projectId, context.avp_session_id);
    expect(local.entries[0]).toMatchObject({ source: { localJobId: original.id }, editUnavailableReason: "" });
    expect(h.callTool).not.toHaveBeenCalled(); expect(h.official.isBusy()).toBe(false);
  });
  it("excludes unaccepted jobs, another actor's receipts, and other sessions from the local-only read", async () => {
    const h = harness(); add("only"); await submit(h); service.submitGeneration(projectId);
    expect(h.official.localConversationHistory(projectId, context.avp_session_id).entries).toHaveLength(1);
    h.state.clientId = "other-actor";
    expect(h.official.localConversationHistory(projectId, context.avp_session_id).entries).toEqual([]);
    h.callTool.mockClear();
    expect(() => h.official.localConversationHistory(projectId, "other-session")).toThrow("绑定不一致");
    service.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=other-project&sessionId=remote-session" });
    expect(() => h.official.localConversationHistory(projectId, context.avp_session_id)).toThrow("绑定不一致");
    expect(h.callTool).not.toHaveBeenCalled();
  });
  it("verifies website reuse against Pro's own exact MCP actor without switching, uploading or creating", async () => {
    const h = harness();
    const access = await h.official.websiteHistoryReuseScope(projectId, "42");
    expect(access).toMatchObject({ actor, target: { projectId: context.project_id, sessionId: context.avp_session_id } });
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
    await expect(h.official.websiteHistoryReuseScope(projectId, "43")).rejects.toMatchObject({ code: "WEBSITE_HISTORY_ACCOUNT_MISMATCH" });
    expect(h.official.isBusy()).toBe(false); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.state.creates).toHaveLength(0);
  });
  it("verifies a read-side copy's actor without requiring the source project's execution target", async () => {
    const h = harness(); service.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=elsewhere&sessionId=old" });
    const before = service.getProject(projectId);
    const access = await h.official.websiteHistoryReuseScope(null, "42");
    access.assertCurrent(); expect(access.actor).toBe(actor);
    expect(h.callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context"]);
    expect(service.getProject(projectId)).toEqual(before);
    await expect(h.official.websiteHistoryReuseScope(null, "43")).rejects.toMatchObject({ code: "WEBSITE_HISTORY_ACCOUNT_MISMATCH" });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.state.creates).toHaveLength(0);
  });
  it("binds an explicitly selected target after staged editing, preserving the source and edited order", async () => {
    const h = harness(), bindings = new OfficialHistoryBindings(db);
    const source = bindings.register(projectId, actor, { remoteProjectId: context.project_id, sessionId: "website-only-old", eventId: "100", prompt: "原稿",
      needsTargetSelection: true, materials: [{ key: "image:0", kind: "image", name: "图", label: "@图1", previewUrl: null, officialMaterialId: 501 }] });
    service.updateProject(projectId, { platformUrl: `https://blueaivideo.com/agentlab?projectId=${context.project_id}`, prompt: "@图1 用户修改后的稿", historySource: { ...source, materialOrder: ["history:image:0"] } });
    expect(service.previewSubmission(projectId).ready).toBe(false);
    const bound = await h.official.openPlatformConversation("catalog", context.avp_session_id, projectId);
    expect(bound.prompt).toBe("@图1 用户修改后的稿"); expect(bound.historySource).toMatchObject({ sessionId: "website-only-old", materialOrder: ["history:image:0"], reuseTarget: { sessionId: context.avp_session_id } });
    expect(bound.historySource?.needsTargetSelection).toBeUndefined();
    expect(h.state.creates).toHaveLength(0); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(h.callTool.mock.calls.some(([name]) => name === "switch_context")).toBe(false);
  });
  it("submits an explicitly registered website history copy only to current MCP, preserving changed image order", async () => {
    const h = harness(); h.state.records = [historyRecord()];
    const entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    const { bindingId: _old, ...original } = entry.source;
    original.materials.push({ ...original.materials[0], key: "image:1", label: "@图2", officialMaterialId: 502 });
    const copied = new OfficialHistoryBindings(db).register(projectId, actor, { ...original, sessionId: "website-old-session", reuseTarget: { remoteProjectId: context.project_id, sessionId: context.avp_session_id } });
    service.updateProject(projectId, { ...entry.settings, historySource: { ...copied, materialOrder: ["history:image:1", "history:image:0"] } });
    await submit(h);
    expect(h.state.creates).toHaveLength(1); expect(h.state.creates[0].image).toEqual([{ material_id: 502 }, { material_id: 501 }]);
    expect(service.getProject(projectId).platformUrl).toContain(`sessionId=${context.avp_session_id}`); expect(h.runtime.upload).not.toHaveBeenCalled();
    expect(h.callTool.mock.calls.some(([name]) => /switch|initialize/.test(name))).toBe(false);
  });
  it("waits behind the owner operation and coalesces identical history reads without taking its busy flag", async () => {
    vi.useFakeTimers(); const h = harness(); h.state.records = [historyRecord()];
    const held = holdChannel(h); await held.ready;
    const first = h.official.conversationHistory(projectId, context.avp_session_id);
    const duplicate = h.official.conversationHistory(projectId, context.avp_session_id);
    const joined = Promise.all([first, duplicate]);
    await vi.advanceTimersByTimeAsync(249);
    expect(h.official.isBusy()).toBe(true); expect(historyCalls(h)).toHaveLength(0);
    held.release(); await held.done; await vi.advanceTimersByTimeAsync(1);
    const [a, b] = await joined;
    expect(a).toEqual(b); expect(a.entries).toHaveLength(1); expect(historyCalls(h)).toHaveLength(1);
    expect(h.official.isBusy()).toBe(false); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.state.creates).toEqual([]);
  });
  it("bounds a history wait and releases only its queue entry, not the owner's operation", async () => {
    vi.useFakeTimers(); const h = harness(), held = holdChannel(h); await held.ready;
    const rejected = expect(h.official.conversationHistory(projectId, context.avp_session_id))
      .rejects.toMatchObject({ code: "OFFICIAL_HISTORY_WAIT_TIMEOUT" });
    await vi.advanceTimersByTimeAsync(30_000); await rejected;
    expect(h.official.isBusy()).toBe(true); expect(historyCalls(h)).toHaveLength(0);
    held.release(); await held.done;
    await expect(h.official.conversationHistory(projectId, context.avp_session_id)).resolves.toMatchObject({ entries: [] });
    expect(historyCalls(h)).toHaveLength(1);
  });
  it.each(["project", "actor"])("discards queued history when %s changes before the channel is free", async change => {
    vi.useFakeTimers(); const h = harness(), held = holdChannel(h); await held.ready;
    const rejected = expect(h.official.conversationHistory(projectId, context.avp_session_id)).rejects.toMatchObject({
      code: change === "project" ? "OFFICIAL_HISTORY_TARGET_CHANGED" : "OFFICIAL_CAPABILITY_INSPECTION_CHANGED",
    });
    if (change === "project") service.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=changed" });
    else h.state.clientId = "changed";
    await vi.advanceTimersByTimeAsync(250); await rejected;
    expect(h.official.isBusy()).toBe(true); expect(historyCalls(h)).toHaveLength(0);
    expect(db.db.prepare("SELECT key FROM settings WHERE key LIKE 'official_history_binding_v1:%'").all()).toHaveLength(0);
    h.state.clientId = "client"; held.release(); await held.done;
  });
  it("bounds distinct pending history pages but lets duplicates join the existing read", async () => {
    vi.useFakeTimers(); const h = harness(), held = holdChannel(h); await held.ready;
    const cursors = [undefined, "100", "200", "300"];
    const pending = cursors.map(cursor => h.official.conversationHistory(projectId, context.avp_session_id, cursor));
    pending.push(h.official.conversationHistory(projectId, context.avp_session_id, "100"));
    const settled = Promise.allSettled(pending);
    await expect(h.official.conversationHistory(projectId, context.avp_session_id, "400"))
      .rejects.toMatchObject({ code: "OFFICIAL_HISTORY_QUEUE_FULL" });
    expect(historyCalls(h)).toHaveLength(0);
    h.state.clientId = "changed"; await vi.advanceTimersByTimeAsync(250);
    expect((await settled).every(result => result.status === "rejected")).toBe(true);
    h.state.clientId = "client"; held.release(); await held.done;
  });
  it("does not keep a failed shared history read cached for a later explicit retry", async () => {
    const h = harness(); h.state.afterQuery = () => { throw Error("synthetic failed read"); };
    const results = await Promise.allSettled([h.official.conversationHistory(projectId, context.avp_session_id),
      h.official.conversationHistory(projectId, context.avp_session_id)]);
    expect(results.every(result => result.status === "rejected" && result.reason.message === "synthetic failed read")).toBe(true);
    expect(historyCalls(h)).toHaveLength(1);
    h.state.afterQuery = () => {};
    await expect(h.official.conversationHistory(projectId, context.avp_session_id)).resolves.toMatchObject({ entries: [] });
    expect(historyCalls(h)).toHaveLength(2); expect(h.official.isBusy()).toBe(false);
  });
  it("shows a task-only receipt as local history, reorders cloud/local inputs, and never reuploads reused files", async () => {
    const h = harness(); add("a"); add("b"); const original = await submit(h);
    const page = await h.official.conversationHistory(projectId, context.avp_session_id), entry = page.entries[0];
    expect(page.entries).toHaveLength(1); expect(entry).toMatchObject({ eventId: "", source: { localJobId: original.id }, editUnavailableReason: "" });
    expect(entry.source.bindingId).toMatch(/^[a-f0-9]{64}$/); expect(entry.source.materials.map(item => item.officialMaterialId)).toEqual([801, 802]);
    const replacement = add("replacement");
    service.updateProject(projectId, { ...entry.settings, historySource: { ...entry.source, materialOrder: ["history:input:1", `reference:${replacement.id}`, "history:input:0"] } });
    const next = await submit(h);
    expect(h.state.creates[1].image).toEqual([{ material_id: 802 }, { material_id: 803 }, { material_id: 801 }]);
    expect(h.runtime.upload).toHaveBeenCalledTimes(3); expect(next.parameters.reuseUnknownMaterials).toBe(false);
    const newPage = await h.official.conversationHistory(projectId, context.avp_session_id);
    expect(newPage.entries).toHaveLength(2); expect(newPage.entries.every(item => item.editUnavailableReason === "")).toBe(true);
    expect(newPage.entries.find(item => item.source.localJobId === next.id)!.source.materials.map(item => item.officialMaterialId)).toEqual([802, 803, 801]);
  });
  it("accepts remote exact cloud IDs with no Runtime upload, and preserves explicit empty selection", async () => {
    const h = harness(); h.state.records = [historyRecord()]; const entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    expect(h.callTool.mock.calls.some(([name, args]) => name === "blue_exec_api" && args.api_code === "task_detail")).toBe(false);
    service.updateProject(projectId, { ...entry.settings, historySource: entry.source }); await submit(h);
    expect(h.state.creates[0].image).toEqual([{ material_id: 501 }]); expect(h.runtime.upload).not.toHaveBeenCalled();
    service.updateProject(projectId, { mode: "text-to-video", prompt: "无参考，固定镜头。", historySource: { ...entry.source, materialOrder: [] } });
    expect(service.previewSubmission(projectId)).toMatchObject({ ready: true, orderedLabels: [] });
  });
  it("fills incomplete cloud parameters with one exact read and registers only the completed source", async () => {
    const h = harness(), record = historyRecord(); delete (record.task_create_parmas as any).generateAudio; delete (record.task_create_parmas as any).output_format;
    h.state.records = [record]; h.state.taskDetails = [{ task_id: 200, event_id: 100, input_params: { inner_task_type: "reference2video", generate_audio: true, output_format: "mp4" } }];
    const page = await h.official.conversationHistory(projectId, context.avp_session_id), entry = page.entries[0];
    expect(entry).toMatchObject({ settings: { audioEnabled: true, videoFormat: "mp4" }, editUnavailableReason: "" });
    expect(entry.source.bindingId).toMatch(/^[a-f0-9]{64}$/);
    const queries = h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "task_detail");
    expect(queries.map(([, args]) => args.body)).toEqual([{ project_id: context.project_id, task_ids: [200] }]);
    service.updateProject(projectId, { ...entry.settings, historySource: entry.source }); await submit(h);
    expect(h.state.creates[0].image).toEqual([{ material_id: 501 }]); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("batches incomplete records rather than issuing one extra read per card", async () => {
    const h = harness();
    h.state.records = Array.from({ length: 51 }, (_, index) => {
      const record = historyRecord(100 + index); record.img2video_result.base_task_id = 200 + index; delete (record.task_create_parmas as any).generateAudio; return record;
    });
    h.state.taskDetails = h.state.records.map(record => ({ task_id: record.img2video_result.base_task_id, event_id: record.event_id, input_params: { generate_audio: true } }));
    const page = await h.official.conversationHistory(projectId, context.avp_session_id); expect(page.entries.every(entry => !entry.editUnavailableReason)).toBe(true);
    const queries = h.callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "task_detail");
    expect(queries.map(([, args]) => args.body.task_ids.length)).toEqual([50, 1]); expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.state.creates).toEqual([]);
  });
  it("retains a contradictory or incomplete original visible but never registers it as safely editable", async () => {
    const h = harness(), record = historyRecord(); delete (record.task_create_parmas as any).generateAudio; h.state.records = [record];
    h.state.taskDetails = [{ task_id: 200, event_id: 100, input_params: { generate_audio: true, resolution: "1080p" } }];
    let entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    expect(entry.editUnavailableReason).toContain("冲突"); expect(entry.source.bindingId).toBeUndefined(); expect(entry.settings.resolution).toBe("720p");
    h.state.taskDetails = []; entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    expect(entry.editUnavailableReason).toContain("未返回"); expect(entry.source.bindingId).toBeUndefined();
  });
  it.each(["actor", "target"])("discards late enriched history when the %s changes", async failure => {
    const h = harness(), record = historyRecord(); delete (record.task_create_parmas as any).generateAudio; h.state.records = [record];
    h.state.taskDetails = [{ task_id: 200, input_params: { generate_audio: true } }];
    h.state.afterDetail = () => { if (failure === "actor") h.state.clientId = "changed";
      else service.updateProject(projectId, { platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=changed" }); };
    await expect(h.official.conversationHistory(projectId, context.avp_session_id)).rejects.toThrow();
    expect(db.db.prepare("SELECT key FROM settings WHERE key LIKE 'official_history_binding_v1:%'").all()).toHaveLength(0);
  });
  it("submits native cloud image references without unrelated Seedance video person-free evidence", async () => {
    const h = harness(), record: any = historyRecord();
    h.state.models = [{ model_name: "GPT Image 2 稳定版", model_variant: "gpt-image-2:txt2img",
      agent_schema: { input_slots: [{ slot: "prompt", required: true, max_length: 32000 }, { slot: "image", required: false, max_count: 16 }],
        params: { aspect: { options: ["16:9"] }, resolution: { options: ["2K"] }, image_generation_numbers: { supported: true, options: [1], default: 1 } } },
      function_list: [{ inner_task_type: "txt2img", inputConfig: { imageValidation: { maxSize: 15, formats: ["png"] } }, outputConfig: {
        toolList: [{ type: "web_search", supported: false, default: false }], prompt_optimizer: { supported: false, default: null },
      } }],
    }];
    record.txt2img_result = { base_task_id: 200, create_time: record.img2video_result.create_time, result: { images: [{ cdn_url: "https://media.example/output.png" }] } }; delete record.img2video_result;
    // A synthetic image conversion must not inherit the video's MP4 field.
    Object.assign(record.task_create_parmas, { model_name: "GPT Image 2 稳定版", model_variant: "gpt-image-2:txt2img", resolution: "2K", auto_portrait_audit: false, image_generation_numbers: 1, output_format: null });
    h.state.records = [record];
    const entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    expect(entry).toMatchObject({ mediaKind: "image", editUnavailableReason: "" });
    service.updateProject(projectId, { ...entry.settings, historySource: entry.source });
    await submit(h);
    expect(h.state.creates).toHaveLength(1); expect(h.state.creates[0]).toMatchObject({ model_variant: "gpt-image-2:txt2img", image: [{ material_id: 501 }], image_generation_numbers: 1 });
    expect(h.state.creates[0]).not.toHaveProperty("duration"); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("supports remove/replace without retaining a removed cloud identity", async () => {
    const h = harness(); h.state.records = [historyRecord()]; const entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    const added = add("new"); service.updateProject(projectId, { ...entry.settings, historySource: { ...entry.source, materialOrder: [`reference:${added.id}`] } });
    await submit(h); expect(h.state.creates[0].image).toEqual([{ material_id: 801 }]); expect(h.runtime.upload).toHaveBeenCalledOnce();
  });
  it.each(["id", "preview", "scope", "actor", "duplicates"])("rejects changed %s evidence before upload or paid create", async change => {
    const h = harness(); h.state.records = [historyRecord()]; const entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    const source = structuredClone(entry.source);
    if (change === "id") source.materials[0].officialMaterialId = 999;
    if (change === "preview") source.materials[0].previewUrl = "https://media.example/substituted.png";
    if (change === "scope") source.remoteProjectId = "other";
    if (change === "duplicates") source.materialOrder = ["history:image:0", "history:image:0"];
    if (change === "actor") {
      service.updateProject(projectId, { ...entry.settings, historySource: source }); h.state.clientId = "another-client";
      await expect(submit(h)).rejects.toMatchObject({ code: "OFFICIAL_HISTORY_BINDING_INVALID" });
    } else expect(() => service.updateProject(projectId, { ...entry.settings, historySource: source })).toThrow();
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.state.creates).toHaveLength(0);
  });
  it("retains immutable history across database reopen and allows only ordering edits", async () => {
    const h = harness(); h.state.records = [historyRecord()]; const entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    service.updateProject(projectId, { ...entry.settings, historySource: entry.source });
    const paths = service.paths; db.close(); db = new XinyingDatabase(paths.databasePath); service = new XinyingService(db, paths);
    expect(new OfficialHistoryBindings(db).assert(projectId, service.getProject(projectId).historySource!, actor).actor).toBe(actor);
    const source = { ...entry.source, materialOrder: [] }; expect(new OfficialHistoryBindings(db).assert(projectId, source).source.materials).toHaveLength(1);
    expect(() => new OfficialHistoryBindings(db).assert("other-local", source)).toThrow();
  });
  it("validates remote type before any new upload, not after consuming bandwidth", async () => {
    const h = harness(); h.state.records = [historyRecord()]; const entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    const added = add("new"); service.updateProject(projectId, { ...entry.settings, historySource: { ...entry.source, materialOrder: [`reference:${added.id}`, "history:image:0"] } });
    h.state.wrongType = true; await expect(submit(h)).rejects.toMatchObject({ code: "OFFICIAL_MATERIAL_DETAIL_INVALID" });
    expect(h.runtime.upload).not.toHaveBeenCalled(); expect(h.state.creates).toHaveLength(0);
  });
  it("never treats a previously accepted ordinary video as portrait authorization", async () => {
    const h = harness(), record: any = historyRecord();
    record.task_create_parmas.video = [{ material_id: 700, material_name: "motion.mp4" }]; h.state.records = [record]; h.state.detailKinds[700] = "video";
    const entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    service.updateProject(projectId, { ...entry.settings, historySource: entry.source });
    await expect(submit(h)).rejects.toMatchObject({ code: "OFFICIAL_ROUTE_UNAVAILABLE", message: expect.stringContaining("无人检查记录") });
    expect(h.state.creates).toHaveLength(0); expect(h.runtime.upload).not.toHaveBeenCalled();
    // Main-process fixture simulates an independently established no-person
    // finding. Renderer fields or old generation SUCCESS cannot supply it.
    const { bindingId: _old, ...original } = entry.source;
    const verified = new OfficialHistoryBindings(db).register(projectId, actor, original, [700]);
    service.updateProject(projectId, { historySource: verified }); await submit(h);
    expect(h.state.creates[0].video).toEqual([{ material_id: 700 }]);
  });
  it("reuses an explicit authorized video portrait ID without turning it into an ordinary upload", async () => {
    const h = harness(), record: any = historyRecord();
    record.task_create_parmas.video = [{ portrait_id: "portrait-authorized-video", material_name: "授权视频" }]; h.state.records = [record];
    const entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    service.updateProject(projectId, { ...entry.settings, historySource: entry.source }); await submit(h);
    expect(h.state.creates[0].video).toEqual([{ source_asset_id: "asset-authorized-video", cdn_url: "https://media.example/authorized.mp4" }]); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("revalidates the frozen source at dispatch, not only during draft editing", async () => {
    const h = harness(); h.state.records = [historyRecord()]; const entry = (await h.official.conversationHistory(projectId, context.avp_session_id)).entries[0];
    service.updateProject(projectId, { ...entry.settings, historySource: entry.source });
    const queued = service.submitGeneration(projectId); const changed = structuredClone(entry.source); changed.materials[0].officialMaterialId = 999;
    expect(() => service.recordJobExecutionState(queued.id, { conversationHistorySource: changed })).toThrow("不能修改任务");
    // Simulate a corrupt persisted legacy snapshot, beyond the already sealed
    // normal mutation API; dispatch must independently validate provenance.
    db.db.prepare("UPDATE jobs SET parameters_json=? WHERE id=?").run(JSON.stringify({ ...queued.parameters, conversationHistorySource: changed }), queued.id);
    await expect(h.official.submitIfSupported(service.updateJob(queued.id, { status: "submitting" }))).rejects.toMatchObject({ code: "OFFICIAL_HISTORY_BINDING_INVALID" });
    expect(h.state.creates).toHaveLength(0); expect(h.runtime.upload).not.toHaveBeenCalled();
  });
  it("discards late history if selection changes, without installing a stale binding", async () => {
    const h = harness(); h.state.records = [historyRecord()]; h.state.afterQuery = () => service.updateProject(projectId, { platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=other" });
    await expect(h.official.conversationHistory(projectId, context.avp_session_id)).rejects.toMatchObject({ code: "OFFICIAL_HISTORY_TARGET_CHANGED" });
    expect(db.db.prepare("SELECT key FROM settings WHERE key LIKE 'official_history_binding_v1:%'").all()).toHaveLength(0);
  });
});
