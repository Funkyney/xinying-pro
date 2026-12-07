import { vi } from "vitest";
import { OfficialOAuth, OFFICIAL_SCOPES, type OfficialCredential } from "../src/main/official-mcp/oauth";
import { OfficialMcpTransport, OFFICIAL_ORIGIN } from "../src/main/official-mcp/transport";

/** Real OAuth + MCP implementations, synthetic responses only. No browser,
 * credential file, official network request, upload or paid task is used. */
export function officialAuthBoundaryFixture(options: {
  clientId: string;
  createCode: string;
  expiresAfter: string;
  failure: "revoked" | "invalid-response" | "post-dispatch-auth" | "post-dispatch-loss";
  business: (name: string, args: Record<string, any>) => Promise<Record<string, any>>;
}) {
  const valid = (): OfficialCredential => ({ clientId: options.clientId, accessToken: "fixture-access-only", refreshToken: "fixture-refresh-only",
    scope: OFFICIAL_SCOPES, expiresAt: Date.now() + 3_600_000 });
  const state = { credential: valid(), armed: true, toolCreates: 0 };
  const store = { available: () => true, read: () => state.credential, write: vi.fn((value: OfficialCredential) => { state.credential = value; }), clear: vi.fn() };
  const browser = vi.fn(async () => undefined);
  const authorization = vi.fn(async (url: string | URL | Request) => {
    if (String(url).includes(".well-known")) return Response.json({ issuer: OFFICIAL_ORIGIN,
      authorization_endpoint: `${OFFICIAL_ORIGIN}/oauth/authorize`, registration_endpoint: `${OFFICIAL_ORIGIN}/oauth/register`,
      token_endpoint: `${OFFICIAL_ORIGIN}/oauth/token`, code_challenge_methods_supported: ["S256"] });
    if (String(url) !== `${OFFICIAL_ORIGIN}/oauth/token`) throw Error("Unexpected synthetic authorization request");
    if (options.failure === "invalid-response") return new Response('{"access_token":"fixture-private-secret"');
    return Response.json({ error: "invalid_grant", error_description: "fixture-private-secret" }, { status: 400 });
  });
  const oauth = new OfficialOAuth(store, browser, authorization as typeof fetch);
  const request = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const rpc = JSON.parse(String(init?.body));
    if (rpc.method === "initialize") return Response.json({ id: rpc.id, result: { protocolVersion: "2025-03-26" } });
    if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (rpc.method !== "tools/call") throw Error("Unexpected synthetic MCP method");
    const { name, arguments: args } = rpc.params;
    const create = name === "blue_exec_api" && args.api_code === options.createCode;
    if (create) state.toolCreates++;
    const result = await options.business(name, args);
    if (state.armed && name === "blue_exec_api" && args.api_code === options.expiresAfter
      && ["revoked", "invalid-response"].includes(options.failure)) state.credential = { ...state.credential, expiresAt: 1 };
    if (state.armed && create) {
      if (options.failure === "post-dispatch-auth") return new Response(null, { status: 401 });
      if (options.failure === "post-dispatch-loss") throw Error("fixture-private-secret");
    }
    return Response.json({ id: rpc.id, result: { structuredContent: result } });
  });
  const transport = () => new OfficialMcpTransport(() => oauth.accessToken(), request as typeof fetch);
  return { oauth, transport, state, store, browser, authorization, request,
    restoreSameIdentity: () => { state.armed = false; state.credential = valid(); } };
}
