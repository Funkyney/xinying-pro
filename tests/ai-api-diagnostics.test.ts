import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiApiDiagnostics } from "../src/main/ai/api-diagnostics";
import { AI_MODEL } from "../src/shared/ai-contracts";
import type { AiApiDiagnosticReport } from "../src/shared/ai-api-diagnostics";
import { AiRuntime } from "../src/main/ai/runtime";

function response(text: string, options: { deltas?: boolean; model?: string | null; tool?: { challenge: string }; delayedEof?: boolean } = {}) {
  const id = Math.random().toString(36).slice(2);
  const item = options.tool ? { id: `fc_${id}`, type: "function_call", namespace: "mcp__xinying_pro", name: "diagnostic_echo", call_id: `call_${id}`, arguments: JSON.stringify(options.tool), status: "completed" }
    : { id: `msg_${id}`, type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
  const events = [
    { type: "response.created", response: { id: `resp_${id}`, object: "response", status: "in_progress", output: [] } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, ...(!options.tool ? { status: "in_progress", content: [] } : {}) } },
    ...(!options.tool && options.deltas !== false ? [{ type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta: text }] : []),
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: `resp_${id}`, object: "response", status: "completed", ...(options.model === null ? {} : { model: options.model ?? AI_MODEL }), output: [item], usage: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } },
  ];
  const bytes = new TextEncoder().encode(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""));
  return new Response(options.delayedEof ? new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(bytes); setTimeout(() => { try { controller.close(); } catch { /* Cancelled by the consumer. */ } }, 100);
  } }) : bytes, { headers: { "content-type": "text/event-stream" } });
}
let root = "", diagnostics: AiApiDiagnostics | undefined;
afterEach(async () => {
  diagnostics?.cancelPending(); await diagnostics?.drain(); vi.restoreAllMocks();
  if (root) { expect(path.dirname(root)).toBe(os.tmpdir()); expect(path.basename(root)).toMatch(/^xinying-api-probe-/); await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }); }
});
const setup = (request: typeof fetch, changes: AiApiDiagnosticReport[] = [], runtime?: (root: string) => AiRuntime) => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-api-probe-"));
  diagnostics = new AiApiDiagnostics(root, () => ({ baseUrl: "https://fixture.invalid/v1", apiKey: "fixture-not-a-real-user-key" }), report => { if (report) changes.push(report); }, { request, runtime, turnTimeoutMs: 15_000 });
  return diagnostics;
};
function provider(tamper: "none" | "image" | "tools" | "loop" | "model" | "streaming" | "conversation" | "missing-model" | "text" = "none") {
  const bodies: any[] = []; let marker = "";
  const request = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)); bodies.push(body);
    expect(body.model).toBe(AI_MODEL); expect(body.max_output_tokens).toBe(2048);
    const input = JSON.stringify(body.input), number = bodies.length;
    if (number === 1) { marker = input.match(/记住标记 ([a-f0-9]{20})/)![1]; return response(tamper === "text" ? "PRIVATE_SYNTHETIC_WRONG_RESPONSE" : marker, { model: tamper === "model" ? "different-model" : tamper === "missing-model" ? null : AI_MODEL, deltas: tamper !== "streaming" }); }
    if (number === 2) {
      const userInputs = body.input.filter((item: any) => item.role === "user"); expect(JSON.stringify(userInputs.at(-1))).not.toContain(marker);
      expect(input).toContain(marker); return response(tamper === "conversation" ? "WRONG" : marker);
    }
    if (number === 3) {
      const image = body.input.flatMap((item: any) => item.content ?? []).find((item: any) => item.type === "input_image");
      expect(image.image_url).toMatch(/^data:image\/png;base64,/);
      const { data, info } = await sharp(Buffer.from(image.image_url.split(",")[1], "base64")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const color = (offset: number) => { const [r, g, b] = [...data.subarray(offset, offset + 3)]; return b > 200 ? "BLUE" : r > 200 && g > 200 ? "YELLOW" : r > 200 ? "RED" : "GREEN"; };
      expect(info.width).toBe(256); return response(tamper === "image" ? "WRONG" : `${color(0)}|${color(255 * 3)}`);
    }
    if (tamper === "tools") return response("已经调用工具了");
    if (number === 4 || tamper === "loop") return response("", { tool: { challenge: input.match(/challenge为([a-f0-9]{20})/)![1] } });
    const outputs = body.input.filter((item: any) => item.type === "function_call_output").flatMap((item: any) => item.output);
    const value = outputs.map((item: any) => { try { return JSON.parse(item.text); } catch { return null; } }).find((item: any) => item?.receipt);
    expect(value?.receipt).toMatch(/^[a-f0-9]{24}$/); return response(value.receipt);
  });
  return { request: request as typeof fetch, bodies };
}

describe("opt-in API capability diagnostics with actual private official engine and in-memory API only", () => {
  it("does not launch an engine, create directories, read Skills or request an API before native approval", async () => {
    const request = vi.fn(); const runtime = vi.fn(); const probe = setup(request, [], runtime);
    expect(probe.status()).toBeNull(); const report = await probe.run(async () => false);
    expect(report.status).toBe("cancelled"); expect(report.finishedAt).toBeTruthy(); expect(report.steps.every(item => item.status === "skipped")).toBe(true);
    expect(request).not.toHaveBeenCalled(); expect(runtime).not.toHaveBeenCalled(); expect(fs.readdirSync(root)).toEqual([]); expect(probe.isBusy()).toBe(false);
  });
  it("verifies all five capabilities with 5 bounded requests, actual image pixels and a real inert MCP call", async () => {
    const fixture = provider(), changes: AiApiDiagnosticReport[] = [], roots: string[] = [];
    const probe = setup(fixture.request, changes, directory => { roots.push(directory); return new AiRuntime(directory); });
    const report = await probe.run(async () => true);
    expect(report, JSON.stringify(report)).toMatchObject({ status: "completed", requests: 5, inputTokens: 100, outputTokens: 25, usageRequests: 5 });
    expect(report.steps.map(step => step.status)).toEqual(["passed", "passed", "passed", "passed", "passed"]);
    expect(roots).toHaveLength(1); expect(fs.existsSync(roots[0])).toBe(false);
    const definitions = fixture.bodies[0].input.filter((item: any) => item.type === "additional_tools").flatMap((item: any) => item.tools).flatMap((item: any) => item.tools);
    expect(definitions.map((item: any) => item.name)).toEqual(["diagnostic_echo"]);
    expect(JSON.stringify(changes)).not.toContain("fixture-not-a-real-user-key"); expect(changes.length).toBeGreaterThan(10);
    expect(report.note).toContain("不等于Seedance"); expect(probe.isBusy()).toBe(false);
  }, 30_000);
  it("accepts a real-engine text receipt when EOF arrives after the completion event instead of misclassifying the consumer close", async () => {
    let calls = 0;
    const probe = setup((async (_url, init) => {
      calls++; const input = JSON.stringify(JSON.parse(String(init?.body)).input);
      const marker = input.match(/记住标记 ([a-f0-9]{20})/)?.[1];
      if (calls === 1) return response(marker!, { delayedEof: true });
      return new Response("fixture stops after the first-round proof", { status: 429 });
    }) as typeof fetch);
    const report = await probe.run(async () => true);
    expect(report.steps[0].status, JSON.stringify(report)).toBe("passed");
    expect(report.steps[1].status, JSON.stringify(report)).toBe("passed");
    expect(report.requests).toBe(2); expect(report.status).toBe("failed");
    expect(report.steps.find(step => step.name === "conversation")?.status).toBe("failed");
  }, 30_000);
  it.each(["image", "tools", "streaming", "conversation"] as const)("does not infer %s compatibility from a basic reply or a model self-report", async tamper => {
    const fixture = provider(tamper), probe = setup(fixture.request); const report = await probe.run(async () => true);
    expect(report.steps.find(step => step.name === tamper)?.status, JSON.stringify(report)).toBe("failed");
    expect(report.steps.find(step => step.name === "text")?.status).toBe("passed"); expect(report.requests).toBeLessThanOrEqual(5);
  }, 30_000);
  it("rejects a returned model switch and skips untested capabilities without trying another model", async () => {
    const fixture = provider("model"), probe = setup(fixture.request); const report = await probe.run(async () => true);
    expect(report.status).toBe("failed"); expect(report.requests).toBe(1); expect(fixture.bodies).toHaveLength(1);
    expect(report.steps.find(step => step.name === "image")?.status).toBe("skipped");
  }, 30_000);
  it("does not verify the fixed model when the provider omits its identity even if the answer matches", async () => {
    const fixture = provider("missing-model"), probe = setup(fixture.request); const report = await probe.run(async () => true);
    expect(report.status).toBe("failed"); expect(report.steps[0].status).toBe("failed"); expect(report.requests).toBe(1);
    expect(report.note).toContain("完整回执1；指定模型声明0；随机标记吻合");
    expect(report.steps.find(step => step.name === "streaming")?.status).toBe("passed");
  }, 30_000);
  it("distinguishes wrong text from missing model evidence without exposing response content or retrying", async () => {
    const fixture = provider("text"), probe = setup(fixture.request); const report = await probe.run(async () => true);
    expect(report.status).toBe("failed"); expect(report.requests).toBe(1); expect(fixture.bodies).toHaveLength(1);
    expect(report.steps[0].note).toContain("完整回执1；指定模型声明1；随机标记不吻合");
    expect(report.steps.find(step => step.name === "streaming")?.status).toBe("passed");
    expect(report.steps.find(step => step.name === "image")?.status).toBe("skipped");
    expect(JSON.stringify(report)).not.toContain("PRIVATE_SYNTHETIC_WRONG_RESPONSE");
    expect(JSON.stringify(report)).not.toContain("fixture-not-a-real-user-key");
  }, 30_000);
  it("does not turn a closed event consumer into a failed operation or a stuck lock", async () => {
    const probe = setup(vi.fn()); (probe as any).changed = () => { throw Error("fixture UI closed"); };
    expect((await probe.run(async () => false)).status).toBe("cancelled"); expect(probe.isBusy()).toBe(false); expect(() => probe.reset()).not.toThrow();
  });
  it("caps a looping model before the sixth API request instead of silently burning Tokens", async () => {
    const fixture = provider("loop"), probe = setup(fixture.request); const report = await probe.run(async () => true);
    expect(report.status).toBe("failed"); expect(report.requests).toBe(5); expect(fixture.bodies).toHaveLength(5);
    expect(report.steps.find(step => step.name === "tools")?.status).toBe("failed");
  }, 30_000);
  it("stops an in-flight request, refuses duplicate starts and never sends later probes", async () => {
    let entered = false;
    const request = vi.fn(async (_url: unknown, init?: RequestInit) => {
      entered = true; return new Promise<Response>((_resolve, reject) => { init!.signal!.addEventListener("abort", () => reject(Error("fixture cancelled")), { once: true }); });
    });
    const probe = setup(request as typeof fetch), pending = probe.run(async () => true);
    await vi.waitFor(() => expect(entered).toBe(true), { timeout: 15_000 });
    await expect(probe.run(async () => true)).rejects.toThrow("正在进行");
    const report = await probe.stop(probe.status()!.id); await pending;
    expect(report?.status).toBe("cancelled"); expect(report?.steps[0].status).toBe("cancelled"); expect(request).toHaveBeenCalledOnce(); expect(probe.isBusy()).toBe(false);
  }, 30_000);
});
