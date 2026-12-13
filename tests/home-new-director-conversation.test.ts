// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiDirectorPage } from "../src/renderer/AiDirectorPage";
import { DEFAULT_AI_GENERATION_MODELS } from "../src/shared/ai-generation-models";
import type { AiApi, AiConversation, AiConversationDetail, AiGenerationTarget, AiWorkspaceGrant } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

type Props = ComponentProps<typeof AiDirectorPage>;
const target: AiGenerationTarget = {
  localProjectId: "home-bound-project", name: "首页已绑定项目", workspaceId: "home-workspace", catalogProjectId: "home-catalog",
  remoteProjectId: "home-remote", sessionId: "existing-mcp-session", platformUrl: "https://blueaivideo.com/home?projectId=home-remote&sessionId=existing-mcp-session",
};
const binding = JSON.stringify([target.platformUrl, target.workspaceId, target.catalogProjectId]);
const workspace: AiWorkspaceGrant = { root: "C:\\fixture\\home", mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: false };
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
};
let host: HTMLDivElement, historyHost: HTMLDivElement, composerHost: HTMLDivElement, root: Root;
let records: AiConversationDetail[], api: AiApi;
let selectTarget: ReturnType<typeof vi.fn>, openDirector: ReturnType<typeof vi.fn>;
const settle = () => act(async () => { await Promise.resolve(); });
const composer = () => composerHost.querySelector<HTMLFormElement>("form.ai-composer")!;
const newChat = () => composer().querySelector<HTMLButtonElement>(".home-quick-new-conversation")!;
const input = () => composer().querySelector<HTMLTextAreaElement>("#ai-director-prompt")!;
const edit = (value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), value);
  input().dispatchEvent(new Event("input", { bubbles: true }));
});
const render = async (overrides: Partial<Props> = {}) => {
  await act(async () => root.render(createElement(AiDirectorPage, {
    projectId: target.localProjectId, projectName: target.name, projectBinding: binding, sharedTargetActive: true,
    homeQuick: true, historyHost, composerHost, onSelectTarget: selectTarget, onOpenDirector: openDirector, onSettings: vi.fn(), ...overrides,
  })));
  await settle();
};
const record = (id: string, title: string): AiConversationDetail => ({ conversation: {
  id, title, projectId: target.localProjectId, engineThreadId: null, generationTarget: structuredClone(target), targetRevision: 4,
  generationModels: { ...DEFAULT_AI_GENERATION_MODELS }, generationModelsRevision: 2, workspace: { ...workspace },
  skillName: null, draft: id === "original-chat" ? "原对话草稿" : "", draftAttachments: [], createdAt: "", updatedAt: "",
}, messages: [] });
const expectNoRemoteMutation = () => {
  for (const method of [api.send, api.submitGenerationPlan, api.selectGenerationConversation, api.selectGenerationProject,
    api.selectOfficialGenerationProject, api.rebindGenerationTarget]) expect(method).not.toHaveBeenCalled();
  expect(selectTarget).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("This local-chat fixture cannot use network, MCP, uploads or generation"); }));
  localStorage.clear();
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", design: "floating", theme: "light" });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  host = document.createElement("div"); historyHost = document.createElement("div"); composerHost = document.createElement("div");
  document.body.append(host, historyHost, composerHost); root = createRoot(host);
  selectTarget = vi.fn(); openDirector = vi.fn(); records = [record("original-chat", "原来的导演对话")];
  api = {
    status: vi.fn().mockResolvedValue({ configured: true, model: "fixture-model", engineMode: "harness", supportedEfforts: [] }),
    skills: vi.fn().mockResolvedValue([]), onEvent: vi.fn(() => () => undefined),
    conversationHistory: vi.fn(async () => ({ items: records.map(item => structuredClone(item.conversation)), nextCursor: null })),
    conversation: vi.fn(async id => structuredClone(records.find(item => item.conversation.id === id)!)),
    updateConversation: vi.fn(async (id, patch) => {
      const item = records.find(item => item.conversation.id === id)!;
      const { expectedGenerationModelsRevision: _revision, ...saved } = patch;
      item.conversation = { ...item.conversation, ...saved };
      return structuredClone(item.conversation);
    }),
    createConversation: vi.fn(async () => { const next = record("new-local-chat", "新建的导演对话"); records.unshift(next); return structuredClone(next); }),
    followGenerationTarget: vi.fn().mockRejectedValue(Error("fixture target is not ready")),
    pickAttachments: vi.fn().mockResolvedValue(null), setFullAccess: vi.fn().mockResolvedValue(null),
    send: vi.fn(), submitGenerationPlan: vi.fn(), selectGenerationConversation: vi.fn(), selectGenerationProject: vi.fn(),
    selectOfficialGenerationProject: vi.fn(), rebindGenerationTarget: vi.fn(),
  } as unknown as AiApi;
  window.xinying = { ai: api } as unknown as XinyingApi;
});

afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); historyHost.remove(); composerHost.remove(); localStorage.clear();
  for (const key of ["ui", "shell", "design", "theme"]) delete document.documentElement.dataset[key];
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("Home creates another local Director chat under the existing project and MCP target", () => {
  it("saves the old draft, creates in the current local project and retains the bound MCP without creating or sending remotely", async () => {
    await render(); const previousTarget = structuredClone(records[0].conversation.generationTarget);
    expect(newChat().disabled).toBe(false); edit("未发送也必须保留的提示词");
    await act(async () => newChat().click()); await settle();
    expect(api.updateConversation).toHaveBeenCalledWith("original-chat", { draft: "未发送也必须保留的提示词" });
    expect(api.createConversation).toHaveBeenCalledExactlyOnceWith(target.localProjectId);
    expect(vi.mocked(api.updateConversation).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.createConversation).mock.invocationCallOrder[0]);
    expect(records.find(item => item.conversation.id === "original-chat")!.conversation.draft).toBe("未发送也必须保留的提示词");
    expect(records.map(item => item.conversation.generationTarget)).toEqual([previousTarget, previousTarget]);
    expect(composer().querySelector(".home-quick-conversation")!.textContent).toBe("新建的导演对话");
    expect(composer().querySelector(".home-quick-target")!.getAttribute("data-ready")).toBe("true");
    expect(composer().querySelector(".home-quick-target-select")!.getAttribute("title")).toContain(target.sessionId);
    expect(localStorage.getItem("xinying:ai-conversation")).toBe("new-local-chat");
    expect(input().value).toBe(""); expect(newChat().disabled).toBe(false);
    expect(api.followGenerationTarget).not.toHaveBeenCalled(); expect(openDirector).not.toHaveBeenCalled(); expectNoRemoteMutation();
  });

  it("allows only one local create while its receipt is pending and recovers when it completes", async () => {
    const pending = deferred<AiConversationDetail>(); vi.mocked(api.createConversation).mockReturnValue(pending.promise);
    await render();
    await act(async () => { newChat().click(); newChat().click(); }); await settle();
    expect(api.createConversation).toHaveBeenCalledExactlyOnceWith(target.localProjectId);
    expect(newChat().disabled).toBe(true); expect(composer().hasAttribute("inert")).toBe(true);
    const next = record("new-local-chat", "新建的导演对话"); records.unshift(next);
    await act(async () => pending.resolve(next)); await settle();
    expect(newChat().disabled).toBe(false); expect(composer().hasAttribute("inert")).toBe(false);
    expectNoRemoteMutation();
  });

  it("keeps the old conversation and MCP target usable if local creation fails", async () => {
    vi.mocked(api.createConversation).mockRejectedValueOnce(Error("fixture local create failed")); await render();
    await act(async () => newChat().click()); await settle();
    expect(composer().querySelector(".home-quick-conversation")!.textContent).toBe("原来的导演对话");
    expect(composer().querySelector(".home-quick-target")!.getAttribute("data-ready")).toBe("true");
    expect(input().value).toBe("原对话草稿"); expect(newChat().disabled).toBe(false);
    expect(localStorage.getItem("xinying:ai-conversation")).toBe("original-chat"); expectNoRemoteMutation();
  });

  it.each([
    ["no shared binding", { sharedTargetActive: false }],
    ["no local project", { projectId: undefined }],
    ["no project binding", { projectBinding: undefined }],
    ["an incomplete binding without an MCP session", { projectBinding: JSON.stringify(["https://blueaivideo.com/home?projectId=home-remote", target.workspaceId, target.catalogProjectId]) }],
  ] as const)("disables the new-chat action for %s", async (_name, props) => {
    await render(props); expect(newChat().disabled).toBe(true);
    await act(async () => newChat().click());
    expect(api.createConversation).not.toHaveBeenCalled(); expectNoRemoteMutation();
  });

  it("disables creating a chat while a different project's target is synchronizing", async () => {
    const pending = deferred<never>(); api.followGenerationTarget = vi.fn(() => pending.promise);
    records[0].conversation.generationTarget = { ...target, localProjectId: "old-project" };
    await render(); expect(api.followGenerationTarget).toHaveBeenCalledOnce(); expect(newChat().disabled).toBe(true);
    await act(async () => newChat().click()); expect(api.createConversation).not.toHaveBeenCalled(); expectNoRemoteMutation();
  });

  it("disables creating a chat while an assistant reply is streaming", async () => {
    records[0].messages = [{ id: "stream", conversationId: "original-chat", role: "assistant", text: "正在回复", status: "streaming", createdAt: "" }];
    await render(); expect(newChat().disabled).toBe(true);
    await act(async () => newChat().click()); expect(api.createConversation).not.toHaveBeenCalled(); expectNoRemoteMutation();
  });

  it.each(["attachments", "access", "models"] as const)("waits for pending %s without losing the existing project or starting generation", async operation => {
    const pending = deferred<AiConversation | AiWorkspaceGrant | null>(); await render();
    if (operation === "attachments") {
      vi.mocked(api.pickAttachments).mockReturnValue(pending.promise as Promise<AiConversation | null>);
      const add = [...composer().querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === "添加文件／图片")!;
      await act(async () => add.click());
    } else if (operation === "access") {
      vi.mocked(api.setFullAccess).mockReturnValue(pending.promise as Promise<AiWorkspaceGrant | null>);
      await act(async () => composer().querySelector<HTMLButtonElement>('[role="switch"][aria-label="完全访问"]')!.click());
    } else {
      vi.mocked(api.updateConversation).mockReturnValueOnce(pending.promise as Promise<AiConversation>);
      const select = composer().querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!;
      await act(async () => {
        const next = [...select.options].find(item => !item.disabled && item.value !== select.value)!;
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, next.value);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    await settle(); expect(newChat().disabled).toBe(true);
    await act(async () => newChat().click()); expect(api.createConversation).not.toHaveBeenCalled();
    await act(async () => pending.resolve(operation === "models" ? structuredClone(records[0].conversation) : null)); await settle();
    expect(newChat().disabled).toBe(false);
    expect(composer().querySelector(".home-quick-target")!.getAttribute("data-ready")).toBe("true"); expectNoRemoteMutation();
  });
});
