import type { Locator } from "playwright-core";
import { AppError } from "../core/errors";
import type { Job } from "../shared/contracts";
import { requestedWebGenerationScope } from "./web-generation-scope";
import { generationRequestIdentity } from "../shared/generation-receipt-target";
import { webCompatibilitySession } from "../shared/web-compatibility-session";

/** URL identity alone is insufficient: the official welcome composer creates
 * another session even when the route already contains an empty session ID.
 * Read only explicit component props and the router identity. Never change
 * official session state, approval flags or submission handlers here. */
export async function assertBoundWebComposer(job: Pick<Job, "parameters">, composer: Locator): Promise<void> {
  const expected = requestedWebGenerationScope(job);
  const owned = webCompatibilitySession(job.parameters, generationRequestIdentity(job.parameters.platformUrl));
  const identity = await composer.evaluate((element, options) => {
    let node: Element | null = element, component: any;
    for (let depth = 0; node && depth < 30; depth++, node = node.parentElement) {
      component = (node as Element & { __vueParentComponent?: unknown }).__vueParentComponent;
      if (component) break;
    }
    const componentObserved = Boolean(component);
    let input: any, container: any;
    const seen = new Set();
    for (let depth = 0; component && depth < 60 && !seen.has(component); depth++, component = component.parent) {
      seen.add(component);
      if (component.type?.__name === "ContentChatInput") input = component;
      if (component.type?.__name === "ContentChatContainer") { container = component; break; }
    }
    const route = (input ?? container)?.proxy?.$route;
    if (!componentObserved && options?.owned) {
      const root = element.closest(".ContentChatInput"), panel = root?.closest(".work-tab-panel[data-xinying-selected-composer]");
      const token = panel?.getAttribute("data-xinying-selected-composer");
      const query = new URL(element.ownerDocument.location.href).searchParams;
      const visible = (value: Element) => { for (let current: Element | null = value; current; current = current.parentElement) {
        const style = getComputedStyle(current); if (style.display === "none" || style.visibility === "hidden" || current.hasAttribute("hidden")) return false;
      } return true; };
      const bound = Boolean(root?.matches(".chat-body > .work-tab-panel .chatLayout .input-container .ContentChatInput")
        && panel && token && /^[a-f0-9-]{36}$/.test(token) && document.getElementById(`xinying-selected-composer-${token}`)
        && visible(root) && Array.from(document.querySelectorAll(".ContentChatInput")).filter(visible).length === 1
        && root.contains(element) && !root.closest(".empty-entry-frame,[aria-disabled='true'],[inert]")
        && query.get("tab") === "generation" && !["view", "homeView", "evalTestRunId"].some(key => query.has(key))
        && query.get("subagentReadonly") !== "1" && query.get("hideLeftPanel") !== "1");
      return { bound, quickEntry: false, projectId: query.get("projectId") ?? "", sessionId: query.get("sessionId") ?? "" };
    }
    return { bound: Boolean(input?.props?.config && container && container.props?.quickEntry !== true),
      quickEntry: container?.props?.quickEntry === true,
      projectId: typeof route?.query?.projectId === "string" ? route.query.projectId : "",
      sessionId: typeof route?.query?.sessionId === "string" ? route.query.sessionId : "" };
  }, { owned: owned?.state === "ready" });
  if (identity.projectId !== expected.projectId || expected.sessionId && identity.sessionId !== expected.sessionId) {
    throw new AppError("GENERATION_TARGET_MISMATCH", "官网编辑器实际项目或会话与批准方案不一致，未上传或生成；不会自动改绑或新建会话");
  }
  if (expected.sessionId && (!identity.bound || identity.quickEntry)) {
    throw new AppError("GENERATION_TARGET_MISMATCH", "当前官网显示的是会新建对话的欢迎输入框，不是所选会话的编辑器；已在上传和扣费前停止，原方案保留");
  }
}
