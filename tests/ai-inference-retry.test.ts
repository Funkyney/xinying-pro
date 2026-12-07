import { afterEach, describe, expect, it, vi } from "vitest";
import { AiApiBridge } from "../src/main/ai/api-bridge";
import { aiRejectedInferenceRetryDelay } from "../src/main/ai/inference-retry";
import { AI_MODEL } from "../src/shared/ai-contracts";
import type { AiToolServer } from "../src/main/ai/tool-server";
import type { AiModelRequestResult } from "../src/main/ai/execution";

describe("bounded rejected-inference recovery, not tool/business replay", () => {
  const bridges: AiApiBridge[] = [];
  afterEach(async () => { for (const bridge of bridges) { bridge.close(); await bridge.drain(); } bridges.length = 0; });
  const post = async (session: { baseUrl: string; token: string }) => {
    const response = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL, input: "fixture-only", tools: [] }) });
    return { status: response.status, text: await response.text() };
  };
  it.each([502, 503, 504])("retries explicit HTTP %i before any engine output, recording every dispatched inference", async status => {
    const provider = vi.fn().mockResolvedValueOnce(new Response("private-echoed-error", { status, headers: { "retry-after": "0" } })).mockResolvedValueOnce(Response.json({ model: AI_MODEL, status: "completed", output: [], usage: { input_tokens: 3, output_tokens: 1 } }));
    const results: AiModelRequestResult[] = [], starts = vi.fn(), payload = vi.fn();
    const bridge = new AiApiBridge("https://fixture.invalid/v1", "fixture-only-key", provider, undefined, () => ({ start: starts, payload, finish: result => results.push(result) })); bridges.push(bridge);
    expect((await post(await bridge.start())).status).toBe(200); await bridge.drain();
    expect(provider).toHaveBeenCalledTimes(2); expect(starts).toHaveBeenCalledTimes(2); expect(payload).toHaveBeenCalledTimes(2); expect(results.map(x => x.status)).toEqual(["failed", "completed"]);
    expect(provider.mock.calls[0][1].body).toBe(provider.mock.calls[1][1].body); expect(JSON.stringify(results)).not.toMatch(/fixture-only-key|private-echoed/);
  });
  it("caps permanent gateway failure at three attempts without leaking provider errors", async () => {
    const provider = vi.fn(async () => new Response("private fixture-only-key", { status: 503, headers: { "retry-after": "0" } }));
    const bridge = new AiApiBridge("https://fixture.invalid/v1", "fixture-only-key", provider); bridges.push(bridge);
    const value = await post(await bridge.start()); expect(value.status).toBe(503); expect(value.text).not.toMatch(/private|fixture-only-key/); expect(provider).toHaveBeenCalledTimes(3);
  });
  it.each([400, 401, 403, 404, 408, 413, 429, 500])("does not blindly retry HTTP %i", async status => {
    const provider = vi.fn(async () => new Response("fixture error", { status }));
    const bridge = new AiApiBridge("https://fixture.invalid/v1", "fixture-only-key", provider); bridges.push(bridge);
    expect((await post(await bridge.start())).status).toBe(status); expect(provider).toHaveBeenCalledOnce();
  });
  it("does not retry a network exception or an invalid success response", async () => {
    for (const provider of [vi.fn().mockRejectedValue(Error("network-unknown")), vi.fn(async () => Response.json({ output: [], error: { message: "provider-internal-failure" } }))]) {
      const bridge = new AiApiBridge("https://fixture.invalid/v1", "fixture-only-key", provider); bridges.push(bridge);
      expect((await post(await bridge.start())).status).toBe(502); expect(provider).toHaveBeenCalledOnce();
    }
  });
  it("rechecks original turn ownership before dispatching another attempt", async () => {
    let live = true;
    const provider = vi.fn(async () => { live = false; return new Response("fixture", { status: 503 }); });
    const tools = { modelPolicy: () => ({ names: [], assertCurrent() { if (!live) throw Error("old turn"); } }) } as unknown as AiToolServer;
    const bridge = new AiApiBridge("https://fixture.invalid/v1", "fixture-only-key", provider, tools); bridges.push(bridge);
    expect((await post(await bridge.start())).status).toBe(502); expect(provider).toHaveBeenCalledOnce();
  });
  it("canceling during backoff prevents the next inference and drains", async () => {
    let rejected!: () => void; const first = new Promise<void>(resolve => { rejected = resolve; });
    const provider = vi.fn(async () => { rejected(); return new Response("fixture", { status: 503, headers: { "retry-after": "1" } }); });
    const bridge = new AiApiBridge("https://fixture.invalid/v1", "fixture-only-key", provider); bridges.push(bridge); const session = await bridge.start();
    const pending = post(session).catch(() => undefined); await first; bridge.close(); await pending; await bridge.drain(); expect(provider).toHaveBeenCalledOnce();
  });
  it("does not retry model discovery or MCP/business endpoints", async () => {
    const provider = vi.fn(async () => new Response("fixture", { status: 503, headers: { "retry-after": "0" } }));
    const handle = vi.fn(async () => new Response("fixture", { status: 503 }));
    const bridge = new AiApiBridge("https://fixture.invalid/v1", "fixture-only-key", provider, { handle } as unknown as AiToolServer); bridges.push(bridge); const session = await bridge.start();
    await (await fetch(`${session.baseUrl}/models`, { headers: { authorization: `Bearer ${session.token}` } })).text(); expect(provider).toHaveBeenCalledOnce();
    await (await fetch(session.baseUrl.replace(/\/v1$/, "/mcp"), { method: "POST", headers: { authorization: `Bearer ${session.token}` }, body: "fixture" })).text(); expect(handle).toHaveBeenCalledOnce(); expect(provider).toHaveBeenCalledOnce();
  });
  it("honors short retry-after but does not stall the user on long provider delays", () => {
    expect(aiRejectedInferenceRetryDelay(new Response(null, { status: 503 }), 0)).toBe(400);
    expect(aiRejectedInferenceRetryDelay(new Response(null, { status: 503 }), 1)).toBe(1200);
    expect(aiRejectedInferenceRetryDelay(new Response(null, { status: 503 }), 2)).toBeNull();
    expect(aiRejectedInferenceRetryDelay(new Response(null, { status: 503, headers: { "retry-after": "60" } }), 0)).toBeNull();
  });
});
