import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OfficialMcpTransport } from "../src/main/official-mcp/transport";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { context } from "./official-mcp-fixture";

const tool = (name = "declared_conversations") => ({ name, description: "private-description", annotations: { readOnlyHint: true },
  inputSchema: { type: "object", properties: { project_id: { type: "string" }, context_ref: { type: "string", default: "private-ref" } } },
  outputSchema: { type: "object", properties: { sessions: { type: "array", items: { properties: { session_id: { type: "string" } } } } } } });
const roots: string[] = [], databases: XinyingDatabase[] = [];
function setup(pages: any[] = [{ tools: [tool()] }]) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-tool-discovery-")); roots.push(folder);
  const paths = createAppPaths(folder), db = new XinyingDatabase(paths.databasePath); databases.push(db);
  const core = new XinyingService(db, paths);
  const save = (value: unknown) => db.db.prepare("INSERT OR REPLACE INTO settings(key,value_json,updated_at) VALUES(?,?,?)")
    .run("official_mcp_context_v1", JSON.stringify(value), "before");
  save(context);
  const oauth: any = { store: { available: () => true, read: vi.fn(() => ({ clientId: "fixture-client" })) }, connecting: false };
  const callTool = vi.fn(async (name: string, input: any) => {
    expect(name).toBe("get_current_context"); expect(input).toEqual({ context_ref: context.context_ref }); return { active_context: context };
  });
  const listTools = vi.fn(async () => pages.shift());
  const runtime: any = { available: async () => true, install: vi.fn(), upload: vi.fn() };
  const official = new OfficialMcpService(core, oauth, runtime, { callTool, listTools, reset: vi.fn() } as any);
  return { official, core, db, oauth, runtime, callTool, listTools, save };
}
afterEach(() => {
  vi.restoreAllMocks(); databases.splice(0).forEach(db => db.close());
  for (const folder of roots.splice(0)) {
    if (path.dirname(folder) !== os.tmpdir() || !path.basename(folder).startsWith("xinying-tool-discovery-")) throw Error("Unexpected cleanup target");
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

describe("official MCP native tool discovery, not business API discovery", () => {
  it("uses the MCP tools/list method and the existing negotiated, serialized transport", async () => {
    const requests: any[] = [];
    const request = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)); requests.push({ ...body, headers: init?.headers });
      if (body.method === "initialize") return Response.json({ id: body.id, result: { protocolVersion: "2025-11-25" } }, { headers: { "mcp-session-id": "fixture-session" } });
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      if (body.method === "tools/list") return Response.json({ id: body.id, result: { tools: [tool()], nextCursor: "opaque-cursor" } });
      return Response.json({ id: body.id, result: { structuredContent: { okay: true } } });
    }) as typeof fetch;
    const transport = new OfficialMcpTransport(async () => "fixture-token", request);
    const [page, business] = await Promise.all([(transport as any).listTools(), transport.callTool("explicit-read")]);
    expect(page).toEqual({ tools: [tool()], nextCursor: "opaque-cursor" }); expect(business).toEqual({ okay: true });
    await (transport as any).listTools("opaque-cursor");
    expect(requests.map(item => item.method)).toEqual(["initialize", "notifications/initialized", "tools/list", "tools/call", "tools/list"]);
    expect(requests.at(-1).params).toEqual({ cursor: "opaque-cursor" });
    for (const item of requests.slice(1)) {
      expect(item.headers["MCP-Protocol-Version"]).toBe("2025-11-25"); expect(item.headers["Mcp-Session-Id"]).toBe("fixture-session");
    }
  });
  it("reads all native pages under the original identity without executing tools or persisting metadata", async () => {
    const { official, db, listTools, callTool, runtime } = setup([{ tools: [tool()], nextCursor: "private-cursor" }, { tools: [tool("other_tool")] }]);
    const before = db.db.serialize(), report = await (official as any).toolCatalog();
    expect(report).toMatchObject({ projectId: context.project_id, sessionId: context.avp_session_id, items: [
      { name: "declared_conversations", inputProjection: { status: "resolved", fields: ["project_id"], omittedFieldCount: 1 },
        navigationDeclarations: { response: { status: "inspected", fields: expect.arrayContaining([expect.objectContaining({ path: "sessions[].session_id" })]) } } },
      { name: "other_tool" },
    ] });
    expect(listTools.mock.calls).toEqual([[], ["private-cursor"]]); expect(callTool).toHaveBeenCalledOnce();
    expect(JSON.stringify(report)).not.toMatch(/private-|context_ref|description|annotations|readOnlyHint|default|inputSchema|outputSchema|fixture-client/);
    expect(db.db.serialize()).toEqual(before); expect(runtime.upload).not.toHaveBeenCalled(); expect(runtime.install).not.toHaveBeenCalled();
    expect((await official.status()).busy).toBe(false);
  });
  it.each(["missing-auth", "connecting", "missing-context", "wrong-mode"])("does not discover or initialize a replacement context for %s", async reason => {
    const h = setup();
    if (reason === "missing-auth") h.oauth.store.read.mockReturnValue(null);
    if (reason === "connecting") h.oauth.connecting = true;
    if (reason === "missing-context") h.save(null);
    if (reason === "wrong-mode") h.save({ ...context, mode: "skill" });
    await expect((h.official as any).toolCatalog()).rejects.toThrow(); expect(h.listTools).not.toHaveBeenCalled(); expect(h.callTool).not.toHaveBeenCalled();
  });
  it.each(["actor", "context"])("rejects a changed %s between pages before dispatching the next page", async reason => {
    const h = setup();
    h.listTools.mockImplementationOnce(async () => {
      if (reason === "actor") h.oauth.store.read.mockReturnValue({ clientId: "other-client" }); else h.save({ ...context, avp_session_id: "other" });
      return { tools: [tool()], nextCursor: "next" };
    });
    await expect((h.official as any).toolCatalog()).rejects.toMatchObject({ code: "OFFICIAL_CAPABILITY_INSPECTION_CHANGED" });
    expect(h.listTools).toHaveBeenCalledOnce(); expect((await h.official.status()).busy).toBe(false);
  });
  it.each([
    [{ tools: [tool()], nextCursor: "again" }, { tools: [tool("second")], nextCursor: "again" }],
    [{ tools: [tool()], nextCursor: "next" }, { tools: [tool()] }],
    [{ tools: [], nextCursor: "next" }], [{ tools: [tool()], nextCursor: "" }], [{ tools: [tool()], nextCursor: 7 }],
    [{ unexpected: [] }], [{ tools: [tool("private token")] }], [{ tools: [null] }], [{ tools: [tool(), tool()] }],
  ].map(pages => [pages]))("rejects incomplete, duplicate or malformed native tool pages %#", async pages => {
    const h = setup(structuredClone(pages));
    await expect((h.official as any).toolCatalog()).rejects.toMatchObject({ code: "OFFICIAL_TOOL_CATALOG_INVALID" });
    expect((await h.official.status()).busy).toBe(false); expect(h.callTool).toHaveBeenCalledOnce();
  });
  it("does not claim an empty but complete native catalogue means no business capabilities", async () => {
    const h = setup([{ tools: [] }]); expect(await (h.official as any).toolCatalog()).toMatchObject({ items: [] });
    expect(h.listTools).toHaveBeenCalledOnce(); expect(h.callTool).toHaveBeenCalledOnce();
  });
  it("retains a visible native tool even when its schemas cannot be projected", async () => {
    const h = setup([{ tools: [{ name: "declared_tool", inputSchema: { type: "object", patternProperties: { "[a-z]": {} } } }] }]);
    const report = await (h.official as any).toolCatalog();
    expect(report.items[0]).toMatchObject({ name: "declared_tool", inputProjection: { status: "unresolved" }, navigationDeclarations: { response: { status: "not-declared" } } });
  });
  it("does not expose annotations as execution grants or replay an unsuccessful list read", async () => {
    const h = setup(); h.listTools.mockRejectedValue(Error("local fixture failure"));
    await expect((h.official as any).toolCatalog()).rejects.toThrow("local fixture failure");
    expect(h.listTools).toHaveBeenCalledOnce(); expect((await h.official.status()).busy).toBe(false);
  });
  it("bounds native page count, total tools and response size without partial success", async () => {
    const scenarios = [
      Array.from({ length: 100 }, (_, index) => ({ tools: [tool(`tool_${index}`)], nextCursor: `cursor_${index}` })),
      [{ tools: Array.from({ length: 512 }, (_, index) => tool(`tool_${index}`)), nextCursor: "next" }, { tools: [tool("overflow")] }],
      [{ tools: [{ ...tool(), description: "x".repeat(4 * 1024 * 1024) }] }],
    ];
    for (const pages of scenarios) {
      const h = setup(pages); await expect((h.official as any).toolCatalog()).rejects.toMatchObject({ code: "OFFICIAL_TOOL_CATALOG_INVALID" });
      expect(h.listTools.mock.calls.length).toBeLessThanOrEqual(100); expect((await h.official.status()).busy).toBe(false);
    }
  });
  it("shares the service busy guard with ordinary capability and connection actions", async () => {
    const h = setup(); let resolve!: (value: any) => void;
    h.listTools.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const pending = (h.official as any).toolCatalog(); await vi.waitFor(() => expect(h.listTools).toHaveBeenCalledOnce());
    await expect((h.official as any).toolCatalog()).rejects.toMatchObject({ code: "OFFICIAL_BUSY" });
    await expect(h.official.capabilities()).rejects.toMatchObject({ code: "OFFICIAL_BUSY" });
    await expect(h.official.disconnect()).rejects.toMatchObject({ code: "OFFICIAL_BUSY" });
    resolve({ tools: [] }); await pending; expect((await h.official.status()).busy).toBe(false);
  });
  it("binds queued native discovery to the original connection on reset", async () => {
    let release!: (value: string) => void;
    const request = vi.fn(async () => { throw Error("No old queued RPC should dispatch"); }) as typeof fetch;
    const transport = new OfficialMcpTransport(() => new Promise(resolve => { release = resolve; }), request);
    const first = transport.callTool("first"), queued = transport.listTools();
    const outcomes = Promise.allSettled([first, queued]); await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    transport.reset(); release("fixture-token");
    for (const outcome of await outcomes) {
      expect(outcome.status).toBe("rejected"); if (outcome.status === "rejected") expect(outcome.reason.code).toBe("OFFICIAL_MCP_CONNECTION_CHANGED");
    }
    expect(request).not.toHaveBeenCalled();
  });
  it("does not retry a rejected tools/list request or expose its RPC payload", async () => {
    let lists = 0;
    const request = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.method === "initialize") return Response.json({ id: body.id, result: { protocolVersion: "2025-03-26" } });
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      lists++; return Response.json({ id: body.id, error: { code: -32601, message: "private upstream data" } });
    }) as typeof fetch;
    const error = await new OfficialMcpTransport(async () => "fixture-token", request).listTools().catch(value => value);
    expect(error.code).toBe("OFFICIAL_MCP_RPC_ERROR"); expect(JSON.stringify(error)).not.toContain("private"); expect(lists).toBe(1);
  });
});
