// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Page } from "playwright-core";
import type { Job } from "../src/shared/contracts";
import { selectedComposerPresentation, withSelectedConversationComposer } from "../src/main/web-composer-presentation";
import { assertBoundWebComposer } from "../src/main/web-composer-scope";

const token = "b417dbe6-e5bb-4bd2-9509-943a7a394704";
const request = { action: "select" as const, token, projectId: "project", sessionId: "approved" };
const url = "https://blueaivideo.com/agentlab?tab=generation&projectId=project&sessionId=approved";
const job = { parameters: { platformUrl: url } } as Job;

function fixture(options: { visibleBound?: boolean; duplicate?: boolean; ready?: boolean; kind?: string; quickEntry?: boolean; foreign?: boolean; draft?: string; nestedHidden?: boolean } = {}) {
  const body = document.createElement("div"); body.className = "chat-body";
  const welcomePanel = document.createElement("div"), panel = document.createElement("div");
  welcomePanel.className = panel.className = "work-tab-panel";
  panel.style.display = options.visibleBound ? "flex" : "none";
  if (options.visibleBound) welcomePanel.style.display = "none";
  const query = Object.freeze({ projectId: "project", sessionId: "approved", tab: "generation" });
  const welcome = document.createElement("div"), bound = document.createElement("div");
  welcome.className = bound.className = "ContentChatInput";
  const draft = document.createElement("textarea"); draft.value = options.draft ?? ""; welcome.append(draft);
  const field = document.createElement("textarea"), submit = document.createElement("button"); submit.textContent = "提交"; bound.append(field, submit);
  if (options.nestedHidden) bound.style.display = "none";
  const handler = vi.fn(); submit.addEventListener("click", handler);
  const config = Object.freeze({ text: "", image: Object.freeze([]), autoPortraitAudit: true, networkEnabled: true });
  const container = Object.freeze({ type: Object.freeze({ __name: "ContentChatContainer" }), props: Object.freeze({
    quickEntry: options.quickEntry ?? false, sessionContextReady: options.ready ?? true, sessionContext: Object.freeze({ kind: options.kind ?? "project_shared" }),
  }) });
  const input = Object.freeze({ type: Object.freeze({ __name: "ContentChatInput" }), props: Object.freeze({ config }),
    proxy: Object.freeze({ $route: Object.freeze({ query: options.foreign ? { ...query, sessionId: "other" } : query }) }), parent: container });
  const welcomeInput = Object.freeze({ type: Object.freeze({ __name: "ContentChatInput" }), props: Object.freeze({}), proxy: Object.freeze({ $route: Object.freeze({ query }) }) });
  Object.assign(bound, { __vueParentComponent: input }); Object.assign(welcome, { __vueParentComponent: welcomeInput });
  welcomePanel.append(welcome); panel.append(bound); body.append(welcomePanel, panel); document.body.append(body);
  if (options.duplicate) {
    const otherPanel = panel.cloneNode(true) as HTMLElement;
    Object.assign(otherPanel.querySelector(".ContentChatInput")!, { __vueParentComponent: input }); body.append(otherPanel);
  }
  const page = { url: () => url, evaluate: vi.fn(async (callback: Function, argument: unknown) => callback(argument)), waitForTimeout: vi.fn() } as unknown as Page;
  return { page, body, panel, welcomePanel, welcome, bound, input, container, config, field, submit, handler };
}

function productionFixture() {
  const state = fixture();
  delete (state.bound as any).__vueParentComponent; delete (state.welcome as any).__vueParentComponent;
  const layout = document.createElement("div"), input = document.createElement("div");
  layout.className = "chatLayout"; input.className = "input-container";
  input.append(state.bound); layout.append(input); state.panel.append(layout);
  const empty = document.createElement("div"), studio = document.createElement("section");
  empty.className = "empty-entry-frame"; studio.className = "studio-entry";
  studio.append(state.welcome); empty.append(studio); state.welcomePanel.append(empty);
  const owned = { parameters: { platformUrl: "https://blueaivideo.com/agentlab?tab=generation&projectId=project&sessionId=mcp-context",
    executionEngine: "web", generationExecution: { conversationScope: "pro-local", webCompatibility: "new-owned-session" }, batchId: "batch",
    webCompatibilitySession: { version: 1, state: "ready", ownerJobId: "owner", batchId: "batch", projectId: "project", contextSessionId: "mcp-context",
      sourcePlatformUrl: "https://blueaivideo.com/agentlab?tab=generation&projectId=project&sessionId=mcp-context", sessionId: "approved" } } } as unknown as Job;
  const locator = { evaluate: async (callback: Function, argument: unknown) => callback(state.field, argument) };
  return { ...state, owned, locator };
}

beforeEach(() => {
  document.body.replaceChildren(); document.head.replaceChildren(); window.history.replaceState(null, "", "/agentlab?tab=generation&projectId=project&sessionId=approved");
  // JSDOM does not cascade author !important over normal inline display.
  // This oracle covers lease/identity logic only. A separate real Chromium
  // fixture must verify the actual stylesheet and the normal UI action path.
  const nativeStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    const computed = nativeStyle(element, pseudo);
    for (const [attribute, display] of [["data-xinying-selected-composer", "flex"], ["data-xinying-welcome-composer", "none"]]) {
      const lease = element.getAttribute(attribute), style = lease && document.getElementById(`xinying-selected-composer-${lease}`);
      if (style?.textContent?.includes(`[${attribute}="${lease}"]{display:${display}!important}`)) return new Proxy(computed, { get: (target, key) => key === "display" ? display : Reflect.get(target, key) });
    }
    return computed;
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("selected conversation native editor presentation", () => {
  it("reacquires only its own display lease after the native panels remount during a read-only access check", async () => {
    const state = productionFixture(), original = state.body.innerHTML;
    let checks = 0;
    const checkAccess = vi.fn(async () => { if (++checks === 2) state.body.innerHTML = original; });
    const locator = { evaluate: async (callback: Function, argument: unknown) => callback(document.querySelector(".input-container textarea"), argument) };
    const action = vi.fn(async () => {
      await assertBoundWebComposer(state.owned, locator as never);
      return "checked-without-upload";
    });
    await expect(withSelectedConversationComposer(state.owned, state.page, action, checkAccess)).resolves.toBe("checked-without-upload");
    expect(action).toHaveBeenCalledOnce(); expect(state.body.innerHTML).toBe(original);
    expect(document.querySelector('style[id^="xinying-selected-composer-"]')).toBeNull();
  });
  it("handles the observed production DOM without Vue debug references only for durable batch-owned execution", async () => {
    const state = productionFixture(), before = document.documentElement.outerHTML;
    expect(selectedComposerPresentation(request).status).toBe("refused");
    expect(document.documentElement.outerHTML).toBe(before);
    await expect(withSelectedConversationComposer(state.owned, state.page, async () => {
      await assertBoundWebComposer(state.owned, state.locator as never);
      expect(getComputedStyle(state.bound).display).not.toBe("none");
      expect(getComputedStyle(state.welcomePanel).display).toBe("none");
      return "scope-checked-not-submitted";
    })).resolves.toBe("scope-checked-not-submitted");
    expect(state.handler).not.toHaveBeenCalled(); expect(state.field.value).toBe("");
    expect(document.documentElement.outerHTML).toBe(before);
    await expect(assertBoundWebComposer(state.owned, state.locator as never)).rejects.toThrow();
  });
  it.each(["duplicate", "draft", "material", "readonly", "partial-vue", "foreign-route"])("does not weaken production DOM protections for %s", kind => {
    const state = productionFixture();
    if (kind === "duplicate") state.panel.append(state.bound.parentElement!.parentElement!.cloneNode(true));
    if (kind === "draft") state.welcome.querySelector("textarea")!.value = "keep this draft";
    if (kind === "material") state.welcome.insertAdjacentHTML("beforeend", '<div class="material-list"><div data-material-key="actual-material"></div></div>');
    if (kind === "readonly") state.field.readOnly = true;
    if (kind === "partial-vue") Object.assign(state.bound, { __vueParentComponent: { type: { __name: "UnknownEditor" } } });
    if (kind === "foreign-route") window.history.replaceState(null, "", "/agentlab?tab=generation&projectId=project&sessionId=other");
    const before = document.documentElement.outerHTML;
    expect(["refused", "waiting"]).toContain(selectedComposerPresentation({ ...request, ownedSession: true }).status);
    expect(document.documentElement.outerHTML).toBe(before); expect(state.handler).not.toHaveBeenCalled();
  });
  it("leaves a normal bound visible editor and all styles unchanged", () => {
    fixture({ visibleBound: true }); const before = document.documentElement.outerHTML;
    expect(selectedComposerPresentation(request)).toEqual({ status: "unchanged" });
    expect(document.documentElement.outerHTML).toBe(before);
  });
  it("reveals only the existing selected editor, without changing any business state or invoking a handler", () => {
    const state = fixture(), before = JSON.stringify({ input: state.input, container: state.container });
    expect(selectedComposerPresentation(request)).toEqual({ status: "revealed" });
    expect(getComputedStyle(state.panel).display).toBe("flex");
    expect(getComputedStyle(state.welcomePanel).display).toBe("none");
    expect(state.panel.style.display).toBe("none"); // original inline style untouched
    expect(state.handler).not.toHaveBeenCalled(); expect(state.field.value).toBe("");
    expect(JSON.stringify({ input: state.input, container: state.container })).toBe(before);
    expect(window.location.search).toBe("?tab=generation&projectId=project&sessionId=approved");
    expect(selectedComposerPresentation({ ...request, action: "restore" })).toEqual({ status: "restored" });
    expect(getComputedStyle(state.panel).display).toBe("none"); expect(getComputedStyle(state.welcomePanel).display).not.toBe("none");
    expect(document.querySelector("style")).toBeNull(); expect(state.panel.attributes.length).toBe(2);
  });
  it.each([
    { duplicate: true }, { ready: false }, { kind: "child_session" }, { kind: "evaluation" }, { quickEntry: true }, { foreign: true }, { draft: "unsaved prompt" }, { nestedHidden: true },
  ])("never exposes ambiguous, unready, read-only or unsaved welcome state: %j", options => {
    fixture(options); const before = document.documentElement.outerHTML;
    expect(["refused", "waiting"]).toContain(selectedComposerPresentation(request).status);
    expect(document.documentElement.outerHTML).toBe(before);
  });
  it.each(["sessionId=other", "projectId=other", "view=designer", "subagentReadonly=1", "evalTestRunId=1", "hideLeftPanel=1", "tab=creation"]) ("rejects a changed/readonly route before any presentation change: %s", query => {
    fixture(); const params = new URLSearchParams(window.location.search), [key, value] = query.split("="); params.set(key, value);
    window.history.replaceState(null, "", `/agentlab?${params}`); const before = document.documentElement.outerHTML;
    expect(selectedComposerPresentation(request).status).toBe("refused"); expect(document.documentElement.outerHTML).toBe(before);
  });
  it("does not hide an already selected welcome material", () => {
    const state = fixture(); state.welcome.insertAdjacentHTML("beforeend", '<div class="material-list"><div data-material-key="image:1"></div></div>');
    expect(selectedComposerPresentation(request)).toMatchObject({ status: "refused", reason: expect.stringContaining("未提交内容") });
    expect(document.querySelector("style")).toBeNull();
  });
  it("restores only its own lease and never overwrites unrelated styles or attributes", () => {
    const state = fixture(); expect(selectedComposerPresentation(request).status).toBe("revealed");
    state.panel.style.color = "red";
    selectedComposerPresentation({ ...request, token: "f417dbe6-e5bb-4bd2-9509-943a7a394704", action: "restore" });
    expect(document.querySelector("style")).not.toBeNull();
    selectedComposerPresentation({ ...request, action: "restore" });
    expect(state.panel.style.color).toBe("red"); expect(state.panel.style.display).toBe("none");
  });
  it("keeps native validation in control and restores after a rejected action", async () => {
    const state = fixture(); const action = vi.fn(async () => {
      expect(getComputedStyle(state.panel).display).toBe("flex");
      expect(state.config.autoPortraitAudit).toBe(true); expect(state.config.networkEnabled).toBe(true);
      throw new Error("official review not ready");
    });
    await expect(withSelectedConversationComposer(job, state.page, action)).rejects.toThrow("official review not ready");
    expect(action).toHaveBeenCalledOnce(); expect(document.querySelector("style")).toBeNull();
    expect(state.handler).not.toHaveBeenCalled();
  });
  it("does not lose an accepted receipt if the document closes during presentation cleanup", async () => {
    const state = fixture(); const evaluate = state.page.evaluate as ReturnType<typeof vi.fn>;
    evaluate.mockImplementation(async (callback: Function, argument: any) => {
      if (argument.action === "restore") throw new Error("document closed");
      return callback(argument);
    });
    await expect(withSelectedConversationComposer(job, state.page, async () => ({ receipt: "chat:project:approved:0" }))).resolves.toEqual({ receipt: "chat:project:approved:0" });
  });
  it("cleans up even when the first observation transport fails after changing presentation", async () => {
    const state = fixture(), action = vi.fn();
    (state.page.evaluate as ReturnType<typeof vi.fn>).mockImplementationOnce(async (callback: Function, argument: unknown) => {
      callback(argument); throw new Error("observation transport lost");
    });
    await expect(withSelectedConversationComposer(job, state.page, action)).rejects.toThrow("observation transport lost");
    expect(action).not.toHaveBeenCalled(); expect(document.querySelector("style")).toBeNull();
    expect(state.panel.hasAttribute("data-xinying-selected-composer")).toBe(false);
  });
  it("waits only for a late-mounted editor, then runs once and restores", async () => {
    const state = fixture(), action = vi.fn(async () => "accepted");
    (state.page.evaluate as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: "waiting" });
    await expect(withSelectedConversationComposer(job, state.page, action)).resolves.toBe("accepted");
    expect(action).toHaveBeenCalledOnce(); expect(state.page.waitForTimeout).toHaveBeenCalledOnce(); expect(document.querySelector("style")).toBeNull();
  });
  it("keeps the action single-shot while refreshing after a later native panel replacement", async () => {
    const state = productionFixture(), original = state.body.innerHTML;
    const locator = { evaluate: async (callback: Function, argument: unknown) => callback(document.querySelector(".input-container textarea"), argument) };
    let actions = 0;
    await expect(withSelectedConversationComposer(state.owned, state.page, async (_presentation, checkSelected) => {
      actions++;
      state.body.innerHTML = original;
      await checkSelected();
      await assertBoundWebComposer(state.owned, locator as never);
      (document.querySelector(".input-container textarea") as HTMLTextAreaElement).value = "preserve native draft";
      await checkSelected();
      expect((document.querySelector(".input-container textarea") as HTMLTextAreaElement).value).toBe("preserve native draft");
      return "one-action";
    })).resolves.toBe("one-action");
    expect(actions).toBe(1);
    expect(document.querySelector('[data-xinying-selected-composer],style[id^="xinying-selected-composer-"]')).toBeNull();
  });
  it.each(["route", "draft", "duplicate", "foreign-lease"])("refuses a late %s change without replaying the action or overwriting another lease", async kind => {
    const state = productionFixture(), original = state.body.innerHTML;
    let actions = 0;
    await expect(withSelectedConversationComposer(state.owned, state.page, async (_presentation, checkSelected) => {
      actions++; state.body.innerHTML = original;
      if (kind === "route") window.history.replaceState(null, "", "/agentlab?tab=generation&projectId=project&sessionId=foreign");
      if (kind === "draft") document.querySelector(".empty-entry-frame textarea")!.textContent = "keep welcome draft";
      if (kind === "duplicate") document.querySelector(".chatLayout")!.append(document.querySelector(".input-container")!.cloneNode(true));
      if (kind === "foreign-lease") document.querySelector(".chatLayout")!.setAttribute("data-xinying-selected-composer", "f417dbe6-e5bb-4bd2-9509-943a7a394704");
      await checkSelected();
      throw new Error("must not reach submission");
    })).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
    expect(actions).toBe(1); expect(state.handler).not.toHaveBeenCalled();
    expect(document.querySelector('style[id^="xinying-selected-composer-"]')).toBeNull();
    if (kind === "foreign-lease") expect(document.querySelector(".chatLayout")!.getAttribute("data-xinying-selected-composer")).toBe("f417dbe6-e5bb-4bd2-9509-943a7a394704");
  });
  it("does not change the user-selected target or run any action when presentation is refused", async () => {
    const state = fixture({ draft: "keep this" }), action = vi.fn();
    await expect(withSelectedConversationComposer(job, state.page, action)).rejects.toMatchObject({ code: "GENERATION_TARGET_MISMATCH" });
    expect(action).not.toHaveBeenCalled(); expect(state.page.evaluate).toHaveBeenCalledOnce();
  });
  it("keeps intentional new-conversation behavior without inspecting/revealing hidden editors", async () => {
    const state = fixture(), action = vi.fn(async () => "new");
    await expect(withSelectedConversationComposer({ parameters: { platformUrl: "https://blueaivideo.com/agentlab?projectId=project" } } as Job, state.page, action)).resolves.toBe("new");
    expect(state.page.evaluate).not.toHaveBeenCalled();
  });
});
