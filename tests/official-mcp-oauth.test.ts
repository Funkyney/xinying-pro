import crypto from "node:crypto";
import http from "node:http";
import { describe, expect, it, vi } from "vitest";
import { OfficialOAuth, OFFICIAL_SCOPES, trustedOfficialUrl, type OfficialCredential } from "../src/main/official-mcp/oauth";
import { OFFICIAL_ORIGIN } from "../src/main/official-mcp/transport";

const metadata = { issuer: OFFICIAL_ORIGIN, authorization_endpoint: `${OFFICIAL_ORIGIN}/oauth/authorize`, registration_endpoint: `${OFFICIAL_ORIGIN}/oauth/register`, token_endpoint: `${OFFICIAL_ORIGIN}/oauth/token`, code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true };
function storage(initial: OfficialCredential | null = null) {
  let value = initial;
  return { available: () => true, read: () => value, write: vi.fn((next: OfficialCredential) => { value = next; }), clear: vi.fn(() => { value = null; }) };
}
function fakeRequest(overrides: Partial<typeof metadata> = {}) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).includes(".well-known")) return Response.json({ ...metadata, ...overrides });
    if (String(url).endsWith("/register")) return Response.json({ client_id: "fixture-client", token_endpoint_auth_method: "none" });
    if (String(url).endsWith("/token")) return Response.json({ access_token: "fixture-only-access", refresh_token: "fixture-only-refresh", token_type: "Bearer", expires_in: 3600, scope: OFFICIAL_SCOPES });
    throw new Error("Unexpected network request");
  });
}
describe("independent desktop OAuth", () => {
  it("uses the same browser-safe retained port for registration, browser callback and token exchange", async () => {
    const address = http.Server.prototype.address; let rejected = false, redirect = "";
    const spy = vi.spyOn(http.Server.prototype, "address").mockImplementation(function(this: http.Server) {
      const value = address.call(this);
      if (!rejected && value && typeof value !== "string") { rejected = true; return { ...value, port: 10080 }; }
      return value;
    });
    try {
      const store = storage(), request = fakeRequest();
      const oauth = new OfficialOAuth(store, async raw => {
        const url = new URL(raw); redirect = url.searchParams.get("redirect_uri")!;
        expect(new URL(redirect).port).not.toBe("10080");
        const callback = new URL(redirect);
        callback.searchParams.set("state", url.searchParams.get("state")!); callback.searchParams.set("iss", OFFICIAL_ORIGIN); callback.searchParams.set("code", "fixture-code");
        expect((await fetch(callback)).status).toBe(200);
      }, request as typeof fetch);
      await oauth.connect(); expect(rejected).toBe(true); expect(store.write).toHaveBeenCalledOnce();
      const registrations = request.mock.calls.filter(([url]) => String(url).endsWith("/register"));
      const exchanges = request.mock.calls.filter(([url]) => String(url).endsWith("/token"));
      expect(registrations).toHaveLength(1); expect(exchanges).toHaveLength(1);
      expect(JSON.parse(String(registrations[0][1]!.body)).redirect_uris).toEqual([redirect]);
      expect(new URLSearchParams(exchanges[0][1]!.body as URLSearchParams).get("redirect_uri")).toBe(redirect);
    } finally { spy.mockRestore(); }
  });
  it("performs PKCE and validates loopback state/issuer before exchanging the code", async () => {
    const store = storage(), request = fakeRequest(); let challenge = "";
    const oauth = new OfficialOAuth(store, async raw => {
      const url = new URL(raw); challenge = url.searchParams.get("code_challenge")!;
      expect(url.origin).toBe(OFFICIAL_ORIGIN); expect(url.searchParams.get("scope")).toBe(OFFICIAL_SCOPES);
      const callback = new URL(url.searchParams.get("redirect_uri")!);
      callback.searchParams.set("code", "fixture-code"); callback.searchParams.set("iss", OFFICIAL_ORIGIN); callback.searchParams.set("state", "wrong");
      expect((await fetch(callback)).status).toBe(400); expect(store.write).not.toHaveBeenCalled();
      callback.searchParams.set("state", url.searchParams.get("state")!); callback.searchParams.set("iss", "https://attacker.invalid");
      expect((await fetch(callback)).status).toBe(400);
      callback.searchParams.set("iss", OFFICIAL_ORIGIN); expect((await fetch(callback)).status).toBe(200);
    }, request as typeof fetch);
    await oauth.connect();
    const tokenCall = request.mock.calls.find(([url]) => String(url).endsWith("/token"))!;
    const body = new URLSearchParams(tokenCall[1]!.body as URLSearchParams);
    expect(crypto.createHash("sha256").update(body.get("code_verifier")!).digest("base64url")).toBe(challenge);
    expect(store.read()?.clientId).toBe("fixture-client"); expect(oauth.connecting).toBe(false);
  });
  it("cancels without persisting credentials or exchanging a code", async () => {
    const store = storage(), request = fakeRequest(); let oauth: OfficialOAuth;
    oauth = new OfficialOAuth(store, async () => { oauth.cancel(); }, request as typeof fetch);
    await expect(oauth.connect()).rejects.toMatchObject({ code: "OFFICIAL_OAUTH_CANCELLED" });
    expect(store.write).not.toHaveBeenCalled(); expect(oauth.connecting).toBe(false);
    expect(request.mock.calls.some(([url]) => String(url).endsWith("/token"))).toBe(false);
  });
  it("cancels while binding without registering or opening a browser and closes the real socket", async () => {
    const store = storage(), request = fakeRequest(), browser = vi.fn();
    const oauth = new OfficialOAuth(store, browser, request as typeof fetch);
    const listen = http.Server.prototype.listen; let server: http.Server | undefined;
    const spy = vi.spyOn(http.Server.prototype, "listen").mockImplementationOnce(function(this: http.Server, ...args: any[]) {
      server = this; const result = listen.apply(this, args as any); oauth.cancel(); return result;
    });
    try {
      await expect(oauth.connect()).rejects.toMatchObject({ code: "OFFICIAL_OAUTH_CANCELLED" });
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(server).toBeDefined(); expect(server!.listening).toBe(false); expect(server!.address()).toBeNull();
      expect(browser).not.toHaveBeenCalled(); expect(store.write).not.toHaveBeenCalled(); expect(oauth.connecting).toBe(false);
      expect(request.mock.calls.map(([url]) => String(url))).toEqual([`${OFFICIAL_ORIGIN}/.well-known/oauth-authorization-server`]);
    } finally { spy.mockRestore(); }
  });
  it("reports a local bind failure without echoing internal errors or performing registration", async () => {
    const store = storage(), request = fakeRequest(), browser = vi.fn();
    const spy = vi.spyOn(http.Server.prototype, "listen").mockImplementationOnce(() => { throw Error("fixture-private-error"); });
    try {
      const error = await new OfficialOAuth(store, browser, request as typeof fetch).connect().catch(value => value);
      expect(error).toMatchObject({ code: "OFFICIAL_OAUTH_LOOPBACK_FAILED" }); expect(error.message).not.toContain("fixture-private-error");
      expect(request).toHaveBeenCalledOnce(); expect(browser).not.toHaveBeenCalled(); expect(store.write).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
  it("will not authorize when secure storage is unavailable", async () => {
    const store = storage(); store.available = () => false;
    const request = fakeRequest(), browser = vi.fn();
    await expect(new OfficialOAuth(store, browser, request as typeof fetch).connect()).rejects.toMatchObject({ code: "OFFICIAL_SECURE_STORAGE_UNAVAILABLE" });
    expect(request).not.toHaveBeenCalled(); expect(browser).not.toHaveBeenCalled();
  });
  it("rejects off-origin OAuth metadata and never opens its authorization page", async () => {
    const browser = vi.fn(), store = storage();
    await expect(new OfficialOAuth(store, browser, fakeRequest({ authorization_endpoint: "https://attacker.invalid/auth" }) as typeof fetch).connect()).rejects.toMatchObject({ code: "OFFICIAL_OAUTH_METADATA_INVALID" });
    expect(browser).not.toHaveBeenCalled(); expect(store.write).not.toHaveBeenCalled();
  });
  it.each(["http://www.blueaivideo.com/oauth/token", "https://www.blueaivideo.com.attacker.invalid/", "https://user:pass@www.blueaivideo.com/", "https://www.blueaivideo.com/#secret"])("rejects untrusted endpoint %s", value => {
    expect(() => trustedOfficialUrl(value)).toThrow();
  });
  it("coalesces refresh calls and only uses its own refresh credential", async () => {
    const store = storage({ clientId: "own-client", accessToken: "expired", refreshToken: "own-refresh", expiresAt: 1, scope: OFFICIAL_SCOPES });
    const request = fakeRequest(), oauth = new OfficialOAuth(store, vi.fn(), request as typeof fetch);
    expect(await Promise.all([oauth.accessToken(), oauth.accessToken()])).toEqual(["fixture-only-access", "fixture-only-access"]);
    const calls = request.mock.calls.filter(([url]) => String(url).endsWith("/token")); expect(calls).toHaveLength(1);
    expect(new URLSearchParams(calls[0][1]!.body as URLSearchParams).get("refresh_token")).toBe("own-refresh");
    oauth.disconnect(); expect(store.read()).toBeNull();
    await expect(oauth.accessToken()).rejects.toMatchObject({ code: "OFFICIAL_AUTH_REQUIRED" });
  });
  it("does not restore credentials if disconnect happens during a refresh", async () => {
    const store = storage({ clientId: "own-client", accessToken: "expired", refreshToken: "own-refresh", expiresAt: 1, scope: OFFICIAL_SCOPES });
    let deliver!: (value: Response) => void, started!: () => void;
    const tokenStarted = new Promise<void>(resolve => { started = resolve; });
    const request = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes(".well-known")) return Response.json(metadata);
      started(); return new Promise<Response>(resolve => { deliver = resolve; });
    });
    const oauth = new OfficialOAuth(store, vi.fn(), request as typeof fetch);
    const refresh = oauth.accessToken(); void refresh.catch(() => undefined);
    await tokenStarted; oauth.disconnect();
    deliver(Response.json({ access_token: "fixture-new", token_type: "Bearer", expires_in: 3600, scope: OFFICIAL_SCOPES }));
    await expect(refresh).rejects.toMatchObject({ code: "OFFICIAL_AUTH_REQUIRED" });
    expect(store.read()).toBeNull(); expect(store.write).not.toHaveBeenCalled();
  });

  it.each(["not a URL: fixture-private-secret", null, {}, 42])("sanitizes malformed authorization metadata URLs (%j)", value => {
    let failure: unknown;
    try { trustedOfficialUrl(value); } catch (error) { failure = error; }
    expect(failure).toMatchObject({ code: "OFFICIAL_OAUTH_METADATA_INVALID" });
    expect(JSON.stringify(failure)).not.toContain("fixture-private-secret");
  });

  it.each([
    { label: "HTML", body: "<html>fixture-private-secret</html>" },
    { label: "truncated JSON", body: '{"access_token":"fixture-private-secret"' },
    { label: "array", body: '["fixture-private-secret"]' },
    { label: "null", body: "null" },
    { label: "scalar", body: '"fixture-private-secret"' },
  ])("sanitizes successful but invalid OAuth $label responses without replacing the saved grant", async ({ body }) => {
    const initial = { clientId: "own-client", accessToken: "expired", refreshToken: "own-refresh", expiresAt: 1, scope: OFFICIAL_SCOPES };
    const store = storage(initial), browser = vi.fn();
    const request = vi.fn(async (url: string | URL | Request) => String(url).includes(".well-known")
      ? Response.json(metadata) : new Response(body));
    const oauth = new OfficialOAuth(store, browser, request as typeof fetch);
    const error = await oauth.accessToken().catch(value => value);
    expect(error).toMatchObject({ code: "OFFICIAL_OAUTH_INVALID_RESPONSE" });
    expect(`${error.message}\n${JSON.stringify(error)}`).not.toContain("fixture-private-secret");
    expect(store.read()).toEqual(initial); expect(store.write).not.toHaveBeenCalled(); expect(store.clear).not.toHaveBeenCalled();
    expect(browser).not.toHaveBeenCalled(); expect(request).toHaveBeenCalledTimes(2);
  });

  it("limits streamed OAuth bodies and releases rejected responses without awaiting stalled teardown", async () => {
    const initial = { clientId: "own-client", accessToken: "expired", refreshToken: "own-refresh", expiresAt: 1, scope: OFFICIAL_SCOPES };
    const store = storage(initial), browser = vi.fn(); let cancellations = 0, release!: () => void;
    const teardown = new Promise<void>(resolve => { release = resolve; });
    const request = vi.fn(async (url: string | URL | Request) => String(url).includes(".well-known") ? Response.json(metadata)
      : new Response(new ReadableStream({
        start(controller) { controller.enqueue(new TextEncoder().encode('{"access_token":"' + "x".repeat(64 * 1024))); },
        cancel() { cancellations++; return teardown; },
      })));
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([new OfficialOAuth(store, browser, request as typeof fetch).accessToken().catch(value => value),
        new Promise(resolve => { timeout = setTimeout(() => resolve("stalled"), 500); })]);
      expect(result).toMatchObject({ code: "OFFICIAL_OAUTH_RESPONSE_TOO_LARGE" }); expect(cancellations).toBe(1);
      expect(store.read()).toEqual(initial); expect(store.write).not.toHaveBeenCalled(); expect(browser).not.toHaveBeenCalled();
    } finally { clearTimeout(timeout); release(); }
  });

  it("identifies only an explicit invalid_grant refresh rejection as requiring reconnect, without deleting credentials or replay", async () => {
    const initial = { clientId: "own-client", accessToken: "expired", refreshToken: "own-refresh", expiresAt: 1, scope: OFFICIAL_SCOPES };
    const store = storage(initial), browser = vi.fn();
    const request = vi.fn(async (url: string | URL | Request) => String(url).includes(".well-known") ? Response.json(metadata)
      : Response.json({ error: "invalid_grant", error_description: "fixture-private-secret" }, { status: 400 }));
    const oauth = new OfficialOAuth(store, browser, request as typeof fetch);
    const results = await Promise.all([oauth.accessToken().catch(value => value), oauth.accessToken().catch(value => value)]);
    for (const error of results) {
      expect(error).toMatchObject({ code: "OFFICIAL_AUTH_REQUIRED" }); expect(error.message).toContain("重新连接");
      expect(JSON.stringify(error)).not.toContain("fixture-private-secret");
    }
    expect(request).toHaveBeenCalledTimes(2); expect(browser).not.toHaveBeenCalled();
    expect(store.read()).toEqual(initial); expect(store.write).not.toHaveBeenCalled(); expect(store.clear).not.toHaveBeenCalled();
  });

  it.each([
    { status: 400, body: { error: "invalid_client", error_description: "invalid_grant fixture-private-secret" } },
    { status: 400, body: { error: { code: "invalid_grant" } } },
    { status: 400, body: { message: "invalid_grant fixture-private-secret" } },
    { status: 429, body: { error: "invalid_grant" } },
    { status: 500, body: { error: "invalid_grant" } },
  ])("does not infer an expired grant from ambiguous or non-authoritative refresh failure (%j)", async ({ status, body }) => {
    const initial = { clientId: "own-client", accessToken: "expired", refreshToken: "own-refresh", expiresAt: 1, scope: OFFICIAL_SCOPES };
    const store = storage(initial), request = vi.fn(async (url: string | URL | Request) => String(url).includes(".well-known")
      ? Response.json(metadata) : Response.json(body, { status }));
    const error = await new OfficialOAuth(store, vi.fn(), request as typeof fetch).accessToken().catch(value => value);
    expect(error).toMatchObject({ code: "OFFICIAL_OAUTH_REJECTED" });
    expect(`${error.message}\n${JSON.stringify(error)}`).not.toContain("fixture-private-secret");
    expect(request).toHaveBeenCalledTimes(2); expect(store.read()).toEqual(initial); expect(store.write).not.toHaveBeenCalled();
  });

  it("sanitizes a stream interruption after OAuth response headers", async () => {
    const initial = { clientId: "own-client", accessToken: "expired", refreshToken: "own-refresh", expiresAt: 1, scope: OFFICIAL_SCOPES };
    const store = storage(initial), request = vi.fn(async (url: string | URL | Request) => String(url).includes(".well-known") ? Response.json(metadata)
      : new Response(new ReadableStream({ start(controller) { controller.error(Error("fixture-private-secret")); } })));
    const error = await new OfficialOAuth(store, vi.fn(), request as typeof fetch).accessToken().catch(value => value);
    expect(error).toMatchObject({ code: "OFFICIAL_OAUTH_NETWORK_ERROR" });
    expect(`${error.message}\n${JSON.stringify(error)}`).not.toContain("fixture-private-secret");
    expect(store.read()).toEqual(initial); expect(store.write).not.toHaveBeenCalled(); expect(request).toHaveBeenCalledTimes(2);
  });

  it("rejects a string pretending to be the PKCE method list before registration", async () => {
    const store = storage(), browser = vi.fn(), request = vi.fn(async () => Response.json({ ...metadata, code_challenge_methods_supported: "not-S256" }));
    await expect(new OfficialOAuth(store, browser, request as typeof fetch).connect()).rejects.toMatchObject({ code: "OFFICIAL_OAUTH_METADATA_INVALID" });
    expect(request).toHaveBeenCalledOnce(); expect(browser).not.toHaveBeenCalled(); expect(store.write).not.toHaveBeenCalled();
  });
});
