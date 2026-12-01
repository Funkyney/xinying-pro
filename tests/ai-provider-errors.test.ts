import { afterEach, describe, expect, it, vi } from "vitest";
import { AiApiBridge } from "../src/main/ai/api-bridge";
import { AI_MODEL } from "../src/shared/ai-contracts";
import type { AiModelRequestResult } from "../src/main/ai/execution";

describe("AI provider failures stay outside the private engine", () => {
  const bridges: AiApiBridge[] = [];
  afterEach(async () => {
    for (const bridge of bridges) bridge.close();
    await Promise.all(bridges.map(bridge => bridge.drain()));
    bridges.length = 0;
  });

  const credential = "fixture-provider-credential-NOT-A-REAL-KEY";
  const detail = `provider-private-detail ${credential}`;
  const usage = { input_tokens: 23, output_tokens: 2, input_tokens_details: { cached_tokens: 7 } };
  const failures = [
    { name: "response failed", value: { type: "response.failed", response: { model: AI_MODEL, status: "failed", usage, error: { code: "server_error", message: detail, debug: detail } } } },
    { name: "nonstream response", value: { model: AI_MODEL, status: "failed", usage, error: { code: "server_error", message: detail } } },
    { name: "error event", value: { type: "error", code: "server_error", message: detail, param: detail } },
    { name: "error envelope", value: { error: { type: "invalid_request_error", code: "server_error", message: detail }, debug: detail } },
  ];

  it.each(failures.flatMap(test => ["json", "sse"].map(mode => ({ ...test, mode }))))("suppresses HTTP 200 $name in $mode without replay", async ({ value, mode }) => {
    const results: AiModelRequestResult[] = [];
    const upstream = vi.fn(async () => mode === "json" ? Response.json(value) : new Response(`event: ${value.type ?? "error"}\ndata: ${JSON.stringify(value)}\n\n`, { headers: { "content-type": "text/event-stream" } }));
    const bridge = new AiApiBridge("https://provider.invalid/v1", credential, upstream, undefined, () => ({ start() {}, finish: result => results.push(result) }));
    bridges.push(bridge);
    const session = await bridge.start();
    const response = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL, input: "synthetic test" }) });
    const text = await response.text();
    await bridge.drain();
    if (mode === "json") expect(response.status).toBe(502);
    else {
      expect(response.headers.get("content-type")).toContain("text/event-stream");
      expect(text.trim().split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => JSON.parse(line.slice(5)))).toEqual([
        { type: "error", code: "upstream_error", message: "AI 服务返回生成错误，本次请求未自动重试" },
      ]);
    }
    expect(text.includes(credential)).toBe(false);
    expect(text.includes("provider-private-detail")).toBe(false);
    expect(text).toContain("未自动重试");
    expect(upstream).toHaveBeenCalledOnce();
    expect(results).toHaveLength(1);
    expect(results[0].status).toBe("failed");
    if ("usage" in value || "response" in value) expect(results[0].usage).toEqual({ input: 23, output: 2, cached: 7 });
    else expect(results[0].usage).toBeNull();
    expect(JSON.stringify(results).includes(credential)).toBe(false);
  });

  it("does not release completion after an earlier failure or leak its provider details", async () => {
    const results: AiModelRequestResult[] = [];
    const complete = { type: "response.completed", response: { model: AI_MODEL, status: "completed", usage } };
    const failure = failures[0].value;
    const bridge = new AiApiBridge("https://provider.invalid/v1", credential, async () => new Response(
      [failure, complete].map(value => `data: ${JSON.stringify(value)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } },
    ), undefined, () => ({ start() {}, finish: result => results.push(result) }));
    bridges.push(bridge);
    const session = await bridge.start();
    const response = await fetch(`${session.baseUrl}/responses`, { method: "POST", headers: { Authorization: `Bearer ${session.token}` }, body: JSON.stringify({ model: AI_MODEL }) });
    const text = await response.text();
    await bridge.drain();
    expect(text).not.toContain("response.completed");
    expect(text.includes(credential)).toBe(false);
    expect(results).toMatchObject([{ status: "failed", usage: { input: 23, output: 2, cached: 7 } }]);
  });
});
