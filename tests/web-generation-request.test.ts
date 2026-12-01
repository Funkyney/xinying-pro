import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { Page, Request, Response, Route } from "playwright-core";
import type { Job } from "../src/shared/contracts";
import { guardedWebGenerationRequest as withGuardedRequest, webGenerationRequestScope } from "../src/main/web-generation-request";
import { emptyHistoryMaterials } from "../src/main/history-composer";

const guardedWebGenerationRequest = (task: Pick<Job, "parameters">, page: Page, submit: () => Promise<void>, timeout: number) =>
  withGuardedRequest(task, page, submit, timeout, async result => result);

const pageUrl = "https://blueaivideo.com/agentlab?projectId=p&sessionId=approved&tab=generation";
const endpoint = "https://blueaivideo.com/api/generation_invoke";
const expected = { projectId: "p", sessionId: "approved" };
const body = JSON.stringify({ project_id: "p", avp_session_id: "approved", text: 'exact ": [ } \\" prompt', image: [{ id: "1", text: "keep" }], networkEnabled: true });
const job = () => ({ parameters: { platformUrl: pageUrl } } as Job);

function fixture() {
  const events = new EventEmitter(), frame = {}, handlers = new Map<unknown, (route: Route) => Promise<void>>();
  const released: Request[] = [], blocked: Request[] = [], responses = new Map<Request, Response>();
  const page = Object.assign(events, {
    url: vi.fn(() => pageUrl), mainFrame: () => frame,
    evaluate: vi.fn(async () => false),
    route: vi.fn(async (pattern: unknown, handler: (route: Route) => Promise<void>) => { handlers.set(pattern, handler); }),
    unroute: vi.fn(async (pattern: unknown, handler: unknown) => { if (handlers.get(pattern) === handler) handlers.delete(pattern); }),
  }) as unknown as Page;
  function request(options: { url?: string; body?: string | null; contentType?: string | null; header?: Promise<string | null>; frame?: object; redirected?: boolean; navigation?: boolean; method?: string } = {}) {
    return { url: () => options.url ?? endpoint, postData: () => options.body === undefined ? body : options.body,
      method: () => options.method ?? "POST", frame: () => options.frame ?? frame,
      headerValue: vi.fn(async () => options.header ?? (options.contentType === undefined ? "application/json; charset=utf-8" : options.contentType)),
      redirectedFrom: () => options.redirected ? {} : null, isNavigationRequest: () => options.navigation ?? false } as unknown as Request;
  }
  function respond(request: Request, options: { status?: number; serviceWorker?: boolean } = {}) {
    const response = { request: () => request, status: () => options.status ?? 200, fromServiceWorker: () => options.serviceWorker ?? false } as Response;
    responses.set(request, response); events.emit("response", response); return response;
  }
  async function send(request: Request, action: "respond" | "hold" | "fail" | "throw" = "respond") {
    const route = { request: () => request, abort: vi.fn(async () => { blocked.push(request); events.emit("requestfailed", request); }),
      fallback: vi.fn(async (...args: unknown[]) => {
        expect(args).toHaveLength(0); released.push(request);
        if (action === "respond") respond(request);
        if (action === "fail") events.emit("requestfailed", request);
        if (action === "throw") throw Error("synthetic private transport body must not escape");
      }) } as unknown as Route;
    const handler = [...handlers.values()].at(-1); if (!handler) throw Error("Guard was not installed before native click");
    await handler(route); return route;
  }
  return { page, events, handlers, released, blocked, request, respond, send, responses };
}

describe("outgoing native generation identity", () => {
  it.each([endpoint, "https://blueaivideo.com/api/contentChat/createGenerationTask", "https://blueaivideo.com/contentChat/createGenerationTask/"])("accepts the exact native scope without rebuilding a request: %s", url => {
    const original = body;
    expect(webGenerationRequestScope(expected, pageUrl, url, body, "application/json")).toEqual(expected);
    expect(body).toBe(original);
  });
  it.each([
    [body.replace('"approved"', '"foreign"'), "stale session"], [body.replace('"p"', '"q"'), "stale project"],
    [null, "missing body"], ["{}", "missing identity"], ["[]", "non-object"], ["null", "null"], ["bad JSON", "bad JSON"],
    ['{"data":{"project_id":"p","avp_session_id":"approved"}}', "nested identity is not a root contract"],
    ['{"project_id":"p","avp_session_id":null}', "uninitialized session"], ['{"project_id":"p","avp_session_id":false}', "boolean session"],
    ['{"project_id":"p","avp_session_id":["approved"]}', "array session"], ['{"project_id":" p","avp_session_id":"approved"}', "whitespace project"],
    ['{"project_id":"p","avp_session_id":"foreign","avp_session_id":"approved"}', "duplicate decoded identity"],
    ['{"project_id":"p","avp_\\u0073ession_id":"foreign","avp_session_id":"approved"}', "escaped duplicate identity"],
  ])("refuses %s (%s) before release", json => {
    expect(() => webGenerationRequestScope(expected, pageUrl, endpoint, json, "application/json")).toThrow(expect.objectContaining({ code: "GENERATION_TARGET_MISMATCH" }));
  });
  it.each([
    [pageUrl.replace("approved", "foreign"), endpoint, "application/json"], [pageUrl + "&sessionId=approved", endpoint, "application/json"],
    [pageUrl, endpoint.replace("blueaivideo.com", "example.com"), "application/json"], [pageUrl, endpoint.replace("https:", "http:"), "application/json"],
    [pageUrl, "https://private@blueaivideo.com/api/generation_invoke", "application/json"], [pageUrl, endpoint + "?project_id=foreign", "application/json"],
    [pageUrl, endpoint + "#contentChat/createGenerationTask", "application/json"], [pageUrl, "https://blueaivideo.com/unrelated?path=/contentChat/createGenerationTask", "application/json"],
    [pageUrl, endpoint, "application/x-www-form-urlencoded"], [pageUrl, endpoint, null],
  ])("rejects changed/ambiguous origins, routes or envelopes: %s %s %s", (route, target, contentType) => {
    expect(() => webGenerationRequestScope(expected, route!, target!, body, contentType)).toThrow(expect.objectContaining({ code: "GENERATION_TARGET_MISMATCH" }));
  });
  it("allows explicitly new sessions only when the page and native request agree", () => {
    const fresh = { projectId: "p", sessionId: "" }, empty = pageUrl.replace("&sessionId=approved", "");
    for (const session of [undefined, null, ""]) expect(webGenerationRequestScope(fresh, empty, endpoint, JSON.stringify({ project_id: "p", avp_session_id: session }), "application/json")).toEqual(fresh);
    expect(webGenerationRequestScope(fresh, pageUrl, endpoint, body, "application/json")).toEqual(expected);
    expect(() => webGenerationRequestScope(fresh, empty, endpoint, body, "application/json")).toThrow();
    expect(() => webGenerationRequestScope(fresh, pageUrl, endpoint, '{"project_id":"p"}', "application/json")).toThrow();
    expect(fresh.sessionId).toBe("");
  });
  it("normalizes only safe numeric IDs for comparison, without rounding or trimming", () => {
    expect(webGenerationRequestScope({ projectId: "12", sessionId: "34" }, pageUrl.replace("projectId=p", "projectId=12").replace("approved", "34"), endpoint,
      '{"project_id":12,"avp_session_id":34}', "application/json")).toEqual({ projectId: "12", sessionId: "34" });
    expect(() => webGenerationRequestScope(expected, pageUrl, endpoint, '{"project_id":9007199254740993,"avp_session_id":"approved"}', "application/json")).toThrow();
  });
});

describe("single dispatched request and exact response correlation", () => {
  it("releases only the exact confirmed material order, without rewriting the native request", async () => {
    const f = fixture(), materials = { ...emptyHistoryMaterials(), image: [{ material_id: 3, cdn_url: "https://example.com/lion" }, { material_id: 1, cdn_url: "https://example.com/palette" }] };
    const json = JSON.stringify({ project_id: "p", avp_session_id: "approved", ...materials, auto_portrait_audit: true });
    const request = f.request({ body: json });
    const result = await withGuardedRequest(job(), f.page, async () => { await f.send(request); }, 500, async result => result, materials);
    expect(result?.response.request()).toBe(request); expect(f.released).toEqual([request]); expect(request.postData()).toBe(json);
  });
  it("blocks a late native reorder before any paid request is dispatched and does not replay it", async () => {
    const f = fixture(), materials = { ...emptyHistoryMaterials(), image: [{ material_id: 3 }, { material_id: 1 }] };
    const request = f.request({ body: JSON.stringify({ project_id: "p", avp_session_id: "approved", ...materials, image: [...materials.image].reverse() }) });
    const consume = vi.fn();
    await expect(withGuardedRequest(job(), f.page, async () => { await f.send(request); }, 90_000, consume, materials)).rejects.toMatchObject({ code: "GENERATION_MATERIAL_ORDER_MISMATCH" });
    expect(f.released).toEqual([]); expect(f.blocked).toEqual([request]); expect(consume).not.toHaveBeenCalled(); expect(f.handlers.size).toBe(0);
  });
  it("installs before the click, uses fallback without overrides and removes only its handler", async () => {
    const f = fixture(), request = f.request(), submit = vi.fn(async () => { await f.send(request); });
    const result = await guardedWebGenerationRequest(job(), f.page, submit, 500);
    expect(result).toEqual({ response: f.responses.get(request), scope: expected });
    expect(submit).toHaveBeenCalledOnce(); expect(f.released).toEqual([request]); expect(f.blocked).toEqual([]);
    expect(f.handlers.size).toBe(0); expect(f.page.unroute).toHaveBeenCalledExactlyOnceWith(expect.any(RegExp), expect.any(Function));
    for (const name of ["response", "requestfailed", "close", "crash"]) expect(f.events.listenerCount(name)).toBe(0);
  });
  it.each([
    { body: body.replace("approved", "foreign") }, { body: "{}" }, { frame: {} }, { redirected: true }, { navigation: true },
  ])("aborts a wrong first request without waiting for a review timeout: %j", async options => {
    const f = fixture(), request = f.request(options);
    await expect(guardedWebGenerationRequest(job(), f.page, async () => { await f.send(request); }, 90_000)).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
    expect(f.blocked).toEqual([request]); expect(f.released).toEqual([]); expect(f.handlers.size).toBe(0);
  });
  it.each([body, body.replace("approved", "foreign")])("blocks duplicate/retry POSTs without poisoning the first valid receipt", async duplicateBody => {
    const f = fixture(), first = f.request(), second = f.request({ body: duplicateBody });
    const result = await guardedWebGenerationRequest(job(), f.page, async () => {
      await f.send(first, "hold"); await f.send(second); f.respond(first);
    }, 500);
    expect(result?.response.request()).toBe(first); expect(f.released).toEqual([first]); expect(f.blocked).toEqual([second]);
  });
  it("claims before async validation so concurrent requests cannot both escape", async () => {
    const f = fixture(); let release!: (value: string) => void;
    const first = f.request({ header: new Promise(resolve => { release = resolve; }) }), second = f.request();
    await guardedWebGenerationRequest(job(), f.page, async () => {
      const pending = f.send(first, "hold"); await f.send(second); release("application/json"); await pending; f.respond(first);
    }, 500);
    expect(f.released).toEqual([first]); expect(f.blocked).toEqual([second]);
  });
  it("ignores an unrelated response even if it has the same URL", async () => {
    const f = fixture(), first = f.request(), unrelated = f.request();
    const result = await guardedWebGenerationRequest(job(), f.page, async () => { f.respond(unrelated); await f.send(first, "hold"); f.respond(unrelated); f.respond(first); }, 500);
    expect(result?.response.request()).toBe(first);
  });
  it("keeps duplicate protection until receipt parsing, persistence and readback have finished", async () => {
    const f = fixture(), first = f.request(), duringReadback = f.request();
    const consume = vi.fn(async result => {
      expect(f.handlers.size).toBe(1); await f.send(duringReadback);
      expect(result.response.request()).toBe(first); return "durable receipt and readback";
    });
    await expect(withGuardedRequest(job(), f.page, async () => { await f.send(first); }, 500, consume)).resolves.toBe("durable receipt and readback");
    expect(f.released).toEqual([first]); expect(f.blocked).toEqual([duringReadback]); expect(consume).toHaveBeenCalledOnce();
    expect(f.handlers.size).toBe(0);
  });
  it("releases the lease even if receipt handling fails without changing the failure", async () => {
    const f = fixture(), first = f.request(), original = Error("synthetic receipt persistence failure");
    await expect(withGuardedRequest(job(), f.page, async () => { await f.send(first); }, 500, async () => { throw original; })).rejects.toBe(original);
    expect(f.handlers.size).toBe(0); expect(f.released).toEqual([first]);
  });
  it.each(["fail", "throw"] as const)("treats an ambiguous dispatched transport as unconfirmed, not safe to replay: %s", async action => {
    const f = fixture(), first = f.request(), pending = guardedWebGenerationRequest(job(), f.page, async () => { await f.send(first, action); }, 500);
    if (action === "fail") await expect(pending).resolves.toBeNull();
    else await expect(pending).rejects.toMatchObject({ code: "WEB_SUBMISSION_RECEIPT_UNCONFIRMED" });
    expect(f.released).toHaveLength(1);
  });
  it("does not let a late native click failure overwrite an accepted response", async () => {
    const f = fixture(), first = f.request();
    const result = await guardedWebGenerationRequest(job(), f.page, async () => { await f.send(first); throw Error("late click context lost"); }, 500);
    expect(result?.response.request()).toBe(first);
  });
  it.each([{ status: 307 }, { serviceWorker: true }])("does not promote redirect/Service Worker receipts: %j", async options => {
    const f = fixture(), first = f.request();
    await expect(guardedWebGenerationRequest(job(), f.page, async () => { await f.send(first, "hold"); f.respond(first, options); }, 500)).resolves.toBeNull();
  });
  it("refuses an already controlling Service Worker before an intent or click", async () => {
    const f = fixture(), submit = vi.fn(); (f.page.evaluate as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true);
    await expect(guardedWebGenerationRequest(job(), f.page, submit, 500)).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
    expect(submit).not.toHaveBeenCalled(); expect(f.page.route).not.toHaveBeenCalled();
  });
  it("freezes the approved scope before an asynchronous click", async () => {
    const f = fixture(), current = job();
    await expect(guardedWebGenerationRequest(current, f.page, async () => {
      current.parameters.platformUrl = pageUrl.replace("approved", "foreign");
      (f.page.url as ReturnType<typeof vi.fn>).mockReturnValue(current.parameters.platformUrl);
      await f.send(f.request({ body: body.replace("approved", "foreign") }));
    }, 500)).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
    expect(f.released).toHaveLength(0);
  });
  it("cleans up on timeout and never releases a late header validation", async () => {
    const f = fixture(); let release!: (value: string) => void, late!: Promise<unknown>;
    const first = f.request({ header: new Promise(resolve => { release = resolve; }) });
    await expect(guardedWebGenerationRequest(job(), f.page, async () => { late = f.send(first); }, 5)).resolves.toBeNull();
    release("application/json"); await late;
    expect(f.released).toHaveLength(0); expect(f.blocked).toEqual([first]); expect(f.handlers.size).toBe(0);
  });
  it.each(["close", "crash"])("a closed page is unknown, not permission to click again: %s", async event => {
    const f = fixture(), submit = vi.fn(async () => { f.events.emit(event); });
    await expect(guardedWebGenerationRequest(job(), f.page, submit, 500)).resolves.toBeNull(); expect(submit).toHaveBeenCalledOnce();
  });
});
