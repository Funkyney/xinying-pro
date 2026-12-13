type DiagnosticStatus = "ok" | "info" | "warning" | "error";
interface Check extends Record<string, unknown> {
  id: string; status: DiagnosticStatus; reason: string; scope: string;
  label: string; detail: string; action?: string;
}
const statuses = new Set(["ok", "info", "warning", "error"]);
const overall = (checks: Check[]): "ok" | "attention" | "error" => checks.some(check => check.status === "error") ? "error"
  : checks.some(check => check.status === "warning") ? "attention" : "ok";

/** This host serves Pro's packaged SPA, not DSH's dynamic plugin injection
 * system. Mark only that unavailable DSH-specific inspection not applicable.
 * Do not provide an empty/fake collector or claim that scripts were inspected. */
export function adaptProMobileDiagnostics(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const report = value as Record<string, unknown>;
  if (report.version !== 1 || !Array.isArray(report.checks) || typeof report.report !== "string") return value;
  if (!report.checks.every(check => check && typeof check === "object" && !Array.isArray(check)
    && ["id", "reason", "scope", "label", "detail"].every(key => typeof check[key] === "string")
    && statuses.has(check.status) && (check.action === undefined || typeof check.action === "string"))) return value;
  const original = report.checks as Check[];
  // Do not downgrade an inconsistent/future report whose severity we do not understand.
  if (report.overall !== overall(original)) return value;
  const versions = report.versions && typeof report.versions === "object" && !Array.isArray(report.versions)
    ? report.versions as Record<string, unknown> : null;
  const independentHost = versions?.dsh === "unknown";
  const versionText = (value: unknown) => typeof value === "string" && value.length <= 80
    && /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(value) ? value : "未知";
  const checks = original.map(check => {
    if (check.id === "plugin-inspection" && check.status === "warning" && check.reason === "plugin-inspection-unavailable") {
      const { action: _action, ...rest } = check;
      return { ...rest, status: "info" as const, reason: "xinying-pro-script-inspection-not-applicable",
        detail: "Pro 独立模式不使用 DSH 动态页面脚本注入，此项不适用；未执行脚本安全扫描，也未据此排除其他远程通道。" };
    }
    if (independentHost && check.id === "versions" && check.status === "ok" && check.reason === "versions-current") {
      const { action: _action, ...rest } = check;
      return { ...rest, status: "info" as const, reason: "xinying-pro-independent-host",
        detail: `当前宿主为心影Pro，独立运行，无需安装 DeepSeek Harness。插件 ${versionText(versions?.plugin)}；Android 最低兼容版本 ${versionText(versions?.minimumAndroidApp)}。这些是配置记录，未检测手机端实际版本或验证连接。` };
    }
    return check;
  });
  if (checks.every((check, index) => check === original[index])) return value;
  const normalizedOverall = overall(checks);
  // Keep non-check metadata and unknown report lines. Replace only the exact
  // lines corresponding to the two adapted entries, including their severity.
  const line = (check: Check) => `[${check.status.toUpperCase()}][${check.scope}] ${check.label}: ${check.detail}${check.action ? ` ${check.action}` : ""}`;
  const replacements = new Map(original.flatMap((check, index) => checks[index] !== check ? [[line(check), line(checks[index])]] : []));
  const text = report.report.split("\n").map(part => {
    if (replacements.has(part)) return replacements.get(part)!;
    if (independentHost && part.startsWith("版本: ")) return part.replace(/; dsh=unknown(?=;|$)/, "; host=心影Pro; dsh=not-applicable");
    return part;
  }).join("\n");
  return { ...report, checks, overall: normalizedOverall,
    ...(independentHost ? { versions: { ...versions, dsh: "not-applicable", host: "心影Pro" } } : {}),
    summary: normalizedOverall === "ok" ? "电脑侧基础检查完成；DSH 专属检查不适用。手机、认证页面、资源和 WebSocket 仍未验证。"
      : normalizedOverall === "attention" ? "电脑侧检查仍有需要留意的项目；DSH 专属检查不适用，其余警告保留。"
        : "电脑侧检查仍有失败项目；DSH 专属检查不适用，其余错误保留。",
    report: text };
}

export function adaptProMobileDiagnosticResponse<T extends { status: number; ok: boolean; body: string }>(response: T): T {
  if (!response.ok || response.status !== 200) return response;
  try {
    const original: unknown = JSON.parse(response.body), adapted = adaptProMobileDiagnostics(original);
    return adapted === original ? response : { ...response, body: JSON.stringify(adapted) };
  } catch { return response; }
}
