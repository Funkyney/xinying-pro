import type { AiApiProtocol, AiDiscoveredModel } from "../../shared/ai-harness-contracts";
import { inferApiProtocolForModel, inferModelReasoningEfforts } from "../../shared/ai-harness-contracts";
import { redactAiError, validateAiBaseUrl } from "./security";

export function validDirectorModel(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,199}$/.test(value);
}

export interface PullDirectorModelsOptions {
  api?: AiApiProtocol;
  timeoutMs?: number;
}

export interface PullDirectorModelsResult {
  models: AiDiscoveredModel[];
  ids: string[];
  endpoint: string;
}

function normalizeModelId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  if (value.startsWith("models/")) value = value.slice("models/".length);
  return validDirectorModel(value) ? value : null;
}

function extractModelRecords(payload: unknown): Array<{ id: string; label?: string; contextWindow?: number; reasoning?: boolean; vision?: boolean }> {
  const list: unknown[] = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object"
      ? Array.isArray((payload as { data?: unknown }).data)
        ? (payload as { data: unknown[] }).data
        : Array.isArray((payload as { models?: unknown }).models)
          ? (payload as { models: unknown[] }).models
          : Array.isArray((payload as { items?: unknown }).items)
            ? (payload as { items: unknown[] }).items
            : []
      : [];
  const seen = new Set<string>();
  const out: Array<{ id: string; label?: string; contextWindow?: number; reasoning?: boolean; vision?: boolean }> = [];
  for (const item of list) {
    if (typeof item === "string") {
      const id = normalizeModelId(item);
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push({ id });
      }
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const id = normalizeModelId(record.id ?? record.name ?? record.model);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const label = typeof record.displayName === "string" && record.displayName.trim()
      ? record.displayName.trim()
      : typeof record.display_name === "string" && record.display_name.trim()
        ? record.display_name.trim()
        : undefined;
    const rawContext = record.context_length ?? record.contextWindow ?? record.inputTokenLimit ?? record.max_context_length;
    const contextWindow = typeof rawContext === "number" && Number.isFinite(rawContext) && rawContext > 0 ? Math.round(rawContext) : undefined;
    const reasoning = inferModelReasoningEfforts(id).length > 0 || Boolean(record.thinking || record.reasoning);
    const vision = /gemini|gpt-4|gpt-5|gpt-6|claude-3|claude-4|claude-opus|claude-sonnet|vl|vision|qvq|qwen2\.5-vl|qwen3-vl/i.test(id)
      || (Array.isArray(record.supported_input_modalities) && record.supported_input_modalities.includes("image"));
    out.push({ id, ...(label ? { label } : {}), ...(contextWindow ? { contextWindow } : {}), reasoning, vision });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id)).slice(0, 1000);
}

async function readBoundedText(response: Response, signal: AbortSignal, maxBytes = 1024 * 1024): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const result = await reader.read();
      signal.throwIfAborted();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > maxBytes) throw Error("无法读取 AI 服务模型目录（响应体超过大小上限）");
      chunks.push(result.value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

function buildDiscoveryCandidates(url: string, apiKey: string, api?: AiApiProtocol): Array<{ endpoint: string; headers: Record<string, string> }> {
  const candidates: Array<{ endpoint: string; headers: Record<string, string> }> = [];
  const lower = url.toLowerCase();
  const isGoogle = api === "google-genai" || lower.includes("generativelanguage.googleapis.com");
  const isAnthropic = api === "anthropic-messages" || lower.includes("api.anthropic.com");

  if (isGoogle) {
    const endpoint = url.endsWith("/models") ? url : `${url}/models`;
    candidates.push({ endpoint, headers: { "x-goog-api-key": apiKey, Accept: "application/json" } });
    candidates.push({ endpoint, headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" } });
    return candidates;
  }

  if (isAnthropic) {
    const endpoint = url.endsWith("/models") ? url : `${url}/models`;
    candidates.push({ endpoint, headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", Accept: "application/json" } });
    candidates.push({ endpoint, headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" } });
    return candidates;
  }

  const primary = url.endsWith("/models") ? url : `${url}/models`;
  candidates.push({ endpoint: primary, headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" } });
  if (!/\/v\d+(\/|$)/i.test(url) && !url.endsWith("/models")) {
    candidates.push({ endpoint: `${url}/v1/models`, headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" } });
  }

  return candidates;
}

/** Provider declarations are IDs only, never evidence of inference compatibility. */
export async function pullDirectorModelsDetailed(baseUrl: string, apiKey: string, request = fetch, options: PullDirectorModelsOptions = {}): Promise<PullDirectorModelsResult> {
  if (!apiKey) throw Error("请先保存 AI 服务地址与 API Key");
  const url = validateAiBaseUrl(baseUrl);
  const timeoutMs = options.timeoutMs ?? 15_000;
  const candidates = buildDiscoveryCandidates(url, apiKey, options.api);
  let lastError = "无法读取 AI 服务模型目录，请检查已保存的连接或服务的 /models 支持";

  for (const candidate of candidates) {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const response = await request(candidate.endpoint, {
        method: "GET",
        headers: candidate.headers,
        redirect: "error",
        signal,
      });
      if (!response.ok) {
        const reason = response.status === 401 || response.status === 403 ? "鉴权失败，请检查 API Key"
          : response.status === 404 || response.status === 405 ? "该路径不支持 /models"
          : response.status === 429 ? "请求过于频繁"
          : response.status >= 500 ? "服务端暂时不可用" : "请求未通过";
        lastError = `无法读取 AI 服务模型目录（HTTP ${response.status}：${reason}）`;
        if (response.status === 401 || response.status === 403 || response.status === 404 || response.status === 405) {
          continue;
        }
        throw Error(lastError);
      }
      let text: string;
      try { text = await readBoundedText(response, signal); }
      catch (readErr) { throw Error(readErr instanceof Error ? readErr.message : "无法读取 AI 服务模型目录"); }
      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        throw Error("无法读取 AI 服务模型目录（返回了非 JSON 内容，请确认服务地址指向 API 根路径）");
      }
      const records = extractModelRecords(payload);
      if (!records.length) {
        lastError = "无法读取 AI 服务模型目录（未发现可用的模型 ID，可在模型菜单手动添加）";
        continue;
      }
      const models: AiDiscoveredModel[] = records.map(item => ({
        id: item.id,
        ...(item.label ? { label: item.label } : {}),
        suggestedApi: options.api && options.api !== "auto" ? options.api : inferApiProtocolForModel(item.id, url),
        ...(item.reasoning !== undefined ? { reasoning: item.reasoning } : {}),
        ...(item.vision !== undefined ? { vision: item.vision } : {}),
        ...(item.contextWindow ? { contextWindow: item.contextWindow } : {}),
      }));
      return { models, ids: models.map(item => item.id), endpoint: candidate.endpoint };
    } catch (error) {
      const message = redactAiError(error, [apiKey]);
      if (message.includes("响应体超过大小上限") || message.includes("非 JSON 内容")) throw Error(message);
      if (message.includes("aborted") || message.includes("timeout") || message.includes("TimeoutError")) {
        lastError = `无法读取 AI 服务模型目录（请求超时 >${Math.round(timeoutMs / 1000)}秒）`;
      } else if (message) {
        lastError = message.startsWith("无法读取 AI 服务模型目录") ? message : `无法读取 AI 服务模型目录（${message}）`;
      }
    }
  }
  throw Error(lastError);
}

/** Backward-compatible helper returning discovered model IDs. */
export async function pullDirectorModels(baseUrl: string, apiKey: string, request = fetch, options: PullDirectorModelsOptions = {}): Promise<string[]> {
  const result = await pullDirectorModelsDetailed(baseUrl, apiKey, request, options);
  return result.ids;
}

