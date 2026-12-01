import { webGenerationUrl } from "./web-generation-url";
import type { WebGenerationScope } from "./web-generation-scope";

type Status = "returned" | "rejected" | "invalid" | "unavailable";
type Identity = "matches" | "differs" | "absent";
export interface WebSessionMetadata {
  status: Status;
  code?: number;
  session: Identity;
  project: Identity;
  kind?: "stooory" | "skill_studio" | "other";
  readOnly?: boolean;
}
export interface WebSessionInspection {
  detail: WebSessionMetadata;
  config: WebSessionMetadata;
}
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const empty = (status: Status): WebSessionMetadata => ({ status, session: "absent", project: "absent" });

/** Whitelist only status/identity/type, never server text, titles, history,
 * context_ref, account identifiers or credentials. This is not permission to
 * submit and does not establish that an unconfirmed session is nonexistent. */
export function webSessionMetadata(payload: unknown, expected: WebGenerationScope): WebSessionMetadata {
  const envelope = record(payload);
  if (!envelope || typeof envelope.code !== "number" || !Number.isSafeInteger(envelope.code)) return empty("invalid");
  if (envelope.code !== 0) return { ...empty("rejected"), code: envelope.code };
  const data = record(envelope.data);
  if (!data) return { ...empty("invalid"), code: 0 };
  const identity = (keys: string[], value: string): Identity => {
    const values = keys.filter(key => Object.hasOwn(data, key)).map(key => data[key]);
    return !values.length ? "absent" : values.every(item => item === value) ? "matches" : "differs";
  };
  return { status: "returned", code: 0,
    session: identity(["avp_session_id", "session_id"], expected.sessionId), project: identity(["project_id"], expected.projectId),
    ...(typeof data.session_biz_type === "string" ? { kind: data.session_biz_type === "stooory" || data.session_biz_type === "skill_studio" ? data.session_biz_type : "other" } : {}),
    ...(typeof data.read_only === "boolean" ? { readOnly: data.read_only } : {}),
  };
}

/** Explicit manual diagnostic only. Both GET routes/parameters are declared
 * by public official frontend 20261127104828 index-e12b25a0 / 8338-5ec3543b.
 * Do not call from submission/recovery, enumerate sessions or navigate. */
export async function inspectWebSessionMetadata(expected: WebGenerationScope, currentUrl: () => string,
  get: (path: string) => Promise<unknown>): Promise<WebSessionInspection | null> {
  if ([expected.projectId, expected.sessionId].some(value => !value || value.trim() !== value || value.length > 1024)) return null;
  const start = currentUrl();
  try {
    const current = webGenerationUrl(start);
    if (current.searchParams.get("projectId") !== expected.projectId) return null;
  } catch { return null; }
  const query = new URLSearchParams({ avp_session_id: expected.sessionId });
  const request = async (path: string): Promise<WebSessionMetadata> => {
    try { return webSessionMetadata(await get(path), expected); }
    catch { return empty("unavailable"); }
  };
  const detail = await request(`/api/avp_agent/session/detail?${query}`);
  if (currentUrl() !== start) return null;
  // A mismatched detail record must not lead to a query about some other ID.
  if (detail.session === "differs" || detail.project === "differs") return { detail, config: empty("unavailable") };
  query.set("project_id", expected.projectId);
  const config = await request(`/api/agentproxy/api/avp_agent/session/config?${query}`);
  if (currentUrl() !== start) return null;
  return { detail, config };
}

export function webSessionInspectionMessage(result: WebSessionInspection): string {
  const describe = (item: WebSessionMetadata): string => {
    if (item.status === "unavailable") return "请求未完成";
    if (item.status === "invalid") return "未返回可核对结构";
    if (item.status === "rejected") return `未确认记录（状态码${item.code}）`;
    const identity = item.session === "matches" ? "会话编号匹配" : item.session === "differs" ? "会话编号不匹配" : "未声明会话编号";
    const project = item.project === "differs" ? "、项目不匹配" : item.project === "matches" ? "、项目匹配" : "";
    return `已返回${identity}${project}${item.kind ? `、类型${item.kind}` : ""}${item.readOnly === true ? "、只读" : ""}`;
  };
  return `只读核对：详情${describe(result.detail)}；配置${describe(result.config)}。此结果不等于会话已删除，也不会改绑或新建会话`;
}
