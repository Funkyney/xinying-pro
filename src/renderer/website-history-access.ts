import type { WebsiteConversationDirectory, WebsiteHistoryStatus } from "../shared/contracts";
import { userFacingError } from "./interaction";

export type WebsiteHistoryAccessState = WebsiteHistoryStatus["state"] | "checking";

/** A failed directory read is NOT proof of a logged-out website. Query the
 * account read endpoint separately, without reconnecting or changing MCP. */
export async function readWebsiteHistoryDirectory(projectId: string, force = false): Promise<{
  directory: WebsiteConversationDirectory | null;
  state: WebsiteHistoryStatus["state"];
  error: string;
}> {
  try {
    const directory = await window.xinying.websiteHistory.conversations(projectId, force);
    return { directory, state: "authenticated", error: "" };
  } catch (cause) {
    let state: WebsiteHistoryStatus["state"] = "unknown";
    try { state = (await window.xinying.websiteHistory.status()).state; } catch { /* Unknown is neither logged out nor authenticated. */ }
    return { directory: null, state, error: userFacingError(cause) };
  }
}

export function websiteHistoryStatusLabel(state: WebsiteHistoryAccessState): string {
  return state === "authenticated" ? "官网已登录 · 各项目共用"
    : state === "login-required" ? "官网历史未登录"
      : state === "checking" ? "正在核实官网登录状态…" : "官网登录状态暂未确认";
}

export function websiteHistoryReadNotice(state: WebsiteHistoryAccessState): string {
  return state === "authenticated" ? "官网已登录，但历史记录暂时读取失败，请刷新重试。"
    : state === "login-required" ? "登录后可查看官网旧对话和生成记录；不影响 MCP 生成。"
      : "暂时无法确认官网登录状态，请刷新重试；不影响 MCP 生成。";
}
