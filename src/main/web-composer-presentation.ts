import { randomUUID } from "node:crypto";
import type { Page } from "playwright-core";
import { AppError } from "../core/errors";
import type { Job } from "../shared/contracts";
import { assertWebGenerationScope, requestedWebGenerationScope } from "./web-generation-scope";
import { generationRequestIdentity } from "../shared/generation-receipt-target";
import { webCompatibilitySession } from "../shared/web-compatibility-session";

interface PresentationRequest {
  action: "select" | "refresh" | "restore";
  token: string;
  projectId: string;
  sessionId: string;
  ownedSession?: boolean;
}
type PresentationResult = { status: "unchanged" | "revealed" | "restored" | "waiting" | "refused"; reason?: string };

/** Runs inside the official document. Only presentation attributes and one
 * scoped stylesheet may change. Never writes Vue state, configuration, route,
 * approval flags or handlers, and never calls an exposed submit method. */
export function selectedComposerPresentation(request: PresentationRequest): PresentationResult {
  if (!/^[a-f0-9-]{36}$/.test(request.token)) return { status: "refused", reason: "无效的编辑器显示标识" };
  const targetAttribute = "data-xinying-selected-composer";
  const welcomeAttribute = "data-xinying-welcome-composer";
  const styleId = `xinying-selected-composer-${request.token}`;
  if (request.action === "restore" || request.action === "refresh") {
    document.getElementById(styleId)?.remove();
    for (const attribute of [targetAttribute, welcomeAttribute]) {
      document.querySelectorAll(`[${attribute}="${request.token}"]`).forEach(element => element.removeAttribute(attribute));
    }
    if (request.action === "restore") return { status: "restored" };
  }
  const query = new URL(location.href).searchParams;
  if (query.get("projectId") !== request.projectId || query.get("sessionId") !== request.sessionId || query.get("tab") !== "generation"
    || query.has("view") || query.has("homeView") || query.has("evalTestRunId") || query.get("subagentReadonly") === "1" || query.get("hideLeftPanel") === "1") {
    return { status: "refused", reason: "官网不是批准的可编辑生成会话" };
  }
  const visible = (element: Element): boolean => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || node.hasAttribute("hidden")) return false;
    }
    return true;
  };
  const components = (element: Element) => {
    let component: any, input: any, container: any;
    for (let node: Element | null = element, depth = 0; node && depth < 30; node = node.parentElement, depth++) {
      component = (node as Element & { __vueParentComponent?: unknown }).__vueParentComponent;
      if (component) break;
    }
    const observed = Boolean(component);
    const seen = new Set();
    for (let depth = 0; component && depth < 60 && !seen.has(component); component = component.parent, depth++) {
      seen.add(component);
      if (component.type?.__name === "ContentChatInput") input = component;
      if (component.type?.__name === "ContentChatContainer") { container = component; break; }
    }
    return { input, container, observed, route: (input ?? container)?.proxy?.$route };
  };
  const matchesRoute = (route: any) => route?.query?.projectId === request.projectId && route?.query?.sessionId === request.sessionId;
  const roots = Array.from(document.querySelectorAll(".ContentChatInput")).map(root => ({ root, ...components(root) }));
  const shown = roots.filter(item => visible(item.root));
  // Current production builds omit Vue's DOM debug references entirely.
  // Only an independently created, durably owned execution session may use
  // this structural path. Legacy exact-session jobs keep their old checks.
  // The native paid-request guard still validates the ACTUAL outgoing scope.
  if (request.ownedSession && roots.every(item => !item.observed)) {
    const native = roots.filter(item => item.root.matches(".work-tab-panel .chatLayout .input-container .ContentChatInput"));
    const welcome = roots.filter(item => item.root.closest(".empty-entry-frame .studio-entry"));
    if (native.length !== 1 || welcome.length > 1 || roots.length !== native.length + welcome.length) return { status: "refused", reason: "无法唯一确认本批原生执行编辑器" };
    const candidate = native[0], panel = candidate.root.closest<HTMLElement>(".work-tab-panel");
    const welcomeRoot = welcome[0]?.root, welcomePanel = welcomeRoot?.closest<HTMLElement>(".work-tab-panel");
    if (!panel?.parentElement?.classList.contains("chat-body") || !visible(panel.parentElement)
      || welcomeRoot && (!welcomePanel || welcomePanel === panel || welcomePanel.parentElement !== panel.parentElement)
      || shown.some(item => item !== candidate && item !== welcome[0])) return { status: "refused", reason: "本批执行面板结构不明确" };
    const fields = candidate.root.querySelectorAll("textarea:not([disabled]):not([readonly]),[contenteditable='true']:not([aria-disabled='true'])");
    if (fields.length !== 1 || candidate.root.closest("[aria-disabled='true'],[inert]")) return { status: "waiting", reason: "本批原生编辑器尚未就绪" };
    if (welcomeRoot && (Array.from(welcomeRoot.querySelectorAll("[contenteditable='true'],textarea")).some(field => ((field as HTMLTextAreaElement).value ?? field.textContent ?? "").trim())
      || welcomeRoot.querySelector(".material-list .ContentChatUploadItem .content-preview,.material-list [data-material-key]"))) return { status: "refused", reason: "欢迎输入框已有未提交内容，已保留，未切换编辑器" };
    if (document.querySelector(`[${targetAttribute}], [${welcomeAttribute}]`) || document.getElementById(styleId)) return { status: "refused", reason: "另一次会话编辑仍在进行" };
    const style = document.createElement("style"); style.id = styleId;
    style.textContent = `[${targetAttribute}="${request.token}"]{display:flex!important}[${welcomeAttribute}="${request.token}"]{display:none!important}`;
    panel.setAttribute(targetAttribute, request.token); welcomePanel?.setAttribute(welcomeAttribute, request.token); document.head.append(style);
    if (!visible(candidate.root) || welcomeRoot && visible(welcomeRoot)) {
      style.remove(); panel.removeAttribute(targetAttribute); welcomePanel?.removeAttribute(welcomeAttribute);
      return { status: "refused", reason: "本批原生编辑器显示失败，已恢复" };
    }
    return { status: "revealed" };
  }
  const bound = roots.filter(item => item.input?.props?.config && item.container && item.container.props?.quickEntry !== true && matchesRoute(item.route));
  if (shown.length === 1 && bound.some(item => item.root === shown[0].root)) return { status: "unchanged" };
  if (shown.length !== 1 || !shown[0].input || shown[0].input.props?.config || shown[0].container || !matchesRoute(shown[0].route)) {
    return { status: shown.length ? "refused" : "waiting", reason: "无法唯一确认官网欢迎输入框" };
  }
  if (!bound.length) return { status: "waiting", reason: "所选会话编辑器仍在加载" };
  if (bound.length !== 1) return { status: "refused", reason: "官网存在多个所选会话编辑器" };
  const candidate = bound[0], welcome = shown[0];
  const panel = candidate.root.closest<HTMLElement>(".work-tab-panel");
  const welcomePanel = welcome.root.closest<HTMLElement>(".work-tab-panel");
  const body = panel?.parentElement;
  if (!panel || !welcomePanel || panel === welcomePanel || !body?.classList.contains("chat-body") || welcomePanel.parentElement !== body || !visible(body)
    || ["child_session", "evaluation"].includes(candidate.container.props?.sessionContext?.kind)
    || candidate.input.props?.readOnly === true || candidate.input.props?.disabled === true || visible(panel)) {
    return { status: "refused", reason: "所选会话不是已就绪且可编辑的独立内容生成面板" };
  }
  if (candidate.container.props?.sessionContextReady !== true) return { status: "waiting", reason: "所选会话配置仍在加载" };
  const fields = Array.from(welcome.root.querySelectorAll("[contenteditable='true'], textarea"));
  if (fields.some(field => ((field as HTMLTextAreaElement).value ?? field.textContent ?? "").trim())
    || welcome.root.querySelector(".material-list .ContentChatUploadItem .content-preview, .material-list [data-material-key]")) {
    return { status: "refused", reason: "欢迎输入框已有未提交内容，已保留，未切换编辑器" };
  }
  if (document.querySelector(`[${targetAttribute}], [${welcomeAttribute}]`) || document.getElementById(styleId)) {
    return { status: "refused", reason: "另一次会话编辑仍在进行，未覆盖显示状态" };
  }
  const style = document.createElement("style");
  style.id = styleId;
  style.textContent = `[${targetAttribute}="${request.token}"]{display:flex!important}[${welcomeAttribute}="${request.token}"]{display:none!important}`;
  panel.setAttribute(targetAttribute, request.token);
  welcomePanel.setAttribute(welcomeAttribute, request.token);
  document.head.append(style);
  if (!visible(candidate.root) || visible(welcome.root)) {
    style.remove(); panel.removeAttribute(targetAttribute); welcomePanel.removeAttribute(welcomeAttribute);
    return { status: "refused", reason: "无法显示所选会话的原生编辑器，已恢复原显示状态" };
  }
  return { status: "revealed" };
}

/** The official empty-session welcome routes through beginOptimisticSession.
 * Temporarily show its already-mounted, route-bound native editor instead.
 * Ordinary UI editing and official validation/submission remain unchanged. */
export async function withSelectedConversationComposer<T>(job: Pick<Job, "parameters">, page: Page, action: (presentation: "unchanged" | "revealed", checkSelected: () => Promise<void>) => Promise<T>, checkAccess?: () => Promise<void>): Promise<T> {
  const expected = requestedWebGenerationScope(job);
  await checkAccess?.();
  if (!expected.sessionId) return action("unchanged", async () => { await checkAccess?.(); assertWebGenerationScope(job, page.url()); });
  assertWebGenerationScope(job, page.url());
  const owned = webCompatibilitySession(job.parameters, generationRequestIdentity(job.parameters.platformUrl));
  const request: PresentationRequest = { action: "select", token: randomUUID(), projectId: expected.projectId, sessionId: expected.sessionId,
    ...(owned?.state === "ready" ? { ownedSession: true } : {}) };
  let state: PresentationResult | undefined, evaluationPending = false;
  const inspect = async (operation: "select" | "refresh") => {
    evaluationPending = true;
    const result = await page.evaluate(selectedComposerPresentation, { ...request, action: operation });
    evaluationPending = false;
    return result;
  };
  const settle = async (operation: "select" | "refresh"): Promise<"unchanged" | "revealed"> => {
    state = await inspect(operation);
    const deadline = Date.now() + 2_500;
    while (state.status === "waiting" && Date.now() < deadline) {
      await page.waitForTimeout(100);
      await checkAccess?.();
      assertWebGenerationScope(job, page.url());
      state = await inspect(operation);
    }
    if (state.status !== "revealed" && state.status !== "unchanged") {
      throw new AppError("GENERATION_TARGET_MISMATCH", `${state.reason || "所选会话编辑器未就绪"}；未上传或生成，不会另建会话`);
    }
    assertWebGenerationScope(job, page.url());
    return state.status;
  };
  // Vue may replace the panels while an asynchronous access check is in
  // flight. Revalidate the entire strict presentation contract after that
  // read, rather than keeping a lease attached to a detached old panel.
  // This refresh only touches this operation's presentation attributes; it
  // never repeats the action, edits business state or retries a paid click.
  const checkSelected = async () => {
    await checkAccess?.();
    assertWebGenerationScope(job, page.url());
    await settle("refresh");
  };
  try {
    await settle("select");
    await checkSelected();
    return await action(state!.status as "unchanged" | "revealed", checkSelected);
  } finally {
    // Navigation/close may already have discarded this document. Cleanup must
    // never turn an accepted paid receipt into a retryable submission failure.
    if (evaluationPending || state?.status === "revealed") await page.evaluate(selectedComposerPresentation, { ...request, action: "restore" as const }).catch(() => undefined);
  }
}
