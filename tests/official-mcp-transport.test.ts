import { describe, expect, it, vi } from "vitest";
import { AppError } from "../src/core/errors";
import { OfficialMcpTransport, officialToolWasNotDispatched, toolData } from "../src/main/official-mcp/transport";

function harness(reply: (id: number) => Response | Promise<Response>) {
  const requests: any[] = [];
  const request = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)); requests.push({ ...body, headers: init?.headers });
    if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-03-26" } }, { headers: { "mcp-session-id": "fixture-session" } });
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    return reply(body.id);
  }) as typeof fetch;
  return { transport: new OfficialMcpTransport(async () => "fixture-token", request), requests, request };
}
describe("official Streamable HTTP transport", () => {
  it("proves only a pre-dispatch token failure, preserving its safe classification without a business request", async () => {
    let tokens = 0;
    const original = new AppError("OFFICIAL_AUTH_REQUIRED", "请重新连接");
    const request = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.method === "initialize") return Response.json({ id: body.id, result: { protocolVersion: "2025-03-26" } });
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      throw Error("Must not dispatch the paid business request");
    }) as typeof fetch;
    const transport = new OfficialMcpTransport(async () => { if (++tokens === 3) throw original; return "fixture"; }, request);
    const error = await transport.callTool("blue_exec_api").catch(value => value);
    expect(error).toMatchObject({ code: "OFFICIAL_AUTH_REQUIRED" }); expect(officialToolWasNotDispatched(error)).toBe(true);
    expect(officialToolWasNotDispatched(original)).toBe(false); expect(error).not.toBe(original);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it.each(["request-throw", "http-auth", "rpc-error", "upstream-proof"])("never claims a sent business request was not dispatched (%s)", async scenario => {
    const { transport, requests } = harness(id => {
      if (scenario === "request-throw") throw new AppError("OFFICIAL_AUTH_REQUIRED", "fixture");
      if (scenario === "http-auth") return new Response(null, { status: 401 });
      if (scenario === "rpc-error") return Response.json({ id, error: { code: -32603 } });
      return Response.json({ id, result: { isError: true, structuredContent: { error: "denied", officialToolWasNotDispatched: true } } });
    });
    const error = await transport.callTool("blue_exec_api").catch(value => value);
    expect(error).toBeInstanceOf(AppError); expect(officialToolWasNotDispatched(error)).toBe(false);
    expect(officialToolWasNotDispatched(JSON.parse(JSON.stringify(error)))).toBe(false);
    expect(requests.filter(item => item.method === "tools/call")).toHaveLength(1);
  });
  it("proves initialization failure does not mean the business CREATE was sent", async () => {
    const request = vi.fn(async () => new Response(null, { status: 500 })) as typeof fetch;
    const error = await new OfficialMcpTransport(async () => "fixture", request).callTool("blue_exec_api").catch(value => value);
    expect(error).toMatchObject({ code: "OFFICIAL_MCP_HTTP_ERROR" }); expect(officialToolWasNotDispatched(error)).toBe(true);
    expect(request).toHaveBeenCalledOnce();
  });
  it("initializes once, preserves MCP headers and decodes JSON", async () => {
    const { transport, requests } = harness(id => Response.json({ id, result: { structuredContent: { data: "okay" } } }));
    expect(await transport.callTool("first")).toEqual({ data: "okay" }); await transport.callTool("second");
    expect(requests.map(item => item.method)).toEqual(["initialize", "notifications/initialized", "tools/call", "tools/call"]);
    expect(requests[2].headers["Mcp-Session-Id"]).toBe("fixture-session");
  });
  it.each([false, true])("sends the negotiated protocol on all post-initialize requests with server session=%s", async stateful => {
    const requests: any[] = [];
    const request = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)); requests.push({ ...body, headers: init?.headers });
      if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-11-25" } },
        stateful ? { headers: { "mcp-session-id": "fixture-session" } } : undefined);
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      return Response.json({ jsonrpc: "2.0", id: body.id, result: { structuredContent: { okay: true } } });
    }) as typeof fetch;
    const transport = new OfficialMcpTransport(async () => "fixture-token", request);
    await transport.callTool("browse_contexts"); await transport.callTool("get_current_context");
    expect(requests[0].headers["MCP-Protocol-Version"]).toBeUndefined();
    expect(requests.map(item => item.method)).toEqual(["initialize", "notifications/initialized", "tools/call", "tools/call"]);
    for (const item of requests.slice(1)) {
      expect(item.headers["MCP-Protocol-Version"]).toBe("2025-11-25");
      expect(item.headers["Mcp-Session-Id"]).toBe(stateful ? "fixture-session" : undefined);
    }
  });
  it("handles CRLF split at every byte in an SSE response", async () => {
    const { transport } = harness(id => {
      const raw = `: heartbeat\r\n\r\nevent: message\r\ndata: ${JSON.stringify({ id, result: { content: [{ type: "text", text: '{"data":"完成"}' }] } })}\r\n\r\n`;
      const bytes = new TextEncoder().encode(raw);
      return new Response(new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } }), { headers: { "content-type": "text/event-stream" } });
    });
    expect(await transport.callTool("test")).toEqual({ data: "完成" });
  });
  it("returns a complete SSE receipt and releases the queue without waiting for stream teardown", async () => {
    let release!: () => void, cancels = 0, timeout: ReturnType<typeof setTimeout> | undefined;
    const cleanup = new Promise<void>(resolve => { release = resolve; });
    const { transport, requests } = harness(id => {
      if (requests.filter(item => item.method === "tools/call").length !== 1) return Response.json({ id, result: { structuredContent: { next: true } } });
      return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new TextEncoder().encode(`event: message\ndata: ${JSON.stringify({ id, result: { structuredContent: { receipt: "accepted" } } })}\n\n`)); },
        cancel() { cancels++; return cleanup; },
      }), { headers: { "content-type": "text/event-stream" } });
    });
    const first = transport.callTool("first"), second = transport.callTool("second");
    try {
      const completed = await Promise.race([Promise.all([first, second]), new Promise(resolve => { timeout = setTimeout(() => resolve("cleanup-stalled"), 250); })]);
      expect(completed).toEqual([{ receipt: "accepted" }, { next: true }]);
      expect(cancels).toBe(1);
      expect(requests.filter(item => item.method === "tools/call").map(item => item.params.name)).toEqual(["first", "second"]);
    } finally { clearTimeout(timeout); release(); await Promise.allSettled([first, second]); }
  });
  it.each([403, 429, 500])("does not hold a rejected HTTP %s request behind body cleanup", async status => {
    let release!: () => void, timeout: ReturnType<typeof setTimeout> | undefined;
    const cleanup = new Promise<void>(resolve => { release = resolve; });
    const { transport, requests } = harness(id => requests.filter(item => item.method === "tools/call").length === 1
      ? new Response(new ReadableStream({ cancel: () => cleanup }), { status })
      : Response.json({ id, result: { structuredContent: { okay: true } } }));
    const first = transport.callTool("rejected").catch(error => ({ code: error.code })), second = transport.callTool("next-explicit-read");
    try {
      const completed = await Promise.race([Promise.all([first, second]), new Promise(resolve => { timeout = setTimeout(() => resolve("cleanup-stalled"), 250); })]);
      expect(completed).toEqual([{ code: status === 403 ? "OFFICIAL_AUTH_REQUIRED" : "OFFICIAL_MCP_HTTP_ERROR" }, { okay: true }]);
      expect(requests.filter(item => item.method === "tools/call").map(item => item.params.name)).toEqual(["rejected", "next-explicit-read"]);
    } finally { clearTimeout(timeout); release(); await Promise.allSettled([first, second]); }
  });
  it("keeps the official business rejection when SSE teardown also rejects", async () => {
    const { transport, requests } = harness(id => {
      if (requests.filter(item => item.method === "tools/call").length !== 1) return Response.json({ id, result: { structuredContent: { next: true } } });
      return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ id, result: { isError: true, structuredContent: { code: "PERMISSION_DENIED" } } })}\n\n`)); },
        cancel() { return Promise.reject(Error("private teardown detail must not escape")); },
      }), { headers: { "content-type": "text/event-stream" } });
    });
    await expect(transport.callTool("blue_exec_api")).rejects.toMatchObject({
      code: "OFFICIAL_MCP_REJECTED", details: { officialFailure: { reason: "permission", serverCode: "PERMISSION_DENIED" } },
    });
    expect(await transport.callTool("next-explicit-read")).toEqual({ next: true });
    expect(requests.filter(item => item.method === "tools/call").map(item => item.params.name)).toEqual(["blue_exec_api", "next-explicit-read"]);
  });
  it("never replays a potentially dispatched request on failure", async () => {
    const { transport, requests } = harness(() => { throw new Error("sensitive-token-should-not-leak"); });
    await expect(transport.callTool("paid-create")).rejects.toMatchObject({ code: "OFFICIAL_MCP_TRANSPORT_INTERRUPTED" });
    expect(requests.filter(item => item.method === "tools/call")).toHaveLength(1);
  });
  it("identifies the rejected tool and safe cause without replay or response leakage", async () => {
    const { transport, requests } = harness(id => Response.json({ id, result: { isError: true, content: [{ type: "text", text: '{"error":{"code":"API_NOT_FOUND","message":"secret-token"}}' }] } }));
    await expect(transport.callTool("blue_query_api_docs", { api_code: "fixture", context_ref: "private-ref" })).rejects.toMatchObject({
      code: "OFFICIAL_MCP_REJECTED", details: { officialFailure: { stage: "blue_query_api_docs", reason: "api-unavailable", serverCode: "API_NOT_FOUND" } },
    });
    expect(requests.filter(item => item.method === "tools/call")).toHaveLength(1);
  });
  it.each([401, 403, 429, 500])("fails closed on HTTP %s without returning server payloads", async status => {
    const { transport } = harness(() => new Response("secret upstream response", { status }));
    await expect(transport.callTool("test")).rejects.not.toHaveProperty("message", expect.stringContaining("secret"));
  });
  it("validates response IDs and rejects malformed payloads", async () => {
    const { transport } = harness(id => Response.json({ id: id + 1, result: {} }));
    await expect(transport.callTool("test")).rejects.toMatchObject({ code: "OFFICIAL_MCP_INVALID_RESPONSE" });
    expect(() => toolData({ content: [{ type: "text", text: "not json" }] })).toThrow();
  });
  it.each([false, true])("identifies an oversized response without raising the 8 MiB cap, leaking content or replaying (SSE=%s)", async sse => {
    let canceled = 0;
    const { transport, requests } = harness(id => {
      const value = JSON.stringify({ id, result: { structuredContent: { privateData: "x".repeat(8 * 1024 * 1024) } } });
      const bytes = new TextEncoder().encode(sse ? `data: ${value}\n\n` : value);
      return new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes); }, cancel() { canceled++; } }),
        { headers: { "content-type": sse ? "text/event-stream" : "application/json" } });
    });
    await expect(transport.callTool("blue_exec_api")).rejects.toMatchObject({ code: "OFFICIAL_MCP_RESPONSE_TOO_LARGE", message: "官方 MCP 响应超过安全大小限制" });
    expect(canceled).toBe(1); expect(requests.filter(item => item.method === "tools/call")).toHaveLength(1);
  });
  it.each([{ isError: true }, { structuredContent: { code: 1001 } }, { structuredContent: { status: "fail" } }])("rejects business errors safely", response => {
    expect(() => toolData(response)).toThrow();
  });
});
