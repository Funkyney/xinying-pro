// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiGenerationTargetPicker } from "../src/renderer/AiGenerationTargetPicker";
import type { AiApi, AiGenerationTargetState } from "../src/shared/ai-contracts";
import type { OfficialMcpProjectPage, XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement; let root: Root; let api: AiApi; let state: AiGenerationTargetState;
let changed: ReturnType<typeof vi.fn>; let flush: ReturnType<typeof vi.fn>;
const officialProject = { contextRef: "observed-choice", projectId: "official-remote", projectName: "官方目录项目", groupId: "group", groupName: "工作组织", teamId: "team", teamName: "创作团队", spaceType: "TEAM" };
const officialPage: OfficialMcpProjectPage = { items: [officialProject], total: 53, page: 1, pageSize: 25, hasMore: true };
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === text)!;
const select = (label: string, value: string) => { const node = host.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!; node.value = value; node.dispatchEvent(new Event("change", { bubbles: true })); };
const render = async (busy = false) => { await act(async () => root.render(createElement(AiGenerationTargetPicker, { conversation: state.conversation, busy, beforeChange: flush, onChanged: changed }))); };
const expand = async () => { await act(async () => host.querySelector<HTMLButtonElement>(".ai-target-summary")!.click()); };
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const target = { localProjectId: "local", name: "宣传片", workspaceId: "space", catalogProjectId: "catalog", remoteProjectId: "remote", sessionId: "official-session-a", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=official-session-a" };
  state = { conversation: { id: "ai-thread-not-session", title: "导演讨论", projectId: "local", generationTarget: target, targetRevision: 0, engineThreadId: null, workspace: null, draft: "保留的提示词", createdAt: "", updatedAt: "" }, target, workbenchTarget: target, matchesWorkbench: true, revision: 0, projects: [{ id: "local", name: "宣传片", bound: true }, { id: "second", name: "第二项目", bound: false }], pendingCreation: null };
  changed = vi.fn(); flush = vi.fn().mockResolvedValue(undefined);
  api = { generationTarget: vi.fn(async () => structuredClone(state)), generationConversations: vi.fn().mockResolvedValue([{ id: "official-session-b", projectId: "catalog", title: "上一轮的修改", updatedAt: "", isCurrent: false }]),
    generationProjects: vi.fn(async (_id, _query, page) => ({ ...structuredClone(officialPage), page: page ?? 1 })),
    selectOfficialGenerationProject: vi.fn(async () => ({ ...structuredClone(state), revision: 1, conversation: { ...state.conversation, projectId: "official-local", targetRevision: 1 },
      target: { ...state.target!, localProjectId: "official-local", name: officialProject.projectName, remoteProjectId: officialProject.projectId, sessionId: "" },
      projects: [...state.projects, { id: "official-local", name: officialProject.projectName, bound: true }] })),
    selectGenerationProject: vi.fn(async (_id, projectId) => ({ ...structuredClone(state), conversation: { ...state.conversation, projectId, targetRevision: 1 }, target: null, revision: 1 })),
    selectGenerationConversation: vi.fn(async (_id, input) => ({ ...structuredClone(state), revision: 1, conversation: { ...state.conversation, targetRevision: 1 }, target: { ...state.target!, sessionId: input.action === "select" ? input.sessionId : "new-session" } })),
  } as unknown as AiApi; window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("AI director target selector", () => {
  it("offers explicit rebinding on the original chat after the header selects another project; opening never binds automatically", async () => {
    const target = { ...state.target!, localProjectId: "second", name: "新 MCP 项目", remoteProjectId: "new-remote", sessionId: "new-session", platformUrl: "https://blueaivideo.com/agentlab?projectId=new-remote&sessionId=new-session" };
    state.selectedTarget = target;
    const rebind = vi.fn(async () => ({ ...structuredClone(state), revision: 1, target, matchesWorkbench: true,
      conversation: { ...state.conversation, projectId: "second", generationTarget: target, targetRevision: 1 } }));
    await act(async () => root.render(createElement(AiGenerationTargetPicker, { conversation: state.conversation, busy: false, beforeChange: flush,
      onChanged: changed, currentProjectId: "second", currentProjectBinding: target.platformUrl, rebind })));
    expect(api.generationTarget).toHaveBeenCalledExactlyOnceWith(state.conversation.id, "second");
    expect(host.textContent).toContain("本地草稿：宣传片"); expect(host.textContent).toContain("当前 MCP：新 MCP 项目");
    expect(rebind).not.toHaveBeenCalled(); expect(api.selectGenerationConversation).not.toHaveBeenCalled();
    await act(async () => button("绑定到此对话").click());
    expect(rebind).toHaveBeenCalledExactlyOnceWith(target, 0);
    expect(flush.mock.invocationCallOrder[0]).toBeLessThan(rebind.mock.invocationCallOrder[0]);
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ id: state.conversation.id, projectId: "second", draft: "保留的提示词" }));
    expect(host.textContent).toContain("聊天和方案已保留"); expect(api.selectGenerationConversation).not.toHaveBeenCalled();
  });
  it("refreshes the header target when its session changes without remounting or changing the chat", async () => {
    const props = { conversation: state.conversation, busy: false, beforeChange: flush, onChanged: changed, currentProjectId: "local", rebind: vi.fn() };
    state.selectedTarget = state.target;
    await act(async () => root.render(createElement(AiGenerationTargetPicker, { ...props, currentProjectBinding: "session-a" })));
    expect(button("绑定到此对话")).toBeUndefined();
    state.selectedTarget = { ...state.target!, sessionId: "session-b", platformUrl: state.target!.platformUrl.replace("session-a", "session-b") };
    await act(async () => root.render(createElement(AiGenerationTargetPicker, { ...props, currentProjectBinding: "session-b" })));
    expect(api.generationTarget).toHaveBeenCalledTimes(2); expect(button("绑定到此对话").disabled).toBe(false);
    expect(props.rebind).not.toHaveBeenCalled(); expect(changed).not.toHaveBeenCalled();
  });
  it("does not rebind after composer saving fails or while a reply is running", async () => {
    state.selectedTarget = { ...state.target!, sessionId: "session-b", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session-b" };
    const props = { conversation: state.conversation, beforeChange: flush, onChanged: changed, currentProjectId: "local", rebind: vi.fn() };
    await act(async () => root.render(createElement(AiGenerationTargetPicker, { ...props, busy: true })));
    expect(button("绑定到此对话").disabled).toBe(true);
    await act(async () => root.render(createElement(AiGenerationTargetPicker, { ...props, busy: false })));
    flush.mockRejectedValueOnce(Error("草稿保存失败"));
    await act(async () => button("绑定到此对话").click());
    expect(props.rebind).not.toHaveBeenCalled(); expect(changed).not.toHaveBeenCalled(); expect(host.textContent).toContain("草稿保存失败");
  });
  it("releases the operation lock if the header changes while the outgoing draft is being saved", async () => {
    let finish!: () => void;
    state.selectedTarget = { ...state.target!, sessionId: "session-b", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session-b" };
    flush.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const props = { conversation: state.conversation, busy: false, beforeChange: flush, onChanged: changed, currentProjectId: "local", rebind: vi.fn() };
    await act(async () => root.render(createElement(AiGenerationTargetPicker, { ...props, currentProjectBinding: "session-b" })));
    act(() => button("绑定到此对话").click());
    state.selectedTarget = { ...state.selectedTarget, sessionId: "session-c", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session-c" };
    await act(async () => root.render(createElement(AiGenerationTargetPicker, { ...props, currentProjectBinding: "session-c" })));
    await act(async () => finish());
    expect(props.rebind).not.toHaveBeenCalled(); expect(changed).not.toHaveBeenCalled();
    expect(button("绑定到此对话").disabled).toBe(false);
  });
  it("distinguishes a local draft title from the bound official IDs without looking up or changing the target", async () => {
    state.target = { ...state.target!, name: "Solon 本地草稿", remoteProjectId: "remote-original-project" };
    state.conversation.generationTarget = state.target;
    const before = structuredClone(state);
    await render();
    const summary = host.querySelector<HTMLButtonElement>(".ai-target-summary")!;
    expect(summary.textContent).toContain("本地草稿：Solon 本地草稿");
    expect(summary.title).toContain("心影项目 ID：remote-original-project");
    expect(summary.title).toContain("心影会话：official-session-a");
    await expand();
    expect(host.querySelector<HTMLDetailsElement>('.ai-target-binding')!.open).toBe(false);
    await act(async () => host.querySelector<HTMLElement>('.ai-target-binding > summary')!.click());
    expect(host.querySelector<HTMLDetailsElement>('.ai-target-binding')!.open).toBe(true);
    const binding = host.querySelector('[aria-label="生成目标绑定标识"]')!;
    expect([...binding.querySelectorAll("dt")].map(item => item.textContent)).toEqual(["本地草稿", "心影项目 ID", "心影会话"]);
    expect([...binding.querySelectorAll("dd")].map(item => item.textContent)).toEqual(["Solon 本地草稿", "remote-original-project", "official-session-a"]);
    expect(host.textContent).toContain("不代表已通过官方连接检查"); expect(state).toEqual(before);
    expect(api.generationProjects).not.toHaveBeenCalled(); expect(api.generationConversations).not.toHaveBeenCalled();
    expect(api.selectGenerationProject).not.toHaveBeenCalled(); expect(api.selectGenerationConversation).not.toHaveBeenCalled();
  });
  it("reads only local state and stays collapsed until requested, without scanning or creating sessions", async () => {
    await render(); expect(host.textContent).toContain("宣传片"); expect(host.querySelector(".ai-target-controls")).toBeNull(); expect(api.generationConversations).not.toHaveBeenCalled();
    await expand(); expect(host.querySelector<HTMLSelectElement>('[aria-label="AI 导演目标心影会话"]')!.value).toBe("official-session-a");
    expect(api.generationConversations).not.toHaveBeenCalled(); expect(api.selectGenerationConversation).not.toHaveBeenCalled();
  });
  it("flushes the AI draft before explicitly changing the project", async () => {
    await render(); await expand(); await act(async () => select("AI 导演目标项目", "second"));
    expect(flush).toHaveBeenCalledOnce(); expect(api.selectGenerationProject).toHaveBeenCalledWith("ai-thread-not-session", "second", 0); expect(changed).toHaveBeenCalled();
    expect(flush.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.selectGenerationProject).mock.invocationCallOrder[0]);
  });
  it("refreshes sessions only on demand and does not switch on dropdown selection alone", async () => {
    await render(); await expand(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="刷新 AI 导演心影会话"]')!.click());
    expect(api.generationConversations).toHaveBeenCalledExactlyOnceWith("ai-thread-not-session");
    act(() => select("AI 导演目标心影会话", "official-session-b")); expect(api.selectGenerationConversation).not.toHaveBeenCalled();
    await act(async () => button("使用所选会话").click());
    expect(api.selectGenerationConversation).toHaveBeenCalledWith("ai-thread-not-session", { action: "select", sessionId: "official-session-b", expectedRevision: 0 });
  });
  it.each([false, true])("preserves a cancelled dropdown choice only if the actual target revision is unchanged (changed=%s)", async changedTarget => {
    await render(); await expand();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="刷新 AI 导演心影会话"]')!.click());
    act(() => select("AI 导演目标心影会话", "official-session-b"));
    vi.mocked(api.selectGenerationConversation).mockRejectedValueOnce(Error("已取消，未切换或新建会话"));
    if (changedTarget) state = { ...state, revision: 1, conversation: { ...state.conversation, targetRevision: 1 } };
    await act(async () => button("使用所选会话").click());
    expect(host.querySelector<HTMLSelectElement>('[aria-label="AI 导演目标心影会话"]')!.value).toBe(changedTarget ? "official-session-a" : "official-session-b");
    expect(host.textContent).toContain("已取消"); expect(changed).not.toHaveBeenCalled();
  });
  it("creates only after explicit click and passes a stable request identifier rather than an invented session", async () => {
    await render(); await expand(); await act(async () => button("新建心影会话").click());
    expect(api.selectGenerationConversation).toHaveBeenCalledWith("ai-thread-not-session", { action: "new", requestId: expect.stringMatching(/^[a-f0-9-]{36}$/), expectedRevision: 0 });
    expect(host.textContent).toContain("未提交生成");
  });
  it("blocks new-session creation when a prior receipt is unknown but lets the user select an existing session", async () => {
    state.pendingCreation = { requestId: "prior", message: "回执待核对，请刷新" }; await render(); await expand();
    expect(button("新建心影会话").disabled).toBe(true); expect(button("使用所选会话").disabled).toBe(false); expect(host.textContent).toContain("回执待核对");
  });
  it("shows a compact mismatch warning while keeping the pinned session instead of adopting the workbench", async () => {
    state.matchesWorkbench = false; state.workbenchTarget = { ...state.target!, sessionId: "different-session" };
    await render(); expect(host.textContent).toContain("目标待确认"); await expand();
    expect(host.querySelector<HTMLSelectElement>('[aria-label="AI 导演目标心影会话"]')!.value).toBe("official-session-a"); expect(host.textContent).toContain("不会自动改绑"); expect(api.selectGenerationConversation).not.toHaveBeenCalled();
  });
  it("does not make a remote change when draft persistence fails", async () => {
    flush.mockRejectedValueOnce(new Error("草稿保存失败")); await render(); await expand();
    await act(async () => button("新建心影会话").click()); expect(api.selectGenerationConversation).not.toHaveBeenCalled(); expect(host.textContent).toContain("草稿保存失败");
  });
  it("does not start changing a project after its picker closed while the outgoing draft was saving", async () => {
    let finish!: () => void; flush.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    await render(); await expand(); await act(async () => select("AI 导演目标项目", "second"));
    expect(flush).toHaveBeenCalledOnce(); expect(api.selectGenerationProject).not.toHaveBeenCalled();
    act(() => root.render(null)); await act(async () => finish());
    expect(api.selectGenerationProject).not.toHaveBeenCalled(); expect(changed).not.toHaveBeenCalled();
  });
  it("does not start a remote session lookup after its picker closed during the initial local refresh", async () => {
    await render(); await expand(); let finish!: (value: AiGenerationTargetState) => void;
    vi.mocked(api.generationTarget).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="刷新 AI 导演心影会话"]')!.click());
    act(() => root.render(null)); await act(async () => finish(structuredClone(state)));
    expect(api.generationConversations).not.toHaveBeenCalled(); expect(changed).not.toHaveBeenCalled();
  });
  it("does not pretend a committed target change was cancelled merely because its receipt arrived after leaving", async () => {
    let finish!: (value: AiGenerationTargetState) => void;
    vi.mocked(api.selectGenerationProject).mockImplementationOnce(async (_id, projectId) => {
      state = { ...state, conversation: { ...state.conversation, projectId, targetRevision: 1, generationTarget: null }, target: null, workbenchTarget: null, revision: 1 };
      return new Promise(resolve => { finish = resolve; });
    });
    await render(); await expand(); await act(async () => select("AI 导演目标项目", "second"));
    act(() => root.render(null)); await act(async () => finish(structuredClone(state)));
    expect(api.selectGenerationProject).toHaveBeenCalledOnce(); expect(changed).not.toHaveBeenCalled();
    await render(); await expand();
    expect(host.querySelector<HTMLSelectElement>('[aria-label="AI 导演目标项目"]')!.value).toBe("second");
    expect(api.selectGenerationProject).toHaveBeenCalledOnce(); expect(api.generationConversations).not.toHaveBeenCalled();
  });
  it("disables target changes during an AI reply or active generation", async () => {
    await render(true); await expand(); expect(button("新建心影会话").disabled).toBe(true); expect(button("使用所选会话").disabled).toBe(true);
    expect(host.querySelector<HTMLSelectElement>('[aria-label="AI 导演目标项目"]')!.disabled).toBe(true);
  });
  it("dismisses the anchored non-modal controls with Escape or an outside press", async () => {
    await render(); await expand();
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(host.querySelector(".ai-target-controls")).toBeNull(); expect(document.activeElement).toBe(host.querySelector(".ai-target-summary"));
    await expand(); act(() => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(host.querySelector(".ai-target-controls")).toBeNull(); expect(api.selectGenerationConversation).not.toHaveBeenCalled();
  });
  it("keeps official browsing opt-in and never queries it merely by mounting or expanding", async () => {
    state.officialDirectoryAvailable = true; await render(); await expand();
    expect(api.generationProjects).not.toHaveBeenCalled();
    await act(async () => button("官方项目").click()); expect(api.generationProjects).toHaveBeenCalledExactlyOnceWith(state.conversation.id, "", 1);
    expect(host.textContent).toContain("创作团队"); expect(host.textContent).toContain("共 53 个项目"); expect(button("使用此项目").disabled).toBe(true);
    expect(api.selectOfficialGenerationProject).not.toHaveBeenCalled(); expect(api.selectGenerationConversation).not.toHaveBeenCalled();
  });
  it("selects a queried reference only on explicit use, after saving the draft, without creating a remote conversation", async () => {
    state.officialDirectoryAvailable = true; await render(); await expand(); await act(async () => button("官方项目").click());
    act(() => host.querySelector<HTMLInputElement>('input[name="ai-official-project"]')!.click());
    expect(api.selectOfficialGenerationProject).not.toHaveBeenCalled(); await act(async () => button("使用此项目").click());
    expect(api.selectOfficialGenerationProject).toHaveBeenCalledExactlyOnceWith(state.conversation.id, officialProject.contextRef, 0);
    expect(flush.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.selectOfficialGenerationProject).mock.invocationCallOrder[0]);
    expect(host.querySelector<HTMLSelectElement>('[aria-label="AI 导演目标项目"]')!.value).toBe("official-local");
    expect(host.textContent).toContain("未创建远端会话"); expect(api.selectGenerationConversation).not.toHaveBeenCalled(); expect(changed).toHaveBeenCalledOnce();
  });
  it("paginates the applied search and clears an old selection before reading a new page", async () => {
    state.officialDirectoryAvailable = true; await render(); await expand(); await act(async () => button("官方项目").click());
    act(() => host.querySelector<HTMLInputElement>('input[name="ai-official-project"]')!.click()); expect(button("使用此项目").disabled).toBe(false);
    await act(async () => button("下一页").click()); expect(api.generationProjects).toHaveBeenLastCalledWith(state.conversation.id, "", 2); expect(button("使用此项目").disabled).toBe(true);
    const search = host.querySelector<HTMLInputElement>('[aria-label="搜索 AI 导演官方项目"]')!;
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "  创作  "); search.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(api.generationProjects).toHaveBeenLastCalledWith(state.conversation.id, "创作", 1);
    await act(async () => button("下一页").click()); expect(api.generationProjects).toHaveBeenLastCalledWith(state.conversation.id, "创作", 2);
  });
  it("does not import if saving the AI draft fails, and retains the selected project for retry", async () => {
    state.officialDirectoryAvailable = true; flush.mockRejectedValueOnce(Error("草稿保存失败"));
    await render(); await expand(); await act(async () => button("官方项目").click()); act(() => host.querySelector<HTMLInputElement>('input[name="ai-official-project"]')!.click());
    await act(async () => button("使用此项目").click()); expect(api.selectOfficialGenerationProject).not.toHaveBeenCalled();
    expect(host.textContent).toContain("草稿保存失败"); expect(host.querySelector<HTMLInputElement>('input[name="ai-official-project"]')!.checked).toBe(true);
  });
  it("clears stale results after a directory error and offers retry without silently using a local fallback", async () => {
    state.officialDirectoryAvailable = true; await render(); await expand(); await act(async () => button("官方项目").click());
    act(() => host.querySelector<HTMLInputElement>('input[name="ai-official-project"]')!.click()); vi.mocked(api.generationProjects).mockRejectedValueOnce(Error("请先连接官方心影"));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="刷新 AI 导演官方项目"]')!.click());
    expect(host.querySelector('input[name="ai-official-project"]')).toBeNull(); expect(button("使用此项目").disabled).toBe(true);
    expect(host.textContent).toContain("请先连接官方心影"); expect(api.selectGenerationProject).not.toHaveBeenCalled(); expect(api.selectGenerationConversation).not.toHaveBeenCalled();
  });
  it("discards an unfinished directory response after the target picker is unmounted", async () => {
    let resolve!: (value: OfficialMcpProjectPage) => void; state.officialDirectoryAvailable = true;
    vi.mocked(api.generationProjects).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await render(); await expand(); act(() => button("官方项目").click()); await act(async () => root.render(null));
    await act(async () => resolve(officialPage)); expect(host.textContent).toBe(""); expect(changed).not.toHaveBeenCalled();
  });
});
