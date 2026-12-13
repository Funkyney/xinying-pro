import { AppError } from "../core/errors";

export type AccountTaskListStatus = "PROCESS" | "SUCCESS" | "FAIL";

export interface AccountTaskListRequest {
  status: AccountTaskListStatus;
  pageIndex: number;
  pageSize: number;
}

const STATUSES: AccountTaskListStatus[] = ["PROCESS", "SUCCESS", "FAIL"];

/** Fixed read-only website business-client call. Authentication is handled by
 * the SPA itself; this bridge never accesses credentials or request headers. */
export function accountTaskListScript(request: AccountTaskListRequest): string {
  if (!request || !STATUSES.includes(request.status)
    || !Number.isSafeInteger(request.pageIndex) || request.pageIndex < 1 || request.pageIndex > 200
    || !Number.isSafeInteger(request.pageSize) || request.pageSize < 1 || request.pageSize > 100) {
    throw new AppError("ACCOUNT_PROGRESS_INPUT", "账号生成任务查询参数无效，未发送请求");
  }
  return `(${pageRequest.toString()})(${JSON.stringify(request)})`;
}

async function pageRequest(request: AccountTaskListRequest): Promise<{ ok: boolean; code?: string; data?: unknown }> {
  const allowedOrigin = () => location.protocol === "https:" && ["blueaivideo.com", "www.blueaivideo.com"].includes(location.hostname);
  if (!allowedOrigin() || /\/login(?:\/|$)/.test(location.pathname)) return { ok: false, code: "LOGIN_REQUIRED" };
  const getClient = () => (window as unknown as { __?: { a?: (key: string, params: unknown, options: unknown) => Promise<unknown> } }).__?.a;
  for (let attempt = 0; typeof getClient() !== "function" && attempt < 30; attempt++) await new Promise(resolve => setTimeout(resolve, 100));
  const client = getClient();
  if (typeof client !== "function") return { ok: false, code: "REQUEST_FAILED" };
  const origin = location.origin;
  try {
    // Confirmed public SPA build 20261211112841 uses this exact read API key.
    const data = await client("/task/list", {
        task_status: request.status,
        page_index: request.pageIndex,
        page_size: request.pageSize,
        cancel: 0,
      }, { needLoading: false, needGlobalCodeTip: false, axiosReqConfig: { timeout: 15_000 } });
    if (!allowedOrigin() || location.origin !== origin || /\/login(?:\/|$)/.test(location.pathname)) return { ok: false, code: "LOGIN_REQUIRED" };
    if (JSON.stringify(data)?.length > 8 * 1024 * 1024) return { ok: false, code: "TOO_LARGE" };
    return { ok: true, data };
  } catch {
    // Client errors may contain credentials; only a stable code crosses back.
    return { ok: false, code: "REQUEST_FAILED" };
  }
}

