import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { context } from "./official-mcp-fixture";

const key = "official_mcp_context_v1";
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
describe("Pro original-identity capability inspection", () => {
  let temp: string, db: XinyingDatabase, service: XinyingService;
  let official: OfficialMcpService, callTool: ReturnType<typeof vi.fn>, runtime: any, oauth: any;
  const save = (value: unknown) => db.db.prepare("INSERT OR REPLACE INTO settings (key,value_json,updated_at) VALUES (?,?,?)").run(key, JSON.stringify(value), "before");
  beforeEach(() => {
    temp = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-capability-test-")); const paths = createAppPaths(temp);
    db = new XinyingDatabase(paths.databasePath); service = new XinyingService(db, paths); save(context);
    runtime = { available: vi.fn(async () => true), install: vi.fn(), upload: vi.fn() };
    oauth = { store: { available: () => true, read: vi.fn(() => ({ clientId: "fixture-client" })) }, connecting: false, connect: vi.fn(), disconnect: vi.fn(), accessToken: vi.fn() };
    callTool = vi.fn(async (name: string, args: any) => {
      if (name === "get_current_context") return { active_context: context };
      if (name === "blue_list_apis") return { data: { apis: [{ api_code: "video_create" }, { api_code: "image_create" }] } };
      if (name === "blue_query_api_docs") return { data: { api_code: args.api_code, operation: "create", request_schema: { properties: { prompt: { type: "string" }, tools: { type: "array", items: { type: "string" } } } } } };
      throw Error(`Unexpected tool ${name}`);
    });
    official = new OfficialMcpService(service, oauth, runtime, { callTool, reset: vi.fn() });
  });
  afterEach(() => {
    vi.restoreAllMocks(); db.close();
    const target = path.resolve(temp); if (path.dirname(target) !== os.tmpdir() || !path.basename(target).startsWith("xinying-capability-test-")) throw Error("Unexpected cleanup target");
    fs.rmSync(target, { recursive: true, force: true });
  });
  it("reads only explicit metadata under the exact original ref and leaves persistent state untouched", async () => {
    service.createProject({ name: "Preserved draft", prompt: "Keep this prompt" });
    const before = db.db.serialize();
    await official.status(); expect(callTool).not.toHaveBeenCalled();
    const catalog = await official.capabilities();
    expect(catalog).toMatchObject({ projectId: context.project_id, sessionId: context.avp_session_id, items: [{ apiCode: "image_create" }, { apiCode: "video_create" }] });
    const first = catalog.items[0];
    expect(await official.inspectCapability(first.selectionId)).toMatchObject({ apiCode: "image_create", requestProjection: { status: "resolved", fields: ["prompt", "tools"] },
      navigationDeclarations: { request: { status: "inspected", fields: [], omittedFieldCount: 2, incompleteReasons: [] }, response: { status: "not-declared" } } });
    expect(callTool.mock.calls).toEqual([
      ["get_current_context", { context_ref: context.context_ref }], ["blue_list_apis", { context_ref: context.context_ref }],
      ["get_current_context", { context_ref: context.context_ref }], ["blue_query_api_docs", { api_code: "image_create", context_ref: context.context_ref }],
    ]);
    expect(db.db.serialize()).toEqual(before); expect(runtime.upload).not.toHaveBeenCalled(); expect(runtime.install).not.toHaveBeenCalled();
    expect(JSON.stringify(catalog)).not.toMatch(/context_ref|fixture-client|request_schema/);
    first.apiCode = "injected_create";
    expect(await official.inspectCapability(first.selectionId)).toMatchObject({ apiCode: "image_create" });
  });
  it.each(["no-auth", "connecting", "no-context", "wrong-mode"])("does not discover a default workspace for %s", async reason => {
    if (reason === "no-auth") oauth.store.read.mockReturnValue(null);
    if (reason === "connecting") oauth.connecting = true;
    if (reason === "no-context") save(null);
    if (reason === "wrong-mode") save({ ...context, mode: "skill" });
    await expect(official.capabilities()).rejects.toThrow(); expect(callTool).not.toHaveBeenCalled(); expect((await official.status()).busy).toBe(false);
  });
  it.each(["missing", "project", "session", "mode", "ref"])("does not adopt or discover under a changed %s", async reason => {
    const actual = reason === "missing" ? null : { ...context, ...(reason === "project" ? { project_id: "other" } : reason === "session" ? { avp_session_id: "other" } : reason === "mode" ? { mode: "skill" } : { context_ref: "other-ref" }) };
    const before = db.db.serialize(); callTool.mockResolvedValueOnce({ active_context: actual });
    await expect(official.capabilities()).rejects.toThrow(); expect(callTool).toHaveBeenCalledTimes(1); expect(db.db.serialize()).toEqual(before);
  });
  it.each(["client", "context"])("rejects %s changes while the catalogue read is pending", async reason => {
    const pending = deferred<any>(); callTool.mockImplementationOnce(() => pending.promise);
    const operation = official.capabilities();
    if (reason === "client") oauth.store.read.mockReturnValue({ clientId: "different-client" }); else save({ ...context, avp_session_id: "other" });
    pending.resolve({ active_context: context }); await expect(operation).rejects.toThrow(); expect(callTool).toHaveBeenCalledTimes(1);
  });
  it("blocks concurrent discovery, docs and connection before any duplicate dispatch", async () => {
    const pending = deferred<any>(); callTool.mockImplementationOnce(() => pending.promise); const operation = official.capabilities();
    await expect(official.capabilities()).rejects.toMatchObject({ code: "OFFICIAL_BUSY" });
    await expect(official.connect()).rejects.toMatchObject({ code: "OFFICIAL_BUSY" });
    await expect(official.inspectCapability("a".repeat(36))).rejects.toMatchObject({ code: "OFFICIAL_BUSY" });
    pending.resolve({ active_context: context }); await operation; expect(callTool).toHaveBeenCalledTimes(2);
  });
  it.each(["arbitrary_api", "", null, "a".repeat(36)])("does not allow arbitrary selector %s", async value => {
    await expect(official.inspectCapability(value as string)).rejects.toThrow(); expect(callTool).not.toHaveBeenCalled();
  });
  it("expires selectors after ten minutes, on clock rollback, refresh and reconnect", async () => {
    const now = Date.now(), date = vi.spyOn(Date, "now").mockReturnValue(now);
    const one = await official.capabilities();
    date.mockReturnValue(now + 10 * 60_000); await expect(official.inspectCapability(one.items[0].selectionId)).rejects.toThrow(/失效/);
    date.mockReturnValue(now - 1); await expect(official.inspectCapability(one.items[0].selectionId)).rejects.toThrow(/失效/);
    date.mockReturnValue(now); await official.capabilities(); await expect(official.inspectCapability(one.items[0].selectionId)).rejects.toThrow();
    const two = await official.capabilities(); await official.disconnect(); await expect(official.inspectCapability(two.items[0].selectionId)).rejects.toThrow();
  });
  it("rejects stale docs and clears the busy gate after failure without retry", async () => {
    const catalog = await official.capabilities(), pending = deferred<any>();
    callTool.mockImplementationOnce(async () => ({ active_context: context })).mockImplementationOnce(() => pending.promise);
    const operation = official.inspectCapability(catalog.items[0].selectionId);
    await vi.waitFor(() => expect(callTool).toHaveBeenCalledTimes(4)); save({ ...context, avp_session_id: "other" });
    pending.resolve({ data: { api_code: "image_create", request_schema: {} } });
    await expect(operation).rejects.toMatchObject({ code: "OFFICIAL_CAPABILITY_INSPECTION_CHANGED" });
    expect((await official.status()).busy).toBe(false); expect(callTool).toHaveBeenCalledTimes(4);
  });
  it("does not reinterpret unreadable catalogues as an empty list or execute other tools", async () => {
    callTool.mockImplementationOnce(async () => ({ active_context: context })).mockResolvedValueOnce({ unknown: [] });
    await expect(official.capabilities()).rejects.toMatchObject({ code: "OFFICIAL_CAPABILITY_INSPECTION_INVALID" });
    expect(callTool.mock.calls.map(([name]) => name)).toEqual(["get_current_context", "blue_list_apis"]);
    expect((await official.status()).busy).toBe(false);
  });
});
