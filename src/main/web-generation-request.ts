import type { Page, Request, Response, Route } from "playwright-core";
import { AppError } from "../core/errors";
import type { Job } from "../shared/contracts";
import { requestedWebGenerationScope, type WebGenerationScope } from "./web-generation-scope";
import { webGenerationUrl } from "./web-generation-url";
import { unconfirmedWebSubmission } from "./web-submission-recovery";
import type { HistoryComposerMaterials } from "./history-composer";
import { assertWebRequestMaterialOrder } from "./web-material-order";

// Intercept the two existing native submission paths, not uploads, review,
// metadata or arbitrary URLs containing an endpoint name in their query.
const createRoute = /\/(?:api\/generation_invoke|contentChat\/createGenerationTask)\/?(?:\?.*)?$/;
const mismatch = () => new AppError("GENERATION_TARGET_MISMATCH", "官网即将发出的生成请求无法与原项目和会话唯一对应，已在发送前停止；不会改写请求、改绑或自动重新生成");

function createEndpoint(value: string): URL | null {
  try {
    const url = new URL(value), pathname = url.pathname.replace(/\/$/, "");
    return pathname === "/api/generation_invoke" || pathname.endsWith("/contentChat/createGenerationTask") ? url : null;
  } catch { return null; }
}

function identifier(value: unknown): string | null {
  if (typeof value === "string") return value && value.trim() === value ? value : null;
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? String(value) : null;
}

/** JSON.parse has already checked syntax. Count decoded root keys as well:
 * duplicate identities must not depend on which parser the server uses. No
 * request bodies or other fields escape this function or enter diagnostics. */
function uniqueRootKeys(json: string): boolean {
  const keys = new Set<string>();
  let depth = 0;
  for (let index = 0; index < json.length; index++) {
    const character = json[index];
    if (character === "{" || character === "[") depth++;
    else if (character === "}" || character === "]") depth--;
    else if (character === '"') {
      const start = index++;
      for (; index < json.length; index++) {
        if (json[index] === "\\") index++;
        else if (json[index] === '"') break;
      }
      let next = index + 1;
      while (/\s/.test(json[next] ?? "") && next < json.length) next++;
      if (depth === 1 && json[next] === ":") {
        const key = JSON.parse(json.slice(start, index + 1)) as string;
        if (keys.has(key)) return false;
        keys.add(key);
      }
    }
  }
  return true;
}

/** Validate the native request without rebuilding it. A selected existing
 * conversation must match exactly. An explicitly new conversation may use
 * only the real session currently established by the native page (or empty
 * while both page and request are still uninitialized); no ID is invented. */
export function webGenerationRequestScope(expected: WebGenerationScope, pageUrl: string, requestUrl: string, body: string | null, contentType: string | null): WebGenerationScope {
  const endpoint = createEndpoint(requestUrl);
  if (!endpoint || endpoint.origin !== "https://blueaivideo.com" || endpoint.username || endpoint.password || endpoint.hash
    || ["project_id", "avp_session_id", "projectId", "sessionId"].some(key => endpoint.searchParams.has(key))
    || !/^application\/json(?:\s*;|\s*$)/i.test(contentType ?? "")) throw mismatch();
  let payload: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(body ?? "");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !uniqueRootKeys(body!)) throw mismatch();
    payload = parsed as Record<string, unknown>;
  } catch { throw mismatch(); }
  const current = webGenerationUrl(pageUrl), projectId = identifier(payload.project_id);
  const sessionValue = payload.avp_session_id;
  const sessionId = sessionValue === undefined || sessionValue === null || sessionValue === "" ? "" : identifier(sessionValue);
  if (!projectId || sessionId === null || projectId !== expected.projectId || current.searchParams.get("projectId") !== expected.projectId
    || sessionId !== (current.searchParams.get("sessionId") ?? "") || expected.sessionId && sessionId !== expected.sessionId) throw mismatch();
  return Object.freeze({ projectId, sessionId });
}

export interface GuardedWebGenerationResponse { response: Response; scope: WebGenerationScope }

/** Operation-local paid boundary. Only the first validated main-frame POST
 * is released, and only that exact Request's response can supply a receipt.
 * All earlier routing remains in charge via fallback; no body/header rewrite,
 * raw payload logging, replay or authentication changes occur here. */
export async function guardedWebGenerationRequest<T>(job: Pick<Job, "parameters">, page: Page, submit: () => Promise<void>, timeoutMs: number,
  consume: (result: GuardedWebGenerationResponse | null) => Promise<T>, materials?: HistoryComposerMaterials): Promise<T> {
  const expected = Object.freeze({ ...requestedWebGenerationScope(job) });
  const expectedMaterials = materials ? JSON.parse(JSON.stringify(materials)) as HistoryComposerMaterials : undefined;
  // Playwright page routes cannot guarantee interception through an already
  // controlling Service Worker. Refuse rather than claim a protected send.
  if (await page.evaluate(() => Boolean(navigator.serviceWorker?.controller))) throw mismatch();
  let active = true, claimed = false, dispatched: Request | undefined, scope: WebGenerationScope | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  let complete!: (result: GuardedWebGenerationResponse | null) => void, fail!: (error: unknown) => void;
  const outcome = new Promise<GuardedWebGenerationResponse | null>((resolve, reject) => {
    complete = result => { if (!settled) { settled = true; resolve(result); } };
    fail = error => { if (!settled) { settled = true; reject(error); } };
  });
  const onResponse = (response: Response) => {
    if (response.request() !== dispatched || !scope) return;
    complete(response.fromServiceWorker() || response.request().redirectedFrom() || response.status() >= 300 && response.status() < 400
      ? null : { response, scope });
  };
  const onRequestFailed = (request: Request) => { if (request === dispatched) complete(null); };
  const onClose = () => complete(null);
  const handler = async (route: Route) => {
    const request = route.request();
    if (request.method() !== "POST" || !createEndpoint(request.url())) { await route.fallback(); return; }
    if (!active || claimed) { await route.abort("blockedbyclient").catch(() => undefined); return; }
    claimed = true; // Lock before any asynchronous header read: no two sends.
    try {
      if (request.frame() !== page.mainFrame() || request.redirectedFrom() || request.isNavigationRequest()) throw mismatch();
      const contentType = await request.headerValue("content-type");
      const candidate = webGenerationRequestScope(expected, page.url(), request.url(), request.postData(), contentType);
      if (expectedMaterials) assertWebRequestMaterialOrder(request.postData(), expectedMaterials);
      if (!active || settled) { await route.abort("blockedbyclient").catch(() => undefined); return; }
      scope = candidate;
      dispatched = request; // Any later transport ambiguity is read-only recovery.
      await route.fallback();
    } catch (error) {
      fail(dispatched ? unconfirmedWebSubmission() : error instanceof AppError && error.code === "GENERATION_MATERIAL_ORDER_MISMATCH" ? error : mismatch());
      await route.abort("blockedbyclient").catch(() => undefined);
    }
  };
  await page.route(createRoute, handler);
  page.on("response", onResponse); page.on("requestfailed", onRequestFailed);
  page.on("close", onClose); page.on("crash", onClose);
  try {
    timer = setTimeout(() => complete(null), timeoutMs);
    // Consume a late click failure too; an already accepted exact response
    // must not be overwritten, and no rejected promise is left unobserved.
    void Promise.resolve().then(submit).catch(() => fail(unconfirmedWebSubmission()));
    const result = await outcome;
    clearTimeout(timer);
    // Keep the single-send lease while JSON, durable receipt recording and
    // location readback finish, not just until response headers arrive.
    return await consume(result);
  } finally {
    active = false;
    clearTimeout(timer);
    page.off("response", onResponse); page.off("requestfailed", onRequestFailed);
    page.off("close", onClose); page.off("crash", onClose);
    await page.unroute(createRoute, handler).catch(() => undefined);
  }
}
