import { AppError } from "../core/errors";

export type WebsiteHistoryQuery =
  | { kind: "account" }
  | { kind: "project"; projectId: string }
  | { kind: "overview"; projectId: string; teamId: string }
  | { kind: "group"; projectId: string; groupKey: string; offset: number }
  | { kind: "sessions"; projectId: string; page: number }
  | { kind: "history"; projectId: string; sessionId: string; beforeEventId?: string; eventId?: string };

/** No arbitrary URL, headers, body, credentials, module injection or write API.
 * __.a is the deployed website's existing request client (public build
 * 20261203110530). Its own authentication stays inside its isolated origin. */
export function websiteHistoryRequestScript(query: WebsiteHistoryQuery): string {
  const id = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9_-]{1,512}$/.test(value);
  if (!query || !["account", "project", "overview", "group", "sessions", "history"].includes(query.kind)
    || query.kind !== "account" && !id(query.projectId)
    || query.kind === "overview" && query.teamId !== "" && !id(query.teamId)
    || query.kind === "group" && (typeof query.groupKey !== "string" || !query.groupKey || query.groupKey.length > 512 || /[\u0000-\u001f\u007f]/.test(query.groupKey) || !Number.isSafeInteger(query.offset) || query.offset < 0)
    || query.kind === "sessions" && (!Number.isSafeInteger(query.page) || query.page < 1 || query.page > 500)
    || query.kind === "history" && (!id(query.sessionId) || query.beforeEventId !== undefined && query.eventId !== undefined
      || [query.beforeEventId, query.eventId].some(value => value !== undefined && (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))))) {
    throw new AppError("WEBSITE_HISTORY_INPUT", "官网历史查询参数无效，未发送请求");
  }
  return `(${pageRequest.toString()})(${JSON.stringify(query)})`;
}

async function pageRequest(query: WebsiteHistoryQuery): Promise<unknown> {
  const allowedOrigin = () => location.protocol === "https:" && ["blueaivideo.com", "www.blueaivideo.com"].includes(location.hostname);
  const getClient = () => (window as unknown as { __?: { a?: (key: string, params: unknown, options: unknown) => Promise<any> } }).__?.a;
  if (!allowedOrigin() || /\/login(?:\/|$)/.test(location.pathname)) return { ok: false, code: "WEBSITE_HISTORY_LOGIN_REQUIRED" };
  // A cold optional WebView can finish its document before the SPA has mounted.
  // Wait only for the public read client, never for an element or login bypass.
  for (let attempt = 0; typeof getClient() !== "function" && attempt < 30; attempt++) await new Promise(resolve => setTimeout(resolve, 100));
  const client = getClient();
  if (!allowedOrigin() || /\/login(?:\/|$)/.test(location.pathname)) return { ok: false, code: "WEBSITE_HISTORY_LOGIN_REQUIRED" };
  if (typeof client !== "function") return { ok: false, code: "WEBSITE_HISTORY_READ_FAILED" };
  const origin = location.origin;
  const params = query.kind === "project" ? { project_id: query.projectId }
    : query.kind === "overview" ? { project_id: query.projectId, team_id: query.teamId, keyword: "", spaces_only: true }
    : query.kind === "group" ? { project_id: query.projectId, group_key: query.groupKey, offset: query.offset, page_size: 20, keyword: "" }
      : query.kind === "sessions" ? { project_id: query.projectId, page: query.page, page_size: 40, session_biz_type: "stooory" }
        : query.kind === "history" ? { project_id: query.projectId, avp_session_id: query.sessionId, ...(query.beforeEventId ? { event_id: Number(query.beforeEventId) } : {}), ...(query.eventId ? { check_event_ids: query.eventId } : {}) } : {};
  const key = { account: "user/getUserInfo", project: "/project/getProjectTypeAndTeamInfo", overview: "/skill/sidebarOverview", group: "/skill/workbenchGroupSessions", sessions: "/session/list", history: "contentChat/getGenerationTask" }[query.kind];
  try {
    const data = await client(key, params, { needLoading: false, needGlobalCodeTip: false, axiosReqConfig: { timeout: 15_000 } });
    if (!allowedOrigin() || location.origin !== origin || /\/login(?:\/|$)/.test(location.pathname)) return { ok: false, code: "WEBSITE_HISTORY_LOGIN_REQUIRED" };
    if (query.kind === "account") {
      const uid = data?.user_info?.user_uid ?? data?.user_uid;
      return typeof uid === "number" && Number.isSafeInteger(uid) && uid > 0 || typeof uid === "string" && /^[1-9]\d{0,19}$/.test(uid)
        ? { ok: true, data: { uid: String(uid) } } : { ok: false, code: "WEBSITE_HISTORY_LOGIN_REQUIRED" };
    }
    if (query.kind === "project") {
      // The old catalog may lack remoteTeamId. Resolve only this exact project
      // through a fixed read endpoint; never infer a team from a local alias or
      // switch the website/MCP workspace. Do not export unrelated account data.
      const team = data?.team_group_info?.team_detail;
      const teamId = team === null ? "" : team?.team_id;
      return data?.project_id === query.projectId && data?.has_permission !== false
        && typeof teamId === "string" && (teamId === "" || /^[A-Za-z0-9_-]{1,512}$/.test(teamId))
        ? { ok: true, data: { projectId: query.projectId, teamId } }
        : { ok: false, code: "WEBSITE_HISTORY_READ_FAILED" };
    }
    if (JSON.stringify(data)?.length > 8 * 1024 * 1024) return { ok: false, code: "WEBSITE_HISTORY_TOO_LARGE" };
    return { ok: true, data };
  } catch {
    // Axios errors include config.headers. Never serialize them or expose them
    // to the app renderer, logs, diagnostics, or another connection.
    return { ok: false, code: "WEBSITE_HISTORY_READ_FAILED" };
  }
}
