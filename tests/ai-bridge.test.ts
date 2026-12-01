import { afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { AiApiBridge } from "../src/main/ai/api-bridge";
import { AI_MODEL } from "../src/shared/ai-contracts";
import { redactAiError, validateAiBaseUrl } from "../src/main/ai/security";
import type { AiToolServer } from "../src/main/ai/tool-server";
import type { AiModelRequestResult, AiModelRequestObserverFactory } from "../src/main/ai/execution";
import type { AiRequestPayloadShape } from "../src/shared/ai-contracts";
import { summarizeAiRequestPayload } from "../src/main/ai/request-payload";

describe("AI credential boundary", () => {
  const bridges: AiApiBridge[] = [];
  afterEach(() => { for (const bridge of bridges) bridge.close(); bridges.length = 0; });
  it.each(["http://example.com/v1", "https://a:b@example.com/v1", "https://example.com/v1?key=secret", "https://127.0.0.1/v1", "file:///key", "https://example.com/#secret"])("rejects unsafe provider addresses: %s", value => {
    expect(() => validateAiBaseUrl(value)).toThrow();
  });
  it("normalizes HTTPS and redacts errors without dumping upstream content", () => {
    expect(validateAiBaseUrl(" https://example.com/v1/ ")).toBe("https://example.com/v1");
    expect(redactAiError(new Error("Bearer secret123 sk-very-long-api-secret token=secret"), ["secret123"])).not.toContain("secret123");
  });
  it("requires a private session token and refuses browser origins and arbitrary proxy paths", async () => {
    const upstream = vi.fn(); const bridge = new AiApiBridge("https://example.com/v1", "real-user-key", upstream); bridges.push(bridge);
    const session = await bridge.start();
    expect((await fetch(`${session.baseUrl}/models`)).status).toBe(403);
    expect((await fetch(`${session.baseUrl}/models`, { headers: { Authorization: `Bearer ${session.token}`, Origin: "https://example.org" } })).status).toBe(403);
    expect((await fetch(`${session.baseUrl}/files`, { headers: { Authorization: `Bearer ${session.token}` } })).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
  it("reallocates a fetch-blocked OS port before exposing an endpoint, without calling the provider", async () => {
    const address = http.Server.prototype.address; let rejected = false;
    const spy = vi.spyOn(http.Server.prototype, "address").mockImplementation(function(this: http.Server) {
      const value = address.call(this);
      if (!rejected && value && typeof value !== "string") { rejected = true; return { ...value, port: 10080 }; }
      return value;
    });
    try {
      const upstream = vi.fn(async () => Response.json({ data: [] }));
      const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream); bridges.push(bridge);
      const session = await bridge.start(); expect(rejected).toBe(true); expect(upstream).not.toHaveBeenCalled();
      expect((await fetch(`${session.baseUrl}/models`, { headers: { Authorization: `Bearer ${session.token}` } })).status).toBe(200);
      expect(upstream).toHaveBeenCalledOnce();
    } finally { spy.mockRestore(); }
  });
  it("can close during startup and then restart without exposing the cancelled endpoint", async () => {
    const upstream = vi.fn(async () => Response.json({ data: [] }));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream); bridges.push(bridge);
    const pending = bridge.start(), rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    bridge.close(); await rejected; expect(upstream).not.toHaveBeenCalled();
    const session = await bridge.start();
    expect((await fetch(`${session.baseUrl}/models`, { headers: { Authorization: `Bearer ${session.token}` } })).status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
  });
  it("keeps the real key upstream, disables ungranted tools, fixes the model and forbids credential redirects", async () => {
    const upstream = vi.fn(async () => new Response('{"ok":true}', { headers: { "content-type": "application/json" } }));
    const bridge = new AiApiBridge("https://example.com/v1", "real-user-key", upstream); bridges.push(bridge);
    const session = await bridge.start();
    const request = (model: string) => fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model, input: "hi", tools: [{ type: "function", name: "shell" }] }) });
    expect((await request("another-model")).status).toBe(400); expect(upstream).not.toHaveBeenCalled();
    expect((await request(AI_MODEL)).status).toBe(200);
    const [url, options] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.com/v1/responses"); expect(options.redirect).toBe("manual");
    expect(options.headers).toMatchObject({ Authorization: "Bearer real-user-key" });
    expect(JSON.parse(String(options.body))).toMatchObject({ model: AI_MODEL, tools: [], tool_choice: "none" });
    expect(JSON.stringify(options)).not.toContain(session.token);
  });
  it("does not expose an upstream error that echoes the key", async () => {
    const bridge = new AiApiBridge("https://example.com/v1", "real-user-key", vi.fn(async () => new Response("bad real-user-key", { status: 401 }))); bridges.push(bridge);
    const session = await bridge.start();
    const response = await fetch(`${session.baseUrl}/models`, { headers: { Authorization: `Bearer ${session.token}` } });
    expect(response.status).toBe(401); const text = await response.text(); expect(text).not.toContain("real-user-key"); expect(text).toContain("API Key 无效");
  });
  it("filters native and nested Code Mode tools inside additional_tools as well as top-level tools", async () => {
    const upstream = vi.fn(async () => new Response('{"output":[]}', { headers: { "content-type": "application/json" } }));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, {} as AiToolServer); bridges.push(bridge);
    const session = await bridge.start();
    const allowed = { type: "namespace", name: "mcp__xinying_pro", tools: [{ type: "function", name: "read_file" }, { type: "function", name: "shell" }, { type: "custom", name: "save_text" }] };
    const input = [{ type: "additional_tools", tools: [{ type: "namespace", name: "functions", tools: [{ type: "custom", name: "exec" }] }, allowed, { type: "function", name: "shell" }] }];
    const result = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL, input, tools: [{ type: "function", name: "mcp__xinying_pro__save_text" }, { type: "custom", name: "exec" }] }) });
    expect(result.status).toBe(200); await result.text();
    const sent = JSON.parse(String((upstream.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(sent.input).toEqual([{ type: "additional_tools", tools: [{ ...allowed, tools: [{ type: "function", name: "read_file" }] }] }]);
    expect(sent.tools).toEqual([{ type: "function", name: "mcp__xinying_pro__save_text" }]); expect(sent.tool_choice).toBe("auto");
  });
  it("isolates a diagnostic allowlist from all production file and generation tools", async () => {
    const upstream = vi.fn(async () => Response.json({ output: [{ type: "function_call", namespace: "mcp__xinying_pro", name: "request_generation" }] }));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, {} as AiToolServer, undefined, ["diagnostic_echo"]); bridges.push(bridge);
    const session = await bridge.start();
    const result = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL,
      tools: [{ type: "namespace", name: "mcp__xinying_pro", tools: ["diagnostic_echo", "read_file", "request_generation", "run_script"].map(name => ({ type: "function", name })) }] }) });
    expect(result.status).toBe(502); expect(await result.text()).not.toContain("request_generation");
    const body = JSON.parse(String((upstream.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.tools[0].tools).toEqual([{ type: "function", name: "diagnostic_echo" }]);
  });
  it("offers only the real registered tool surface, including namespace and deferred definitions", async () => {
    const upstream = vi.fn(async () => Response.json({ output: [] }));
    const modelPolicy = vi.fn(() => ({ names: ["read_file"], assertCurrent: vi.fn() }));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, { modelPolicy } as unknown as AiToolServer); bridges.push(bridge);
    const session = await bridge.start();
    const tools = ["read_file", "request_generation", "transcribe_audio"].map(name => ({ type: "function", name: `mcp__xinying_pro__${name}` }));
    const response = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL, tools, input: [{ type: "additional_tools", tools: [{ type: "namespace", name: "mcp__xinying_pro", tools: ["read_file", "save_generation_plan"].map(name => ({ type: "function", name })) }] }] }) });
    expect(response.status).toBe(200); await response.text(); expect(modelPolicy).toHaveBeenCalledOnce();
    const sent = JSON.parse(String((upstream.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(sent.tools).toEqual([tools[0]]); expect(sent.input[0].tools[0].tools).toEqual([{ type: "function", name: "read_file" }]);
  });
  it("sends no operation tools for a reply-only retry and rejects a provider tool call", async () => {
    const upstream = vi.fn(async () => Response.json({ output: [{ type: "function_call", namespace: "mcp__xinying_pro", name: "read_file" }] }));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, { modelPolicy: () => ({ names: [], assertCurrent() {} }) } as unknown as AiToolServer); bridges.push(bridge);
    const session = await bridge.start();
    const response = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL, tools: [{ type: "function", name: "mcp__xinying_pro__read_file" }] }) });
    expect(response.status).toBe(502); expect(await response.text()).not.toContain("function_call");
    const body = JSON.parse(String((upstream.mock.calls[0] as unknown as [string, RequestInit])[1].body)); expect(body).toMatchObject({ tools: [], tool_choice: "none" });
    expect(upstream).toHaveBeenCalledOnce();
  });
  it("intersects a live policy with an immutable diagnostic ceiling and ignores malformed definitions", async () => {
    const ceiling = ["diagnostic_echo"];
    const upstream = vi.fn(async () => Response.json({ output: [] }));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, { modelPolicy: () => ({ names: ["diagnostic_echo", "request_generation"], assertCurrent() {} }) } as unknown as AiToolServer, undefined, ceiling);
    bridges.push(bridge); ceiling.push("request_generation"); const session = await bridge.start();
    const response = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL,
      tools: [null, false, { type: "namespace", name: "mcp__xinying_pro", tools: [null, { type: "function", name: "diagnostic_echo" }, { type: "function", name: "request_generation" }] }], input: [null] }) });
    expect(response.status).toBe(200); await response.text();
    const body = JSON.parse(String((upstream.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.tools).toEqual([{ type: "namespace", name: "mcp__xinying_pro", tools: [{ type: "function", name: "diagnostic_echo" }] }]);
  });
  it.each([undefined, null, {}, { names: null }, { names: [7], assertCurrent() {} }, { names: [], assertCurrent: false }, { names: [], assertCurrent() {}, signal: {} }])("fails closed for an invalid present policy without dispatch or credential disclosure: %j", async policy => {
    const upstream = vi.fn(); const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, { modelPolicy: () => policy } as unknown as AiToolServer); bridges.push(bridge);
    const session = await bridge.start();
    const response = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL }) });
    expect(response.status).toBe(502); expect(await response.text()).not.toContain("fixture-key"); expect(upstream).not.toHaveBeenCalled();
  });
  const pendingBody = (session: { baseUrl: string; token: string }) => {
    const request = http.request(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` } });
    const response = new Promise<{ status: number; text: string }>((resolve, reject) => {
      request.on("error", reject); request.on("response", res => {
        let text = ""; res.on("data", chunk => { text += chunk; }); res.on("error", reject); res.on("end", () => resolve({ status: res.statusCode!, text }));
      });
    });
    request.flushHeaders(); return { request, response };
  };
  it("captures ownership before a delayed body and refuses to dispatch under the later turn", async () => {
    let owner = "first", captured!: () => void; const seen = new Promise<void>(resolve => { captured = resolve; });
    const upstream = vi.fn();
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, { modelPolicy() { const original = owner; captured(); return { names: ["read_file"], assertCurrent() { if (owner !== original) throw Error("fixture-key-private-owner-error"); } }; } } as unknown as AiToolServer); bridges.push(bridge);
    const session = await bridge.start(), pending = pendingBody(session); await seen; owner = "later";
    pending.request.end(JSON.stringify({ model: AI_MODEL })); const response = await pending.response;
    expect(response.status).toBe(502); expect(response.text).not.toMatch(/fixture-key|private-owner/); expect(upstream).not.toHaveBeenCalled();
  });
  it("freezes tool names for one request while a later request can see newly configured names", async () => {
    const names = ["read_file"]; let captured!: () => void; const seen = new Promise<void>(resolve => { captured = resolve; });
    const modelPolicy = vi.fn(() => { captured(); return { names, assertCurrent() {} }; });
    const upstream = vi.fn(async () => Response.json({ output: [] }));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, { modelPolicy } as unknown as AiToolServer); bridges.push(bridge);
    const session = await bridge.start(), pending = pendingBody(session); await seen; names.push("save_text");
    const body = JSON.stringify({ model: AI_MODEL, tools: ["read_file", "save_text"].map(name => ({ type: "function", name: `mcp__xinying_pro__${name}` })) });
    pending.request.end(body); expect((await pending.response).status).toBe(200);
    await (await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body })).text();
    expect(modelPolicy).toHaveBeenCalledTimes(2);
    const sent = upstream.mock.calls.map(call => JSON.parse(String((call as unknown as [string, RequestInit])[1].body)));
    expect(sent[0].tools).toHaveLength(1); expect(sent[1].tools).toHaveLength(2);
  });
  it.each(["json", "sse"])("blocks a globally known but unconfigured provider tool in %s", async mode => {
    const value = { type: "response.output_item.added", item: { type: "function_call", namespace: "mcp__xinying_pro", name: "request_generation" } };
    const upstream = vi.fn(async () => mode === "sse" ? new Response(`data: ${JSON.stringify(value)}\n\n`, { headers: { "content-type": "text/event-stream" } }) : Response.json(value));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, { modelPolicy: () => ({ names: ["read_file"], assertCurrent() {} }) } as unknown as AiToolServer); bridges.push(bridge);
    const session = await bridge.start(); const result = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL }) });
    const text = await result.text(); expect(text).not.toContain("request_generation"); expect(text).toContain("未自动重试"); expect(upstream).toHaveBeenCalledOnce();
  });
  it.each(["message", "function_call"])("does not forward a delayed %s after its owner changed", async type => {
    let owner = "first", release!: (response: Response) => void, dispatched!: () => void; const sent = new Promise<void>(resolve => { dispatched = resolve; });
    const upstream = vi.fn(async () => { dispatched(); return new Promise<Response>(resolve => { release = resolve; }); });
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, { modelPolicy() { const original = owner; return { names: ["read_file"], assertCurrent() { if (owner !== original) throw Error("owner changed"); } }; } } as unknown as AiToolServer); bridges.push(bridge);
    const session = await bridge.start(); const pending = fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL }) });
    await sent; owner = "later"; release(Response.json({ output: [{ type, name: "mcp__xinying_pro__read_file", content: "private-stale-output" }] }));
    const result = await pending; expect(result.status).toBe(502); expect(await result.text()).not.toMatch(/private-stale-output|read_file|owner changed/);
  });
  it("stops forwarding an already open stream after its turn ends", async () => {
    let live = true, stream!: ReadableStreamDefaultController<Uint8Array>;
    const cancel = vi.fn(); const encoder = new TextEncoder();
    const upstream = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({ start(controller) { stream = controller; controller.enqueue(encoder.encode('data: {"type":"response.created"}\n\n')); }, cancel }), { headers: { "content-type": "text/event-stream" } }));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, { modelPolicy: () => ({ names: ["read_file"], assertCurrent() { if (!live) throw Error("ended"); } }) } as unknown as AiToolServer); bridges.push(bridge);
    const session = await bridge.start(); const response = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL }) });
    const reader = response.body!.getReader(); expect(new TextDecoder().decode((await reader.read()).value)).toContain("response.created");
    live = false; stream.enqueue(encoder.encode('data: {"type":"response.output_text.delta","delta":"private-stale-delta"}\n\n'));
    let tail = ""; for (;;) { const chunk = await reader.read(); if (chunk.done) break; tail += new TextDecoder().decode(chunk.value); }
    expect(tail).not.toContain("private-stale-delta"); expect(tail).toContain("未自动重试"); expect(cancel).toHaveBeenCalledOnce();
  });
  it("cancels a pending provider through the captured turn signal and leaves model discovery available", async () => {
    const abort = new AbortController(); let dispatched!: () => void; const sent = new Promise<void>(resolve => { dispatched = resolve; });
    const modelPolicy = vi.fn(() => ({ names: ["read_file"], signal: abort.signal, assertCurrent() { abort.signal.throwIfAborted(); } }));
    const upstream = vi.fn(async (url: RequestInfo | URL, options?: RequestInit) => {
      if (String(url).endsWith("/models")) return Response.json({ data: [] });
      dispatched(); return new Promise<Response>((_resolve, reject) => options!.signal!.addEventListener("abort", () => reject(Error("aborted")), { once: true }));
    });
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, { modelPolicy } as unknown as AiToolServer); bridges.push(bridge);
    const session = await bridge.start(); await (await fetch(`${session.baseUrl}/models`, { headers: { Authorization: `Bearer ${session.token}` } })).text(); expect(modelPolicy).not.toHaveBeenCalled();
    const pending = fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL }) });
    await sent; abort.abort(); expect((await pending).status).toBe(502); await bridge.drain(); expect(upstream).toHaveBeenCalledTimes(2);
  });
  it.each([
    { type: "function_call", name: "shell" },
    { type: "function_call", namespace: "functions", name: "exec" },
    { type: "custom_tool_call", name: "mcp__xinying_pro__read_file" },
    { type: "code_interpreter_call", code: "unsafe-fixture" },
  ])("blocks unauthorized streamed output before it reaches the engine: $type $name", async item => {
    const upstream = vi.fn(async () => new Response(`data: ${JSON.stringify({ type: "response.output_item.added", item })}\n\n`, { headers: { "content-type": "text/event-stream" } }));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", upstream, {} as AiToolServer); bridges.push(bridge);
    const session = await bridge.start();
    const result = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL, input: "fixture" }) });
    const body = await result.text(); expect(body).not.toContain("response.output_item.added"); expect(body).toContain("未自动重试");
  });
  it("allows only a named Pro-owned function call, including namespaced streamed events", async () => {
    const item = { type: "function_call", namespace: "mcp__xinying_pro", name: "read_file", arguments: "{}" };
    const event = `data: ${JSON.stringify({ type: "response.output_item.added", item })}\n\n`;
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", vi.fn(async () => new Response(event, { headers: { "content-type": "text/event-stream" } })), {} as AiToolServer); bridges.push(bridge);
    const session = await bridge.start();
    const result = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL, input: "fixture" }) });
    expect(await result.text()).toBe(event);
  });
  it("bounds nonstreaming bytes while reading and cancels the upstream instead of allocating the full response", async () => {
    const cancel = vi.fn(); let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(controller) { pulls++; controller.enqueue(new Uint8Array(1024 * 1024).fill(65)); }, cancel });
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", vi.fn(async () => new Response(stream))); bridges.push(bridge);
    const session = await bridge.start();
    const result = await fetch(`${session.baseUrl}/models`, { headers: { Authorization: `Bearer ${session.token}` } });
    expect(result.status).toBe(502);
    const body = await result.text(); expect(body).toContain("未自动重试"); expect(body).not.toContain("AAAA");
    expect(cancel).toHaveBeenCalledTimes(1); expect(pulls).toBeLessThanOrEqual(7);
  });
  it("rejects a provider's different model before forwarding a nonstreaming completion", async () => {
    const provider = vi.fn(async () => new Response(JSON.stringify({ model: "different-model", output: [{ type: "message", content: "must-not-forward" }] })));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", provider); bridges.push(bridge);
    const session = await bridge.start();
    const result = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL, input: "fixture" }) });
    expect(result.status).toBe(502); expect(await result.text()).not.toContain("must-not-forward"); expect(provider).toHaveBeenCalledTimes(1);
  });
  const usageFixture = async (replies: Response[], observe?: AiModelRequestObserverFactory) => {
    const started = vi.fn(); const results: AiModelRequestResult[] = []; const provider = vi.fn(async () => replies.shift()!);
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", provider, undefined, observe ?? (() => ({ start: started, finish: result => results.push(result) })));
    bridges.push(bridge); const session = await bridge.start();
    const post = async (model = AI_MODEL as string) => {
      const response = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model, input: "private-prompt-not-for-metrics" }) });
      const text = await response.text(); await bridge.drain(); return { response, text };
    };
    return { started, results, provider, bridge, session, post };
  };
  it("observes each upstream request, not model discovery or rejected local input", async () => {
    const fixture = await usageFixture([Response.json({ data: [] }), Response.json({ model: AI_MODEL, status: "completed", usage: { input_tokens: 40, output_tokens: 10, input_tokens_details: { cached_tokens: 0 } } })]);
    await (await fetch(`${fixture.session.baseUrl}/models`, { headers: { Authorization: `Bearer ${fixture.session.token}` } })).text();
    await fixture.post("wrong-model"); expect(fixture.started).not.toHaveBeenCalled(); expect(fixture.results).toEqual([]);
    await fixture.post(); expect(fixture.started).toHaveBeenCalledOnce(); expect(fixture.results).toEqual([{ status: "completed", elapsedMs: expect.any(Number), usage: { input: 40, output: 10, cached: 0 } }]);
    expect(JSON.stringify(fixture.results)).not.toMatch(/private-prompt|fixture-key|input_tokens/);
  });
  it("observes only filtered, actually dispatched request structure without exposing request content", async () => {
    const payloads: AiRequestPayloadShape[] = [], start = vi.fn(), finish = vi.fn();
    const upstream = vi.fn(async () => Response.json({ model: AI_MODEL, status: "completed", output: [] }));
    const bridge = new AiApiBridge("https://example.com/v1", "private-api-key", upstream,
      { modelPolicy: () => ({ names: ["read_file"], assertCurrent() {} }) } as unknown as AiToolServer,
      () => ({ start, finish, payload: value => payloads.push(value) }));
    bridges.push(bridge); const session = await bridge.start();
    const body = { model: AI_MODEL, instructions: "private instructions", tools: [{ type: "function", name: "shell", description: "private schema" }],
      input: [{ type: "message", role: "user", content: "private prompt C:/private/file.txt" }, { type: "additional_tools", tools: [{ type: "namespace", name: "mcp__xinying_pro", tools: [{ type: "function", name: "read_file" }] }] }] };
    const before = structuredClone(body), post = async (model = AI_MODEL) => (await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ ...body, model }) })).text();
    await (await fetch(`${session.baseUrl}/models`, { headers: { Authorization: `Bearer ${session.token}` } })).text();
    await post("another-model"); expect(payloads).toEqual([]);
    await post(); await bridge.drain(); expect(body).toEqual(before); expect(payloads).toHaveLength(1); expect(start).toHaveBeenCalledOnce(); expect(finish).toHaveBeenCalledOnce();
    const serialized = String((upstream.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body), sent = JSON.parse(serialized);
    expect(payloads[0]).toEqual(summarizeAiRequestPayload(sent, serialized));
    expect(sent.tools).toEqual([]); expect(payloads[0].toolDefinitions).toBe(1);
    expect(JSON.stringify(payloads)).not.toMatch(/private|shell|read_file|Authorization|file.txt/);
  });
  it("does not change, leak or retry inference when numerical profiling fails", async () => {
    const payload = vi.fn(() => { throw Error("private diagnostic error"); });
    const fixture = await usageFixture([Response.json({ model: AI_MODEL, status: "completed", output: [] })], () => ({ start() {}, finish() {}, payload }));
    const result = await fixture.post(); expect(result.response.status).toBe(200); expect(result.text).not.toContain("private diagnostic");
    expect(payload).toHaveBeenCalledOnce(); expect(fixture.provider).toHaveBeenCalledOnce();
  });
  it("does not truncate or reject inference when a request exceeds the diagnostic traversal bound", async () => {
    const payload = vi.fn(), start = vi.fn(), finish = vi.fn();
    const provider = vi.fn(async () => Response.json({ model: AI_MODEL, status: "completed", output: [] }));
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", provider, undefined, () => ({ start, finish, payload })); bridges.push(bridge);
    const session = await bridge.start(), input = Array.from({ length: 100_001 }, () => null);
    const result = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL, input }) });
    expect(result.status).toBe(200); await result.text(); await bridge.drain();
    expect(payload).not.toHaveBeenCalled(); expect(start).toHaveBeenCalledOnce(); expect(finish).toHaveBeenCalledOnce(); expect(provider).toHaveBeenCalledOnce();
    expect(JSON.parse(String((provider.mock.calls[0] as unknown as [string, RequestInit])[1].body)).input).toEqual(input);
  });
  it("uses only terminal usage and does not duplicate repeated SSE completion events", async () => {
    const events = [
      { type: "response.created", response: { status: "completed", usage: { input_tokens: 999, output_tokens: 999 } } },
      { type: "response.completed", response: { model: AI_MODEL, usage: { input_tokens: 10, output_tokens: 2, input_tokens_details: { cached_tokens: 4 } } } },
      { type: "response.completed", response: { model: AI_MODEL, usage: { input_tokens: 10, output_tokens: 2 } } },
    ];
    const fixture = await usageFixture([new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } })]);
    await fixture.post(); expect(fixture.results).toHaveLength(1); expect(fixture.results[0]).toMatchObject({ status: "completed", usage: { input: 10, output: 2, cached: 4 } });
  });
  it.each([
    [{ input_tokens: 0, output_tokens: 0 }, { input: 0, output: 0, cached: null }],
    [{ input_tokens: -1, output_tokens: "3", input_tokens_details: { cached_tokens: 1.5 } }, { input: null, output: null, cached: null }],
    [{ input_tokens: 1, output_tokens: 5, input_tokens_details: { cached_tokens: 2 } }, { input: 1, output: 5, cached: null }],
    [{}, { input: null, output: null, cached: null }],
  ])("preserves missing/invalid usage rather than inventing zero: %j", async (usage, expected) => {
    const fixture = await usageFixture([Response.json({ model: AI_MODEL, status: "completed", usage })]); await fixture.post(); expect(fixture.results[0].usage).toEqual(expected);
  });
  it("does not trust usage on model substitution and never echoes failed provider bodies", async () => {
    const fixture = await usageFixture([Response.json({ model: "different-model", status: "completed", usage: { input_tokens: 100, output_tokens: 50 } }), new Response("fixture-key private-error", { status: 429 })]);
    await fixture.post(); const failed = await fixture.post(); expect(fixture.results.map(result => [result.status, result.usage])).toEqual([["failed", null], ["failed", null]]);
    expect(failed.text).not.toMatch(/fixture-key|private-error/); expect(fixture.provider).toHaveBeenCalledTimes(2);
  });
  it("marks a clean but receipt-free SSE end as unknown, not completed or zero-cost", async () => {
    const fixture = await usageFixture([new Response('data: {"type":"response.created"}\n\n', { headers: { "content-type": "text/event-stream" } })]);
    await fixture.post(); expect(fixture.results[0]).toMatchObject({ status: "unknown", usage: null });
  });
  it("releases a validated terminal event and drains even when the provider never closes or finishes cancellation", async () => {
    const encoder = new TextEncoder(); let releaseCancel!: () => void;
    const cancel = vi.fn(() => new Promise<void>(resolve => { releaseCancel = resolve; }));
    const completed = { type: "response.completed", response: { model: AI_MODEL, usage: { input_tokens: 10, output_tokens: 2 } } };
    const fixture = await usageFixture([new Response(new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(encoder.encode(`data: {"type":"response.output_text.delta","delta":"synthetic-progress"}\n\ndata: ${JSON.stringify(completed)}\n\n`));
    }, cancel }), { headers: { "content-type": "text/event-stream" } }), Response.json({ model: AI_MODEL, status: "completed", output: [] })]);
    try {
      const result = await fixture.post();
      expect(result.text).toContain("synthetic-progress"); expect(result.text.match(/response\.completed/g)).toHaveLength(1);
      expect(cancel).toHaveBeenCalledOnce();
      expect(fixture.results).toMatchObject([{ status: "completed", usage: { input: 10, output: 2, cached: null } }]);
      // The next turn is not held behind the first HTTP connection or cleanup.
      await fixture.post(); expect(fixture.provider).toHaveBeenCalledTimes(2);
      expect(fixture.results.map(item => item.status)).toEqual(["completed", "completed"]);
    } finally { releaseCancel?.(); }
  });
  it("releases a rate-limit failure and drains without waiting for the provider's error-body cancellation", async () => {
    let releaseCancel!: () => void;
    const cancel = vi.fn(() => new Promise<void>(resolve => { releaseCancel = resolve; }));
    const fixture = await usageFixture([new Response(new ReadableStream({ cancel }), { status: 429 })]);
    try {
      const result = await fixture.post();
      expect(result.response.status).toBe(429); expect(result.text).toContain("服务限流或额度不足");
      expect(cancel).toHaveBeenCalledOnce(); expect(fixture.provider).toHaveBeenCalledOnce();
      expect(fixture.results).toMatchObject([{ status: "failed", usage: null }]);
    } finally { releaseCancel?.(); }
  });
  it.each(["malformed", "model-switch", "truncated"])("rejects a %s event before completion without retry or false success", async tail => {
    const completed = { type: "response.completed", response: { model: AI_MODEL, usage: { input_tokens: 10, output_tokens: 2 } } };
    const bad = tail === "malformed" ? "data: {not-json\n\n" : tail === "model-switch" ? 'data: {"type":"response.created","response":{"model":"different-model"}}\n\n' : 'data: {"type":';
    const fixture = await usageFixture([new Response(`data: {"type":"response.output_text.delta","delta":"synthetic-progress"}\n\n${bad}${tail === "truncated" ? "" : `data: ${JSON.stringify(completed)}\n\n`}`, { headers: { "content-type": "text/event-stream" } })]);
    const result = await fixture.post();
    expect(result.text).not.toContain("response.completed"); expect(result.text).not.toContain("different-model");
    expect(fixture.results).toMatchObject([{ status: "failed", usage: null }]); expect(fixture.provider).toHaveBeenCalledOnce();
  });
  it.each(["malformed", "model-switch", "provider-error"])("does not forward or execute a %s tail after the terminal boundary", async tail => {
    const completed = { type: "response.completed", response: { model: AI_MODEL, usage: { input_tokens: 10, output_tokens: 2 } } };
    const last = tail === "malformed" ? "{not-json" : tail === "model-switch" ? JSON.stringify({ type: "response.created", response: { model: "different-model" } }) : JSON.stringify({ type: "error", message: "private-provider-tail" });
    const fixture = await usageFixture([new Response(`data: ${JSON.stringify(completed)}\n\ndata: ${last}\n\n`, { headers: { "content-type": "text/event-stream" } })]);
    const result = await fixture.post();
    expect(fixture.results).toMatchObject([{ status: "completed", usage: { input: 10, output: 2, cached: null } }]);
    expect(fixture.provider).toHaveBeenCalledOnce(); expect(result.text).toBe(`data: ${JSON.stringify(completed)}\n\n`);
  });
  it.each([null, [], "invalid", { status: "failed" }, { status: "incomplete" }])("rejects a contradictory or invalid completed response %j", async response => {
    const fixture = await usageFixture([new Response(`data: ${JSON.stringify({ type: "response.completed", response })}\n\n`, { headers: { "content-type": "text/event-stream" } })]);
    const result = await fixture.post();
    expect(result.text).not.toContain("response.completed"); expect(result.text).toContain("未自动重试");
    expect(fixture.results).toMatchObject([{ status: "failed", usage: null }]); expect(fixture.provider).toHaveBeenCalledOnce();
  });
  it("finishes an explicit incomplete SSE response without waiting for EOF or claiming success", async () => {
    const cancel = vi.fn(); const value = { type: "response.incomplete", response: { model: AI_MODEL, status: "incomplete", usage: { input_tokens: 7 } } };
    const fixture = await usageFixture([new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(value)}\n\n`)); }, cancel }), { headers: { "content-type": "text/event-stream" } })]);
    const result = await fixture.post(); expect(result.text).toContain("response.incomplete"); expect(result.text).not.toContain("response.completed");
    expect(fixture.results).toMatchObject([{ status: "unknown", usage: { input: 7, output: null, cached: null } }]); expect(cancel).toHaveBeenCalledOnce();
  });
  it("retains partial usage on official incomplete/failed receipts", async () => {
    const fixture = await usageFixture([Response.json({ model: AI_MODEL, status: "incomplete", usage: { input_tokens: 20 } }), Response.json({ model: AI_MODEL, status: "failed", usage: { output_tokens: 3 } })]);
    await fixture.post(); await fixture.post(); expect(fixture.results).toMatchObject([{ status: "unknown", usage: { input: 20, output: null, cached: null } }, { status: "failed", usage: { input: null, output: 3, cached: null } }]);
  });
  it("does not let an observer failure alter, leak or retry a provider call", async () => {
    const fixture = await usageFixture([Response.json({ model: AI_MODEL, status: "completed" })], () => ({ start: () => { throw Error("observer-secret"); }, finish: () => { throw Error("observer-secret"); } }));
    const response = await fixture.post(); expect(response.response.status).toBe(200); expect(response.text).not.toContain("observer-secret"); expect(fixture.provider).toHaveBeenCalledOnce();
  });
  it("captures the original observer before network awaits and drains a cancelled provider", async () => {
    const results: AiModelRequestResult[] = []; let owner = "original"; const owners: string[] = [];
    let dispatched!: () => void; const sent = new Promise<void>(resolve => { dispatched = resolve; });
    const bridge = new AiApiBridge("https://example.com/v1", "fixture-key", async (_url, options) => {
      dispatched(); return new Promise<Response>((_resolve, reject) => options!.signal!.addEventListener("abort", () => reject(Error("aborted")), { once: true }));
    }, undefined, () => { const captured = owner; return { start() {}, finish: result => { owners.push(captured); results.push(result); } }; });
    bridges.push(bridge); const session = await bridge.start();
    const request = fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL }) }).catch(() => null);
    await sent; owner = "new-turn"; bridge.close(); await bridge.drain(); await request;
    expect(owners).toEqual(["original"]); expect(results).toMatchObject([{ status: "interrupted", usage: null }]);
  });
});
