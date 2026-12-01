import type { Page } from "playwright-core";
import { AppError } from "../core/errors";
import type { Job } from "../shared/contracts";
import { assertWebGenerationScope, requestedWebGenerationScope } from "./web-generation-scope";

/** Read-only browser projection. Do not inspect prompts, history or server
 * bodies. An identical sentence in content is not an official error toast. */
export function webSessionAccessSnapshot(): { url: string; denied: boolean } {
  const visible = (element: Element): boolean => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (node.hasAttribute("hidden") || style.display === "none" || style.visibility === "hidden"
        || style.visibility === "collapse" || style.opacity === "0") return false;
    }
    return element.getClientRects().length > 0;
  };
  const denied = Array.from(document.querySelectorAll(".el-message.el-message--error")).some(element =>
    !element.closest(".ContentChatListItem, .ContentChatInput, .mention-editor, [contenteditable='true']")
    && element.textContent?.trim() === "暂无权限查看其他成员创建的对话" && visible(element));
  return { url: location.href, denied };
}

function targetRoute(value: string): { projectId: string; sessionId: string } | null {
  try {
    const url = new URL(value);
    if (url.origin !== "https://blueaivideo.com" || url.username || url.password
      || !["/agentlab", "/avpAgent"].includes(url.pathname)
      || url.searchParams.getAll("projectId").length !== 1 || url.searchParams.getAll("sessionId").length > 1) return null;
    return { projectId: url.searchParams.get("projectId") ?? "", sessionId: url.searchParams.get("sessionId") ?? "" };
  } catch { return null; }
}

/** This operation-local guard remembers only that the exact requested route
 * was observed. A just-cleared session is attributable only after that match.
 * A bare missing session or a stale/foreign toast never proves permission loss. */
export function createWebSessionAccessGuard(job: Pick<Job, "parameters">, page: Page): () => Promise<void> {
  const expected = requestedWebGenerationScope(job);
  const matches = (route: ReturnType<typeof targetRoute>) => route?.projectId === expected.projectId && route.sessionId === expected.sessionId;
  let observedExact = Boolean(expected.sessionId && matches(targetRoute(page.url())));
  return async () => {
    if (!expected.sessionId) { assertWebGenerationScope(job, page.url()); return; }
    const before = page.url();
    if (matches(targetRoute(before))) observedExact = true;
    const snapshot = await page.evaluate(webSessionAccessSnapshot);
    const current = page.url();
    if (!targetRoute(current)) throw new AppError("GENERATION_TARGET_MISMATCH", "官网实际生成链接的项目或会话标识无效，已停止；不会上传、改绑或另建会话");
    const route = targetRoute(snapshot.url);
    // A late read from a previous document cannot diagnose the current one.
    if (snapshot.url === current) {
      if (matches(route)) observedExact = true;
      if (observedExact && route?.projectId === expected.projectId
        && (!route.sessionId || route.sessionId === expected.sessionId) && snapshot.denied) {
        throw new AppError("GENERATION_SESSION_ACCESS_DENIED", "心影官网拒绝访问所选会话：暂无权限查看其他成员创建的对话。原项目、会话和方案已保留；已停止自动操作，不会重试、改绑或另建会话生成。请在原网页模式核实该会话的访问权限");
      }
    }
    assertWebGenerationScope(job, current);
  };
}
