import crypto from "node:crypto";
import http from "node:http";
import { AppError } from "../../core/errors";
import { OFFICIAL_MCP_URL, OFFICIAL_ORIGIN, type JsonObject } from "./transport";
import { listenOnBrowserSafeLoopback } from "../loopback-listener";

export interface OfficialCredential {
  clientId: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope: string;
}
export interface OfficialCredentialStore {
  available(): boolean;
  read(): OfficialCredential | null;
  write(value: OfficialCredential): void;
  clear(): void;
}
export const OFFICIAL_SCOPES = "ideaswork.api.read ideaswork.api.execute";

function discardOAuthBody(body: { cancel(): Promise<void> } | null | undefined): void {
  // Teardown is not an acknowledgement. A stalled cancel must not hide a
  // known error or keep the shared refresh promise occupied indefinitely.
  try { void body?.cancel().catch(() => undefined); } catch { /* Best effort. */ }
}

async function readOAuthObject(response: Response): Promise<JsonObject> {
  const reader = response.body?.getReader();
  if (!reader) throw new AppError("OFFICIAL_OAUTH_INVALID_RESPONSE", "官方授权服务响应为空，未更新已保存的授权");
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 64 * 1024) throw new AppError("OFFICIAL_OAUTH_RESPONSE_TOO_LARGE", "官方授权服务响应超过安全大小限制，未更新已保存的授权");
      chunks.push(next.value);
    }
  } finally { discardOAuthBody(reader); }
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new AppError("OFFICIAL_OAUTH_INVALID_RESPONSE", "官方授权服务响应不是有效 JSON，未更新已保存的授权"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AppError("OFFICIAL_OAUTH_INVALID_RESPONSE", "官方授权服务响应格式无效，未更新已保存的授权");
  return value as JsonObject;
}

export function trustedOfficialUrl(value: unknown): string {
  try {
    if (typeof value !== "string") throw Error();
    const url = new URL(value);
    if (url.origin !== OFFICIAL_ORIGIN || url.username || url.password || url.hash) throw Error();
    return url.toString();
  } catch { throw new AppError("OFFICIAL_OAUTH_METADATA_INVALID", "官方授权服务地址校验失败"); }
}

export class OfficialOAuth {
  private pending: AbortController | null = null;
  private refresh: Promise<string> | null = null;
  private epoch = 0;
  constructor(readonly store: OfficialCredentialStore, private readonly openBrowser: (url: string) => Promise<unknown>, private readonly request: typeof fetch = fetch) {}
  get connecting(): boolean { return Boolean(this.pending); }

  async connect(): Promise<void> {
    if (this.pending) throw new AppError("OFFICIAL_OAUTH_BUSY", "官方心影授权正在进行");
    if (!this.store.available()) throw new AppError("OFFICIAL_SECURE_STORAGE_UNAVAILABLE", "系统安全存储不可用，不能以明文保存官方心影授权");
    const epoch = ++this.epoch;
    const controller = new AbortController(); this.pending = controller;
    const timer = setTimeout(() => controller.abort(), 5 * 60_000);
    let server: http.Server | undefined;
    try {
      const metadata = await this.metadata();
      const state = crypto.randomBytes(32).toString("base64url"), verifier = crypto.randomBytes(48).toString("base64url");
      let resolveCode!: (code: string) => void, rejectCode!: (error: Error) => void;
      const code = new Promise<string>((resolve, reject) => { resolveCode = resolve; rejectCode = reject; });
      // Attach a handler immediately: cancellation before openBrowser resolves must not be unhandled.
      void code.catch(() => undefined);
      controller.signal.addEventListener("abort", () => rejectCode(new AppError("OFFICIAL_OAUTH_CANCELLED", "官方心影授权已取消或超时")), { once: true });
      server = http.createServer((req, res) => {
        res.setHeader("Cache-Control", "no-store"); res.setHeader("Content-Type", "text/plain; charset=utf-8");
        const expectedHost = `127.0.0.1:${(server!.address() as import("node:net").AddressInfo).port}`;
        if (req.method !== "GET" || req.headers.host !== expectedHost) { res.writeHead(400).end("Invalid callback"); return; }
        const url = new URL(req.url ?? "/", `http://${expectedHost}`);
        if (url.pathname !== "/oauth/callback") { res.writeHead(404).end(); return; }
        if (url.searchParams.get("state") !== state || (metadata.authorization_response_iss_parameter_supported && url.searchParams.get("iss") !== OFFICIAL_ORIGIN)
          || (url.searchParams.has("iss") && url.searchParams.get("iss") !== OFFICIAL_ORIGIN)) { res.writeHead(400).end("Invalid OAuth state or issuer"); return; }
        const authorizationCode = url.searchParams.get("code");
        if (url.searchParams.has("error") || !authorizationCode) { res.writeHead(400).end("授权未完成，请返回心影Pro。"); rejectCode(new AppError("OFFICIAL_OAUTH_DENIED", "未获官方心影授权，网页登录和已有数据不受影响")); return; }
        res.end("授权已返回心影Pro，可以关闭此页。"); resolveCode(authorizationCode);
      });
      let port: number;
      try { port = await listenOnBrowserSafeLoopback(server, controller.signal); }
      catch {
        if (controller.signal.aborted) throw new AppError("OFFICIAL_OAUTH_CANCELLED", "官方心影授权已取消或超时");
        throw new AppError("OFFICIAL_OAUTH_LOOPBACK_FAILED", "无法建立官方授权的本地回调连接，请稍后重试");
      }
      const redirectUri = `http://127.0.0.1:${port}/oauth/callback`;
      const registration = await this.json(trustedOfficialUrl(metadata.registration_endpoint), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "心影Pro", redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: OFFICIAL_SCOPES }),
      });
      if (typeof registration.client_id !== "string" || (registration.token_endpoint_auth_method && registration.token_endpoint_auth_method !== "none")) throw new AppError("OFFICIAL_OAUTH_REGISTRATION_FAILED", "官方未允许该桌面客户端独立授权，请联系平台开通；不会借用其他应用凭据");
      const authorize = new URL(trustedOfficialUrl(metadata.authorization_endpoint));
      for (const [key, value] of Object.entries({ response_type: "code", client_id: registration.client_id, redirect_uri: redirectUri, scope: OFFICIAL_SCOPES,
        state, code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource: OFFICIAL_MCP_URL })) authorize.searchParams.set(key, value);
      controller.signal.throwIfAborted();
      await this.openBrowser(authorize.toString());
      const authorizationCode = await code;
      const tokens = await this.json(trustedOfficialUrl(metadata.token_endpoint), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", client_id: registration.client_id, redirect_uri: redirectUri, code: authorizationCode, code_verifier: verifier, resource: OFFICIAL_MCP_URL }) });
      if (epoch !== this.epoch || controller.signal.aborted) throw new AppError("OFFICIAL_OAUTH_CANCELLED", "官方心影授权已取消");
      this.store.write(this.credential(registration.client_id, tokens));
    } finally { clearTimeout(timer); server?.closeAllConnections(); server?.close(); if (this.pending === controller) this.pending = null; }
  }

  cancel(): void { this.epoch++; this.pending?.abort(); }
  disconnect(): void { this.cancel(); this.store.clear(); }

  async accessToken(): Promise<string> {
    const credential = this.store.read();
    if (!credential) throw new AppError("OFFICIAL_AUTH_REQUIRED", "请先在设置中连接官方心影");
    if (credential.expiresAt > Date.now() + 60_000) return credential.accessToken;
    if (!credential.refreshToken) throw new AppError("OFFICIAL_AUTH_REQUIRED", "官方心影授权已过期，请重新连接");
    if (!this.refresh) {
      const epoch = this.epoch;
      this.refresh = this.metadata().then(metadata => this.json(trustedOfficialUrl(metadata.token_endpoint), {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", client_id: credential.clientId,
          refresh_token: credential.refreshToken!, resource: OFFICIAL_MCP_URL }),
      }, true)).then(tokens => {
        if (epoch !== this.epoch) throw new AppError("OFFICIAL_AUTH_REQUIRED", "官方心影已断开连接");
        const updated = this.credential(credential.clientId, { ...tokens, refresh_token: tokens.refresh_token ?? credential.refreshToken, scope: tokens.scope ?? credential.scope });
        this.store.write(updated); return updated.accessToken;
      }).finally(() => { this.refresh = null; });
    }
    return this.refresh;
  }

  private credential(clientId: string, tokens: JsonObject): OfficialCredential {
    if (typeof tokens.access_token !== "string" || !tokens.access_token || String(tokens.token_type).toLowerCase() !== "bearer") throw new AppError("OFFICIAL_OAUTH_INVALID_TOKEN", "官方授权未返回有效凭据");
    const scope = typeof tokens.scope === "string" ? tokens.scope : OFFICIAL_SCOPES;
    if (!OFFICIAL_SCOPES.split(" ").every(item => scope.split(" ").includes(item))) throw new AppError("OFFICIAL_OAUTH_SCOPE_MISSING", "官方授权未包含心影Pro所需的接口读写权限");
    return { clientId, accessToken: tokens.access_token, refreshToken: typeof tokens.refresh_token === "string" ? tokens.refresh_token : undefined,
      expiresAt: Date.now() + Math.max(0, Number(tokens.expires_in) || 300) * 1000, scope };
  }

  private async metadata(): Promise<JsonObject> {
    const metadata = await this.json(`${OFFICIAL_ORIGIN}/.well-known/oauth-authorization-server`);
    if (metadata.issuer !== OFFICIAL_ORIGIN || !Array.isArray(metadata.code_challenge_methods_supported)
      || !metadata.code_challenge_methods_supported.includes("S256")) throw new AppError("OFFICIAL_OAUTH_METADATA_INVALID", "官方授权服务不支持所需的安全登录流程");
    for (const key of ["registration_endpoint", "authorization_endpoint", "token_endpoint"]) trustedOfficialUrl(metadata[key]);
    return metadata;
  }

  private async json(url: string, init: RequestInit = {}, refreshGrant = false): Promise<JsonObject> {
    const pending = this.pending; let response: Response | undefined;
    try {
      response = await this.request(url, { ...init, redirect: "error", signal: pending ? AbortSignal.any([pending.signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000) });
      if (!response.ok) {
        // RFC 6749 refresh invalid_grant is explicit evidence that this grant
        // cannot continue. Do not infer it from messages, another endpoint,
        // nested payloads, 429/5xx, or an unparseable error body. Keep the old
        // encrypted grant and target for deliberate user reconnect/recovery.
        if (refreshGrant && response.status === 400) {
          let error: JsonObject | undefined;
          try { error = await readOAuthObject(response); } catch { /* Unknown rejection. */ }
          if (error?.error === "invalid_grant") throw new AppError("OFFICIAL_AUTH_REQUIRED", "官方刷新授权已失效，请在设置中重新连接官方心影；原任务已保留，未自动重投");
        }
        throw new AppError("OFFICIAL_OAUTH_REJECTED", `官方授权服务拒绝请求（HTTP ${response.status}），未使用其他身份兜底`);
      }
      return await readOAuthObject(response);
    } catch (error) {
      if (pending?.signal.aborted) throw new AppError("OFFICIAL_OAUTH_CANCELLED", "官方心影授权已取消或超时");
      if (error instanceof AppError) throw error;
      // fetch/JSON/stream exceptions can contain response text or internal
      // URLs. Neither credentials nor upstream details may reach job logs.
      throw new AppError("OFFICIAL_OAUTH_NETWORK_ERROR", "连接官方授权服务失败，请检查网络后重新连接");
    } finally { discardOAuthBody(response?.body); }
  }
}
