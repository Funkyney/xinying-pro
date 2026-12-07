import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { context, model, properties } from "./official-mcp-fixture";
import type { ProjectMode } from "../src/shared/contracts";

const contextKey = "official_mcp_context_v1";
const deferred = () => {
  let resolve!: () => void;
  return { promise: new Promise<void>(done => { resolve = done; }), release: () => resolve() };
};

describe("shared official model reads across generation entry points", () => {
  let temporary: string, db: XinyingDatabase, core: XinyingService, official: OfficialMcpService;
  let oauth: any, runtime: any, callTool: ReturnType<typeof vi.fn>, failModel: boolean;
  const saveContext = (value: unknown) => db.db.prepare("INSERT OR REPLACE INTO settings (key,value_json,updated_at) VALUES (?,?,?)")
    .run(contextKey, JSON.stringify(value), "fixture");
  const modelCalls = () => callTool.mock.calls.filter(([name, args]) => name === "blue_exec_api" && args.api_code === "model_list");
  const holdChannel = () => {
    const gate = deferred(), ready = deferred(), dispatch = callTool.getMockImplementation()!;
    callTool.mockImplementation(async (name, args) => {
      if (name !== "blue_list_apis") return dispatch(name, args);
      ready.release(); await gate.promise;
      return { data: { apis: [{ api_code: "model_list" }] } };
    });
    return { ready: ready.promise, release: gate.release, done: official.capabilities() };
  };
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-model-queue-test-"));
    const paths = createAppPaths(temporary);
    db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths); saveContext(context);
    core.createProject({ name: "Preserved prompt", prompt: "Do not change this draft", modelName: model.model_name,
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=remote-session" });
    failModel = false;
    oauth = { store: { available: () => true, read: vi.fn(() => ({ clientId: "model-read-fixture" })) },
      connecting: false, connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() };
    runtime = { available: vi.fn(async () => true), install: vi.fn(), upload: vi.fn() };
    callTool = vi.fn(async (name: string, args: any) => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_query_api_docs" && args.api_code === "model_list") return { data: { api_code: "model_list", operation: "query",
        request_schema: { type: "object", properties: { select_tag_list: { type: "array" } } } } };
      if (name === "blue_query_api_docs" && args.api_code === "t2v_session_task_create") return { data: {
        api_code: args.api_code, operation: "create", request_schema: { type: "object", properties } } };
      if (name === "blue_exec_api" && args.api_code === "model_list") {
        if (failModel) throw Error("synthetic model query failure");
        return { data: { models: [model] } };
      }
      throw Error("Unexpected mutation or tool in read-only fixture");
    });
    official = new OfficialMcpService(core, oauth, runtime, { callTool, reset: vi.fn() });
  });
  afterEach(() => {
    vi.useRealTimers(); vi.restoreAllMocks(); db.close();
    const target = path.resolve(temporary);
    if (path.dirname(target) !== os.tmpdir() || !path.basename(target).startsWith("xinying-model-queue-test-")) throw Error("Unexpected cleanup target");
    fs.rmSync(target, { recursive: true, force: true });
  });
  it("coalesces simultaneous UI/AI/MCP reads and leaves drafts, jobs and settings untouched", async () => {
    const before = db.db.serialize();
    const reads = await Promise.all([official.generationCapabilities(), official.generationCapabilities(), official.generationCapabilities()]);
    expect(reads[0]).toEqual(reads[1]); expect(reads[1]).toEqual(reads[2]);
    expect(reads[0]).toMatchObject({ source: "official-mcp", mode: "reference-to-video", models: [{ name: model.model_name, autoPortraitAudit: true }] });
    expect(modelCalls()).toHaveLength(1); expect(db.db.serialize()).toEqual(before);
    expect(runtime.upload).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0); expect(official.isBusy()).toBe(false);
  });
  it("waits behind an existing operation without changing its busy ownership", async () => {
    vi.useFakeTimers(); const before = core.listProjects(), held = holdChannel(); await held.ready;
    const joined = Promise.all([official.generationCapabilities(), official.generationCapabilities()]);
    await vi.advanceTimersByTimeAsync(249);
    expect(official.isBusy()).toBe(true); expect(modelCalls()).toHaveLength(0);
    held.release(); await held.done; await vi.advanceTimersByTimeAsync(1);
    const reads = await joined; expect(reads[0]).toEqual(reads[1]); expect(modelCalls()).toHaveLength(1);
    expect(core.listProjects()).toEqual(before); expect(core.listJobs()).toHaveLength(0); expect(official.isBusy()).toBe(false);
  });
  it("bounds the wait, preserves the owner and allows a later explicit refresh", async () => {
    vi.useFakeTimers(); const held = holdChannel(); await held.ready;
    const outcome = expect(official.generationCapabilities()).rejects.toMatchObject({ code: "OFFICIAL_MODEL_WAIT_TIMEOUT" });
    await vi.advanceTimersByTimeAsync(30_000); await outcome;
    expect(official.isBusy()).toBe(true); expect(modelCalls()).toHaveLength(0);
    held.release(); await held.done;
    await expect(official.generationCapabilities()).resolves.toMatchObject({ mode: "reference-to-video" });
    expect(modelCalls()).toHaveLength(1); expect(official.isBusy()).toBe(false);
  });
  it.each(["actor", "session", "connecting", "revoked"])("discards queued reads after %s changes", async change => {
    vi.useFakeTimers(); const held = holdChannel(); await held.ready;
    const outcome = expect(official.generationCapabilities()).rejects.toMatchObject({ code: "OFFICIAL_CAPABILITY_INSPECTION_CHANGED" });
    if (change === "actor") oauth.store.read.mockReturnValue({ clientId: "other" });
    if (change === "session") saveContext({ ...context, avp_session_id: "other" });
    if (change === "connecting") oauth.connecting = true;
    if (change === "revoked") oauth.store.read.mockReturnValue(null);
    await vi.advanceTimersByTimeAsync(250); await outcome;
    expect(official.isBusy()).toBe(true); expect(modelCalls()).toHaveLength(0);
    oauth.store.read.mockReturnValue({ clientId: "model-read-fixture" }); oauth.connecting = false; saveContext(context);
    held.release(); await held.done;
  });
  it("bounds distinct modes, but duplicate reads can still join a full queue", async () => {
    vi.useFakeTimers(); const held = holdChannel(); await held.ready;
    const modes: ProjectMode[] = ["text-to-video", "image-to-video", "reference-to-video", "first-last-frame"];
    const pending = modes.map(mode => official.generationCapabilities(mode));
    pending.push(official.generationCapabilities("reference-to-video"));
    const settled = Promise.allSettled(pending);
    await expect(official.generationCapabilities("image-generation")).rejects.toMatchObject({ code: "OFFICIAL_MODEL_QUEUE_FULL" });
    expect(modelCalls()).toHaveLength(0);
    held.release(); await held.done; await vi.advanceTimersByTimeAsync(1500);
    const rows = await settled; expect(rows.every(row => row.status === "fulfilled")).toBe(true);
    expect(rows.map(row => row.status === "fulfilled" && row.value.mode)).toEqual([...modes, "reference-to-video"]);
    // Image-to-video and first/last frame use the same declared category;
    // they retain distinct mode projections but reuse the existing cache.
    expect(modelCalls().map(([, args]) => args.body.select_tag_list)).toEqual([["文生视频"], ["首/尾帧生视频"], ["参考生视频"]]);
    expect(official.isBusy()).toBe(false);
  });
  it("shares the original error and never retains a failed read as an empty success", async () => {
    failModel = true;
    const failed = await Promise.allSettled([official.generationCapabilities(), official.generationCapabilities()]);
    expect(failed.every(row => row.status === "rejected" && row.reason.message === "synthetic model query failure")).toBe(true);
    expect(modelCalls()).toHaveLength(1); expect(official.isBusy()).toBe(false);
    failModel = false;
    await expect(official.generationCapabilities()).resolves.toMatchObject({ models: [{ name: model.model_name }] });
    expect(modelCalls()).toHaveLength(2);
  });
  it.each(["actor", "session"])("discards late model responses after an in-flight %s change", async change => {
    const gate = deferred(), ready = deferred(), dispatch = callTool.getMockImplementation()!;
    callTool.mockImplementation(async (name, args) => {
      if (name === "blue_exec_api" && args.api_code === "model_list") { ready.release(); await gate.promise; }
      return dispatch(name, args);
    });
    const outcome = expect(official.generationCapabilities()).rejects.toMatchObject({ code: "OFFICIAL_CAPABILITY_INSPECTION_CHANGED" });
    await ready.promise;
    if (change === "actor") oauth.store.read.mockReturnValue({ clientId: "other" });
    else saveContext({ ...context, avp_session_id: "other" });
    gate.release(); await outcome; expect(official.isBusy()).toBe(false);
    expect(callTool.mock.calls.some(([name, args]) => name === "blue_query_api_docs" && args.api_code === "t2v_session_task_create")).toBe(false);
  });
  it.each(["auth", "connecting", "context", "mode", "invalid-input"])("does not queue or infer a new context for invalid %s", async reason => {
    if (reason === "auth") oauth.store.read.mockReturnValue(null);
    if (reason === "connecting") oauth.connecting = true;
    if (reason === "context") saveContext(null);
    if (reason === "mode") saveContext({ ...context, mode: "skill" });
    await expect(official.generationCapabilities(reason === "invalid-input" ? "unknown" as ProjectMode : undefined)).rejects.toThrow();
    expect(callTool).not.toHaveBeenCalled(); expect(official.isBusy()).toBe(false);
  });
});
