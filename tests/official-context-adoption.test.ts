import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AppError } from "../src/core/errors";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { context } from "./official-mcp-fixture";

const KEY = "official_mcp_context_v1";
const candidate = { ...context, context_ref: "opaque-returned-ref", avp_session_id: "returned-session" };
let temp: string, database: XinyingDatabase, service: XinyingService, official: OfficialMcpService;
let callTool: ReturnType<typeof vi.fn>, upload: ReturnType<typeof vi.fn>, connected: boolean;
const saved = () => database.db.prepare("SELECT value_json, updated_at FROM settings WHERE key = ?").get(KEY);
const setContext = (value: unknown) => database.db.prepare("INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)").run(KEY, JSON.stringify(value), "fixture-before");
const prepare = () => official.prepareContextAdoption(context.project_id, candidate.avp_session_id);
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-context-adoption-"));
  database = new XinyingDatabase(":memory:"); service = new XinyingService(database, createAppPaths(temp));
  connected = true; upload = vi.fn(); callTool = vi.fn(async () => ({ active_context: candidate }));
  official = new OfficialMcpService(service, { store: { read: () => connected ? { fixture: true } : null, available: () => true }, connecting: false,
    connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() } as any,
  { available: async () => true, install: vi.fn(), upload } as any, { callTool, reset: vi.fn() });
  setContext(context);
});
afterEach(() => {
  vi.restoreAllMocks(); database.close();
  if (path.dirname(path.resolve(temp)) !== os.tmpdir() || !path.basename(temp).startsWith("xinying-context-adoption-")) throw Error("Unexpected cleanup target");
  fs.rmSync(temp, { recursive: true, force: true });
});

describe("explicit same-project official session adoption", () => {
  it("only prepares locally, then adopts the exact user target after two independent reads", async () => {
    const p = service.createProject({ name: "原草稿", prompt: "保留提示词", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session" });
    const projectBefore = service.getProject(p.id), before = saved(), selection = prepare();
    expect(selection).toMatchObject({ projectName: context.project_name, projectId: context.project_id, previousSessionId: context.avp_session_id, sessionId: candidate.avp_session_id });
    expect(selection).not.toHaveProperty("context_ref"); expect(callTool).not.toHaveBeenCalled(); expect(saved()).toEqual(before);
    const renewed = { ...candidate, context_ref: "renewed-same-target", private: "fixture-private" };
    callTool.mockResolvedValueOnce({ active_context: candidate }).mockResolvedValueOnce({ active_context: renewed });
    const result = await selection.adopt();
    expect(callTool.mock.calls).toEqual([
      ["get_current_context", { context_ref: context.context_ref }],
      ["get_current_context", { context_ref: candidate.context_ref }],
    ]);
    expect(result).toMatchObject({ remoteProjectId: context.project_id, sessionId: candidate.avp_session_id, busy: false });
    expect(JSON.parse((saved() as any).value_json)).toEqual({ ...candidate, context_ref: renewed.context_ref });
    expect(service.getProject(p.id)).toEqual(projectBefore); expect(service.listJobs()).toHaveLength(0); expect(upload).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toMatch(/opaque-returned-ref|renewed-same-target|fixture-private|context_ref/);
    await expect(selection.adopt()).rejects.toThrow("重新确认"); expect(callTool).toHaveBeenCalledTimes(2);
  });
  it.each(["project", "same-session", "empty", "control", "long", "invalid-original"])("rejects %s without a remote request", reason => {
    if (reason === "invalid-original") setContext({ ...context, mode: "skill" });
    expect(() => official.prepareContextAdoption(reason === "project" ? "other-project" : context.project_id,
      reason === "same-session" ? context.avp_session_id : reason === "empty" ? "" : reason === "control" ? "bad\nvalue" : reason === "long" ? "a".repeat(1025) : candidate.avp_session_id)).toThrow();
    expect(callTool).not.toHaveBeenCalled();
  });
  it.each(["first", "second"].flatMap(stage => ["null", "missing", "project", "session", "mode", "transport", "denied"].map(reason => ({ stage, reason }))))("keeps the original on $stage $reason with no switch, upload or fallback", async ({ stage, reason }) => {
    const before = saved(), selection = prepare();
    const response = async () => {
      if (reason === "transport" || reason === "denied") throw new AppError(reason === "transport" ? "OFFICIAL_MCP_TRANSPORT_INTERRUPTED" : "OFFICIAL_MCP_TOOL_DENIED", "fixture refusal");
      if (reason === "missing") return {};
      return { active_context: reason === "null" ? null : { ...candidate,
        ...(reason === "project" ? { project_id: "other-project" } : reason === "session" ? { avp_session_id: "third-session" } : reason === "mode" ? { mode: "skill" } : {}) } };
    };
    if (stage === "second") callTool.mockResolvedValueOnce({ active_context: candidate });
    callTool.mockImplementationOnce(response);
    await expect(selection.adopt()).rejects.toBeInstanceOf(AppError);
    expect(saved()).toEqual(before); expect(callTool).toHaveBeenCalledTimes(stage === "first" ? 1 : 2);
    expect(callTool.mock.calls.every(([name]) => name === "get_current_context")).toBe(true);
    expect(upload).not.toHaveBeenCalled(); expect(service.listJobs()).toHaveLength(0); expect((await official.status()).busy).toBe(false);
  });
  it("keeps mismatch diagnostics against the saved binding, not the unadopted candidate", async () => {
    callTool.mockResolvedValueOnce({ active_context: { ...candidate, avp_session_id: "third-session" } });
    await expect(prepare().adopt()).rejects.toMatchObject({ code: "OFFICIAL_CONTEXT_MISMATCH" });
    expect((await official.status()).contextMismatch).toMatchObject({ stage: "adopt", expected: { sessionId: context.avp_session_id }, actual: { sessionId: "third-session" } });
  });
  it("invalidates consent across expiry, changed local binding and disconnect", async () => {
    const expired = prepare(), now = Date.now(); vi.spyOn(Date, "now").mockReturnValue(now + 10 * 60_000);
    await expect(expired.adopt()).rejects.toThrow("重新确认"); vi.restoreAllMocks();
    const changed = prepare(); setContext({ ...context, context_ref: "changed-reference" });
    await expect(changed.adopt()).rejects.toThrow("已变化"); setContext(context);
    const disconnected = prepare(); await official.disconnect(); setContext(context);
    await expect(disconnected.adopt()).rejects.toThrow("重新确认"); expect(callTool).not.toHaveBeenCalled();
  });
  it("rejects missing authentication before preparing or dispatching", async () => {
    const selection = prepare(); connected = false;
    expect(prepare).toThrow("连接"); await expect(selection.adopt()).rejects.toMatchObject({ code: "OFFICIAL_AUTH_REQUIRED" }); expect(callTool).not.toHaveBeenCalled();
  });
  it("does not overwrite a newer binding or continue readback after a pending first read", async () => {
    const selection = prepare(), pending = deferred<any>(); callTool.mockReturnValueOnce(pending.promise);
    const operation = selection.adopt(); setContext({ ...context, avp_session_id: "local-newer" }); const newer = saved();
    pending.resolve({ active_context: candidate }); await expect(operation).rejects.toThrow("已变化");
    expect(saved()).toEqual(newer); expect(callTool).toHaveBeenCalledTimes(1);
  });
  it("does not overwrite a newer binding while independent readback is pending", async () => {
    const selection = prepare(), pending = deferred<any>(); callTool.mockReturnValueOnce(Promise.resolve({ active_context: candidate })).mockReturnValueOnce(pending.promise);
    const operation = selection.adopt(); await vi.waitFor(() => expect(callTool).toHaveBeenCalledTimes(2));
    setContext({ ...context, avp_session_id: "local-newer" }); const newer = saved(); pending.resolve({ active_context: candidate });
    await expect(operation).rejects.toThrow("已变化"); expect(saved()).toEqual(newer);
  });
  it("blocks competing operations and consumes one confirmation only once", async () => {
    const first = prepare(), second = prepare(), pending = deferred<any>(); callTool.mockReturnValueOnce(pending.promise);
    const operation = first.adopt(); expect(() => prepare()).toThrow("正在处理");
    await expect(second.adopt()).rejects.toMatchObject({ code: "OFFICIAL_BUSY" });
    await expect(official.test()).rejects.toMatchObject({ code: "OFFICIAL_BUSY" });
    pending.resolve({ active_context: candidate }); await operation; expect(callTool).toHaveBeenCalledTimes(2);
  });
});
