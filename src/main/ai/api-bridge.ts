import http from "node:http";
import { once } from "node:events";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { AiModelRequestObserver, AiModelRequestObserverFactory, AiModelRequestResult } from "./execution";
import { AI_MODEL } from "../../shared/ai-contracts";
import { validateAiBaseUrl } from "./security";
import { AI_TOOL_NAMES, type AiToolServer } from "./tool-server";
import { listenOnBrowserSafeLoopback } from "../loopback-listener";
import { watchAiAbort } from "./cancellation";
import { summarizeAiRequestPayload } from "./request-payload";
import { aiRejectedInferenceRetryDelay, waitAiInferenceRetry } from "./inference-retry";

type AiBridgeTools = Pick<AiToolServer, "handle"> & Partial<Pick<AiToolServer, "modelPolicy">>;
interface AiBridgeToolPolicy { readonly names: ReadonlySet<string>; readonly signal?: AbortSignal; assertCurrent(): void }

class AiProviderFailure extends Error {
  constructor() { super("AI 服务返回生成错误，本次请求未自动重试"); }
}

/** The real API key never enters engine config, child env, command line or renderer status. */
export class AiApiBridge {
  private server: http.Server | null = null;
  private starting: AbortController | null = null;
  private readonly token = randomBytes(32).toString("hex");
  private readonly active = new Set<AbortController>();
  private readonly pending = new Set<Promise<void>>();
  private readonly modelToolNames: Set<string>;
  constructor(private readonly baseUrl: string, private readonly apiKey: string, private readonly request = fetch, private readonly tools?: AiBridgeTools, private readonly observe?: AiModelRequestObserverFactory, toolNames: readonly string[] = AI_TOOL_NAMES, private readonly model: string = AI_MODEL) {
    validateAiBaseUrl(baseUrl);
    // Main-process-owned allowlist. Diagnostics uses one inert tool, never the
    // production file/generation tool surface. No request can change this list.
    this.modelToolNames = new Set(toolNames.map(name => `mcp__xinying_pro__${name}`));
  }
  async start(): Promise<{ baseUrl: string; token: string }> {
    if (this.server) throw new Error("AI 连接已启动");
    const server = http.createServer((req, res) => {
      const pending = this.handle(req, res); this.pending.add(pending);
      void pending.then(() => this.pending.delete(pending), () => this.pending.delete(pending));
    });
    this.server = server;
    const startup = new AbortController(); this.starting = startup;
    server.requestTimeout = 120_000;
    server.headersTimeout = 10_000;
    try {
      const port = await listenOnBrowserSafeLoopback(server, startup.signal);
      startup.signal.throwIfAborted();
      return { baseUrl: `http://127.0.0.1:${port}/v1`, token: this.token };
    } catch (error) {
      if (this.server === server) this.server = null;
      throw error;
    } finally { if (this.starting === startup) this.starting = null; }
  }
  close(): void {
    this.starting?.abort();
    for (const controller of this.active) controller.abort();
    this.active.clear(); this.server?.closeAllConnections(); this.server?.close(); this.server = null;
  }
  async drain(): Promise<void> { await Promise.allSettled([...this.pending]); }
  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const bearer = req.headers.authorization?.replace(/^Bearer /, "") ?? "";
    const expected = Buffer.from(this.token); const supplied = Buffer.from(bearer);
    if (req.headers.origin || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      res.writeHead(403).end(); return;
    }
    const route = req.url === "/v1/responses" && req.method === "POST" ? "responses"
      : req.url === "/v1/models" && req.method === "GET" ? "models" : req.url === "/mcp" && this.tools ? "mcp" : null;
    if (!route) { res.writeHead(404).end(); return; }
    // Capture ownership before body/network awaits. No request content is observed.
    let observer: AiModelRequestObserver | undefined;
    try { if (route === "responses") observer = this.observe?.(); } catch { /* Nonessential diagnostics. */ }
    const observe = (action: () => void) => { try { action(); } catch { /* Never alter inference. */ } };
    let began: number | undefined;
    let outcome: AiModelRequestResult["status"] = "unknown";
    let usage: AiModelRequestResult["usage"] = null;
    let terminal = false;
    const captureUsage = (value: any, streamEvent = false) => {
      if (route !== "responses" || terminal) return;
      const response = value.response ?? value;
      const terminalEvent = ["response.completed", "response.failed", "response.incomplete"].includes(value.type);
      // Keep reported failure usage even on a gateway's nonstandard error
      // envelope. It can never release a successful terminal event.
      if (streamEvent && !terminalEvent && response.status !== "failed") return;
      const status = value.type === "response.completed" ? "completed" : value.type === "response.failed" ? "failed" : value.type === "response.incomplete" ? "incomplete" : response.status;
      if (!["completed", "failed", "incomplete"].includes(status)) return;
      if (streamEvent && terminalEvent && (!value.response || typeof value.response !== "object" || Array.isArray(value.response)
        || response.status !== undefined && response.status !== status)) throw new Error("AI 结束事件与响应状态不一致");
      terminal = true; outcome = status === "completed" ? "completed" : status === "failed" ? "failed" : "unknown";
      const count = (number: unknown) => typeof number === "number" && Number.isSafeInteger(number) && number >= 0 ? number : null;
      const input = count(response.usage?.input_tokens); const output = count(response.usage?.output_tokens);
      let cached = count(response.usage?.input_tokens_details?.cached_tokens);
      if (cached !== null && input !== null && cached > input) cached = null;
      usage = { input, output, cached };
    };
    const controller = new AbortController();
    let unwatchPolicy = () => {};
    let upstream: Response | undefined;
    let streamingResponse = false;
    const timeout = setTimeout(() => controller.abort(), 10 * 60_000);
    this.active.add(controller);
    res.on("close", () => { if (!res.writableFinished) controller.abort(); });
    try {
      // Never refresh this policy after a body/network await: an old request
      // cannot borrow a new turn, nor widen an inert diagnostic allowlist.
      const policy = route === "responses" ? this.captureModelPolicy() : undefined;
      policy?.assertCurrent();
      if (policy?.signal) unwatchPolicy = watchAiAbort(policy.signal, () => controller.abort());
      let body: string | undefined;
      let payloadInput: Record<string, any> | undefined;
      if (route === "mcp") {
        const chunks: Buffer[] = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > 2 * 1024 * 1024) { res.writeHead(413).end(); return; } chunks.push(Buffer.from(chunk)); }
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) if (typeof value === "string") headers.set(name, value);
        const response = await this.tools!.handle(new Request("http://127.0.0.1/mcp", { method: req.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}), signal: controller.signal }));
        const outgoingHeaders: Record<string, string> = {}; response.headers.forEach((value, key) => { outgoingHeaders[key] = value; });
        res.writeHead(response.status, outgoingHeaders);
        res.end(Buffer.from(await response.arrayBuffer())); return;
      }
      if (route === "responses") {
        const chunks: Buffer[] = []; let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 32 * 1024 * 1024) { res.writeHead(413).end(); return; }
          chunks.push(Buffer.from(chunk));
        }
        body = Buffer.concat(chunks).toString("utf8");
        policy!.assertCurrent();
        const parsed = JSON.parse(body);
        if (parsed.model !== this.model || parsed.background === true) {
          res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "仅允许指定模型的前台请求，不允许自动换模型" } })); return;
        }
        // Native shell/fs tools are never allowed through. Our local MCP checks
        // the active conversation's grant on every invocation in the main process.
        parsed.tools = this.allowedTools(parsed.tools, policy!.names);
        let extraTools = 0;
        if (Array.isArray(parsed.input)) parsed.input = parsed.input.map((item: any) => {
          if (item?.type !== "additional_tools") return item;
          const tools = this.allowedTools(item.tools, policy!.names); extraTools += tools.length; return { ...item, tools };
        }).filter((item: any) => item?.type !== "additional_tools" || item.tools.length);
        parsed.tool_choice = parsed.tools.length || extraTools ? "auto" : "none";
        body = JSON.stringify(parsed);
        payloadInput = parsed;
      }
      policy?.assertCurrent(); controller.signal.throwIfAborted();
      if (route === "responses") {
        began = performance.now(); observe(() => observer?.start());
        if (observer?.payload) observe(() => observer!.payload!(summarizeAiRequestPayload(payloadInput!, body!)));
      }
      // Do not retain an extra parsed copy of large image/history payloads while
      // waiting for the network. Only numerical summaries reach the observer.
      payloadInput = undefined;
      for (let retries = 0; ; retries++) {
        policy?.assertCurrent(); controller.signal.throwIfAborted();
        upstream = await this.request(`${this.baseUrl}/${route}`, {
          method: req.method, body, redirect: "manual", signal: controller.signal,
          headers: { Authorization: `Bearer ${this.apiKey}`, "content-type": "application/json", accept: req.headers.accept ?? "application/json" },
        });
        policy?.assertCurrent(); controller.signal.throwIfAborted();
        // Only an explicit gateway rejection, before forwarding any headers or
        // output. A fetch exception, invalid reply or partial stream is never
        // replayed. This loop never handles the MCP/paid business routes.
        const delay = route === "responses" ? aiRejectedInferenceRetryDelay(upstream, retries) : null;
        if (delay === null) break;
        await upstream.body?.cancel().catch(() => undefined);
        if (began !== undefined) observe(() => observer?.finish({ status: "failed", elapsedMs: performance.now() - began!, usage: null }));
        began = undefined; observer = undefined;
        await waitAiInferenceRetry(delay, controller.signal);
        policy?.assertCurrent(); controller.signal.throwIfAborted();
        // Recheck the original turn before creating another numerical observer;
        // no stale request may attach its retry to a newer conversation.
        try { observer = this.observe?.(); } catch { /* Diagnostics only. */ }
        began = performance.now(); observe(() => observer?.start());
        if (observer?.payload) {
          observe(() => observer?.payload?.(summarizeAiRequestPayload(JSON.parse(body!), body!)));
        }
      }
      policy?.assertCurrent(); controller.signal.throwIfAborted();
      if (!upstream.ok) {
        outcome = "failed";
        // Do not echo upstream errors: some gateways include the submitted credential.
        const labels: Record<number, string> = { 401: "API Key 无效或已失效", 403: "API 或指定模型权限不足", 404: "服务不支持所需接口或指定模型", 429: "服务限流或额度不足" };
        res.writeHead(upstream.status >= 300 && upstream.status < 400 ? 502 : upstream.status, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: labels[upstream.status] ?? `AI 服务请求失败（HTTP ${upstream.status}）` } }));
        controller.abort(); void upstream.body?.cancel().catch(() => undefined); return;
      }
      const outgoingHeaders = { "content-type": upstream.headers.get("content-type") ?? "application/json", "cache-control": "no-store" };
      if (upstream.body && upstream.headers.get("content-type")?.includes("text/event-stream")) {
        res.writeHead(200, outgoingHeaders);
        streamingResponse = true;
        let pending = ""; const decoder = new TextDecoder();
        const reader = upstream.body.getReader(); let ended = false, acceptedTerminal = false;
        try {
          for (;;) {
            const chunk = await reader.read();
            policy?.assertCurrent(); controller.signal.throwIfAborted();
            if (chunk.done) { ended = true; break; }
            pending += decoder.decode(chunk.value, { stream: true });
            if (pending.length > 4 * 1024 * 1024) throw new Error("AI 事件过大");
            let separator: number;
            while ((separator = pending.search(/\r?\n\r?\n/)) >= 0) {
              const match = /\r?\n\r?\n/.exec(pending.slice(separator))!;
              const event = pending.slice(0, separator); pending = pending.slice(separator + match[0].length);
              const data = event.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
              if (data && data !== "[DONE]") {
                const value = JSON.parse(data); this.checkToolOutput(value, policy?.names ?? this.modelToolNames); captureUsage(value, true); this.checkProviderFailure(value);
                observe(() => observer?.event?.({ streamDelta: value.type === "response.output_text.delta" && typeof value.delta === "string" && value.delta.length > 0,
                  modelMatched: (value.response?.model ?? value.model) === this.model }));
              }
              policy?.assertCurrent(); controller.signal.throwIfAborted();
              const frame = `${event}\n\n`;
              if (terminal) {
                // HTTP Responses SSE completes at its explicit terminal event,
                // not TCP EOF. Waiting for EOF can stall the next model/tool
                // step for minutes on a keep-alive gateway. Validate this final
                // event first, deliver it once, then stop reading this response.
                // Never forward trailing events or turn them into a new call.
                acceptedTerminal = true; res.end(frame); return;
              }
              if (!res.write(frame)) await once(res, "drain", { signal: controller.signal });
            }
            if (res.destroyed) break;
          }
          if (pending.trim()) throw new Error("AI 事件流未完整结束");
        } finally {
          if (!ended) {
            if (acceptedTerminal) controller.abort();
            // Closing the upstream is cleanup, not an additional condition for
            // the already-validated receipt or for draining the local handler.
            void reader.cancel().catch(() => undefined);
          }
          reader.releaseLock();
        }
      } else if (upstream.body) {
        const text = await this.readBoundedText(upstream.body, controller, () => policy?.assertCurrent());
        const value = JSON.parse(text); this.checkToolOutput(value, policy?.names ?? this.modelToolNames); captureUsage(value); this.checkProviderFailure(value);
        observe(() => observer?.event?.({ streamDelta: false, modelMatched: (value.response?.model ?? value.model) === this.model }));
        policy?.assertCurrent(); controller.signal.throwIfAborted();
        res.writeHead(200, outgoingHeaders); res.write(text);
      }
      policy?.assertCurrent(); controller.signal.throwIfAborted();
      res.end();
    } catch (error) {
      // Preserve reported usage on an invalid/failed terminal event, but never
      // release it as success. A valid HTTP SSE terminal has already returned.
      outcome = controller.signal.aborted ? "interrupted" : "failed";
      controller.abort();
      void upstream?.body?.cancel().catch(() => undefined);
      const message = error instanceof AiProviderFailure ? error.message : "AI 服务连接失败或超时，当前请求未自动重试";
      if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
      if (!res.destroyed) {
        // Keep an already-started SSE response valid. Never forward provider
        // failure details, even when its HTTP transport reported success: a
        // gateway may echo Authorization, request content or internal traces.
        res.end(streamingResponse ? `event: error\ndata: ${JSON.stringify({ type: "error", code: "upstream_error", message })}\n\n` : JSON.stringify({ error: { message } }));
      }
    } finally {
      unwatchPolicy(); clearTimeout(timeout); this.active.delete(controller);
      if (began !== undefined) observe(() => observer?.finish({ status: outcome, elapsedMs: performance.now() - began!, usage }));
    }
  }
  private async readBoundedText(stream: ReadableStream<Uint8Array>, controller: AbortController, assertCurrent = () => {}): Promise<string> {
    const reader = stream.getReader(); const chunks: Uint8Array[] = []; let size = 0;
    try {
      for (;;) {
        assertCurrent(); controller.signal.throwIfAborted();
        const { value, done } = await reader.read(); assertCurrent(); controller.signal.throwIfAborted(); if (done) break;
        size += value.byteLength;
        if (size > 4 * 1024 * 1024 || controller.signal.aborted) throw new Error("AI 响应过大或请求已停止");
        chunks.push(value);
      }
      return Buffer.concat(chunks).toString("utf8");
    } catch (error) { await reader.cancel().catch(() => undefined); throw error; }
    finally { reader.releaseLock(); }
  }
  private captureModelPolicy(): AiBridgeToolPolicy {
    const factory = this.tools?.modelPolicy;
    // Handle-only transports (including the isolated diagnostic endpoint) keep
    // their explicit main-process ceiling. A present but invalid policy fails closed.
    if (factory === undefined) return { names: new Set(this.modelToolNames), assertCurrent() {} };
    if (typeof factory !== "function") throw new Error("AI 工具策略无效");
    const policy = factory.call(this.tools);
    if (!policy || !Array.isArray(policy.names) || policy.names.some(name => typeof name !== "string") || typeof policy.assertCurrent !== "function" || (policy.signal !== undefined && !(policy.signal instanceof AbortSignal))) throw new Error("AI 工具策略无效");
    const names = new Set(policy.names.map(name => `mcp__xinying_pro__${name}`).filter(name => this.modelToolNames.has(name)));
    return { names, signal: policy.signal, assertCurrent: policy.assertCurrent.bind(policy) };
  }
  private checkToolOutput(value: any, names: ReadonlySet<string>): void {
    const model = value.response?.model ?? value.model;
    if (typeof model === "string" && model !== this.model) throw new Error("服务返回不同模型，已阻止静默切换");
    const items = [value.item, ...(value.response?.output ?? []), ...(value.output ?? [])].filter(Boolean);
    for (const item of items) {
      if (!/_call$/.test(item.type ?? "")) continue;
      const name = item.namespace ? `${item.namespace}__${item.name}` : String(item.name ?? "").replace(/^mcp__xinying_pro\./, "mcp__xinying_pro__");
      if (item.type !== "function_call" || !this.tools || !names.has(name)) throw new Error("模型返回未授权工具调用，已阻止执行");
    }
  }
  private checkProviderFailure(value: any): void {
    const response = value.response ?? value;
    if (value.type === "error" || value.type === "response.failed" || response.status === "failed" || value.error != null || response.error != null) throw new AiProviderFailure();
  }
  private allowedTools(value: unknown, names: ReadonlySet<string>): unknown[] {
    if (!this.tools || !Array.isArray(value)) return [];
    return value.flatMap((tool: any) => {
      if (tool?.type === "function" && names.has(tool.name)) return [tool];
      if (tool?.type === "namespace" && tool.name === "mcp__xinying_pro" && Array.isArray(tool.tools)) {
        const tools = tool.tools.filter((nested: any) => nested?.type === "function" && names.has(`mcp__xinying_pro__${nested.name}`));
        return tools.length ? [{ ...tool, tools }] : [];
      }
      return [];
    });
  }
}
