// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiDirectorPage } from "../src/renderer/AiDirectorPage";
import { DEFAULT_AI_GENERATION_MODELS } from "../src/shared/ai-generation-models";
import type { AiApi, AiAttachment, AiConversation, AiConversationDetail, AiGenerationTarget, AiWorkspaceGrant } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";

type Props = ComponentProps<typeof AiDirectorPage>;
const target: AiGenerationTarget = {
  localProjectId: "local-home", name: "已绑定的创作项目", workspaceId: "workspace-home", catalogProjectId: "catalog-home",
  remoteProjectId: "remote-home", sessionId: "mcp-home", platformUrl: "https://blueaivideo.com/home?projectId=remote-home&sessionId=mcp-home",
};
const binding = JSON.stringify([target.platformUrl, target.workspaceId, target.catalogProjectId]);
const workspace: AiWorkspaceGrant = { root: "C:\\fixture\\home", mode: "full-access", cloudAnalysis: true, automaticAnalysis: true, platformUpload: false };
const attachment = (id: string): AiAttachment => ({ id, name: `${id}.txt`, path: `${workspace.root}\\${id}.txt`, kind: "text", size: 20, sourceVersion: "a".repeat(64) });
let host: HTMLDivElement, historyHost: HTMLDivElement, composerHost: HTMLDivElement, root: Root;
let record: AiConversationDetail, api: AiApi;
let openDirector: ReturnType<typeof vi.fn>, selectTarget: ReturnType<typeof vi.fn>;
const settle = async () => act(async () => { await Promise.resolve(); });
const input = () => document.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!;
const form = () => document.querySelector<HTMLFormElement>("form.ai-composer")!;
const namedButton = (text: string) => [...form().querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === text)!;
const fullAccess = () => form().querySelector<HTMLButtonElement>('[role="switch"][aria-label="完全访问"]')!;
const boundProps = (): Partial<Props> => ({ projectId: target.localProjectId, projectName: target.name, projectBinding: binding, sharedTargetActive: true });
const render = async (overrides: Partial<Props> = {}) => {
  await act(async () => root.render(createElement(AiDirectorPage, {
    historyHost, composerHost, homeQuick: true, onSettings: vi.fn(), onOpenDirector: openDirector, onSelectTarget: selectTarget,
    ...boundProps(), ...overrides,
  })));
  await settle();
};
const edit = (value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), value);
  input().dispatchEvent(new Event("input", { bubbles: true }));
});
const submit = () => act(async () => { form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const attachmentIds = () => [...form().querySelectorAll<HTMLElement>("[data-attachment-id]")].map(item => item.dataset.attachmentId);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("No network, official generation or upload is allowed in this fixture"); }));
  localStorage.clear();
  Object.assign(document.documentElement.dataset, { ui: "liquid", shell: "suite", design: "floating", theme: "light" });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  host = document.createElement("div"); historyHost = document.createElement("div"); composerHost = document.createElement("div");
  composerHost.className = "home-composer-fixture"; document.body.append(historyHost, composerHost, host); root = createRoot(host);
  openDirector = vi.fn(); selectTarget = vi.fn();
  record = {
    conversation: {
      id: "existing-home-chat", title: "同一个导演创作会话", projectId: target.localProjectId, engineThreadId: null,
      generationTarget: { ...target }, targetRevision: 3, generationModels: { ...DEFAULT_AI_GENERATION_MODELS }, generationModelsRevision: 7,
      workspace: { ...workspace }, skillName: null, draft: "首页尚未发送的草稿", draftAttachments: [attachment("reference-1"), attachment("reference-2")], createdAt: "", updatedAt: "",
    }, messages: [],
  };
  api = {
    status: vi.fn().mockResolvedValue({ configured: true, model: "fixture-thinking-model", engineMode: "harness", supportedEfforts: [] }),
    skills: vi.fn().mockResolvedValue([]),
    conversationHistory: vi.fn(async () => ({ items: [record.conversation], nextCursor: null })),
    conversation: vi.fn(async () => structuredClone(record)),
    updateConversation: vi.fn(async (_id, patch) => {
      const { expectedGenerationModelsRevision: _expected, ...saved } = patch;
      record.conversation = { ...record.conversation, ...saved, ...(patch.generationModels ? { generationModelsRevision: (record.conversation.generationModelsRevision ?? 0) + 1 } : {}) };
      return structuredClone(record.conversation);
    }),
    onEvent: vi.fn(() => () => undefined),
    followGenerationTarget: vi.fn(async () => { throw Error("fixture target synchronization failed; do not generate"); }),
    pickAttachments: vi.fn(async () => { record.conversation.draftAttachments = [...record.conversation.draftAttachments!, attachment("new-reference")]; return structuredClone(record.conversation); }),
    pasteAttachments: vi.fn().mockResolvedValue(null), addAttachments: vi.fn().mockResolvedValue(null),
    setFullAccess: vi.fn(async (_id, enabled) => { record.conversation.workspace = enabled ? { ...workspace } : null; return structuredClone(record.conversation.workspace); }),
    createConversation: vi.fn(),
    send: vi.fn(async () => { record.conversation.draft = ""; record.conversation.draftAttachments = []; }),
    submitGenerationPlan: vi.fn(), enqueueMessage: vi.fn(),
  } as unknown as AiApi;
  window.xinying = { ai: api, references: { mediaUrl: (file: string) => `xinying-media://fixture/${file}` } } as unknown as XinyingApi;
});

afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); historyHost.remove(); composerHost.remove(); localStorage.clear();
  for (const key of ["ui", "shell", "design", "theme"]) delete document.documentElement.dataset[key];
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("home quick entry reuses the real Director composer and send channel", () => {
  it("creates only an explicitly requested local Director conversation after the MCP project is already bound", async () => {
    let created = false;
    vi.mocked(api.conversationHistory).mockImplementation(async () => ({ items: created ? [record.conversation] : [], nextCursor: null }));
    vi.mocked(api.createConversation).mockImplementation(async () => {
      created = true;
      record.conversation.id = "new-local-director-chat";
      return structuredClone(record);
    });
    await render();
    expect(input().disabled).toBe(true); expect(api.createConversation).not.toHaveBeenCalled();
    await act(async () => namedButton("新建导演对话").click());
    await settle();
    expect(api.createConversation).toHaveBeenCalledExactlyOnceWith(target.localProjectId);
    expect(input().disabled).toBe(false);
    expect(form().querySelector(".home-quick-target")?.getAttribute("data-ready")).toBe("true");
    expect(api.send).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });

  it("opens Director when viewing conversation materials instead of opening a hidden Home inspector", async () => {
    api.conversationMedia = vi.fn(async () => ({ conversationId: record.conversation.id, items: [], nextCursor: null }));
    await render();
    await act(async () => namedButton("对话素材").click());
    expect(openDirector).toHaveBeenCalledOnce();
    expect(api.send).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });

  it("blocks unbound input, attachments and full access, including synthetic form and keyboard submits", async () => {
    record.conversation.generationTarget = null;
    await render({ projectId: undefined, projectBinding: undefined, sharedTargetActive: false });
    expect(composerHost.contains(form())).toBe(true);
    expect(input().disabled).toBe(true);
    expect(form().querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
    expect(form().querySelector('[aria-label="添加对话附件"]')?.getAttribute("aria-disabled")).toBe("true");
    expect(fullAccess().disabled).toBe(true);
    await submit();
    await act(async () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })));
    // Even a direct click on the closed menu's child must not bypass the same guard.
    await act(async () => namedButton("添加文件／图片").click());
    expect(api.send).not.toHaveBeenCalled(); expect(openDirector).not.toHaveBeenCalled();
    expect(api.pickAttachments).not.toHaveBeenCalled(); expect(api.setFullAccess).not.toHaveBeenCalled();
    expect(api.createConversation).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps one form and textarea with the same draft, attachments, model choices and access when moving between home and Director", async () => {
    await render();
    const originalForm = form(), originalInput = input(), originalAccess = fullAccess();
    expect(document.querySelectorAll("form.ai-composer")).toHaveLength(1);
    expect(document.querySelectorAll("#ai-director-prompt")).toHaveLength(1);
    expect(composerHost.contains(originalForm)).toBe(true);
    expect(form().querySelector(".home-quick-target")?.getAttribute("data-ready")).toBe("true");
    edit("保留这段未发送提示词和参考素材");
    const model = form().querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!;
    const changedModel = [...model.options].find(option => !option.disabled && option.value !== model.value)!.value;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(model, changedModel);
      model.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => namedButton("添加文件／图片").click());
    await act(async () => fullAccess().click()); expect(fullAccess().getAttribute("aria-checked")).toBe("false");
    await act(async () => fullAccess().click()); expect(fullAccess().getAttribute("aria-checked")).toBe("true");
    const ids = attachmentIds(); expect(ids).toEqual(["reference-1", "reference-2", "new-reference"]);
    originalInput.focus(); originalInput.setSelectionRange(2, 6);
    for (const [homeQuick, theme] of [[true, "dark"], [false, "dark"], [true, "light"], [false, "light"], [true, "light"]] as const) {
      document.documentElement.dataset.theme = theme;
      await render({ homeQuick });
      expect(form()).toBe(originalForm); expect(input()).toBe(originalInput); expect(fullAccess()).toBe(originalAccess);
      expect(document.querySelectorAll("form.ai-composer")).toHaveLength(1); expect(document.querySelectorAll("#ai-director-prompt")).toHaveLength(1);
      expect(composerHost.contains(originalForm)).toBe(homeQuick); expect(host.contains(originalForm)).toBe(!homeQuick);
      expect(input().value).toBe("保留这段未发送提示词和参考素材");
      expect(form().querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!.value).toBe(changedModel);
      expect(fullAccess().getAttribute("aria-checked")).toBe("true"); expect(attachmentIds()).toEqual(ids);
      expect(document.activeElement).toBe(originalInput); expect([input().selectionStart, input().selectionEnd]).toEqual([2, 6]);
    }
    expect(api.pickAttachments).toHaveBeenCalledExactlyOnceWith("existing-home-chat", "files");
    expect(api.onEvent).toHaveBeenCalledOnce(); expect(api.createConversation).not.toHaveBeenCalled();
    expect(api.send).not.toHaveBeenCalled(); expect(openDirector).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("sends once to the same conversation with current attachment order and locked generation-model revision, then opens Director", async () => {
    await render(); edit("根据参考物料直接帮我生成图片");
    await act(async () => {
      form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(api.send).toHaveBeenCalledExactlyOnceWith({ conversationId: "existing-home-chat", text: "根据参考物料直接帮我生成图片",
      attachmentIds: ["reference-1", "reference-2"], expectedGenerationModelsRevision: 7 });
    expect(openDirector).toHaveBeenCalledOnce();
    expect(api.createConversation).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["another local project", { localProjectId: "different-project" }],
    ["another MCP session", { sessionId: "different-session" }],
    ["another target URL", { platformUrl: "https://blueaivideo.com/home?projectId=remote-home&sessionId=another-session" }],
  ] as const)("blocks a stale target for %s instead of submitting to it", async (_label, patch) => {
    record.conversation.generationTarget = { ...target, ...patch };
    await render(); expect(input().disabled).toBe(true);
    await submit();
    await act(async () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })));
    expect(api.send).not.toHaveBeenCalled(); expect(openDirector).not.toHaveBeenCalled();
    expect(api.createConversation).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });

  it("stays blocked while shared-target synchronization is pending and after its failure, keeping the old draft", async () => {
    let reject!: (reason: Error) => void;
    const pending = new Promise<never>((_resolve, no) => { reject = no; });
    api.followGenerationTarget = vi.fn(() => pending);
    record.conversation.generationTarget = { ...target, localProjectId: "old-project" };
    await render();
    expect(api.followGenerationTarget).toHaveBeenCalledOnce(); expect(input().disabled).toBe(true);
    expect(form().querySelector(".home-quick-binding-note")?.textContent).toContain("正在同步");
    await submit();
    await act(async () => reject(Error("fixture synchronization failed"))); await settle();
    expect(input().disabled).toBe(true); expect(input().value).toBe("首页尚未发送的草稿");
    expect(form().querySelector(".home-quick-binding-note")?.textContent).toContain("尚未就绪");
    await submit(); expect(api.send).not.toHaveBeenCalled(); expect(openDirector).not.toHaveBeenCalled(); expect(api.createConversation).not.toHaveBeenCalled();
  });
});
