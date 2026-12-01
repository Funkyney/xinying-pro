import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AppError } from "../src/core/errors";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { context, properties } from "./official-mcp-fixture";

const KEY = "official_mcp_context_v1";
let temp: string, database: XinyingDatabase, service: XinyingService, official: OfficialMcpService;
let callTool: ReturnType<typeof vi.fn>, upload: ReturnType<typeof vi.fn>, connected: boolean;
const saved = () => database.db.prepare("SELECT value_json, updated_at FROM settings WHERE key = ?").get(KEY);
const setContext = (value: unknown) => database.db.prepare("INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)").run(KEY, JSON.stringify(value), "fixture-before");
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-context-recovery-"));
  const paths = createAppPaths(temp); database = new XinyingDatabase(":memory:"); service = new XinyingService(database, paths);
  connected = true; upload = vi.fn();
  callTool = vi.fn(async () => ({ active_context: context }));
  official = new OfficialMcpService(service, {
    store: { read: () => connected ? { fixture: true } : undefined, available: () => true }, connecting: false,
    connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn(),
  } as any, { available: async () => true, install: vi.fn(), upload } as any, { callTool, reset: vi.fn() });
  setContext(context);
});
afterEach(() => {
  vi.restoreAllMocks(); database.close();
  if (path.dirname(path.resolve(temp)) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-context-recovery-")) throw Error("Unexpected cleanup target");
  fs.rmSync(temp, { recursive: true, force: true });
});

describe("explicit exact original official context recovery", () => {
  it("shows only the exact expected and returned identity after a read-only mismatch", async () => {
    const before = saved();
    callTool.mockResolvedValue({ active_context: { ...context, avp_session_id: "other-session", token: "fixture-private-token" }, token: "fixture-outer-token" });
    await expect(official.test()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    const status = await official.status();
    expect(status.contextMismatch).toMatchObject({ stage: "check", differences: ["session"],
      expected: { projectId: context.project_id, sessionId: context.avp_session_id, mode: "capability" },
      actual: { projectId: context.project_id, sessionId: "other-session", mode: "capability" } });
    expect(Number.isFinite(Date.parse(status.contextMismatch!.checkedAt))).toBe(true);
    expect(JSON.stringify(status.contextMismatch)).not.toMatch(/context_ref|fixture-context|token|fixture-private|fixture-outer/);
    status.contextMismatch!.actual!.sessionId = "renderer-change";
    expect((await official.status()).contextMismatch!.actual!.sessionId).toBe("other-session");
    expect(callTool).toHaveBeenCalledExactlyOnceWith("get_current_context", { context_ref: context.context_ref });
    expect(saved()).toEqual(before); expect(upload).not.toHaveBeenCalled(); expect(service.listJobs()).toHaveLength(0);
  });
  it("distinguishes a missing active context from a returned different project", async () => {
    callTool.mockResolvedValueOnce({ active_context: null });
    await expect(official.test()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_LOST" });
    expect((await official.status()).contextMismatch).toMatchObject({ stage: "check", actual: null, differences: ["missing"] });
    callTool.mockResolvedValueOnce({ active_context: { ...context, project_id: "other-project" } });
    await expect(official.test()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect((await official.status()).contextMismatch).toMatchObject({ actual: { projectId: "other-project" }, differences: ["project"] });
    expect(callTool).toHaveBeenCalledTimes(2);
  });
  it("records a rejected restoration response without adopting it or issuing readback", async () => {
    const before = saved(); callTool.mockResolvedValue({ active_context: { ...context, project_id: "other-project", avp_session_id: "other-session", mode: "skill" } });
    await expect(official.prepareContextRecovery().restore()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect((await official.status()).contextMismatch).toMatchObject({ stage: "restore", differences: ["project", "session", "mode"], actual: { projectId: "other-project", sessionId: "other-session", mode: "skill" } });
    expect(callTool).toHaveBeenCalledTimes(1); expect(saved()).toEqual(before); expect(upload).not.toHaveBeenCalled();
  });
  it("labels a mismatched restoration readback as restoration, not an ordinary check", async () => {
    const before = saved(); callTool.mockResolvedValueOnce({ active_context: context }).mockResolvedValueOnce({ active_context: { ...context, avp_session_id: "other-session" } });
    await expect(official.prepareContextRecovery().restore()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect((await official.status()).contextMismatch).toMatchObject({ stage: "restore", differences: ["session"] });
    expect(callTool).toHaveBeenCalledTimes(2); expect(saved()).toEqual(before);
  });
  it("clears old diagnostics before a new failed check and never stores malformed response data", async () => {
    callTool.mockResolvedValueOnce({ active_context: { ...context, avp_session_id: "other-session" } });
    await expect(official.test()).rejects.toThrow(); expect((await official.status()).contextMismatch).toBeDefined();
    callTool.mockRejectedValueOnce(new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "fixture interruption"));
    await expect(official.test()).rejects.toThrow(); expect((await official.status()).contextMismatch).toBeUndefined();
    callTool.mockResolvedValueOnce({ active_context: { ...context, avp_session_id: { secret: "fixture-private" } } });
    await expect(official.test()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_INVALID_RESPONSE" });
    expect((await official.status()).contextMismatch).toBeUndefined(); expect(callTool).toHaveBeenCalledTimes(3);
  });
  it("hides a previous observation when the local binding or authorization no longer matches", async () => {
    callTool.mockResolvedValue({ active_context: { ...context, avp_session_id: "other-session" } });
    await expect(official.test()).rejects.toThrow(); expect((await official.status()).contextMismatch).toBeDefined();
    connected = false; expect((await official.status()).contextMismatch).toBeUndefined(); connected = true;
    setContext({ ...context, avp_session_id: "new-local-session" }); expect((await official.status()).contextMismatch).toBeUndefined();
    expect(callTool).toHaveBeenCalledTimes(1);
  });
  it("clears a mismatch after an independently successful exact check", async () => {
    callTool.mockResolvedValueOnce({ active_context: { ...context, avp_session_id: "other-session" } });
    await expect(official.test()).rejects.toThrow();
    callTool.mockImplementation(async name => name === "get_current_context" ? { active_context: context } : { data: { api_code: "t2v_session_task_create", operation: "create", request_schema: { type: "object", properties } } });
    await official.test(); expect((await official.status()).contextMismatch).toBeUndefined();
    expect(callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context", "get_current_context", "blue_query_api_docs"]);
  });
  it("prepares locally without a request and only commits after exact independent readback", async () => {
    const p = service.createProject({ name: "原草稿", prompt: "不覆盖的提示词", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" });
    const projectBefore = service.getProject(p.id), before = saved();
    const selection = official.prepareContextRecovery();
    expect(selection).toMatchObject({ projectName: context.project_name, projectId: context.project_id, sessionId: context.avp_session_id });
    expect(selection).not.toHaveProperty("context_ref"); expect(callTool).not.toHaveBeenCalled(); expect(saved()).toEqual(before);
    const renewed = { ...context, context_ref: "renewed-same-session" };
    callTool.mockResolvedValue({ active_context: renewed });
    const result = await selection.restore();
    expect(callTool.mock.calls).toEqual([
      ["switch_context", { context_ref: context.context_ref, mode: "capability" }],
      ["get_current_context", { context_ref: renewed.context_ref }],
    ]);
    expect(result).toMatchObject({ remoteProjectId: context.project_id, sessionId: context.avp_session_id, busy: false });
    expect(JSON.parse((saved() as any).value_json)).toEqual(renewed);
    expect(service.getProject(p.id)).toEqual(projectBefore); expect(service.listJobs()).toHaveLength(0); expect(upload).not.toHaveBeenCalled();
    await expect(selection.restore()).rejects.toThrow("重新确认"); expect(callTool).toHaveBeenCalledTimes(2);
  });
  it.each([
    { name: "different stored field order", stored: { mode: context.mode, project_name: context.project_name, avp_session_id: context.avp_session_id, project_id: context.project_id, context_ref: context.context_ref } },
    { name: "legacy extra metadata", stored: { ...context, legacy_metadata: { fixture: true } } },
  ])("recovers an unchanged binding with $name without sending legacy metadata", async ({ stored }) => {
    setContext(stored);
    const before = saved(), selection = official.prepareContextRecovery();
    expect(saved()).toEqual(before); expect(callTool).not.toHaveBeenCalled();
    await expect(selection.restore()).resolves.toMatchObject({ remoteProjectId: context.project_id, sessionId: context.avp_session_id });
    expect(callTool.mock.calls).toEqual([
      ["switch_context", { context_ref: context.context_ref, mode: "capability" }],
      ["get_current_context", { context_ref: context.context_ref }],
    ]);
    expect(JSON.parse((saved() as any).value_json)).toEqual(context);
    expect(upload).not.toHaveBeenCalled(); expect(service.listJobs()).toHaveLength(0);
  });
  it("still invalidates consent when legacy stored data changes after preparation", async () => {
    setContext({ ...context, legacy_metadata: { fixture: "before" } });
    const selection = official.prepareContextRecovery();
    setContext({ ...context, legacy_metadata: { fixture: "after" } }); const changed = saved();
    await expect(selection.restore()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_RECOVERY_CHANGED" });
    expect(saved()).toEqual(changed); expect(callTool).not.toHaveBeenCalled();
  });
  it.each([null, {}, { ...context, mode: "skill" }])("refuses absent or invalid original binding %j without remote discovery", value => {
    setContext(value); expect(() => official.prepareContextRecovery()).toThrow(); expect(callTool).not.toHaveBeenCalled();
  });
  it("rejects missing authorization, changed binding and expired consent before dispatch", async () => {
    const absent = official.prepareContextRecovery(); connected = false;
    await expect(absent.restore()).rejects.toMatchObject({ code: "OFFICIAL_AUTH_REQUIRED" }); connected = true;
    const changed = official.prepareContextRecovery(); setContext({ ...context, avp_session_id: "changed-by-user" });
    await expect(changed.restore()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_RECOVERY_CHANGED" });
    setContext(context); const expired = official.prepareContextRecovery(), now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + 10 * 60_000 + 1);
    await expect(expired.restore()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_RECOVERY_CHANGED" }); expect(callTool).not.toHaveBeenCalled();
  });
  it("invalidates pending consent across disconnect/reconnect even with the same stored identifiers", async () => {
    const pending = official.prepareContextRecovery(); await official.disconnect(); setContext(context);
    await expect(pending.restore()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_RECOVERY_CHANGED" }); expect(callTool).not.toHaveBeenCalled();
  });
  it.each(["switch", "readback"])("preserves saved binding on %s transport interruption and does not replay", async stage => {
    const before = saved(), selection = official.prepareContextRecovery();
    callTool.mockImplementation(async (name: string) => {
      if ((stage === "switch" && name === "switch_context") || (stage === "readback" && name === "get_current_context")) throw new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "fixture interruption");
      return { active_context: context };
    });
    await expect(selection.restore()).rejects.toMatchObject({ code: "OFFICIAL_MCP_TRANSPORT_INTERRUPTED" });
    expect(saved()).toEqual(before); expect((await official.status()).busy).toBe(false);
    expect(callTool).toHaveBeenCalledTimes(stage === "switch" ? 1 : 2); expect(upload).not.toHaveBeenCalled();
  });
  it.each(["switch", "readback"].flatMap(stage => ["null", "missing", "project", "session", "mode"].map(failure => ({ stage, failure }))))("does not adopt $stage $failure responses", async ({ stage, failure }) => {
    const before = saved(), selection = official.prepareContextRecovery();
    callTool.mockImplementation(async (name: string) => {
      if (name !== (stage === "switch" ? "switch_context" : "get_current_context")) return { active_context: context };
      if (failure === "missing") return {};
      return { active_context: failure === "null" ? null : { ...context,
        ...(failure === "project" ? { project_id: "other-project" } : failure === "session" ? { avp_session_id: "other-session" } : { mode: "skill" }) } };
    });
    await expect(selection.restore()).rejects.toBeInstanceOf(AppError);
    expect(saved()).toEqual(before); expect((await official.status()).busy).toBe(false); expect(upload).not.toHaveBeenCalled();
    expect(callTool.mock.calls.map(([name]) => name)).toEqual(stage === "switch" ? ["switch_context"] : ["switch_context", "get_current_context"]);
  });
  it("rejects a permission refusal without directory, CLI, default context or new-session fallback", async () => {
    const before = saved(); callTool.mockRejectedValue(new AppError("OFFICIAL_MCP_TOOL_DENIED", "fixture refusal"));
    await expect(official.prepareContextRecovery().restore()).rejects.toMatchObject({ code: "OFFICIAL_MCP_TOOL_DENIED" });
    expect(callTool).toHaveBeenCalledExactlyOnceWith("switch_context", { context_ref: context.context_ref, mode: "capability" }); expect(saved()).toEqual(before);
  });
  it("allows only one in-flight operation and invalidates other earlier confirmations", async () => {
    const first = official.prepareContextRecovery(), second = official.prepareContextRecovery(), pending = deferred<any>(); callTool.mockReturnValueOnce(pending.promise);
    const operation = first.restore();
    expect((await official.status()).busy).toBe(true);
    expect(() => official.prepareContextRecovery()).toThrow("正在处理"); await expect(second.restore()).rejects.toMatchObject({ code: "OFFICIAL_BUSY" });
    pending.resolve({ active_context: context }); await operation;
    expect(callTool).toHaveBeenCalledTimes(2); expect((await official.status()).busy).toBe(false);
  });
  it("does not overwrite a local binding changed while the server response was pending", async () => {
    const selection = official.prepareContextRecovery(), pending = deferred<any>(); callTool.mockReturnValueOnce(pending.promise);
    const operation = selection.restore(); setContext({ ...context, avp_session_id: "new-local-selection" }); const changed = saved();
    pending.resolve({ active_context: context });
    await expect(operation).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_RECOVERY_CHANGED" });
    expect(saved()).toEqual(changed); expect(callTool).toHaveBeenCalledTimes(1); expect((await official.status()).busy).toBe(false);
  });
});
