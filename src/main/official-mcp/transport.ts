import { AppError } from "../../core/errors";
import { officialRejection } from "./rejection";

export const OFFICIAL_ORIGIN = "https://www.blueaivideo.com";
export const OFFICIAL_MCP_URL = `${OFFICIAL_ORIGIN}/mcp`;
export type JsonObject = Record<string, any>;
const responseTooLarge = () => new AppError("OFFICIAL_MCP_RESPONSE_TOO_LARGE", "官方 MCP 响应超过安全大小限制");

// The proof is process-local and cannot be forged by an upstream JSON error,
// persisted details, or a generic HTTP/authentication error after dispatch.
class OfficialToolNotDispatched extends AppError {}
export function officialToolWasNotDispatched(error: unknown): error is AppError {
  return error instanceof OfficialToolNotDispatched;
}

/** Cancellation is resource cleanup, not an extra completion acknowledgement.
 * A stalled network teardown must not hide an already received receipt/error
 * or hold every queued operation behind it. Never retry the request here. */
function discardBody(body: { cancel(): Promise<void> } | null | undefined): void {
  try { void body?.cancel().catch(() => undefined); } catch { /* Best effort only. */ }
}

/** Decode business data without leaking the complete MCP response into logs. */
export function toolData(result: JsonObject, toolName = "", apiCode?: string): JsonObject {
  if (result.isError) throw officialRejection(result, toolName, apiCode);
  let value = result.structuredContent;
  if (!value) {
    const block = result.content?.find((item: JsonObject) => item.type === "text");
    try { value = JSON.parse(block?.text ?? ""); }
    catch { throw new AppError("OFFICIAL_MCP_INVALID_RESPONSE", "官方 MCP 返回了无法识别的数据"); }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AppError("OFFICIAL_MCP_INVALID_RESPONSE", "官方 MCP 响应格式不正确");
  if ((value.code !== undefined && value.code !== 0 && value.code !== "0") || ["error", "fail"].includes(value.status) || value.success === false) {
    throw officialRejection(value, toolName, apiCode);
  }
  return value;
}

async function readRpc(response: Response, id: number): Promise<JsonObject> {
  if (!response.headers.get("content-type")?.includes("text/event-stream")) {
    const reader = response.body?.getReader();
    if (!reader) throw new AppError("OFFICIAL_MCP_INVALID_RESPONSE", "官方 MCP 响应为空");
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        const next = await reader.read(); if (next.done) break;
        size += next.value.byteLength;
        if (size > 8 * 1024 * 1024) throw responseTooLarge();
        chunks.push(next.value);
      }
    } finally { discardBody(reader); }
    let value: JsonObject;
    try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw new AppError("OFFICIAL_MCP_INVALID_RESPONSE", "官方 MCP 响应不是有效 JSON"); }
    if (!value || typeof value !== "object") throw new AppError("OFFICIAL_MCP_INVALID_RESPONSE", "官方 MCP 响应格式无效");
    if (value.id !== id) throw new AppError("OFFICIAL_MCP_INVALID_RESPONSE", "官方 MCP 响应编号不匹配");
    return value;
  }
  const reader = response.body?.getReader();
  if (!reader) throw new AppError("OFFICIAL_MCP_INVALID_RESPONSE", "官方 MCP 响应为空");
  const decoder = new TextDecoder();
  let buffer = "", size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 8 * 1024 * 1024) throw responseTooLarge();
      buffer = (buffer + decoder.decode(next.value, { stream: true })).replace(/\r\n/g, "\n");
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const event = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
        const data = event.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
        if (!data) continue;
        let value: JsonObject;
        try { value = JSON.parse(data); } catch { continue; }
        if (value?.id === id) return value;
      }
    }
    throw new AppError("OFFICIAL_MCP_INVALID_RESPONSE", "官方 MCP 连接结束但未返回请求回执");
  } finally { discardBody(reader); }
}

/** Streamable HTTP, one request at a time, with deliberately no automatic replay. */
export class OfficialMcpTransport {
  private sessionId = "";
  private protocol = "2025-03-26";
  private nextId = 1;
  private initialized = false;
  private connection = new AbortController();
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private readonly token: () => Promise<string>, private readonly request: typeof fetch = fetch) {}

  reset(): void {
    const previous = this.connection;
    this.connection = new AbortController();
    this.initialized = false; this.sessionId = ""; this.protocol = "2025-03-26";
    previous.abort();
  }

  private assertConnection(connection: AbortController): void {
    if (connection !== this.connection || connection.signal.aborted) throw new AppError("OFFICIAL_MCP_CONNECTION_CHANGED", "官方 MCP 连接已变化，旧请求结果可能未知；未沿用旧会话、自动重放或切换工作区");
  }

  callTool(name: string, args: JsonObject = {}): Promise<JsonObject> {
    return this.queued("tools/call", { name, arguments: args }, result => toolData(result, name, typeof args.api_code === "string" ? args.api_code : undefined));
  }

  /** MCP protocol discovery, not a tool invocation or business API. Cursors
   * stay in the main process and every page uses the same connection queue. */
  listTools(cursor?: string): Promise<JsonObject> {
    return this.queued("tools/list", cursor === undefined ? {} : { cursor }, result => result);
  }

  private queued(method: "tools/call" | "tools/list", params: JsonObject, decode: (result: JsonObject) => JsonObject): Promise<JsonObject> {
    // Bind at enqueue time, not when a queued operation eventually starts.
    // Reset never turns an old read or paid request into work for a new login.
    const connection = this.connection;
    let dispatched = false;
    const pending = this.chain.then(async () => {
      this.assertConnection(connection);
      if (!this.initialized) {
        const result = await this.rpc("initialize", { protocolVersion: this.protocol, capabilities: {}, clientInfo: { name: "xinying-pro", version: "0.1.0" } }, false, connection);
        this.assertConnection(connection);
        if (!["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(result.protocolVersion)) throw new AppError("OFFICIAL_MCP_PROTOCOL_UNSUPPORTED", "官方 MCP 协议版本尚不兼容");
        this.protocol = result.protocolVersion;
        await this.rpc("notifications/initialized", {}, true, connection);
        this.assertConnection(connection);
        this.initialized = true;
      }
      const result = await this.rpc(method, params, false, connection, () => { dispatched = true; });
      this.assertConnection(connection);
      return decode(result);
    }).catch(error => {
      if (dispatched) throw error;
      const safe = error instanceof AppError ? error : new AppError("OFFICIAL_MCP_BEFORE_DISPATCH", "官方请求发送前失败；本次业务调用尚未发出，未自动重试");
      throw new OfficialToolNotDispatched(safe.code, safe.message, safe.details);
    });
    this.chain = pending.catch(() => undefined);
    return pending;
  }

  private async rpc(method: string, params: JsonObject, notification: boolean, connection: AbortController, onDispatch?: () => void): Promise<JsonObject> {
    this.assertConnection(connection);
    const accessToken = await this.token();
    this.assertConnection(connection);
    const id = this.nextId++;
    let response: Response;
    try {
      onDispatch?.();
      response = await this.request(OFFICIAL_MCP_URL, {
        method: "POST", redirect: "error", signal: AbortSignal.any([connection.signal, AbortSignal.timeout(60_000)]),
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
          // Version negotiation applies to every post-initialize request,
          // including the initialized notification and stateless servers.
          // An optional transport session is independent of that requirement.
          ...(method !== "initialize" ? { "MCP-Protocol-Version": this.protocol } : {}),
          ...(this.sessionId ? { "Mcp-Session-Id": this.sessionId } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", ...(!notification ? { id } : {}), method, params }),
      });
    } catch {
      this.assertConnection(connection);
      throw new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "官方 MCP 连接中断；请求结果可能未知，未自动重放");
    }
    try {
      this.assertConnection(connection);
      if (response.status === 401 || response.status === 403) throw new AppError("OFFICIAL_AUTH_REQUIRED", "官方 MCP 授权已失效或权限不足，请在设置中重新连接官方心影");
      if (response.status === 404) this.reset();
      if (!response.ok) {
        const retryAfter = response.headers.get("retry-after");
        const retryAfterMs = retryAfter === null ? undefined : /^\d+(?:\.\d+)?$/.test(retryAfter) ? Number(retryAfter) * 1000
          : Number.isFinite(Date.parse(retryAfter)) ? Math.max(0, Date.parse(retryAfter) - Date.now()) : Infinity;
        throw new AppError("OFFICIAL_MCP_HTTP_ERROR", `官方 MCP 请求失败（HTTP ${response.status}），未自动重放`,
          { httpStatus: response.status, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) });
      }
      const session = response.headers.get("mcp-session-id");
      if (session) this.sessionId = session;
      if (notification) return {};
      let value: JsonObject;
      try { value = await readRpc(response, id); }
      catch (error) {
        this.assertConnection(connection);
        if (error instanceof AppError) throw error;
        throw new AppError("OFFICIAL_MCP_TRANSPORT_INTERRUPTED", "官方 MCP 响应中断；请求结果可能未知，未自动重放");
      }
      this.assertConnection(connection);
      if (value.error) throw new AppError("OFFICIAL_MCP_RPC_ERROR", `官方 MCP 未执行请求（RPC ${Number(value.error.code) || 0}）`);
      return value.result ?? {};
    } finally {
      // Also release late or rejected response bodies. Never echo their text.
      discardBody(response.body);
    }
  }
}
