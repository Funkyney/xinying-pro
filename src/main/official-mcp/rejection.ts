import { AppError } from "../../core/errors";

// These labels are ours, never returned server text, tool arguments or context refs.
const stages: Record<string, string> = {
  get_current_context: "核对原官方会话",
  blue_query_api_docs: "读取官方接口文档",
  blue_list_apis: "查询官方能力目录",
  blue_exec_api: "调用官方业务接口",
  browse_contexts: "读取官方项目目录",
  switch_context: "绑定官方会话",
  create_runtime_lease: "获取官方上传临时许可",
};
const reasons = {
  context: "官方报告上下文不可用；请核对原项目和会话，未回落到默认项目",
  permission: "官方报告接口权限或授权范围不足；未换身份、模式或入口绕过",
  "api-unavailable": "官方报告接口不存在或当前未开放；未猜测替代接口",
  parameters: "官方报告请求参数不被接受；未修改素材或生成设置",
  review: "官方报告审核或人工审批限制；未关闭审核或代为批准",
  quota: "官方报告额度或余额限制；未再次提交",
  "rate-limit": "官方报告请求限流；未自动重放",
  "workspace-confirmation": "官方要求确认工作区切换；本次未绕过确认或自动重试",
  dependency: "官方报告接口调用前置条件尚未满足；未自动执行前置操作或提交生成",
} as const;
type Reason = keyof typeof reasons;
const codes: Record<string, Reason> = {
  CONTEXT_NOT_FOUND: "context", CONTEXT_EXPIRED: "context", INVALID_CONTEXT: "context", NO_ACTIVE_CONTEXT: "context",
  PERMISSION_DENIED: "permission", INSUFFICIENT_SCOPE: "permission", FORBIDDEN: "permission", UNAUTHORIZED: "permission",
  AUTH_REQUIRED: "permission", GRANT_REQUIRED: "permission", API_NOT_ALLOWED: "permission", ACCESS_DENIED: "permission",
  API_NOT_FOUND: "api-unavailable", API_UNAVAILABLE: "api-unavailable", API_NOT_AVAILABLE: "api-unavailable", UNKNOWN_API: "api-unavailable",
  INVALID_ARGUMENT: "parameters", INVALID_ARGUMENTS: "parameters", INVALID_PARAMS: "parameters", VALIDATION_ERROR: "parameters",
  REVIEW_REQUIRED: "review", AUDIT_REJECTED: "review", APPROVAL_REQUIRED: "review", NEED_USER_APPROVAL: "review",
  INSUFFICIENT_QUOTA: "quota", QUOTA_EXCEEDED: "quota", INSUFFICIENT_BALANCE: "quota",
  RATE_LIMITED: "rate-limit", RATE_LIMIT_EXCEEDED: "rate-limit", TOO_MANY_REQUESTS: "rate-limit",
  WORKSPACE_SWITCH_REQUIRES_CONFIRMATION: "workspace-confirmation",
  API_DEPENDENCY_UNMET: "dependency",
};

/** Bounded, non-persistent projection. No raw response, message, ID or URL leaves
 * this function. Small numeric codes may be shown without assigning a meaning;
 * unknown causes remain unknown, not "login expired".
 * This is diagnostic only: the original rejected-error code/retry behavior stays.
 */
export function officialRejection(value: unknown, toolName = "", apiCode?: string): AppError {
  let budget = 32_768, visited = 0;
  const recognized = new Map<Reason, string | undefined>();
  const numericCodes = new Set<string>();
  const seen = new Set<object>();
  const portrait = toolName === "blue_exec_api" && apiCode === "portrait_create";
  const portraitConstraints = new Set<string>();
  const recordCode = (value: unknown) => {
    // Preserve only small, canonical machine-code values, never arbitrary
    // identifiers or numeric fragments extracted from messages/URLs. This is
    // evidence for support, not a guessed meaning or a new retry condition.
    if (typeof value === "number" || typeof value === "string" && /^-?(?:0|[1-9]\d{0,4})$/.test(value)) {
      const numeric = Number(value);
      if (Number.isInteger(numeric) && numeric !== 0 && numeric >= -32768 && numeric <= 65535) numericCodes.add(String(numeric));
    }
    if (typeof value !== "string" || value.length > 64) return;
    const code = value.toUpperCase();
    if (Object.hasOwn(codes, code)) recognized.set(codes[code], code);
  };
  const text = (input: string, depth: number) => {
    const part = input.slice(0, budget); budget -= part.length;
    // Prefer structured machine codes. Many MCP implementations encode the
    // business envelope as a JSON text block even when isError is true.
    if (depth < 4 && part.trimStart().startsWith("{")) {
      try { visit(JSON.parse(part), depth + 1); } catch { /* unknown, never echo */ }
    }
    // Fixed, context-specific projections, never raw server prose. These only
    // improve diagnosis; they are NOT proof no write happened or a retry grant.
    if (portrait) {
      if (/视频(?:素材)?时长[^。\n]{0,48}(?:2\s*[-–~～至到]\s*30\s*(?:秒|s)|(?:超过|大于)\s*30\s*(?:秒|s))/i.test(part)) {
        portraitConstraints.add("官方报告视频授权时长不符合 2–30 秒要求；原片保留，未自动截取或重新提交");
      }
      if (/(?:视频[^。\n]{0,32}(?:必须|需要|缺少)[^。\n]{0,48}second_start[^。\n]{0,24}second_end|second_start\s*(?:and|和|与|、|,)\s*second_end[^。\n]{0,24}(?:required|必填|必须))/i.test(part)) {
        portraitConstraints.add("官方要求视频授权片段的起止时间；未猜测区间或重复提交");
      }
    }
    // A few anchored SDK error forms are supported for text-only deployments.
    // Do not match a loose word such as "token", "audit" or "permission".
    for (const [code, reason] of Object.entries(codes)) {
      if (new RegExp(`(?:^|[\\s:(\\[{"'])${code}(?=$|[\\s:)\\]},"'.])`, "i").test(part)) recognized.set(reason, code);
    }
    const forms: Array<[RegExp, Reason]> = [
      [/(?:^|:\s*)(?:API (?:not found|does not exist|is not available)|接口不存在|未找到该接口)(?:[.:。\s]|$)/i, "api-unavailable"],
      [/(?:^|:\s*)(?:Context (?:not found|has expired)|上下文不存在|上下文已过期)(?:[.:。\s]|$)/i, "context"],
      [/(?:^|:\s*)(?:Permission denied|Insufficient scope|接口权限不足|授权范围不足)(?:[.:。\s]|$)/i, "permission"],
      [/^请先调用\s+switch_context\s+创建当前会话[。.!\s]*$/, "context"],
    ];
    for (const [pattern, reason] of forms) if (pattern.test(part) && !recognized.has(reason)) recognized.set(reason, undefined);
  };
  const visit = (item: unknown, depth: number) => {
    if (depth > 4 || budget <= 0 || ++visited > 64 || !item || typeof item !== "object" || seen.has(item)) return;
    seen.add(item);
    const object = item as Record<string, unknown>;
    for (const key of ["code", "error_code", "errorCode", "type"]) recordCode(object[key]);
    for (const key of ["message", "msg", "error", "detail", "reason", "text"]) if (typeof object[key] === "string" && budget > 0) text(object[key] as string, depth);
    for (const key of ["structuredContent", "error", "data", "details"]) visit(object[key], depth + 1);
    if (Array.isArray(object.content)) for (const block of object.content.slice(0, 8)) visit(block, depth + 1);
  };
  visit(value, 0);
  // Conflicting envelopes are not authoritative enough to pick one explanation.
  const constraint = portraitConstraints.size === 1 && [...recognized.keys()].every(reason => reason === "parameters") ? [...portraitConstraints][0] : undefined;
  const reason = constraint ? "parameters" : recognized.size === 1 ? [...recognized.keys()][0] : undefined;
  const stage = portrait ? "提交官方视频／图片人像注册" : Object.hasOwn(stages, toolName) ? stages[toolName] : undefined;
  const serverCode = (reason ? recognized.get(reason) : undefined) ?? (numericCodes.size === 1 ? [...numericCodes][0] : undefined);
  return new AppError("OFFICIAL_MCP_REJECTED", `${stage ? `${stage}失败：` : ""}${constraint ?? (reason ? reasons[reason] : "官方 MCP 拒绝了请求，具体原因未能安全识别；未推断登录过期、切换身份或自动重试")}${serverCode ? `（官方错误码 ${serverCode}）` : ""}`,
    { officialFailure: { ...(stage ? { stage: toolName } : {}), ...(portrait ? { apiCode: "portrait_create" } : {}), reason: reason ?? "unknown", ...(serverCode ? { serverCode } : {}) } });
}
