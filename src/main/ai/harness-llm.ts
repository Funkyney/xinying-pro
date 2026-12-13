import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { AiApiProtocol } from "../../shared/ai-harness-contracts";
import { inferApiProtocolForModel } from "../../shared/ai-harness-contracts";
import type { AiModelRequestObserver } from "./execution";
import { redactAiError, validateAiBaseUrl } from "./security";

export interface HarnessImagePart {
  type: "image";
  mimeType: string;
  data: string;
}

export interface HarnessTextPart {
  type: "text";
  text: string;
}

export type HarnessContentPart = HarnessTextPart | HarnessImagePart;

export interface HarnessToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  rawArguments?: string;
}

export type HarnessMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | HarnessContentPart[] }
  | { role: "assistant"; content: string; reasoning?: string; toolCalls?: HarnessToolCall[] }
  | { role: "tool"; toolCallId: string; toolName: string; content: string | HarnessContentPart[]; isError?: boolean };

export interface HarnessToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface HarnessStreamRequest {
  baseUrl: string;
  apiKey: string;
  model: string;
  api?: AiApiProtocol;
  messages: HarnessMessage[];
  tools?: HarnessToolDefinition[];
  effort?: string;
  maxTokens?: number;
  signal?: AbortSignal;
  request?: typeof fetch;
  observer?: AiModelRequestObserver;
  onTextDelta?: (delta: string) => void;
  onThinkingDelta?: (delta: string) => void;
}

export interface HarnessUsage {
  input: number | null;
  output: number | null;
  cached: number | null;
}

export interface HarnessStreamResponse {
  text: string;
  reasoning: string;
  toolCalls: HarnessToolCall[];
  protocol: Exclude<AiApiProtocol, "auto">;
  responseModel: string;
  finishReason: string;
  usage: HarnessUsage;
  elapsedMs: number;
}

function parseJsonArgs(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid tool arguments");
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error("模型返回的工具参数不完整，未执行工具，未自动重试");
  }
}

function safeCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function contentToPlainText(content: string | HarnessContentPart[]): string {
  if (typeof content === "string") return content;
  return content.map(part => part.type === "text" ? part.text : "[图片]").join("\n");
}

function hasImages(content: string | HarnessContentPart[]): content is HarnessContentPart[] {
  return Array.isArray(content) && content.some(p => p.type === "image");
}

async function* iterSseEvents(stream: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<{ event: string; data: string }> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let totalBytes = 0;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > 16 * 1024 * 1024) throw new Error("AI 响应过大，已停止，未重试");
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > 2 * 1024 * 1024) throw new Error("AI 流事件过大，已停止，未重试");
      for (;;) {
        const idx = buffer.search(/\r?\n\r?\n/);
        if (idx === -1) break;
        const block = buffer.slice(0, idx);
        const sepLen = buffer.slice(idx).startsWith("\r\n\r\n") ? 4 : 2;
        buffer = buffer.slice(idx + sepLen);
        let eventName = "";
        const dataLines: string[] = [];
        for (const line of block.split(/\r?\n/)) {
          if (line.startsWith("event:")) eventName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
        }
        if (dataLines.length) {
          yield { event: eventName, data: dataLines.join("\n") };
        }
      }
    }
    if (buffer.trim()) {
      let eventName = "";
      const dataLines: string[] = [];
      for (const line of buffer.split(/\r?\n/)) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
      }
      if (dataLines.length) yield { event: eventName, data: dataLines.join("\n") };
    }
  } finally {
    try { await reader.cancel(); } catch { /* ignore */ }
    reader.releaseLock();
  }
}

async function readErrorSummary(response: Response, apiKey: string): Promise<string> {
  try {
    const raw = (await response.text()).slice(0, 4096);
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string; type?: string; code?: string } | string; message?: string };
      const detail = typeof parsed.error === "string"
        ? parsed.error
        : parsed.error?.message || parsed.message || raw;
      return redactAiError(`HTTP ${response.status}: ${detail}`, [apiKey]);
    } catch {
      return redactAiError(`HTTP ${response.status}: ${raw.replace(/\s+/g, " ").trim().slice(0, 260)}`, [apiKey]);
    }
  } catch {
    return `HTTP ${response.status}`;
  }
}

function shouldFallbackProtocol(status: number, message: string): boolean {
  if ([404, 405, 422, 501].includes(status)) return true;
  const lower = message.toLowerCase();
  return lower.includes("unsupported") || lower.includes("not found") || lower.includes("unknown endpoint")
    || lower.includes("does not support") || lower.includes("high demand") || lower.includes("invalid url")
    || lower.includes("responses api") || lower.includes("not allowed");
}

function isTransientError(status: number, message: string): boolean {
  if ([429, 502, 503, 504].includes(status)) return true;
  const lower = message.toLowerCase();
  return lower.includes("high demand") || lower.includes("overloaded") || lower.includes("temporarily unavailable");
}

function buildOpenAICompletionsBody(req: HarnessStreamRequest): Record<string, unknown> {
  const messages: unknown[] = [];
  for (const msg of req.messages) {
    if (msg.role === "system") {
      messages.push({ role: "system", content: msg.content });
    } else if (msg.role === "user") {
      if (hasImages(msg.content)) {
        messages.push({
          role: "user",
          content: msg.content.map(part => part.type === "text"
            ? { type: "text", text: part.text }
            : { type: "image_url", image_url: { url: `data:${part.mimeType};base64,${part.data}` } }),
        });
      } else {
        messages.push({ role: "user", content: contentToPlainText(msg.content) });
      }
    } else if (msg.role === "assistant") {
      const entry: Record<string, unknown> = { role: "assistant", content: msg.content || null };
      if (msg.toolCalls?.length) {
        entry.tool_calls = msg.toolCalls.map(tc => ({
          id: tc.id,
          type: "function",
          function: { name: tc.name, arguments: tc.rawArguments ?? JSON.stringify(tc.arguments) },
        }));
      }
      messages.push(entry);
    } else if (msg.role === "tool") {
      if (hasImages(msg.content)) {
        // Emit text summary in tool role and attach image right after as a user frame so all chat-completions relays preserve multimodal vision.
        const textOnly = msg.content.filter((p): p is HarnessTextPart => p.type === "text").map(p => p.text).join("\n") || "[已返回图像]";
        messages.push({ role: "tool", tool_call_id: msg.toolCallId, content: textOnly });
        messages.push({
          role: "user",
          content: [
            { type: "text", text: `[工具 ${msg.toolName} 返回的图像附件，供当前分析使用]` },
            ...msg.content.filter((p): p is HarnessImagePart => p.type === "image").map(img => ({
              type: "image_url",
              image_url: { url: `data:${img.mimeType};base64,${img.data}` },
            })),
          ],
        });
      } else {
        messages.push({ role: "tool", tool_call_id: msg.toolCallId, content: contentToPlainText(msg.content) });
      }
    }
  }
  const body: Record<string, unknown> = {
    model: req.model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (req.maxTokens) body.max_tokens = req.maxTokens;
  if (req.effort && req.effort !== "default") body.reasoning_effort = req.effort;
  if (req.tools?.length) {
    body.tools = req.tools.map(t => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
    body.tool_choice = "auto";
  }
  return body;
}

async function streamOpenAICompletions(req: HarnessStreamRequest, url: string): Promise<HarnessStreamResponse> {
  const fetchFn = req.request ?? fetch;
  const endpoint = url.endsWith("/chat/completions") ? url : `${url}/chat/completions`;
  const body = buildOpenAICompletionsBody(req);
  const started = performance.now();
  const response = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream, application/json",
      Authorization: `Bearer ${req.apiKey}`,
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: req.signal,
  });
  if (!response.ok) {
    const msg = await readErrorSummary(response, req.apiKey);
    const err = new Error(msg) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }
  const contentType = response.headers.get("content-type") ?? "";
  let text = "";
  let reasoning = "";
  let responseModel = "";
  let finishReason = "";
  const usage: HarnessUsage = { input: null, output: null, cached: null };
  const toolSlots = new Map<number, { id: string; name: string; args: string }>();

  if (contentType.includes("application/json") || !response.body) {
    const data = await response.json() as any;
    responseModel = typeof data.model === "string" ? data.model : "";
    const choice = data.choices?.[0];
    const msg = choice?.message;
    text = typeof msg?.content === "string" ? msg.content : "";
    reasoning = typeof msg?.reasoning_content === "string" ? msg.reasoning_content : (typeof msg?.reasoning === "string" ? msg.reasoning : "");
    if (reasoning) req.onThinkingDelta?.(reasoning);
    if (text) req.onTextDelta?.(text);
    finishReason = choice?.finish_reason ?? "";
    if (Array.isArray(msg?.tool_calls)) {
      msg.tool_calls.forEach((tc: any, idx: number) => {
        toolSlots.set(idx, { id: tc.id || randomUUID(), name: tc.function?.name || "", args: tc.function?.arguments || "{}" });
      });
    }
    if (data.usage) {
      usage.input = safeCount(data.usage.prompt_tokens);
      usage.output = safeCount(data.usage.completion_tokens);
      usage.cached = safeCount(data.usage.prompt_tokens_details?.cached_tokens ?? data.usage.prompt_cache_hit_tokens);
    }
  } else {
    for await (const evt of iterSseEvents(response.body, req.signal)) {
      if (evt.data === "[DONE]") break;
      let chunk: any;
      try { chunk = JSON.parse(evt.data); } catch { continue; }
      if (chunk.error) {
        const detail = typeof chunk.error === "string" ? chunk.error : chunk.error.message || JSON.stringify(chunk.error);
        throw new Error(redactAiError(detail, [req.apiKey]));
      }
      if (typeof chunk.model === "string" && chunk.model) responseModel = chunk.model;
      if (chunk.usage) {
        usage.input = safeCount(chunk.usage.prompt_tokens) ?? usage.input;
        usage.output = safeCount(chunk.usage.completion_tokens) ?? usage.output;
        usage.cached = safeCount(chunk.usage.prompt_tokens_details?.cached_tokens ?? chunk.usage.prompt_cache_hit_tokens) ?? usage.cached;
      }
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const delta = choice.delta;
      if (!delta) continue;
      const thinkingChunk = typeof delta.reasoning_content === "string" ? delta.reasoning_content : (typeof delta.reasoning === "string" ? delta.reasoning : "");
      if (thinkingChunk) {
        reasoning += thinkingChunk;
        req.onThinkingDelta?.(thinkingChunk);
      }
      if (typeof delta.content === "string" && delta.content) {
        text += delta.content;
        req.onTextDelta?.(delta.content);
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = typeof tc.index === "number" ? tc.index : toolSlots.size;
          const slot = toolSlots.get(idx) ?? { id: "", name: "", args: "" };
          if (typeof tc.id === "string" && tc.id) slot.id = tc.id;
          if (typeof tc.function?.name === "string" && tc.function.name) slot.name += tc.function.name;
          if (typeof tc.function?.arguments === "string") slot.args += tc.function.arguments;
          toolSlots.set(idx, slot);
        }
      }
    }
  }
  if (!finishReason || !responseModel) throw new Error("模型回执不完整，未执行工具，未自动重试");
  const toolCalls: HarnessToolCall[] = [...toolSlots.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, slot]) => ({
      id: slot.id || `call_${randomUUID().slice(0, 12)}`,
      name: slot.name,
      arguments: parseJsonArgs(slot.args),
      rawArguments: slot.args,
    }))
    .filter(tc => Boolean(tc.name));
  return {
    text,
    reasoning,
    toolCalls,
    protocol: "openai-completions",
    responseModel,
    finishReason,
    usage,
    elapsedMs: Math.round(performance.now() - started),
  };
}

function buildOpenAIResponsesBody(req: HarnessStreamRequest): Record<string, unknown> {
  const systemParts: string[] = [];
  const input: unknown[] = [];
  for (const msg of req.messages) {
    if (msg.role === "system") {
      systemParts.push(msg.content);
    } else if (msg.role === "user") {
      if (hasImages(msg.content)) {
        input.push({
          role: "user",
          content: msg.content.map(part => part.type === "text"
            ? { type: "input_text", text: part.text }
            : { type: "input_image", image_url: `data:${part.mimeType};base64,${part.data}` }),
        });
      } else {
        input.push({ role: "user", content: [{ type: "input_text", text: contentToPlainText(msg.content) }] });
      }
    } else if (msg.role === "assistant") {
      if (msg.content) {
        input.push({ role: "assistant", content: [{ type: "output_text", text: msg.content }] });
      }
      if (msg.toolCalls?.length) {
        for (const tc of msg.toolCalls) {
          input.push({
            type: "function_call",
            call_id: tc.id,
            name: tc.name,
            arguments: tc.rawArguments ?? JSON.stringify(tc.arguments),
          });
        }
      }
    } else if (msg.role === "tool") {
      if (hasImages(msg.content)) {
        const textOnly = msg.content.filter((p): p is HarnessTextPart => p.type === "text").map(p => p.text).join("\n") || "[已返回图像]";
        input.push({ type: "function_call_output", call_id: msg.toolCallId, output: textOnly });
        input.push({
          role: "user",
          content: [
            { type: "input_text", text: `[工具 ${msg.toolName} 返回的图像附件，供当前分析使用]` },
            ...msg.content.filter((p): p is HarnessImagePart => p.type === "image").map(img => ({
              type: "input_image",
              image_url: `data:${img.mimeType};base64,${img.data}`,
            })),
          ],
        });
      } else {
        input.push({ type: "function_call_output", call_id: msg.toolCallId, output: contentToPlainText(msg.content) });
      }
    }
  }
  const body: Record<string, unknown> = {
    model: req.model,
    instructions: systemParts.join("\n\n"),
    input,
    stream: true,
    store: false,
  };
  if (req.maxTokens) body.max_output_tokens = req.maxTokens;
  if (req.effort && req.effort !== "default") body.reasoning = { effort: req.effort, summary: "auto" };
  if (req.tools?.length) {
    body.tools = req.tools.map(t => ({
      type: "function",
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
    body.tool_choice = "auto";
  }
  return body;
}

async function streamOpenAIResponses(req: HarnessStreamRequest, url: string): Promise<HarnessStreamResponse> {
  const fetchFn = req.request ?? fetch;
  const endpoint = url.endsWith("/responses") ? url : `${url}/responses`;
  const body = buildOpenAIResponsesBody(req);
  const started = performance.now();
  const response = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream, application/json",
      Authorization: `Bearer ${req.apiKey}`,
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: req.signal,
  });
  if (!response.ok) {
    const msg = await readErrorSummary(response, req.apiKey);
    const err = new Error(msg) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }
  const contentType = response.headers.get("content-type") ?? "";
  let text = "";
  let reasoning = "";
  let responseModel = "";
  let finishReason = "";
  const usage: HarnessUsage = { input: null, output: null, cached: null };
  const callsByItemId = new Map<string, { callId: string; name: string; args: string }>();

  if (contentType.includes("application/json") || !response.body) {
    const data = await response.json() as any;
    if (data.status === "failed" || data.error) {
      throw new Error(redactAiError(data.error?.message || "Responses API 返回失败", [req.apiKey]));
    }
    responseModel = typeof data.model === "string" ? data.model : "";
    if (data.status && data.status !== "completed") throw new Error("Responses API 回执未完成，未执行工具");
    finishReason = "stop";
    for (const item of Array.isArray(data.output) ? data.output : []) {
      if (item.type === "message") {
        for (const part of Array.isArray(item.content) ? item.content : []) {
          if (typeof part.text === "string") { text += part.text; req.onTextDelta?.(part.text); }
        }
      } else if (item.type === "function_call") {
        callsByItemId.set(item.id || item.call_id || randomUUID(), { callId: item.call_id || item.id || randomUUID(), name: item.name || "", args: item.arguments || "{}" });
      }
    }
    if (data.usage) {
      usage.input = safeCount(data.usage.input_tokens);
      usage.output = safeCount(data.usage.output_tokens);
      usage.cached = safeCount(data.usage.input_tokens_details?.cached_tokens);
    }
  } else {
    for await (const evt of iterSseEvents(response.body, req.signal)) {
      if (evt.data === "[DONE]") break;
      let payload: any;
      try { payload = JSON.parse(evt.data); } catch { continue; }
      const type = payload.type || evt.event;
      if (type === "response.output_text.delta" && typeof payload.delta === "string") {
        text += payload.delta;
        req.onTextDelta?.(payload.delta);
      } else if ((type === "response.reasoning_summary_text.delta" || type === "response.reasoning_text.delta") && typeof payload.delta === "string") {
        reasoning += payload.delta;
        req.onThinkingDelta?.(payload.delta);
      } else if (type === "response.output_item.added" && payload.item?.type === "function_call") {
        const item = payload.item;
        const key = item.id || item.call_id || String(payload.output_index ?? callsByItemId.size);
        callsByItemId.set(key, { callId: item.call_id || item.id || key, name: item.name || "", args: typeof item.arguments === "string" ? item.arguments : "" });
      } else if (type === "response.function_call_arguments.delta") {
        const key = payload.item_id || String(payload.output_index ?? 0);
        const slot = callsByItemId.get(key) ?? { callId: key, name: payload.name || "", args: "" };
        if (typeof payload.delta === "string") slot.args += payload.delta;
        callsByItemId.set(key, slot);
      } else if (type === "response.output_item.done" && payload.item?.type === "function_call") {
        const item = payload.item;
        const key = item.id || item.call_id || String(payload.output_index ?? callsByItemId.size);
        callsByItemId.set(key, { callId: item.call_id || item.id || key, name: item.name || "", args: typeof item.arguments === "string" ? item.arguments : "{}" });
      } else if (type === "response.completed") {
        finishReason = "stop";
        const resp = payload.response;
        if (typeof resp?.model === "string" && resp.model) responseModel = resp.model;
        if (resp?.usage) {
          usage.input = safeCount(resp.usage.input_tokens);
          usage.output = safeCount(resp.usage.output_tokens);
          usage.cached = safeCount(resp.usage.input_tokens_details?.cached_tokens);
        }
      } else if (type === "response.failed" || type === "error") {
        const detail = payload.response?.error?.message || payload.error?.message || payload.message || "Responses API 请求失败";
        throw new Error(redactAiError(detail, [req.apiKey]));
      }
    }
  }
  if (!finishReason || !responseModel) throw new Error("模型回执不完整，未执行工具，未自动重试");
  const toolCalls: HarnessToolCall[] = [...callsByItemId.values()]
    .filter(slot => Boolean(slot.name))
    .map(slot => ({ id: slot.callId, name: slot.name, arguments: parseJsonArgs(slot.args), rawArguments: slot.args }));
  return {
    text,
    reasoning,
    toolCalls,
    protocol: "openai-responses",
    responseModel,
    finishReason: toolCalls.length ? "tool_calls" : finishReason,
    usage,
    elapsedMs: Math.round(performance.now() - started),
  };
}

async function streamAnthropicMessages(req: HarnessStreamRequest, url: string): Promise<HarnessStreamResponse> {
  const fetchFn = req.request ?? fetch;
  const endpoint = url.endsWith("/messages") ? url : `${url}/messages`;
  const systemParts: string[] = [];
  const messages: unknown[] = [];
  for (const msg of req.messages) {
    if (msg.role === "system") { systemParts.push(msg.content); continue; }
    if (msg.role === "user") {
      const content = Array.isArray(msg.content)
        ? msg.content.map(p => p.type === "text" ? { type: "text", text: p.text } : { type: "image", source: { type: "base64", media_type: p.mimeType, data: p.data } })
        : [{ type: "text", text: msg.content }];
      messages.push({ role: "user", content });
    } else if (msg.role === "assistant") {
      const blocks: unknown[] = [];
      if (msg.content) blocks.push({ type: "text", text: msg.content });
      for (const tc of msg.toolCalls ?? []) {
        blocks.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.arguments });
      }
      if (blocks.length) messages.push({ role: "assistant", content: blocks });
    } else if (msg.role === "tool") {
      const content = Array.isArray(msg.content)
        ? msg.content.map(p => p.type === "text" ? { type: "text", text: p.text } : { type: "image", source: { type: "base64", media_type: p.mimeType, data: p.data } })
        : msg.content;
      messages.push({ role: "user", content: [{ type: "tool_result", tool_use_id: msg.toolCallId, content, ...(msg.isError ? { is_error: true } : {}) }] });
    }
  }
  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.maxTokens ?? 8192,
    system: systemParts.join("\n\n"),
    messages,
    stream: true,
  };
  if (req.tools?.length) {
    body.tools = req.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  }
  const started = performance.now();
  const response = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream, application/json",
      "x-api-key": req.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: req.signal,
  });
  if (!response.ok) {
    const msg = await readErrorSummary(response, req.apiKey);
    const err = new Error(msg) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }
  let text = "";
  let reasoning = "";
  let responseModel = "";
  let finishReason = "";
  let completed = false;
  const usage: HarnessUsage = { input: null, output: null, cached: null };
  const blocks = new Map<number, { type: string; id?: string; name?: string; args: string }>();
  if (response.body) {
    for await (const evt of iterSseEvents(response.body, req.signal)) {
      let payload: any;
      try { payload = JSON.parse(evt.data); } catch { continue; }
      if (payload.type === "message_start") {
        if (typeof payload.message?.model === "string") responseModel = payload.message.model;
        usage.input = safeCount(payload.message?.usage?.input_tokens);
        usage.cached = safeCount(payload.message?.usage?.cache_read_input_tokens);
      } else if (payload.type === "content_block_start") {
        blocks.set(payload.index, { type: payload.content_block?.type ?? "text", id: payload.content_block?.id, name: payload.content_block?.name, args: "" });
      } else if (payload.type === "content_block_delta") {
        const delta = payload.delta;
        if (delta?.type === "text_delta" && typeof delta.text === "string") { text += delta.text; req.onTextDelta?.(delta.text); }
        else if (delta?.type === "thinking_delta" && typeof delta.thinking === "string") { reasoning += delta.thinking; req.onThinkingDelta?.(delta.thinking); }
        else if (delta?.type === "input_json_delta" && typeof delta.partial_json === "string") {
          const block = blocks.get(payload.index);
          if (block) block.args += delta.partial_json;
        }
      } else if (payload.type === "message_delta") {
        if (payload.delta?.stop_reason) finishReason = payload.delta.stop_reason;
        usage.output = safeCount(payload.usage?.output_tokens) ?? usage.output;
      } else if (payload.type === "message_stop") {
        completed = true;
      } else if (payload.type === "error") {
        throw new Error(redactAiError(payload.error?.message || "Anthropic API 错误", [req.apiKey]));
      }
    }
  }
  if (!completed || !finishReason || !responseModel) throw new Error("模型回执不完整，未执行工具，未自动重试");
  const toolCalls: HarnessToolCall[] = [...blocks.values()]
    .filter(b => b.type === "tool_use" && b.name)
    .map(b => ({ id: b.id || randomUUID(), name: b.name!, arguments: parseJsonArgs(b.args), rawArguments: b.args }));
  return { text, reasoning, toolCalls, protocol: "anthropic-messages", responseModel, finishReason, usage, elapsedMs: Math.round(performance.now() - started) };
}

async function streamGoogleGenAi(req: HarnessStreamRequest, url: string): Promise<HarnessStreamResponse> {
  const fetchFn = req.request ?? fetch;
  const modelPath = req.model.startsWith("models/") ? req.model : `models/${req.model}`;
  const endpoint = `${url}/${modelPath}:streamGenerateContent?alt=sse`;
  const systemParts: string[] = [];
  const contents: unknown[] = [];
  for (const msg of req.messages) {
    if (msg.role === "system") { systemParts.push(msg.content); continue; }
    if (msg.role === "user") {
      const parts = Array.isArray(msg.content)
        ? msg.content.map(p => p.type === "text" ? { text: p.text } : { inlineData: { mimeType: p.mimeType, data: p.data } })
        : [{ text: msg.content }];
      contents.push({ role: "user", parts });
    } else if (msg.role === "assistant") {
      const parts: unknown[] = [];
      if (msg.content) parts.push({ text: msg.content });
      for (const tc of msg.toolCalls ?? []) parts.push({ functionCall: { name: tc.name, args: tc.arguments } });
      if (parts.length) contents.push({ role: "model", parts });
    } else if (msg.role === "tool") {
      contents.push({ role: "user", parts: [{ functionResponse: { name: msg.toolName, response: { content: contentToPlainText(msg.content) } } }] });
    }
  }
  const body: Record<string, unknown> = { contents };
  if (systemParts.length) body.systemInstruction = { parts: [{ text: systemParts.join("\n\n") }] };
  if (req.tools?.length) {
    body.tools = [{ functionDeclarations: req.tools.map(t => ({ name: t.name, description: t.description, parameters: t.parameters })) }];
  }
  const started = performance.now();
  const response = await fetchFn(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": req.apiKey },
    body: JSON.stringify(body),
    redirect: "error",
    signal: req.signal,
  });
  if (!response.ok) {
    const msg = await readErrorSummary(response, req.apiKey);
    const err = new Error(msg) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }
  let text = "";
  let reasoning = "";
  const toolCalls: HarnessToolCall[] = [];
  let responseModel = "";
  let completed = false;
  const usage: HarnessUsage = { input: null, output: null, cached: null };
  if (response.body) {
    for await (const evt of iterSseEvents(response.body, req.signal)) {
      let chunk: any;
      try { chunk = JSON.parse(evt.data); } catch { continue; }
      if (chunk.error) throw new Error(redactAiError(chunk.error.message || "Google API 请求失败", [req.apiKey]));
      if (typeof chunk.modelVersion === "string") responseModel = chunk.modelVersion.replace(/^models\//, "");
      if (chunk.candidates?.[0]?.finishReason) completed = true;
      if (chunk.usageMetadata) {
        usage.input = safeCount(chunk.usageMetadata.promptTokenCount) ?? usage.input;
        usage.output = safeCount(chunk.usageMetadata.candidatesTokenCount) ?? usage.output;
        usage.cached = safeCount(chunk.usageMetadata.cachedContentTokenCount) ?? usage.cached;
      }
      const parts = chunk.candidates?.[0]?.content?.parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (part.thought && typeof part.text === "string") { reasoning += part.text; req.onThinkingDelta?.(part.text); }
        else if (typeof part.text === "string") { text += part.text; req.onTextDelta?.(part.text); }
        else if (part.functionCall?.name) {
          toolCalls.push({ id: `gcall_${randomUUID().slice(0, 10)}`, name: part.functionCall.name, arguments: part.functionCall.args ?? {} });
        }
      }
    }
  }
  if (!completed || !responseModel) throw new Error("模型回执不完整，未执行工具，未自动重试");
  return { text, reasoning, toolCalls, protocol: "google-genai", responseModel, finishReason: toolCalls.length ? "tool_calls" : "stop", usage, elapsedMs: Math.round(performance.now() - started) };
}

export async function streamHarnessModel(req: HarnessStreamRequest): Promise<HarnessStreamResponse> {
  if (!req.apiKey) throw new Error("请先保存 AI 服务地址与 API Key");
  req = { ...req, signal: req.signal ? AbortSignal.any([req.signal, AbortSignal.timeout(180_000)]) : AbortSignal.timeout(180_000) };
  const url = validateAiBaseUrl(req.baseUrl);
  const configured = req.api ?? "auto";
  const primary: Exclude<AiApiProtocol, "auto"> = configured !== "auto" ? configured : inferApiProtocolForModel(req.model, url);
  const fallbackOrder: Array<Exclude<AiApiProtocol, "auto">> = configured !== "auto" ? [primary] : primary === "openai-responses"
    ? ["openai-responses", "openai-completions"]
    : primary === "openai-completions"
      ? ["openai-completions", "openai-responses"]
      : [primary];

  const runProtocol = (protocol: Exclude<AiApiProtocol, "auto">) => {
    if (protocol === "openai-completions") return streamOpenAICompletions(req, url);
    if (protocol === "openai-responses") return streamOpenAIResponses(req, url);
    if (protocol === "anthropic-messages") return streamAnthropicMessages(req, url);
    return streamGoogleGenAi(req, url);
  };

  const observer = req.observer;
  observer?.start();
  const started = performance.now();
  let lastError: unknown;
  try {
    for (let i = 0; i < fallbackOrder.length; i++) {
      const protocol = fallbackOrder[i];
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const result = await runProtocol(protocol);
          if (result.responseModel && result.responseModel !== req.model) throw new Error("服务返回模型与用户选择不一致，已停止，未执行工具");
          observer?.event?.({ streamDelta: Boolean(result.text || result.reasoning), modelMatched: Boolean(result.responseModel) && result.responseModel === req.model });
          observer?.finish({ status: "completed", elapsedMs: result.elapsedMs, usage: result.usage });
          return result;
        } catch (error) {
          lastError = error;
          if (req.signal?.aborted) throw error;
          const status = typeof (error as { status?: unknown })?.status === "number" ? (error as { status: number }).status : 0;
          const msg = error instanceof Error ? error.message : String(error);
          const canFallback = i + 1 < fallbackOrder.length && [404, 405, 501].includes(status) && shouldFallbackProtocol(status, msg);
          if (canFallback) break;
          if (attempt === 0 && status === 429) {
            await new Promise(resolve => setTimeout(resolve, 900));
            continue;
          }
          throw error;
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error("AI 模型请求未完成");
  } catch (error) {
    const elapsedMs = Math.round(performance.now() - started);
    observer?.finish({ status: req.signal?.aborted ? "interrupted" : "failed", elapsedMs, usage: null });
    throw error;
  }
}

export async function probeHarnessModel(options: {
  baseUrl: string;
  apiKey: string;
  model: string;
  api?: AiApiProtocol;
  request?: typeof fetch;
  signal?: AbortSignal;
}): Promise<{ protocol: Exclude<AiApiProtocol, "auto">; responseModel: string; elapsedMs: number; usage: HarnessUsage; preview: string }> {
  const result = await streamHarnessModel({
    baseUrl: options.baseUrl,
    apiKey: options.apiKey,
    model: options.model,
    api: options.api,
    messages: [
      { role: "system", content: "Reply with OK only." },
      { role: "user", content: "OK" },
    ],
    maxTokens: 32,
    request: options.request,
    signal: options.signal ?? AbortSignal.timeout(30_000),
  });
  return {
    protocol: result.protocol,
    responseModel: result.responseModel,
    elapsedMs: result.elapsedMs,
    usage: result.usage,
    preview: result.text.trim().slice(0, 80),
  };
}

