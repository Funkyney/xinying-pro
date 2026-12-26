// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiDirectorPage } from "../src/renderer/AiDirectorPage";
import { AiWorkspacePanel } from "../src/renderer/AiWorkspacePanel";
import { flushQuitDrafts } from "../src/renderer/quit-drafts";
import { AI_MODEL, type AiApi, type AiContentSearchPage, type AiConversation, type AiConversationDetail, type AiConversationHistoryPage, type AiEvent, type AiExecutionRecord, type AiFileSearchPage, type AiGenerationTargetState, type AiSkill, type AiWorkspaceGrant } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import { planFixture } from "./ai-generation-plan-fixture";
import { AI_CHAT_RESULT_MIME } from "../src/shared/ai-chat-references";
import { adaptGenerationModelMaterialRoles, adaptGenerationModelSettings } from "../src/shared/generation-model-switch";
import { selectedAiGenerationModel } from "../src/shared/ai-generation-models";
import { referenceMediaKindForPath } from "../src/shared/reference-formats";

let host: HTMLDivElement; let root: Root; let api: AiApi;
let records: AiConversationDetail[]; let notify: (event: AiEvent) => void;
let deletedIds: Set<string>;
const workspace: AiWorkspaceGrant = { root: "C:\\fixture\\project", mode: "read-only", cloudAnalysis: false, platformUpload: false };
const first: AiConversation = { id: "first", title: "宣传片构思", projectId: null, engineThreadId: null, workspace, skillName: "seedance-20", draft: "保存的草稿", createdAt: "", updatedAt: "" };
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)!;
const input = (selector: string, value: string) => {
  const element = host.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector)!;
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
};
const settle = async () => { await act(async () => { await Promise.resolve(); }); };
const deferred = <T,>() => {
  let resolve!: (value: T) => void; let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  records = [{ conversation: { ...first }, messages: [] }, { conversation: { ...first, id: "second", title: "另一段创作", draft: "第二段草稿", workspace: null, skillName: null }, messages: [] }];
  deletedIds = new Set();
  const listeners = new Set<(event: AiEvent) => void>(); notify = event => { for (const listener of listeners) listener(event); };
  api = {
    status: vi.fn().mockResolvedValue({ configured: true, supportedEfforts: [] }),
    conversations: vi.fn(async () => records.map(item => item.conversation)),
    conversationHistory: vi.fn(async input => ({ items: records.filter(item => deletedIds.has(item.conversation.id) === Boolean(input?.deleted)).map(({ conversation: { id, title, projectId, createdAt, updatedAt } }) => ({ id, title, projectId, createdAt, updatedAt })), nextCursor: null })),
    conversation: vi.fn(async id => { if (deletedIds.has(id)) throw Error("AI_CONVERSATION_REMOVED · AI 对话已删除"); return structuredClone(records.find(item => item.conversation.id === id)!); }),
    createConversation: vi.fn(async projectId => { const next = { conversation: { ...first, id: "created", title: "新的导演对话", projectId: projectId ?? null, draft: "" }, messages: [] }; records.push(next); return next; }),
    removeConversations: vi.fn(async input => { input.ids.forEach(id => deletedIds.add(id)); return input.ids; }),
    restoreConversations: vi.fn(async input => { input.ids.forEach(id => deletedIds.delete(id)); return input.ids; }),
    generationTarget: vi.fn(async id => ({ conversation: structuredClone(records.find(item => item.conversation.id === id)!.conversation), target: null, workbenchTarget: null, matchesWorkbench: true, revision: 0, projects: [], pendingCreation: null })),
    generationConversations: vi.fn().mockResolvedValue([]), selectGenerationProject: vi.fn(), selectGenerationConversation: vi.fn(),
    updateConversation: vi.fn(async (id, update) => { const record = records.find(item => item.conversation.id === id)!; record.conversation = { ...record.conversation, ...update }; return structuredClone(record.conversation); }),
    skills: vi.fn().mockResolvedValue([{ name: "seedance-20", enabled: true, missingReferences: [], version: "6.6.0" } as unknown as AiSkill]),
    send: vi.fn().mockResolvedValue(undefined), retryReply: vi.fn().mockResolvedValue(undefined), compactContext: vi.fn().mockResolvedValue(undefined), interrupt: vi.fn().mockResolvedValue(undefined),
    setFullAccess: vi.fn(async (id, enabled) => { const record = records.find(item => item.conversation.id === id)!; record.conversation.workspace = enabled ? { ...workspace, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true } : null; return structuredClone(record.conversation.workspace); }),
    addAttachments: vi.fn(async (id, paths) => { const record = records.find(item => item.conversation.id === id)!; record.conversation.draftAttachments = paths.map((file, index) => ({ id: `attachment-${index}`, name: file.split("\\").at(-1)!, path: file, kind: "text", size: 20, sourceVersion: "a".repeat(64) })); return structuredClone(record.conversation); }),
    removeAttachment: vi.fn(async (id, attachmentId) => { const record = records.find(item => item.conversation.id === id)!; record.conversation.draftAttachments = record.conversation.draftAttachments?.filter(item => item.id !== attachmentId); return structuredClone(record.conversation); }),
    reorderAttachments: vi.fn(async (id, input) => { const record = records.find(item => item.conversation.id === id)!, items = record.conversation.draftAttachments!; if (JSON.stringify(input.expectedIds) !== JSON.stringify(items.map(item => item.id))) throw Error("附件草稿已变化，请重新查看后排序"); record.conversation.draftAttachments = input.attachmentIds.map(key => items.find(item => item.id === key)!); return structuredClone(record.conversation); }),
    pickAttachments: vi.fn().mockResolvedValue(null), droppedFilePath: vi.fn().mockReturnValue(`${workspace.root}\\script.txt`),
    previewAttachmentArchive: vi.fn().mockResolvedValue({ source: "archive", sha256: "a".repeat(64), createdAt: "", file: { path: `${workspace.root}\\script.txt`, text: "发送时保存的原件" } }),
    exportAttachmentArchive: vi.fn().mockResolvedValue(null),
    openMediaPlayback: vi.fn().mockResolvedValue({ token: "12345678-1234-4234-8234-123456789abc", url: "xinying-media://ai-preview/12345678-1234-4234-8234-123456789abc", type: "video/mp4" }),
    closeMediaPlayback: vi.fn().mockResolvedValue(undefined),
    listFiles: vi.fn().mockResolvedValue({ path: workspace.root, entries: [{ name: "script.txt", path: `${workspace.root}\\script.txt`, directory: false, size: 20 }], nextCursor: null }),
    readFile: vi.fn().mockResolvedValue({ path: `${workspace.root}\\script.txt`, text: "仅在本机查看的脚本" }),
    viewImage: vi.fn().mockResolvedValue({ path: `${workspace.root}\\reference.png`, mimeType: "image/jpeg", data: "/9j/2Q==", width: 240, height: 360, originalWidth: 240, originalHeight: 360, warnings: ["原图不变，未上传心影"] }),
    inspectMedia: vi.fn().mockResolvedValue({ path: `${workspace.root}\\portrait.mp4`, kind: "video", size: 1024, format: "mov,mp4", durationSeconds: 12, width: 180, height: 320, hasAudio: true, warnings: ["尚未分析画面或转写声音"] }),
    videoFrame: vi.fn().mockResolvedValue({ path: `${workspace.root}\\portrait.mp4`, mimeType: "image/jpeg", data: "/9j/2Q==", width: 180, height: 320, originalWidth: 180, originalHeight: 320, warnings: ["单帧不能代表全片审核"] }),
    videoStoryboard: vi.fn().mockResolvedValue({ path: `${workspace.root}\\portrait.mp4`, size: 1024, durationSeconds: 12, startSeconds: 2, endSeconds: 6, sampling: "uniform-midpoints", frames: [3, 5].map(seconds => ({ seconds, mimeType: "image/jpeg", data: "/9j/2Q==", width: 180, height: 320, originalWidth: 180, originalHeight: 320, warnings: ["抽样不能代替审核"] })), warnings: ["不是全片审核，未转写声音"] }),
    searchFiles: vi.fn().mockResolvedValue({ files: [], truncated: false }),
    searchFilesPage: vi.fn().mockResolvedValue({ path: workspace.root, query: "", files: [], scannedEntries: 0, totalScannedEntries: 0, skippedDirectories: 0, nextCursor: null, truncated: false }),
    searchContent: vi.fn().mockResolvedValue({ matches: [], scannedFiles: 0, skippedFiles: 0, truncated: false }),
    searchContentPage: vi.fn().mockResolvedValue({ path: workspace.root, query: "", matches: [], scannedFiles: 0, skippedFiles: 0, scannedEntries: 0, totalScannedEntries: 0, totalScannedFiles: 0, totalSkippedFiles: 0, skippedDirectories: 0, scannedBytes: 0, totalScannedBytes: 0, scannedLines: 0, totalScannedLines: 0, nextCursor: null, truncated: false }),
    textBackups: vi.fn().mockResolvedValue([]), restoreTextBackup: vi.fn(),
    fileInfo: vi.fn(async (_id, file) => ({ path: file, name: "script.txt", directory: false, size: 20, version: "a".repeat(64), modifiedAt: new Date().toISOString() })),
    folderInfo: vi.fn(async (_id, file) => ({ path: file, name: "素材", directory: true, versionScope: "tree", size: 20, version: "b".repeat(64), fileCount: 1, directoryCount: 1, modifiedAt: new Date().toISOString() })),
    stopWorkspaceOperations: vi.fn().mockResolvedValue(undefined),
    fileOperations: vi.fn().mockResolvedValue([]),
    organizeFile: vi.fn(async (_id, input) => ({ requestId: input.requestId, action: input.action, path: input.path, ...(input.action !== "mkdir" && input.action !== "trash" ? { destination: input.destination } : {}), status: "completed", message: "文件整理已完成", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })),
    configureWorkspace: vi.fn(async (_id, grant) => grant), pickWorkspace: vi.fn().mockResolvedValue(null),
    revokeWorkspace: vi.fn().mockResolvedValue(undefined), fileAudit: vi.fn().mockResolvedValue([]),
    onEvent: vi.fn(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }),
  } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("existing Director chat automatically follows the shared MCP target", () => {
  it("does not leave the next chat locked when an older chat's target receipt arrives late", async () => {
    const target = { ...planFixture().target, localProjectId: "shared", name: "共享项目" };
    records[1].conversation = { ...records[1].conversation, projectId: target.localProjectId, generationTarget: target };
    const waiting = deferred<AiGenerationTargetState>();
    api.followGenerationTarget = vi.fn(() => waiting.promise);
    await act(async () => root.render(createElement(AiDirectorPage, { projectId: target.localProjectId, sharedTargetActive: true,
      projectBinding: JSON.stringify([target.platformUrl, target.workspaceId, target.catalogProjectId]), onSettings: vi.fn() })));
    await settle(); expect(api.followGenerationTarget).toHaveBeenCalledTimes(1);
    await act(async () => button("另一段创作").click()); await settle();
    expect(host.querySelector<HTMLButtonElement>(".ai-target-summary")!.disabled).toBe(false);
    act(() => input("#ai-director-prompt", "第二个对话的文字"));
    await act(async () => waiting.resolve({ conversation: { ...first, projectId: target.localProjectId, generationTarget: target, targetRevision: 1 },
      target, workbenchTarget: target, matchesWorkbench: true, revision: 1, projects: [], pendingCreation: null }));
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("第二个对话的文字");
    expect(host.querySelector(".ai-conversation-title-trigger")!.textContent).toBe("另一段创作");
    expect(host.querySelector<HTMLButtonElement>(".ai-target-summary")!.disabled).toBe(false);
  });
  it("moves the same chat and its unsaved plan together without losing the composer or messages", async () => {
    const plan = { ...planFixture(), conversationId: first.id, targetRevision: 0 };
    records[0].conversation = { ...first, projectId: plan.target.localProjectId, generationTarget: plan.target, targetRevision: 0 };
    records[0].generationPlan = plan;
    records[0].messages = [{ id: "retained-message", conversationId: first.id, role: "user", text: "需要一直保留的聊天记录", status: "completed", createdAt: "" }];
    const target = { ...plan.target, localProjectId: "new-local", name: "新选的 MCP 项目", remoteProjectId: "new-remote", sessionId: "new-session",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=new-remote&sessionId=new-session" };
    api.generationTarget = vi.fn(async () => ({ conversation: structuredClone(records[0].conversation), target: records[0].conversation.generationTarget!,
      workbenchTarget: records[0].conversation.generationTarget!, selectedTarget: target, matchesWorkbench: true, revision: records[0].conversation.targetRevision ?? 0, projects: [], pendingCreation: null }));
    api.followGenerationTarget = vi.fn(async (_id, request) => {
      const next = { ...plan, revision: 2, targetRevision: 1, target, manifest: { ...plan.manifest, ...request.plan, projectId: target.localProjectId } };
      records[0].conversation = { ...records[0].conversation, projectId: target.localProjectId, generationTarget: target, targetRevision: 1 };
      records[0].generationPlan = next;
      return { ...await api.generationTarget(first.id, target.localProjectId), generationPlan: next };
    });
    await act(async () => root.render(createElement(AiDirectorPage, { projectId: plan.target.localProjectId, onSettings: vi.fn() })));
    await settle();
    expect(host.textContent).toContain("需要一直保留的聊天记录");
    act(() => input('[aria-label="生成方案提示词"]', "改绑时带上未保存的提示词"));
    await act(async () => root.render(createElement(AiDirectorPage, { projectId: target.localProjectId,
      sharedTargetActive: true, projectBinding: JSON.stringify([target.platformUrl, target.workspaceId, target.catalogProjectId]), onSettings: vi.fn() })));
    await settle();
    expect(api.followGenerationTarget).toHaveBeenCalledExactlyOnceWith(first.id, expect.objectContaining({ expectedRevision: 0, expectedPlanRevision: 1,
      plan: expect.objectContaining({ prompt: "改绑时带上未保存的提示词", materials: plan.manifest.materials }) }));
    expect(host.textContent).toContain("需要一直保留的聊天记录"); expect(host.textContent).toContain("新选的 MCP 项目");
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe("改绑时带上未保存的提示词");
    expect(host.querySelector<HTMLTextAreaElement>(".ai-composer textarea")!.value).toBe(first.draft);
    expect(button("确认生成").disabled).toBe(false);
    expect(api.selectGenerationConversation).not.toHaveBeenCalled(); expect(api.createConversation).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
});

describe("single Agent with human-owned generation model choices", () => {
  const render = async () => { act(() => root.render(createElement(AiDirectorPage, { onSettings: vi.fn() }))); await settle(); };
  const prepare = () => {
    for (const record of records) Object.assign(record.conversation, { generationModels: { imageModel: "Nanobanana 2.1 稳定版", videoModel: "Seedance 2.5 全能参考" }, generationModelsRevision: 1 });
    api.quickGenerate = vi.fn();
    vi.mocked(api.updateConversation).mockImplementation(async (id, update) => {
      const record = records.find(item => item.conversation.id === id)!;
      const { expectedGenerationModelsRevision: _expected, ...patch } = update;
      record.conversation = { ...record.conversation, ...patch, ...(patch.generationModels ? { generationModelsRevision: record.conversation.generationModelsRevision! + 1 } : {}) };
      return structuredClone(record.conversation);
    });
  };
  const choose = async (label: string, value: string) => { await act(async () => input(`[aria-label="${label}"]`, value)); };
  it("has only Agent, and defaults to Banana 2.1 stable and Seedance 2.5 domestic", async () => {
    prepare(); await render();
    expect(host.querySelector('[aria-label="创作模式"]')).toBeNull();
    expect(host.querySelector(".ai-agent-badge")).toBeNull();
    expect(host.querySelector(".ai-plan-mode-toggle")).toBeNull();
    expect(host.querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!.value).toBe("Nanobanana 2.1 稳定版");
    expect(host.querySelector<HTMLSelectElement>('[aria-label="视频模型"]')!.value).toBe("Seedance 2.5 全能参考");
    expect(host.querySelector("textarea")!.compareDocumentPosition(host.querySelector(".ai-agent-models")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(api.send).not.toHaveBeenCalled(); expect(api.quickGenerate).not.toHaveBeenCalled();
  });
  it("keeps generation models and Skill inline in the shared toolbar, with effort under more", async () => {
    prepare(); vi.mocked(api.status).mockResolvedValue({ configured: true, supportedEfforts: ["medium", "high"] } as any); await render();
    const toolbar = host.querySelector(".ai-composer-toolbar")!;
    for (const selector of ['[aria-label="生图模型"]', '[aria-label="视频模型"]', '[aria-label="本次对话 Skill"]', '[aria-label="添加对话附件"]', '[role="switch"][aria-label="完全访问"]', 'button[type="submit"]']) expect(toolbar.querySelector(selector)).not.toBeNull();
    const videoSelect = toolbar.querySelector('[aria-label="视频模型"]')!;
    const skillSelect = toolbar.querySelector('[aria-label="本次对话 Skill"]')!;
    expect(skillSelect.closest("details")).toBeNull();
    expect(videoSelect.compareDocumentPosition(skillSelect) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toolbar.querySelector('[aria-label="推理强度"]')!.closest("details")).toBe(toolbar.querySelector(".ai-composer-reasoning"));
    expect(host.querySelector('[aria-label="AI 执行状态"]')!.className).toBe("sr-only");
    expect(api.setFullAccess).not.toHaveBeenCalled();
  });
  it("persists the exact choice with a version, without sending, generating or replacing the draft", async () => {
    prepare(); await render(); await choose("生图模型", "MiniMax H3 Image");
    expect(api.updateConversation).toHaveBeenCalledWith("first", { generationModels: { imageModel: "MiniMax H3 Image", videoModel: "Seedance 2.5 全能参考" }, expectedGenerationModelsRevision: 1 });
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe(first.draft);
    expect(api.send).not.toHaveBeenCalled(); expect(api.quickGenerate).not.toHaveBeenCalled();
  });
  it("saves pending human plan edits before changing models, so the next Agent turn is not stranded", async () => {
    prepare();
    const initial = { ...planFixture(), conversationId: "first", generationModelsRevision: 1 };
    records[0].generationPlan = initial;
    api.saveGenerationPlan = vi.fn(async (_id, value, revision) => {
      const next = { ...initial, revision: revision + 1, manifest: { ...initial.manifest, ...value } };
      records[0].generationPlan = next; return next;
    });
    const savePreference = api.updateConversation;
    api.updateConversation = vi.fn(async (id, update) => {
      const conversation = await savePreference(id, update), saved = records[0].generationPlan!;
      const kinds = saved.manifest.materials.map(item => item.kind === "file" ? referenceMediaKindForPath(item.path) ?? "unknown" : "unknown");
      const settings = saved.manifest.settings!;
      const adapted = adaptGenerationModelSettings(settings, selectedAiGenerationModel(conversation.generationModels!, settings.mode!), {
        materialKinds: kinds, platformUrl: saved.target.platformUrl,
      });
      records[0].generationPlan = { ...saved, revision: saved.revision + 1, generationModelsRevision: conversation.generationModelsRevision,
        manifest: { ...saved.manifest, settings: adapted.settings, materials: adaptGenerationModelMaterialRoles(saved.manifest.materials, adapted.settings.mode, kinds) } };
      return conversation;
    });
    await render();
    act(() => input('[aria-label="生成方案提示词"]', "我的本地方案修改"));
    await choose("视频模型", "Seedance 2.5 全能参考(海外版)");
    expect(api.saveGenerationPlan).toHaveBeenCalledWith("first", expect.objectContaining({ prompt: "我的本地方案修改", settings: expect.objectContaining({ modelName: "Seedance 2.5 全能参考" }) }), 1);
    expect(vi.mocked(api.saveGenerationPlan).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.updateConversation).mock.invocationCallOrder[0]);
    expect(api.conversation).toHaveBeenLastCalledWith("first");
    expect(records[0].generationPlan).toMatchObject({ revision: 3, generationModelsRevision: 2,
      manifest: { prompt: "我的本地方案修改", materials: initial.manifest.materials,
        settings: { modelName: "Seedance 2.5 全能参考(海外版)", resolution: "1080p", videoFormat: "mov" } } });
    expect(host.textContent).not.toContain("模型正在同步为");
    expect(button("确认生成").disabled).toBe(false);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe("我的本地方案修改");
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft);
    expect(api.send).not.toHaveBeenCalled(); expect(api.quickGenerate).not.toHaveBeenCalled();
    await act(async () => button("发送").click());
    expect(api.send).toHaveBeenCalledWith(expect.objectContaining({ expectedGenerationModelsRevision: 2 }));
    expect(api.quickGenerate).not.toHaveBeenCalled();
  });
  it("sends generation requests through the Agent, carrying the displayed model revision", async () => {
    prepare(); await render(); act(() => input("#ai-director-prompt", "用两张图生成海报，不用可灵"));
    await act(async () => button("发送").click());
    expect(api.send).toHaveBeenCalledExactlyOnceWith({ conversationId: "first", text: "用两张图生成海报，不用可灵", attachmentIds: [], expectedGenerationModelsRevision: 1 });
    expect(api.quickGenerate).not.toHaveBeenCalled();
    expect(records[0].conversation.generationModels!.imageModel).toBe("Nanobanana 2.1 稳定版");
  });
  it("requires the director API rather than silently bypassing the Agent", async () => {
    prepare(); vi.mocked(api.status).mockResolvedValue({ configured: false, supportedEfforts: [] } as any); await render();
    expect(button("发送").disabled).toBe(true); expect(api.quickGenerate).not.toHaveBeenCalled();
  });
  it("serializes model saves and blocks send/hotkey until the exact save settles", async () => {
    prepare(); const pending = deferred<AiConversation>(); vi.mocked(api.updateConversation).mockReturnValueOnce(pending.promise); await render();
    act(() => input('[aria-label="生图模型"]', "MiniMax H3 Image")); await settle();
    expect(button("发送").disabled).toBe(true);
    expect(host.querySelector<HTMLSelectElement>('[aria-label="视频模型"]')!.matches(":disabled")).toBe(true);
    await act(async () => host.querySelector(".ai-composer")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(api.send).not.toHaveBeenCalled();
    await act(async () => pending.resolve({ ...records[0].conversation, generationModels: { imageModel: "MiniMax H3 Image", videoModel: "Seedance 2.5 全能参考" }, generationModelsRevision: 2 }));
    expect(host.querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!.value).toBe("MiniMax H3 Image");
    expect(button("发送").disabled).toBe(false);
  });
  it("retains the saved model and text if the preference write fails", async () => {
    prepare(); vi.mocked(api.updateConversation).mockRejectedValueOnce(Error("模型选择已变化，未覆盖")); await render();
    await choose("生图模型", "MiniMax H3 Image");
    expect(host.querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!.value).toBe("Nanobanana 2.1 稳定版");
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe(first.draft);
    expect(host.textContent).toContain("模型选择已变化");
    expect(api.send).not.toHaveBeenCalled();
  });
  it("keeps the newly saved preference if the follow-up read returns older preferences", async () => {
    prepare(); await render(); const stale = structuredClone(records[0]);
    vi.mocked(api.conversation).mockResolvedValueOnce(stale);
    await choose("生图模型", "MiniMax H3 Image");
    expect(host.querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!.value).toBe("MiniMax H3 Image");
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft);
    expect(api.send).not.toHaveBeenCalled(); expect(api.quickGenerate).not.toHaveBeenCalled();
  });
  it("reports a follow-up read failure without rolling back a committed model or resubmitting", async () => {
    prepare(); await render(); vi.mocked(api.conversation).mockRejectedValueOnce(Error("本地读取暂时失败"));
    await choose("生图模型", "MiniMax H3 Image");
    expect(host.querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!.value).toBe("MiniMax H3 Image");
    expect(host.textContent).toContain("模型已切换，但方案刷新未完成");
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft);
    expect(api.updateConversation).toHaveBeenCalledOnce();
    expect(api.send).not.toHaveBeenCalled(); expect(api.quickGenerate).not.toHaveBeenCalled();
  });
  it("isolates choices per chat and restores them without localStorage quick-mode migration", async () => {
    prepare(); localStorage.setItem("xinying:ai-composer-mode:first", JSON.stringify({ mode: "text-image" })); await render();
    await choose("生图模型", "MiniMax H3 Image"); await choose("视频模型", "Seedance 2.5 全能参考(海外版)");
    await act(async () => button("另一段创作").click());
    expect(host.querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!.value).toBe("Nanobanana 2.1 稳定版");
    await act(async () => button("宣传片构思").click());
    expect(host.querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!.value).toBe("MiniMax H3 Image");
    expect(host.querySelector<HTMLSelectElement>('[aria-label="视频模型"]')!.value).toBe("Seedance 2.5 全能参考(海外版)");
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe(first.draft);
    expect(api.quickGenerate).not.toHaveBeenCalled();
  });
  it("does not apply an old chat's late preference receipt to another chat", async () => {
    prepare(); const pending = deferred<AiConversation>(); vi.mocked(api.updateConversation).mockReturnValueOnce(pending.promise); await render();
    act(() => input('[aria-label="生图模型"]', "MiniMax H3 Image")); await settle();
    await act(async () => button("另一段创作").click());
    await act(async () => pending.resolve({ ...records[0].conversation, generationModels: { imageModel: "MiniMax H3 Image", videoModel: "Seedance 2.5 全能参考" }, generationModelsRevision: 2 }));
    expect(host.querySelector<HTMLSelectElement>('[aria-label="生图模型"]')!.value).toBe("Nanobanana 2.1 稳定版");
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("第二段草稿");
  });
  it("keeps attachments in the Agent request instead of selecting a raw-prompt route", async () => {
    prepare(); records[0].conversation.workspace = { ...workspace, cloudAnalysis: true };
    records[0].conversation.draftAttachments = [{ id: "image", path: "C:\\fixture\\ref.png", sourceVersion: "v1", size: 1, kind: "image", name: "ref.png" }];
    await render(); await act(async () => button("发送").click());
    expect(api.send).toHaveBeenCalledWith(expect.objectContaining({ attachmentIds: ["image"], expectedGenerationModelsRevision: 1 }));
    expect(api.quickGenerate).not.toHaveBeenCalled();
  });
});

describe("AI director conversation and workspace UI", () => {
  const renderChat = async () => { act(() => root.render(createElement(AiDirectorPage, { onSettings: vi.fn() }))); await settle(); };
  it("names the browser local files and keeps directory permissions in closed advanced settings", async () => {
    await renderChat();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    expect(host.querySelector('.ai-director-dock [role="tab"][aria-selected="true"]')!.textContent).toBe("本地文件");
    expect(host.querySelector(".ai-file-title h2")!.textContent).toBe("本地文件");
    const advanced = host.querySelector<HTMLDetailsElement>(".ai-file-advanced")!;
    expect(advanced.open).toBe(false); expect(advanced.querySelector("summary")!.textContent).toBe("高级设置");
    for (const selector of ['[aria-label="工作区文件夹路径"]', '[aria-label="文件权限"]', '.ai-file-apply']) expect(advanced.querySelector(selector)).not.toBeNull();
    for (const selector of ['.ai-file-list', '.ai-file-search', '.ai-file-pick']) expect(host.querySelector(selector)!.closest(".ai-file-advanced")).toBeNull();
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.revokeWorkspace).not.toHaveBeenCalled(); expect(api.setFullAccess).not.toHaveBeenCalled();
  });
  it("opening and closing advanced settings preserves grants, chat drafts and generation plans", async () => {
    records[0].conversation.workspace = { ...workspace, mode: "full-access", cloudAnalysis: true, platformUpload: true };
    records[0].generationPlan = { ...planFixture(), conversationId: "first" };
    const saved = structuredClone(records[0]); await renderChat();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    const advanced = host.querySelector<HTMLDetailsElement>(".ai-file-advanced")!;
    act(() => advanced.querySelector("summary")!.click()); expect(advanced.open).toBe(true);
    expect(host.querySelector(".ai-file-grant-status")!.textContent).toContain("完全访问 · 云端分析已允许");
    act(() => advanced.querySelector("summary")!.click()); expect(advanced.open).toBe(false);
    expect(records[0]).toEqual(saved); expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(saved.conversation.draft);
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.revokeWorkspace).not.toHaveBeenCalled(); expect(api.setFullAccess).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("keeps the folder picker available without opening advanced settings, and preserves cancellation", async () => {
    const changed = vi.fn();
    await act(async () => root.render(createElement(AiWorkspacePanel, { conversation: { ...first, workspace: null }, onChanged: changed, onReference: vi.fn() })));
    expect(host.querySelector<HTMLDetailsElement>(".ai-file-advanced")!.open).toBe(false);
    expect(host.querySelector(".ai-file-empty")!.textContent).toContain("不是 AI 分析的必经步骤");
    await act(async () => button("选择文件夹").click());
    expect(api.pickWorkspace).toHaveBeenCalledExactlyOnceWith("first"); expect(changed).not.toHaveBeenCalled(); expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.listFiles).not.toHaveBeenCalled();
    vi.mocked(api.pickWorkspace).mockResolvedValueOnce(workspace);
    await act(async () => button("选择文件夹").click());
    expect(changed).toHaveBeenCalledExactlyOnceWith(workspace); expect(api.setFullAccess).not.toHaveBeenCalled();
  });
  it("previews and references files while advanced settings remain closed, without sending or changing access", async () => {
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    expect(host.querySelector(".ai-file-preview pre")!.textContent).toContain("仅在本机查看的脚本");
    await act(async () => button("引用到消息").click());
    expect(host.querySelector<HTMLDetailsElement>(".ai-file-advanced")!.open).toBe(false);
    expect(api.addAttachments).toHaveBeenCalledExactlyOnceWith("first", [`${workspace.root}\\script.txt`]);
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("updates the proposal without stealing the open file pane, and clears the unread badge after viewing", async () => {
    records[0].generationPlan = { ...planFixture(), conversationId: "first" };
    await renderChat();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    const latest = { ...planFixture(2), conversationId: "first" }; latest.manifest.prompt = "调整后的方案";
    act(() => notify({ type: "generation-plan", conversationId: "first", plan: latest }));
    expect(host.querySelector('.ai-director-dock [role="tab"][aria-selected="true"]')!.textContent).toBe("本地文件");
    expect(host.textContent).toContain("生成方案 · 已更新");
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="切换生成方案"]')!.click());
    expect(host.textContent).not.toContain("生成方案 · 已更新");
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(latest.manifest.prompt);
    expect(api.send).not.toHaveBeenCalled();
  });
  const accessSwitch = () => host.querySelector<HTMLButtonElement>('[role="switch"][aria-label="完全访问"]')!;
  it("places full access under the composer, enabling analysis without a folder picker or consuming the draft", async () => {
    records[0].conversation.workspace = null; await renderChat();
    expect(host.querySelector(".ai-composer")!.contains(accessSwitch())).toBe(true); expect(accessSwitch().getAttribute("aria-checked")).toBe("false");
    act(() => input("#ai-director-prompt", "N:\\AIDOL企划\\JIN歌曲演唱，查看素材写提示词"));
    await act(async () => accessSwitch().click());
    expect(api.setFullAccess).toHaveBeenCalledExactlyOnceWith("first", true); expect(accessSwitch().getAttribute("aria-checked")).toBe("true");
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toContain("JIN歌曲演唱");
    expect(api.pickWorkspace).not.toHaveBeenCalled(); expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.listFiles).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
    await act(async () => accessSwitch().click()); expect(api.setFullAccess).toHaveBeenLastCalledWith("first", false); expect(accessSwitch().getAttribute("aria-checked")).toBe("false");
  });
  it("uses the real grant after native cancellation or failure, not an optimistic enabled state", async () => {
    records[0].conversation.workspace = null; vi.mocked(api.setFullAccess).mockResolvedValueOnce(null).mockRejectedValueOnce(Error("grant failed"));
    await renderChat(); await act(async () => accessSwitch().click()); expect(accessSwitch().getAttribute("aria-checked")).toBe("false");
    await act(async () => accessSwitch().click()); expect(accessSwitch().getAttribute("aria-checked")).toBe("false"); expect(host.querySelector(".ai-composer-access [role=alert]")!.textContent).toContain("grant failed");
  });
  it("serializes double-clicks and blocks sending until permission confirmation settles", async () => {
    const gate = deferred<AiWorkspaceGrant | null>(); vi.mocked(api.setFullAccess).mockReturnValueOnce(gate.promise); await renderChat();
    act(() => { accessSwitch().click(); accessSwitch().click(); });
    expect(api.setFullAccess).toHaveBeenCalledOnce(); expect(accessSwitch().getAttribute("aria-checked")).toBe("false"); expect(button("发送").disabled).toBe(true);
    await act(async () => host.querySelector(".ai-composer")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); expect(api.send).not.toHaveBeenCalled();
    await act(async () => gate.resolve({ ...workspace, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true }));
    expect(accessSwitch().getAttribute("aria-checked")).toBe("true"); expect(button("发送").disabled).toBe(false);
  });
  it("does not apply a late permission result to a different conversation", async () => {
    const gate = deferred<AiWorkspaceGrant | null>(); vi.mocked(api.setFullAccess).mockReturnValueOnce(gate.promise); await renderChat();
    act(() => accessSwitch().click()); await act(async () => button("另一段创作").click());
    await act(async () => gate.resolve({ ...workspace, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true }));
    expect(accessSwitch().getAttribute("aria-checked")).toBe("false"); expect(records[1].conversation.workspace).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("第二段草稿");
  });
  it("allows revocation while streaming but not newly enabling access mid-turn", async () => {
    records[0].conversation.workspace = { ...workspace, mode: "full-access", cloudAnalysis: true, automaticAnalysis: true };
    records[0].messages.push({ id: "stream", conversationId: "first", role: "assistant", text: "正在读素材", status: "streaming", createdAt: "" });
    await renderChat(); expect(accessSwitch().disabled).toBe(false); await act(async () => accessSwitch().click());
    expect(accessSwitch().getAttribute("aria-checked")).toBe("false"); expect(accessSwitch().disabled).toBe(true); expect(api.interrupt).not.toHaveBeenCalled();
  });
  const engineStatus = (supportedEfforts: string[] = []) => ({ configured: true, secureStorageAvailable: true, baseUrl: "https://fixture.invalid/v1", maskedKey: "••••ture", model: AI_MODEL, runtimeVersion: "fixture", runtimeAvailable: true, running: true, supportedEfforts, modelVerified: false, verificationNote: "合成状态，不是真实模型验证" });
  const managementButton = (label: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
  const deleteDialog = () => document.querySelector<HTMLDialogElement>(".ai-conversation-delete-dialog")!;
  const confirmDelete = async () => act(async () => [...deleteDialog().querySelectorAll("button")].find(node => node.textContent === "删除对话")!.click());
  it("offers an explicit single-delete confirmation with cancel focused, without a browser confirm or any mutation", async () => {
    const confirm = vi.spyOn(window, "confirm"); await renderChat();
    await act(async () => managementButton(`删除对话：${first.title}`).click());
    expect(deleteDialog().open).toBe(true); expect(deleteDialog().textContent).toContain(first.title);
    expect(deleteDialog().textContent).toContain("不会删除心影官网会话"); expect(document.activeElement?.textContent).toBe("取消");
    await act(async () => deleteDialog().dispatchEvent(new Event("cancel", { cancelable: true })));
    expect(deleteDialog()).toBeNull(); expect(api.removeConversations).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft);
  });
  it("saves the current draft, deletes only the confirmed chat, and selects an existing survivor without creating a new one", async () => {
    await renderChat(); act(() => input("#ai-director-prompt", "删除前最后的草稿"));
    await act(async () => managementButton(`删除对话：${first.title}`).click()); await confirmDelete();
    expect(api.removeConversations).toHaveBeenCalledExactlyOnceWith({ ids: [first.id], confirm: true });
    expect(records[0].conversation.draft).toBe("删除前最后的草稿"); expect(api.updateConversation).toHaveBeenCalledBefore(vi.mocked(api.removeConversations));
    expect(host.querySelector('[title="重命名导演对话"]')!.textContent).toBe("另一段创作");
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("第二段草稿");
    expect(localStorage.getItem("xinying:ai-conversation")).toBe("second"); expect(api.createConversation).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
    expect(deleteDialog()).toBeNull(); expect(host.textContent).toContain("已将 1 个对话移到最近删除");
  });
  it("keeps the current composer when another chat is deleted, and restores from recently deleted without switching targets", async () => {
    await renderChat(); act(() => input("#ai-director-prompt", "继续编辑当前草稿"));
    await act(async () => managementButton("删除对话：另一段创作").click()); await confirmDelete();
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("继续编辑当前草稿");
    await act(async () => button("最近删除").click());
    expect(api.conversationHistory).toHaveBeenLastCalledWith({ query: "", deleted: true });
    expect(button("另一段创作").disabled).toBe(true);
    await act(async () => managementButton("恢复对话：另一段创作").click());
    expect(api.restoreConversations).toHaveBeenCalledExactlyOnceWith({ ids: ["second"], confirm: true }); expect(host.textContent).toContain("最近删除为空");
    await act(async () => button("返回对话").click()); expect(button("另一段创作").disabled).toBe(false);
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("继续编辑当前草稿");
    expect(api.selectGenerationConversation).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("batch-deletes only explicitly selected visible chats and leaves an empty state without auto-creating", async () => {
    await renderChat(); await act(async () => button("管理").click());
    expect(button("删除所选").disabled).toBe(true); await act(async () => button("全选已显示").click());
    expect(host.textContent).toContain("已选 2 个"); await act(async () => button("删除所选").click());
    expect(deleteDialog().querySelectorAll("li")).toHaveLength(2); await confirmDelete();
    expect(api.removeConversations).toHaveBeenCalledExactlyOnceWith({ ids: [first.id, "second"], confirm: true });
    expect(host.textContent).toContain("还没有导演对话"); expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.disabled).toBe(true);
    expect(localStorage.getItem("xinying:ai-conversation")).toBeNull(); expect(api.createConversation).not.toHaveBeenCalled();
    await act(async () => button("最近删除").click()); await act(async () => button("管理").click()); await act(async () => button("全选已显示").click()); await act(async () => button("恢复所选").click());
    expect(api.restoreConversations).toHaveBeenCalledExactlyOnceWith({ ids: [first.id, "second"], confirm: true });
    expect(api.createConversation).not.toHaveBeenCalled();
  });
  it("keeps the dialog and draft on delete failure, with no automatic retry", async () => {
    vi.mocked(api.removeConversations).mockRejectedValue(Error("本机删除未完成")); await renderChat();
    await act(async () => managementButton(`删除对话：${first.title}`).click()); await confirmDelete();
    expect(deleteDialog().querySelector('[role="alert"]')!.textContent).toContain("本机删除未完成");
    expect(api.removeConversations).toHaveBeenCalledTimes(1); expect(button(first.title)).toBeDefined();
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft);
    await act(async () => [...deleteDialog().querySelectorAll("button")].find(node => node.textContent === "取消")!.click());
  });
  it("deduplicates confirmed deletes and prevents dialog cancellation while saving", async () => {
    const waiting = deferred<string[]>(); vi.mocked(api.removeConversations).mockReturnValue(waiting.promise); await renderChat();
    await act(async () => managementButton(`删除对话：${first.title}`).click());
    await act(async () => { const confirm = [...deleteDialog().querySelectorAll("button")].find(node => node.textContent === "删除对话")!; confirm.click(); confirm.click(); });
    expect(api.removeConversations).toHaveBeenCalledTimes(1); expect(host.querySelector(".ai-chat")!.hasAttribute("inert")).toBe(true);
    await act(async () => deleteDialog().dispatchEvent(new Event("cancel", { cancelable: true }))); expect(deleteDialog()).not.toBeNull();
    await act(async () => { deletedIds.add(first.id); waiting.resolve([first.id]); });
    expect(deleteDialog()).toBeNull(); expect(host.querySelector(".ai-chat")!.hasAttribute("inert")).toBe(false);
  });
  it("blocks management while AI is streaming or a generation is pending", async () => {
    records[0].messages.push({ id: "streaming", conversationId: first.id, role: "assistant", text: "正在回复", status: "streaming", createdAt: "" });
    await renderChat(); expect(managementButton(`删除对话：${first.title}`).disabled).toBe(true); expect(button("管理").disabled).toBe(true);
    expect(api.removeConversations).not.toHaveBeenCalled();
  });
  it("recovers a deleted remembered selection by opening an existing active chat, without a new conversation", async () => {
    deletedIds.add(first.id); localStorage.setItem("xinying:ai-conversation", first.id); await renderChat();
    expect(host.querySelector('[title="重命名导演对话"]')!.textContent).toBe("另一段创作");
    expect(localStorage.getItem("xinying:ai-conversation")).toBe("second"); expect(api.createConversation).not.toHaveBeenCalled();
  });
  it("does not treat a transient remembered-chat read failure as deletion or silently select another chat", async () => {
    localStorage.setItem("xinying:ai-conversation", "second"); vi.mocked(api.conversation).mockRejectedValue(Error("临时读取失败"));
    await renderChat(); expect(api.conversation).toHaveBeenCalledExactlyOnceWith("second");
    expect(localStorage.getItem("xinying:ai-conversation")).toBe("second"); expect(host.textContent).toContain("临时读取失败");
    expect(api.removeConversations).not.toHaveBeenCalled(); expect(api.createConversation).not.toHaveBeenCalled();
  });
  it("creates one local chat from recently deleted while preserving the outgoing draft and current project", async () => {
    await act(async () => root.render(createElement(AiDirectorPage, { projectId: "fixture-project", onSettings: vi.fn() })));
    act(() => input("#ai-director-prompt", "切换前的草稿")); await act(async () => button("最近删除").click());
    await act(async () => { button("新建导演对话").click(); button("新建导演对话").click(); });
    expect(api.createConversation).toHaveBeenCalledExactlyOnceWith("fixture-project"); expect(records[0].conversation.draft).toBe("切换前的草稿");
    expect(host.querySelector('[title="重命名导演对话"]')!.textContent).toBe("新的导演对话");
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(""); expect(button("最近删除")).toBeDefined();
    expect(api.send).not.toHaveBeenCalled(); expect(api.selectGenerationProject).not.toHaveBeenCalled();
  });
  it("shows cold-start reasoning capabilities without remounting, polling or sending a model request", async () => {
    await renderChat(); expect(host.querySelector('[aria-label="推理强度"]')).toBeNull();
    await act(async () => notify({ type: "status", status: engineStatus(["medium", "high"]), sequence: 10 }));
    const picker = host.querySelector<HTMLSelectElement>('[aria-label="推理强度"]')!;
    expect([...picker.options].map(option => option.value)).toEqual(["", "medium", "high"]);
    expect(api.status).toHaveBeenCalledTimes(1); expect(api.send).not.toHaveBeenCalled(); expect(api.updateConversation).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft);
  });
  it.each(["resolve", "reject"] as const)("ignores an older initial status %s after a current lifecycle event", async outcome => {
    const waiting = deferred<Awaited<ReturnType<AiApi["status"]>>>(); vi.mocked(api.status).mockReturnValue(waiting.promise);
    await renderChat();
    await act(async () => notify({ type: "status", status: engineStatus(["high"]), sequence: 20 }));
    await act(async () => { if (outcome === "resolve") waiting.resolve({ ...engineStatus(), configured: false }); else waiting.reject(Error("过期的状态读取失败")); });
    expect(host.querySelector('[aria-label="推理强度"]')).not.toBeNull(); expect(button("发送").disabled).toBe(false);
    expect(host.textContent).not.toContain("过期的状态读取失败"); expect(api.status).toHaveBeenCalledTimes(1);
  });
  it("preserves supported choices, resets removed choices, and ignores out-of-order global status events", async () => {
    await renderChat();
    await act(async () => notify({ type: "status", status: engineStatus(["medium", "high"]), sequence: 30 }));
    act(() => input('[aria-label="推理强度"]', "high"));
    await act(async () => notify({ type: "status", status: { ...engineStatus(["high"]), modelVerified: true }, sequence: 31 }));
    expect(host.querySelector<HTMLSelectElement>('[aria-label="推理强度"]')!.value).toBe("high");
    await act(async () => notify({ type: "status", status: engineStatus(["medium"]), sequence: 32 }));
    expect(host.querySelector<HTMLSelectElement>('[aria-label="推理强度"]')!.value).toBe("");
    await act(async () => notify({ type: "status", status: engineStatus(["high"]), sequence: 31 }));
    expect([...host.querySelector<HTMLSelectElement>('[aria-label="推理强度"]')!.options].map(option => option.value)).toEqual(["", "medium"]);
    await act(async () => button("发送").click());
    expect(api.send).toHaveBeenCalledExactlyOnceWith({ conversationId: first.id, text: first.draft, attachmentIds: [] });
    expect(api.status).toHaveBeenCalledTimes(1);
  });
  it("clears capabilities after an idle engine exit even when another conversation is selected", async () => {
    await renderChat();
    await act(async () => notify({ type: "status", status: engineStatus(["high"]), sequence: 40 }));
    await act(async () => button("另一段创作").click());
    act(() => input("#ai-director-prompt", "切换后继续写，不能被状态覆盖"));
    await act(async () => notify({ type: "status", status: { ...engineStatus(), running: false }, sequence: 41 }));
    expect(host.querySelector('[aria-label="推理强度"]')).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("切换后继续写，不能被状态覆盖");
    expect(host.querySelector('[title="重命名导演对话"]')!.textContent).toBe("另一段创作");
    expect(api.send).not.toHaveBeenCalled(); expect(api.retryReply).not.toHaveBeenCalled();
  });
  it("disables explicit compaction until this conversation has native history", async () => {
    await renderChat(); expect(button("整理上下文").disabled).toBe(true); expect(api.compactContext).not.toHaveBeenCalled();
  });
  it("flushes its draft once, prevents duplicate compaction and preserves text edited while waiting", async () => {
    records[0].conversation.engineThreadId = "native-original"; records[0].generationPlan = { ...planFixture(), conversationId: "first" };
    const pending = deferred<void>(); vi.mocked(api.compactContext).mockReturnValue(pending.promise); await renderChat();
    act(() => input("#ai-director-prompt", "  整理前草稿\n"));
    await act(async () => { button("整理上下文").click(); button("整理上下文").click(); });
    expect(api.compactContext).toHaveBeenCalledExactlyOnceWith("first", true); expect(records[0].conversation.draft).toBe("  整理前草稿\n");
    expect(button("整理上下文").disabled).toBe(true); expect(button("停止")).toBeDefined();
    act(() => input("#ai-director-prompt", "等待整理时继续写，不应被旧快照覆盖"));
    await act(async () => pending.resolve());
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("等待整理时继续写，不应被旧快照覆盖");
    expect(api.send).not.toHaveBeenCalled(); expect(api.retryReply).not.toHaveBeenCalled(); expect(api.addAttachments).not.toHaveBeenCalled();
  });
  it("does not offer ordinary reply retry for failed or interrupted maintenance", async () => {
    records[0].conversation.engineThreadId = "native-original";
    records[0].messages = [{ id: "maintenance", conversationId: "first", role: "assistant", operation: "context-compaction", status: "failed", text: "整理回执未明，不自动重试", createdAt: "" }];
    await renderChat(); expect(host.textContent).toContain("上下文整理"); expect(button("重试回复")).toBeUndefined();
    await act(async () => notify({ type: "message", message: { ...records[0].messages[0], id: "maintenance-next", status: "interrupted" } }));
    expect(button("重试回复")).toBeUndefined(); expect(api.retryReply).not.toHaveBeenCalled();
  });
  it("reports compaction failure without clearing the composer or retrying", async () => {
    records[0].conversation.engineThreadId = "native-original"; vi.mocked(api.compactContext).mockRejectedValue(Error("回执未知，不自动重试"));
    await renderChat(); await act(async () => button("整理上下文").click()); expect(host.textContent).toContain("回执未知");
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft); expect(api.compactContext).toHaveBeenCalledTimes(1); expect(api.send).not.toHaveBeenCalled();
  });
  it("restores an old remembered conversation outside the first history page without reading all drafts", async () => {
    const old = { ...first, id: "old-chat", title: "最早的创作", draft: "最早但不能丢的草稿" };
    records.push({ conversation: old, messages: [] }); localStorage.setItem("xinying:ai-conversation", old.id);
    api.conversationHistory = vi.fn().mockResolvedValue({ items: [first], nextCursor: null });
    await renderChat();
    expect(host.querySelector('[title="重命名导演对话"]')!.textContent).toBe(old.title);
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(old.draft);
    expect(host.querySelector(".ai-conversation-current")!.textContent).toContain(old.title);
    expect(api.conversations).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("appends one requested history page and saves the outgoing composer before opening an older result", async () => {
    const cursor = { updatedAt: "2026-11-28T00:00:00.000Z", id: "anchor", query: "" }, wait = deferred<AiConversationHistoryPage>();
    records.push({ conversation: { ...first, id: "old-chat", title: "更早的创作", draft: "旧对话草稿" }, messages: [] });
    api.conversationHistory = vi.fn().mockResolvedValueOnce({ items: [first], nextCursor: cursor }).mockImplementationOnce(() => wait.promise);
    await renderChat();
    await act(async () => { button("加载更早的对话").click(); button("加载更早的对话").click(); });
    expect(api.conversationHistory).toHaveBeenCalledTimes(2); expect(api.conversationHistory).toHaveBeenLastCalledWith({ query: "", cursor });
    act(() => input("#ai-director-prompt", "翻历史时继续写的草稿"));
    await act(async () => wait.resolve({ items: [first, records[2].conversation], nextCursor: null }));
    expect([...host.querySelectorAll(".ai-conversation-items .ai-conversation-open")].map(node => node.textContent)).toEqual([first.title, "更早的创作"]);
    await act(async () => button("更早的创作").click());
    expect(records[0].conversation.draft).toBe("翻历史时继续写的草稿");
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("旧对话草稿"); expect(api.send).not.toHaveBeenCalled();
  });
  it("ignores stale title-search pages and errors without switching chats or overwriting the composer", async () => {
    await renderChat(); const older = deferred<AiConversationHistoryPage>(), newer = deferred<AiConversationHistoryPage>();
    api.conversationHistory = vi.fn().mockImplementationOnce(() => older.promise).mockImplementationOnce(() => newer.promise);
    act(() => input("#ai-director-prompt", "搜索期间保留原草稿"));
    act(() => input('[aria-label="按标题搜索 AI 对话"]', "较早条件"));
    act(() => input('[aria-label="按标题搜索 AI 对话"]', "最新条件"));
    await act(async () => newer.resolve({ items: [{ ...first, id: "latest-result", title: "最新结果" }], nextCursor: null }));
    await act(async () => older.reject(Error("过时搜索失败")));
    expect([...host.querySelectorAll(".ai-conversation-items .ai-conversation-open")].map(node => node.textContent)).toEqual(["最新结果"]); expect(host.textContent).not.toContain("过时搜索失败");
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("搜索期间保留原草稿");
    expect(host.querySelector('[title="重命名导演对话"]')!.textContent).toBe(first.title);
    expect(api.conversation).toHaveBeenCalledTimes(1); expect(api.send).not.toHaveBeenCalled();
  });
  it("does not append an old pagination receipt to a new query", async () => {
    const wait = deferred<AiConversationHistoryPage>(), cursor = { updatedAt: "2026-11-28T00:00:00.000Z", id: "anchor", query: "" };
    api.conversationHistory = vi.fn().mockResolvedValueOnce({ items: [first], nextCursor: cursor }).mockImplementationOnce(() => wait.promise)
      .mockResolvedValueOnce({ items: [{ ...first, id: "new-result", title: "查找结果" }], nextCursor: null });
    await renderChat(); await act(async () => button("加载更早的对话").click());
    act(() => input('[aria-label="按标题搜索 AI 对话"]', "查找")); await settle();
    await act(async () => wait.resolve({ items: [{ ...first, id: "stale", title: "过时的旧页" }], nextCursor: cursor }));
    expect([...host.querySelectorAll(".ai-conversation-items .ai-conversation-open")].map(node => node.textContent)).toEqual(["查找结果"]); expect(button("加载更早的对话")).toBeUndefined();
  });
  it("keeps the selected old chat available when search is empty, and clearing search does not replace its draft", async () => {
    await renderChat(); act(() => input("#ai-director-prompt", "  未发送的新内容\n"));
    api.conversationHistory = vi.fn().mockResolvedValueOnce({ items: [], nextCursor: null }).mockResolvedValueOnce({ items: [first], nextCursor: null });
    act(() => input('[aria-label="按标题搜索 AI 对话"]', "不存在")); await settle();
    expect(host.textContent).toContain("没有匹配的对话标题"); expect(host.querySelector(".ai-conversation-current")!.textContent).toContain(first.title);
    await act(async () => button("清除搜索").click());
    expect(host.querySelector<HTMLInputElement>('[aria-label="按标题搜索 AI 对话"]')!.value).toBe("");
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("  未发送的新内容\n"); expect(api.send).not.toHaveBeenCalled();
  });
  it("restores remembered content even if the history list fails, and retrying is read-only", async () => {
    localStorage.setItem("xinying:ai-conversation", "second"); api.conversationHistory = vi.fn().mockRejectedValueOnce(Error("列表暂时读取失败"))
      .mockResolvedValueOnce({ items: [first], nextCursor: null });
    await renderChat(); expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("第二段草稿");
    expect(host.textContent).toContain("列表暂时读取失败"); await act(async () => button("重试加载对话").click());
    expect(host.textContent).not.toContain("列表暂时读取失败"); expect(api.conversation).toHaveBeenCalledExactlyOnceWith("second");
    expect(api.send).not.toHaveBeenCalled(); expect(api.updateConversation).not.toHaveBeenCalled();
  });
  it("opens history independently of the right workspace without changing the active conversation", async () => {
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    expect(host.querySelector('.ai-workspace[data-dock-open="true"]')).not.toBeNull(); await act(async () => button("对话历史").click());
    expect(host.querySelector('.ai-workspace[data-dock-open="true"]')).not.toBeNull(); expect(document.activeElement).toBe(host.querySelector('[aria-label="按标题搜索 AI 对话"]'));
    expect(host.querySelector('[title="重命名导演对话"]')!.textContent).toBe(first.title); expect(api.send).not.toHaveBeenCalled();
  });
  it("refetches an overlapping search after rename and rejects the page captured before the title write", async () => {
    await renderChat(); act(() => host.querySelector<HTMLButtonElement>('[title="重命名导演对话"]')!.click());
    act(() => input("#ai-conversation-name", "改名后的宣传片"));
    const old = deferred<AiConversationHistoryPage>();
    api.conversationHistory = vi.fn().mockImplementationOnce(() => old.promise)
      .mockResolvedValueOnce({ items: [{ ...first, title: "改名后的宣传片" }, records[1].conversation], nextCursor: null });
    act(() => input('[aria-label="按标题搜索 AI 对话"]', "片"));
    await act(async () => button("保存名称").click());
    await act(async () => old.resolve({ items: [{ ...first, id: "stale-result", title: "写入前的旧查询" }], nextCursor: null }));
    expect(api.conversationHistory).toHaveBeenCalledTimes(2);
    expect([...host.querySelectorAll(".ai-conversation-items .ai-conversation-open")].map(node => node.textContent)).toEqual(["改名后的宣传片", "另一段创作"]);
    expect(host.textContent).not.toContain("写入前的旧查询"); expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft);
  });
  it.each(["failed", "interrupted"] as const)("offers an explicit answer-only retry for the latest %s reply without sending the composer", async status => {
    records[0].messages = [{ id: "failed-reply", conversationId: "first", role: "assistant", text: "原先未完成的回复", status, createdAt: "" }];
    records[0].conversation.draftAttachments = [{ id: "next-file", path: "next.png", name: "下一条附件.png", kind: "image", size: 1, sourceVersion: "unchanged" }];
    await renderChat(); act(() => input("#ai-director-prompt", "  下一条草稿\n不能消失。  "));
    const waiting = deferred<void>(); api.retryReply = vi.fn(() => waiting.promise);
    await act(async () => { button("重试回复").click(); button("重试回复").click(); });
    expect(api.retryReply).toHaveBeenCalledExactlyOnceWith("first", "failed-reply"); expect(api.send).not.toHaveBeenCalled();
    expect(host.textContent).toContain("可能产生模型 API 费用");
    await act(async () => waiting.resolve());
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("  下一条草稿\n不能消失。  ");
    expect(host.textContent).toContain("原先未完成的回复"); expect(host.querySelector('[aria-label="预览附件 下一条附件.png"]')).not.toBeNull();
  });
  it.each(["completed", "streaming"] as const)("does not offer retry for a %s reply or an older failed reply", async status => {
    records[0].messages = [{ id: "old-failure", conversationId: "first", role: "assistant", text: "较早失败", status: "failed", createdAt: "" }, { id: "latest", conversationId: "first", role: "assistant", text: "新回复", status, createdAt: "" }];
    await renderChat(); expect(button("重试回复")).toBeUndefined(); expect(api.retryReply).not.toHaveBeenCalled();
  });
  it("does not let a background result card mask a failed reply retry or overwrite the live reply stage", async () => {
    records[0].messages = [{ id: "failed-reply", conversationId: "first", role: "assistant", text: "原先未完成", status: "failed", createdAt: "" }];
    await renderChat();
    act(() => notify({ type: "stage", conversationId: "first", label: "正在分析新一轮资料" }));
    act(() => notify({ type: "message", message: { id: "card", conversationId: "first", role: "assistant", text: "", status: "completed", createdAt: "", operation: "generation-delivery",
      generationDelivery: { submissionId: "submission", revision: 1, mediaKind: "image", status: "generating", jobs: [], results: [] } } }));
    expect(host.textContent).toContain("正在分析新一轮资料"); expect(button("重试回复")).toBeTruthy();
  });
  it("does not save an already-persisted next draft again when a reply-only retry receipt arrives", async () => {
    records[0].messages = [{ id: "failed-reply", conversationId: "first", role: "assistant", text: "保留的失败回复", status: "failed", createdAt: "" }];
    records[0].conversation.draftVersion = "original-version";
    const waiting = deferred<void>(); api.retryReply = vi.fn(() => waiting.promise);
    let writes = 0;
    api.updateConversation = vi.fn(async (id, update) => {
      const record = records.find(item => item.conversation.id === id)!;
      record.conversation = { ...record.conversation, ...update, ...(Object.hasOwn(update, "draft") ? { draftVersion: `saved-${++writes}` } : {}) };
      return structuredClone(record.conversation);
    });
    await renderChat(); await act(async () => button("重试回复").click());
    const next = "  重试期间已保存的下一条\n末尾空白保留。  "; act(() => input("#ai-director-prompt", next));
    await act(async () => flushQuitDrafts()); const version = records[0].conversation.draftVersion;
    expect(writes).toBe(1); await act(async () => waiting.resolve());
    expect(writes).toBe(1); expect(records[0].conversation.draftVersion).toBe(version);
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(next); expect(api.send).not.toHaveBeenCalled();
  });
  it("does not retry after leaving while the prerequisite draft save is pending", async () => {
    records[0].messages = [{ id: "last", conversationId: "first", role: "assistant", text: "未完成", status: "failed", createdAt: "" }];
    await renderChat(); act(() => input("#ai-director-prompt", "退出前的草稿")); const waiting = deferred<AiConversation>();
    api.updateConversation = vi.fn(() => waiting.promise); await act(async () => button("重试回复").click());
    await act(async () => root.render(createElement("p", null, "其他页面"))); await act(async () => waiting.resolve({ ...first, draft: "退出前的草稿" }));
    expect(api.retryReply).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("reports an accepted retry with a failed refresh without dispatching another model request", async () => {
    records[0].messages = [{ id: "last", conversationId: "first", role: "assistant", text: "未完成", status: "interrupted", createdAt: "" }];
    await renderChat(); vi.mocked(api.conversation).mockRejectedValueOnce(Error("本机快照读取失败")); await act(async () => button("重试回复").click());
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("回复请求已接受"); expect(api.retryReply).toHaveBeenCalledTimes(1); expect(api.send).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft);
  });
  it("references conversation media without replacing the composer, title or permission with a stale attachment receipt", async () => {
    records[0].conversation.projectId = "project";
    records[0].conversation.workspace = { ...workspace, mode: "workspace-write" };
    api.conversationMedia = vi.fn().mockResolvedValue({ conversationId: "first", items: [{ messageId: "source", submissionId: "source", resultId: "result", name: "成片.mp4", mediaKind: "video", previewUrl: null, canDownload: true, canReedit: false, createdAt: "" }], total: 1, nextCursor: null });
    api.referenceChatMedia = vi.fn(async id => ({ ...records.find(item => item.conversation.id === id)!.conversation, title: "不能恢复旧名称", workspace: null, draft: "不能恢复旧稿", draftAttachments: [{ id: "copied", path: "C:\\fixture\\project\\成片.mp4", name: "成片.mp4", kind: "video", size: 100, sourceVersion: "b".repeat(64) }] }));
    await renderChat(); act(() => input("#ai-director-prompt", "引用时保留的最新导演提示"));
    await act(async () => button("对话素材").click());
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="引用 成片.mp4"]')!.click());
    expect(api.referenceChatMedia).toHaveBeenCalledWith("first", "source", "result", []);
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("引用时保留的最新导演提示");
    expect(host.querySelector('[title="重命名导演对话"]')!.textContent).toBe("宣传片构思"); expect(host.textContent).not.toContain("不能恢复旧名称");
    expect(host.querySelector('[aria-label="预览附件 成片.mp4"]')).not.toBeNull(); expect(host.textContent).toContain("已加入聊天附件");
    expect(api.send).not.toHaveBeenCalled(); expect(api.configureWorkspace).not.toHaveBeenCalled();
  });
  it("locates media older than the live history, preserving the next draft, plan, and background reply", async () => {
    const latest = { id: "latest", conversationId: "first", role: "assistant" as const, text: "最新聊天消息", status: "completed" as const, createdAt: "" };
    records[0].messages = [latest]; records[0].generationPlan = { ...planFixture(), conversationId: "first" };
    api.conversationMedia = vi.fn().mockResolvedValue({ conversationId: "first", items: [{ messageId: "old", submissionId: "old", resultId: "image", name: "旧图.png", mediaKind: "image", previewUrl: null, canDownload: true, canReedit: true, createdAt: "" }], total: 1, nextCursor: null });
    api.conversationMessages = vi.fn().mockResolvedValue({ conversationId: "first", messages: [{ ...latest, id: "old", text: "这张旧图当时的说明" }], olderCursor: "old", newerCursor: "old" });
    await renderChat(); act(() => input("#ai-director-prompt", "定位时不能丢失的输入")); await act(async () => button("对话素材").click());
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="定位消息 旧图.png"]')!.click());
    expect(api.conversationMessages).toHaveBeenCalledExactlyOnceWith("first", { messageId: "old", direction: "around" });
    expect(host.textContent).toContain("这张旧图当时的说明"); expect(host.querySelector('[data-message-id="latest"]')).toBeNull();
    expect(host.querySelector('[data-message-id="old"]')!.className).toContain("ai-message-located");
    expect(document.activeElement).toBe(host.querySelector('[data-message-id="old"]'));
    act(() => notify({ type: "message", message: { ...latest, id: "stream", text: "后台的新回复", status: "streaming" } }));
    await act(async () => button("返回最新对话").click());
    expect(host.querySelector('[data-message-id="latest"]')).not.toBeNull(); expect(host.textContent).toContain("后台的新回复"); expect(host.querySelector('[data-message-id="old"]')).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("定位时不能丢失的输入");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换生成方案"]')!.click());
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(records[0].generationPlan!.manifest.prompt);
    expect(api.send).not.toHaveBeenCalled(); expect(api.configureWorkspace).not.toHaveBeenCalled();
  });
  it("ignores a late historical-location response after switching director chats", async () => {
    api.conversationMedia = vi.fn(async id => ({ conversationId: id, items: id === "first" ? [{ messageId: "old", submissionId: "old", resultId: "image", name: "旧图.png", mediaKind: "image", previewUrl: null, canDownload: true, canReedit: false, createdAt: "" }] : [], total: id === "first" ? 1 : 0, nextCursor: null }));
    const waiting = deferred<any>(); api.conversationMessages = vi.fn(() => waiting.promise);
    await renderChat(); await act(async () => button("对话素材").click()); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="定位消息 旧图.png"]')!.click());
    await act(async () => button("另一段创作").click());
    await act(async () => waiting.resolve({ conversationId: "first", messages: [{ id: "old", conversationId: "first", role: "assistant", text: "不得串进新对话", status: "completed", createdAt: "" }], olderCursor: null, newerCursor: null }));
    expect(host.textContent).not.toContain("不得串进新对话"); expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("第二段草稿"); expect(host.querySelector('[data-message-id="old"]')).toBeNull();
  });
  it("does not start a conversation-media import after leaving while its prerequisite draft flush is pending", async () => {
    records[0].conversation.projectId = "project"; records[0].conversation.workspace = { ...workspace, mode: "workspace-write" };
    api.conversationMedia = vi.fn().mockResolvedValue({ conversationId: "first", items: [{ messageId: "source", submissionId: "source", resultId: "reference", name: "参考.png", mediaKind: "image", previewUrl: null, canDownload: true, canReedit: true, createdAt: "" }], total: 1, nextCursor: null });
    api.referenceChatMedia = vi.fn(); const saved = deferred<AiConversation>();
    await renderChat(); act(() => input("#ai-director-prompt", "等待保存的导演草稿"));
    api.updateConversation = vi.fn(() => saved.promise);
    await act(async () => button("对话素材").click());
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="引用 参考.png"]')!.click());
    act(() => root.render(createElement("p", {}, "已离开导演")));
    await act(async () => saved.resolve({ ...records[0].conversation, draft: "等待保存的导演草稿" }));
    expect(api.referenceChatMedia).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("flushes the last composer keystroke before the debounce without sending a model request", async () => {
    await renderChat(); act(() => input("#ai-director-prompt", "退出前最后一个字"));
    await act(async () => flushQuitDrafts());
    expect(records[0].conversation.draft).toBe("退出前最后一个字"); expect(api.send).not.toHaveBeenCalled();
  });
  it("keeps the newer AI proposal when an earlier manual save receipt arrives after its event", async () => {
    const initial = { ...planFixture(), conversationId: "first" };
    records[0].generationPlan = initial;
    let finish!: (plan: typeof initial) => void;
    api.saveGenerationPlan = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    await renderChat(); act(() => input('[aria-label="生成方案提示词"]', "正在保存的用户方案"));
    await act(async () => button("保存方案").click());
    const latest = { ...planFixture(3), conversationId: "first" }; latest.manifest.prompt = "后到的新导演方案";
    act(() => notify({ type: "generation-plan", conversationId: "first", plan: latest }));
    const saved = { ...planFixture(2), conversationId: "first" }; saved.manifest.prompt = "正在保存的用户方案";
    await act(async () => finish(saved));
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(latest.manifest.prompt);
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="收起右侧工作区"]')!.click());
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="切换生成方案"]')!.click());
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(latest.manifest.prompt);
    expect(host.querySelector('.ai-generation-plan .ai-state')!.textContent).toBe("版本 3"); expect(api.send).not.toHaveBeenCalled();
  });
  it("blocks a clean draft flush on a save error and preserves the exact input for retry", async () => {
    await renderChat(); act(() => input("#ai-director-prompt", "保存失败也不能丢失"));
    vi.mocked(api.updateConversation).mockRejectedValueOnce(Error("fixture disk failure"));
    await expect(flushQuitDrafts()).rejects.toThrow(/disk failure/);
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("保存失败也不能丢失");
    await act(async () => flushQuitDrafts()); expect(records[0].conversation.draft).toBe("保存失败也不能丢失"); expect(api.send).not.toHaveBeenCalled();
  });
  const renameTrigger = () => host.querySelector<HTMLButtonElement>('[title="重命名导演对话"]')!;
  it.each(["first", "second"])("renames %s from the sidebar menu without changing the active conversation or composer", async id => {
    await renderChat();
    const previousTitle = renameTrigger().textContent;
    const target = records.find(record => record.conversation.id === id)!.conversation;
    act(() => host.querySelector<HTMLElement>(`summary[aria-label="管理对话：${target.title}"]`)!.click());
    act(() => button("重命名").click());
    act(() => input("#ai-history-conversation-name", "从侧栏确认的新名称")); await act(async () => button("保存名称").click());
    expect(api.updateConversation).toHaveBeenCalledWith(id, { title: "从侧栏确认的新名称" });
    expect(renameTrigger().textContent).toBe(id === "first" ? "从侧栏确认的新名称" : previousTitle);
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("保存的草稿");
    expect(host.querySelector("#ai-history-conversation-rename")).toBeNull();
    expect(api.send).not.toHaveBeenCalled(); expect(api.selectGenerationConversation).not.toHaveBeenCalled();
  });
  it("renames in place and restores focus without browser prompt, model call or draft replacement", async () => {
    const prompt = vi.spyOn(window, "prompt").mockImplementation(() => { throw Error("unsupported"); });
    await renderChat(); act(() => renameTrigger().click());
    expect(host.querySelector("#ai-conversation-name")).toBe(document.activeElement);
    act(() => input("#ai-conversation-name", "新片名")); await act(async () => button("保存名称").click());
    expect(api.updateConversation).toHaveBeenCalledWith("first", { title: "新片名" }); expect(renameTrigger().textContent).toBe("新片名");
    expect(host.querySelector("#ai-conversation-rename")).toBeNull(); expect(document.activeElement).toBe(renameTrigger());
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("保存的草稿");
    expect(button("新片名")).toBeTruthy(); expect(api.send).not.toHaveBeenCalled(); expect(api.selectGenerationConversation).not.toHaveBeenCalled(); expect(prompt).not.toHaveBeenCalled();
    act(() => renameTrigger().click()); act(() => input("#ai-conversation-name", "不保存"));
    act(() => host.querySelector("#ai-conversation-name")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(host.querySelector("#ai-conversation-rename")).toBeNull(); expect(renameTrigger().textContent).toBe("新片名"); expect(document.activeElement).toBe(renameTrigger());
  });
  it.each(["resolve", "reject"])("does not replace another chat or close its editor on a late title %s", async outcome => {
    await renderChat(); let finish!: () => void;
    const update = vi.mocked(api.updateConversation).getMockImplementation()!;
    vi.mocked(api.updateConversation).mockImplementation((id, patch) => patch.title ? new Promise((resolve, reject) => { finish = () => outcome === "resolve" ? resolve({ ...records[0].conversation, ...patch }) : reject(Error("旧名称写入失败")); }) : update(id, patch));
    act(() => renameTrigger().click()); act(() => input("#ai-conversation-name", "旧对话的新片名")); await act(async () => button("保存名称").click());
    await act(async () => button("另一段创作").click()); act(() => renameTrigger().click()); act(() => input("#ai-conversation-name", "第二段尚未保存"));
    await act(async () => finish());
    expect(renameTrigger().textContent).toBe("另一段创作"); expect(host.querySelector<HTMLInputElement>("#ai-conversation-name")!.value).toBe("第二段尚未保存");
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("第二段草稿"); expect(host.textContent).not.toContain("旧名称写入失败");
    if (outcome === "resolve") expect(button("旧对话的新片名")).toBeTruthy(); expect(api.send).not.toHaveBeenCalled();
  });
  const execution = (overrides: Partial<AiExecutionRecord> = {}): AiExecutionRecord => ({ id: "reply", conversationId: "first", model: AI_MODEL, revision: 1, status: "completed", startedAt: "2026-11-28T00:00:00Z", updatedAt: "2026-11-28T00:00:01Z", elapsedMs: 1000, stages: [{ name: "agent", elapsedMs: 1000 }], modelRequests: { attempted: 2, completed: 1, failed: 1, interrupted: 0, unknown: 0, pending: 0, elapsedMs: 800, input: { tokens: 100, reportedRequests: 1 }, output: { tokens: 10, reportedRequests: 1 }, cached: { tokens: null, reportedRequests: 0 } }, tools: [], ...overrides });
  it("labels a damaged selected Skill as unavailable rather than merely disabled, and allows choosing no Skill", async () => {
    vi.mocked(api.skills).mockResolvedValueOnce([{ name: "seedance-20", enabled: false, missingReferences: [], loadError: "损坏" } as unknown as AiSkill]);
    await renderChat(); const option = host.querySelector<HTMLOptionElement>('option[value="seedance-20"]')!;
    expect(option.disabled).toBe(true); expect(option.textContent).toContain("文件不可用，请在设置修复");
    await act(async () => input('[aria-label="本次对话 Skill"]', "__none")); expect(api.updateConversation).toHaveBeenCalledWith("first", { skillName: null });
    expect(api.send).not.toHaveBeenCalled();
  });
  it("loads durable execution details collapsed, reports partial/unknown usage and keeps them out of the composer", async () => {
    records[0].messages = [{ id: "reply", conversationId: "first", role: "assistant", text: "导演方案", status: "completed", createdAt: "" }]; records[0].executions = [execution()];
    await renderChat(); const details = host.querySelector<HTMLDetailsElement>(".ai-message .ai-execution-details")!;
    expect(details.open).toBe(false); expect(details.textContent).toContain("100（部分：1/2 次请求）"); expect(details.textContent).toContain("未返回用量");
    expect(details.getAttribute("aria-live")).toBe("off"); expect(host.querySelector(".ai-composer")!.textContent).not.toContain("Token");
    expect(api.send).not.toHaveBeenCalled();
  });
  it("ignores older revisions and another conversation's execution events", async () => {
    records[0].executions = [execution({ revision: 3 })]; await renderChat();
    act(() => notify({ type: "execution", conversationId: "first", execution: execution({ revision: 2, status: "running" }) }));
    expect(host.querySelector(".ai-execution-details > summary")!.textContent).toContain("已完成");
    act(() => notify({ type: "execution", conversationId: "second", execution: execution({ id: "other", conversationId: "second" }) }));
    expect(host.querySelectorAll(".ai-execution-details")).toHaveLength(1);
    act(() => notify({ type: "execution", conversationId: "first", execution: execution({ revision: 4, status: "interrupted", recovered: true }) }));
    expect(host.querySelector(".ai-execution-details")!.textContent).toContain("上次运行中断"); expect(api.send).not.toHaveBeenCalled();
  });
  it("shows failed preparation without inventing an assistant message or a zero-cost success", async () => {
    records[0].executions = [execution({ status: "failed" })]; await renderChat();
    expect(host.querySelectorAll(".ai-message")).toHaveLength(0); expect(host.querySelector(".ai-chat-empty")).toBeNull();
    expect(host.querySelector(".ai-execution-details > summary")!.textContent).toContain("未完成");
    expect(host.querySelector(".ai-execution-details")!.textContent).toContain("未返回的用量不是零消耗");
  });
  it("restores the saved draft and Skill, persists no-Skill selection and flushes before switching", async () => {
    await renderChat();
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("保存的草稿");
    expect(host.querySelector<HTMLSelectElement>('[aria-label="本次对话 Skill"]')!.value).toBe("seedance-20");
    await act(async () => input('[aria-label="本次对话 Skill"]', "__none"));
    expect(api.updateConversation).toHaveBeenCalledWith("first", { skillName: null });
    act(() => input("textarea", "刚输入的新提示词"));
    await act(async () => button("另一段创作").click());
    expect(api.updateConversation).toHaveBeenCalledWith("first", { draft: "刚输入的新提示词" });
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("第二段草稿");
    await act(async () => button("宣传片构思").click());
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("刚输入的新提示词");
    expect(host.querySelector<HTMLSelectElement>('[aria-label="本次对话 Skill"]')!.value).toBe("__none");
    expect(api.send).not.toHaveBeenCalled();
  });
  it("keeps typed text and the current conversation when draft persistence fails", async () => {
    await renderChat(); act(() => input("textarea", "这段不能丢"));
    vi.mocked(api.updateConversation).mockRejectedValueOnce(new Error("草稿写入失败"));
    await act(async () => button("另一段创作").click());
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("这段不能丢");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("草稿写入失败");
    await act(async () => button("另一段创作").click());
    expect(records[0].conversation.draft).toBe("这段不能丢");
  });
  it("persists both chats when the outgoing composer changes during a slow conversation read", async () => {
    await renderChat(); const waiting = deferred<AiConversationDetail>();
    const read = vi.mocked(api.conversation).getMockImplementation()!;
    vi.mocked(api.conversation).mockImplementationOnce(() => waiting.promise);
    await act(async () => button("另一段创作").click());
    act(() => input("#ai-director-prompt", "切换等待期间补完的第一段\n  保留空格"));
    await act(async () => waiting.resolve(structuredClone(records[1])));
    act(() => input("#ai-director-prompt", "第二段继续输入"));
    await act(async () => flushQuitDrafts());
    expect(records[0].conversation.draft).toBe("切换等待期间补完的第一段\n  保留空格");
    expect(records[1].conversation.draft).toBe("第二段继续输入");
    vi.mocked(api.conversation).mockImplementation(read);
    await act(async () => button("宣传片构思").click());
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(records[0].conversation.draft);
    expect(api.send).not.toHaveBeenCalled();
  });
  it("does not overwrite newer input with a delayed reload of the same conversation", async () => {
    await renderChat(); const waiting = deferred<AiConversationDetail>(), snapshot = structuredClone(records[0]);
    vi.mocked(api.conversation).mockImplementationOnce(() => waiting.promise);
    await act(async () => button("宣传片构思").click());
    act(() => input("#ai-director-prompt", "等待回读期间继续写的新草稿"));
    await act(async () => flushQuitDrafts());
    await act(async () => waiting.resolve(snapshot));
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("等待回读期间继续写的新草稿");
    await act(async () => flushQuitDrafts()); expect(records[0].conversation.draft).toBe("等待回读期间继续写的新草稿");
  });
  it.each(["streaming", "completed"] as const)("keeps a newer %s reply when rereading the selected chat", async status => {
    const reply = { id: "navigation-reply", conversationId: "first", role: "assistant" as const, text: "已写", status: "streaming" as const, createdAt: "" };
    records[0].messages = [reply]; Object.assign(records[0], { eventSequence: 10 });
    await renderChat(); const waiting = deferred<AiConversationDetail>(), snapshot = structuredClone(records[0]);
    vi.mocked(api.conversation).mockImplementationOnce(() => waiting.promise);
    await act(async () => button("宣传片构思").click());
    act(() => notify({ type: "delta", conversationId: "first", messageId: reply.id, text: "入的新字", offset: 2, sequence: 11 } as AiEvent));
    if (status === "completed") act(() => notify({ type: "message", message: { ...reply, text: "已写入的新字", status }, sequence: 12 } as AiEvent));
    await act(async () => waiting.resolve(snapshot));
    expect(host.querySelector(".ai-transcript")!.textContent).toContain("已写入的新字");
    expect(Boolean(button("停止"))).toBe(status === "streaming"); expect(api.send).not.toHaveBeenCalled();
  });
  it("replays the destination's completed reply, plan and execution that arrived while its local read was pending", async () => {
    const reply = { id: "background-reply", conversationId: "second", role: "assistant" as const, text: "目标", status: "streaming" as const, createdAt: "" };
    records[1].messages = [reply]; Object.assign(records[1], { eventSequence: 20 });
    await renderChat(); const waiting = deferred<AiConversationDetail>(), snapshot = structuredClone(records[1]);
    vi.mocked(api.conversation).mockImplementationOnce(() => waiting.promise);
    await act(async () => button("另一段创作").click());
    const plan = { ...planFixture(3), conversationId: "second" }; plan.manifest.prompt = "后台完成的新方案";
    act(() => {
      notify({ type: "delta", conversationId: "second", messageId: reply.id, text: "对话完整回复", offset: 2, sequence: 21 } as AiEvent);
      notify({ type: "message", message: { ...reply, text: "目标对话完整回复", status: "completed" }, sequence: 22 } as AiEvent);
      notify({ type: "generation-plan", conversationId: "second", plan, sequence: 23 } as AiEvent);
      notify({ type: "execution", conversationId: "second", execution: execution({ id: reply.id, conversationId: "second", revision: 3 }), sequence: 24 } as AiEvent);
    });
    await act(async () => waiting.resolve(snapshot));
    expect(host.querySelector(".ai-transcript")!.textContent).toContain("目标对话完整回复");
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(plan.manifest.prompt);
    expect(host.querySelector(".ai-execution-details > summary")!.textContent).toContain("已完成");
    expect(Boolean(button("停止"))).toBe(false); expect(api.send).not.toHaveBeenCalled();
  });
  it("deduplicates buffered deltas already included in the snapshot and applies only their missing suffix", async () => {
    const reply = { id: "overlap-reply", conversationId: "second", role: "assistant" as const, text: "", status: "streaming" as const, createdAt: "" };
    records[1].messages = [reply]; Object.assign(records[1], { eventSequence: 30 });
    await renderChat(); const waiting = deferred<AiConversationDetail>(), snapshot = structuredClone(records[1]);
    snapshot.messages[0].text = "前段"; Object.assign(snapshot, { eventSequence: 31 });
    vi.mocked(api.conversation).mockImplementationOnce(() => waiting.promise);
    await act(async () => button("另一段创作").click());
    act(() => {
      notify({ type: "delta", conversationId: "second", messageId: reply.id, text: "前段", offset: 0, sequence: 31 } as AiEvent);
      notify({ type: "delta", conversationId: "second", messageId: reply.id, text: "后段", offset: 2, sequence: 32 } as AiEvent);
    });
    await act(async () => waiting.resolve(snapshot));
    act(() => notify({ type: "delta", conversationId: "second", messageId: reply.id, text: "前段", offset: 0, sequence: 31 } as AiEvent));
    expect(host.querySelector(".ai-transcript .ai-message > div")!.textContent).toBe("前段后段");
    act(() => notify({ type: "delta", conversationId: "second", messageId: reply.id, text: "继续", offset: 4, sequence: 33 } as AiEvent));
    expect(host.querySelector(".ai-transcript .ai-message > div")!.textContent).toBe("前段后段继续");
    expect(api.conversation).toHaveBeenCalledTimes(2); expect(api.send).not.toHaveBeenCalled();
  });
  it("does not roll back a confirmed title or revoked grant when rereading the same conversation", async () => {
    await renderChat(); const waiting = deferred<AiConversationDetail>(), snapshot = structuredClone(records[0]);
    vi.mocked(api.conversation).mockImplementationOnce(() => waiting.promise);
    await act(async () => button("宣传片构思").click());
    act(() => renameTrigger().click()); act(() => input("#ai-conversation-name", "慢回读期间确认的新片名"));
    await act(async () => button("保存名称").click());
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => button("撤销授权").click());
    await act(async () => waiting.resolve(snapshot));
    expect(renameTrigger().textContent).toBe("慢回读期间确认的新片名");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    expect(host.querySelector(".ai-file-list")).toBeNull(); expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("accepts fresh stored metadata when there was no newer local change during the read", async () => {
    await renderChat(); const snapshot = structuredClone(records[0]); snapshot.conversation.title = "后台已保存的新标题";
    vi.mocked(api.conversation).mockResolvedValueOnce(snapshot);
    await act(async () => button("宣传片构思").click());
    expect(renameTrigger().textContent).toBe(snapshot.conversation.title); expect(api.send).not.toHaveBeenCalled();
  });
  it("restores current status/error from the snapshot and ignores older events delivered after navigation", async () => {
    Object.assign(records[1], { eventSequence: 50, activity: { stage: "等待用户核对", error: "已保存的当前错误" } });
    await renderChat(); await act(async () => button("另一段创作").click());
    act(() => {
      notify({ type: "stage", conversationId: "second", label: "旧的连接中", sequence: 49 });
      notify({ type: "error", conversationId: "second", message: "旧的错误", sequence: 48 });
    });
    expect(host.querySelector('.ai-composer-status')!.textContent).toBe("等待用户核对");
    expect(host.querySelector('[role="alert"]')!.textContent).toBe("已保存的当前错误");
    act(() => notify({ type: "stage", conversationId: "second", label: "已核对", sequence: 51 }));
    expect(host.querySelector('.ai-composer-status')!.textContent).toBe("已核对"); expect(api.send).not.toHaveBeenCalled();
  });
  it("discards a superseded navigation's event buffer without changing the newly selected chat", async () => {
    await renderChat(); const waiting = deferred<AiConversationDetail>();
    vi.mocked(api.conversation).mockImplementationOnce(() => waiting.promise);
    await act(async () => button("另一段创作").click());
    act(() => notify({ type: "error", conversationId: "second", message: "过期目标的错误", sequence: 1 }));
    await act(async () => button("宣传片构思").click());
    await act(async () => waiting.resolve(structuredClone(records[1])));
    expect(renameTrigger().textContent).toBe("宣传片构思"); expect(host.textContent).not.toContain("过期目标的错误");
    expect(api.send).not.toHaveBeenCalled();
  });
  it.each([false, true])("bounds pending navigation events and permits only one local recovery read (overflow twice: %s)", async twice => {
    await renderChat(); const firstRead = deferred<AiConversationDetail>(), recovery = deferred<AiConversationDetail>();
    vi.mocked(api.conversation).mockImplementationOnce(() => firstRead.promise).mockImplementationOnce(() => recovery.promise);
    await act(async () => button("另一段创作").click());
    const overflow = () => { for (let index = 0; index < 2049; index++) notify({ type: "stage", conversationId: "second", label: `状态${index}`, sequence: index + 1 }); };
    act(overflow); await act(async () => firstRead.resolve(structuredClone(records[1])));
    expect(api.conversation).toHaveBeenCalledTimes(3);
    if (twice) act(overflow);
    const current = structuredClone(records[1]); Object.assign(current, { eventSequence: 2049, activity: { stage: "本机重新读取完成", error: "" } });
    await act(async () => recovery.resolve(current));
    expect(renameTrigger().textContent).toBe(twice ? "宣传片构思" : "另一段创作");
    if (twice) expect(host.querySelector('[role="alert"]')!.textContent).toContain("不会重新发送");
    else expect(host.querySelector('.ai-composer-status')!.textContent).toBe("本机重新读取完成");
    expect(api.conversation).toHaveBeenCalledTimes(3); expect(api.send).not.toHaveBeenCalled(); expect(api.updateConversation).not.toHaveBeenCalled();
  });
  it("does not leave the current chat if persisting its late edits fails after the destination read", async () => {
    await renderChat(); const waiting = deferred<AiConversationDetail>();
    vi.mocked(api.conversation).mockImplementationOnce(() => waiting.promise);
    await act(async () => button("另一段创作").click());
    act(() => input("#ai-director-prompt", "切换前必须保存的最后输入"));
    vi.mocked(api.updateConversation).mockRejectedValueOnce(Error("最后输入保存失败"));
    await act(async () => waiting.resolve(structuredClone(records[1])));
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("切换前必须保存的最后输入");
    expect(host.querySelector('[title="重命名导演对话"]')!.textContent).toBe("宣传片构思");
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("最后输入保存失败");
    await act(async () => flushQuitDrafts()); expect(records[0].conversation.draft).toBe("切换前必须保存的最后输入");
  });
  it("waits for the latest keystroke when a draft flush is already in flight", async () => {
    await renderChat(); const waiting = deferred<void>(); const update = vi.mocked(api.updateConversation).getMockImplementation()!;
    vi.mocked(api.updateConversation).mockImplementationOnce(async (id, patch) => { await waiting.promise; return update(id, patch); });
    act(() => input("#ai-director-prompt", "写入中的旧稿"));
    let flushing!: Promise<void>; await act(async () => { flushing = flushQuitDrafts(); });
    act(() => input("#ai-director-prompt", "写入期间补上的最后一个字"));
    await act(async () => { waiting.resolve(); await flushing; });
    expect(records[0].conversation.draft).toBe("写入期间补上的最后一个字");
    expect(api.send).not.toHaveBeenCalled();
  });
  it("applies only Skill metadata from a delayed receipt, retaining newer attachments, grants and input", async () => {
    await renderChat(); const waiting = deferred<AiConversation>(); const update = vi.mocked(api.updateConversation).getMockImplementation()!;
    vi.mocked(api.updateConversation).mockImplementation(async (id, patch) => {
      const saved = await update(id, patch); return "skillName" in patch ? waiting.promise : saved;
    });
    await act(async () => input('[aria-label="本次对话 Skill"]', "__none"));
    const oldReceipt = structuredClone(records[0].conversation);
    act(() => input("#ai-director-prompt", "选择 Skill 后继续写的提示词"));
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [new File(["fixture"], "script.txt")] } });
    await act(async () => host.querySelector(".ai-composer")!.dispatchEvent(drop));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => button("撤销授权").click());
    await act(async () => waiting.resolve(oldReceipt));
    expect(host.querySelector('[aria-label="待发送附件"]')?.textContent).toContain("script.txt");
    expect(host.querySelector(".ai-file-list")).toBeNull();
    expect(button("撤销授权")).toBeUndefined();
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("选择 Skill 后继续写的提示词");
    expect(host.querySelector<HTMLSelectElement>('[aria-label="本次对话 Skill"]')!.value).toBe("__none");
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it.each(["title", "skill", "attachment", "workspace"] as const)("a delayed target selection cannot rewind newer %s metadata", async field => {
    const waiting = deferred<AiGenerationTargetState>(); let receipt!: AiGenerationTargetState;
    const target = { ...planFixture().target, localProjectId: "project-next", name: "另一个生成项目" };
    const stale = structuredClone(records[0].conversation);
    api.followGenerationTarget = vi.fn(async id => {
      const record = records.find(item => item.conversation.id === id)!;
      record.conversation = { ...record.conversation, projectId: target.localProjectId, generationTarget: target, targetRevision: 1 };
      receipt = { conversation: { ...stale, projectId: target.localProjectId, generationTarget: target, targetRevision: 1 }, target, workbenchTarget: target, matchesWorkbench: true, revision: 1, projects: [], pendingCreation: null };
      return waiting.promise;
    });
    await renderChat();
    act(() => input("#ai-director-prompt", "切换项目期间继续写的下一条提示词"));
    if (field === "title") {
      act(() => renameTrigger().click()); act(() => input("#ai-conversation-name", "项目切换后确认的新片名"));
      await act(async () => button("保存名称").click());
    } else if (field === "skill") await act(async () => input('[aria-label="本次对话 Skill"]', "__none"));
    else if (field === "attachment") {
      const drop = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(drop, "dataTransfer", { value: { files: [new File(["fixture"], "script.txt")] } });
      await act(async () => host.querySelector(".ai-composer")!.dispatchEvent(drop));
    } else {
      act(() => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
      await act(async () => button("撤销授权").click());
    }
    await act(async () => root.render(createElement(AiDirectorPage, { projectId: target.localProjectId, sharedTargetActive: true,
      projectBinding: JSON.stringify([target.platformUrl, target.workspaceId, target.catalogProjectId]), onSettings: vi.fn() })));
    await act(async () => waiting.resolve(receipt));
    if (field === "title") expect(renameTrigger().textContent).toBe("项目切换后确认的新片名");
    if (field === "skill") expect(host.querySelector<HTMLSelectElement>('[aria-label="本次对话 Skill"]')!.value).toBe("__none");
    if (field === "attachment") expect(host.querySelector('[aria-label="待发送附件"]')?.textContent).toContain("script.txt");
    if (field === "workspace") { expect(host.querySelector(".ai-file-list")).toBeNull(); expect(button("撤销授权")).toBeUndefined(); }
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("切换项目期间继续写的下一条提示词");
    expect(host.textContent).toContain("另一个生成项目"); expect(host.querySelector('[aria-label="AI 导演目标项目"]')).toBeNull();
    expect(records[0].conversation.projectId).toBe("project-next"); expect(api.send).not.toHaveBeenCalled();
  });
  it.each(["resolve", "reject"])("ignores an old chat's late Skill %s after switching", async outcome => {
    await renderChat(); const waiting = deferred<AiConversation>();
    vi.mocked(api.updateConversation).mockImplementationOnce(() => waiting.promise);
    await act(async () => input('[aria-label="本次对话 Skill"]', "__none"));
    await act(async () => button("另一段创作").click());
    act(() => input("#ai-director-prompt", "第二段不能被旧 Skill 干扰"));
    await act(async () => outcome === "resolve" ? waiting.resolve({ ...first, skillName: null }) : waiting.reject(Error("旧 Skill 保存失败")));
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("第二段不能被旧 Skill 干扰");
    expect(host.textContent).not.toContain("旧 Skill 保存失败"); expect(api.send).not.toHaveBeenCalled();
  });
  it.each(["resolve", "reject"])("ignores an older Skill %s after the latest selection is saved", async outcome => {
    await renderChat(); const waiting = deferred<AiConversation>(); const update = vi.mocked(api.updateConversation).getMockImplementation()!;
    let oldReceipt!: AiConversation;
    vi.mocked(api.updateConversation).mockImplementationOnce(async (id, patch) => { oldReceipt = await update(id, patch); return waiting.promise; });
    await act(async () => input('[aria-label="本次对话 Skill"]', "__none"));
    await act(async () => input('[aria-label="本次对话 Skill"]', "seedance-20"));
    await act(async () => outcome === "resolve" ? waiting.resolve(oldReceipt) : waiting.reject(Error("更早的 Skill 请求失败")));
    expect(host.querySelector<HTMLSelectElement>('[aria-label="本次对话 Skill"]')!.value).toBe("seedance-20");
    expect(records[0].conversation.skillName).toBe("seedance-20");
    expect(host.textContent).not.toContain("更早的 Skill 请求失败"); expect(api.send).not.toHaveBeenCalled();
  });
  it("reconciles the saved Skill without retrying when the latest selection fails after an earlier commit", async () => {
    await renderChat(); const waiting = deferred<AiConversation>(); const update = vi.mocked(api.updateConversation).getMockImplementation()!;
    let oldReceipt!: AiConversation;
    vi.mocked(api.updateConversation).mockImplementationOnce(async (id, patch) => { oldReceipt = await update(id, patch); return waiting.promise; });
    await act(async () => input('[aria-label="本次对话 Skill"]', "__none"));
    vi.mocked(api.updateConversation).mockRejectedValueOnce(Error("最新 Skill 保存失败"));
    await act(async () => input('[aria-label="本次对话 Skill"]', ""));
    await act(async () => waiting.resolve(oldReceipt));
    expect(host.querySelector<HTMLSelectElement>('[aria-label="本次对话 Skill"]')!.value).toBe("__none");
    expect(records[0].conversation.skillName).toBeNull(); expect(host.textContent).toContain("最新 Skill 保存失败");
    expect(api.updateConversation).toHaveBeenCalledTimes(2); expect(api.send).not.toHaveBeenCalled();
  });
  it("keeps a newer title when an attachment receipt arrives after renaming", async () => {
    await renderChat(); const waiting = deferred<AiConversation | null>(); const add = vi.mocked(api.addAttachments).getMockImplementation()!;
    let receipt!: AiConversation | null;
    vi.mocked(api.addAttachments).mockImplementationOnce(async (id, paths) => { receipt = await add(id, paths); return waiting.promise; });
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [new File(["fixture"], "script.txt")] } });
    await act(async () => host.querySelector(".ai-composer")!.dispatchEvent(drop));
    act(() => renameTrigger().click()); act(() => input("#ai-conversation-name", "选附件期间确认的新名称"));
    await act(async () => button("保存名称").click()); await act(async () => waiting.resolve(receipt));
    expect(renameTrigger().textContent).toBe("选附件期间确认的新名称");
    expect(host.querySelector('[aria-label="待发送附件"]')?.textContent).toContain("script.txt");
    expect(records[0].conversation.title).toBe("选附件期间确认的新名称"); expect(api.send).not.toHaveBeenCalled();
  });
  it("keeps a deliberately retyped identical next message after the earlier send is accepted", async () => {
    await renderChat(); const waiting = deferred<void>();
    vi.mocked(api.send).mockImplementationOnce(async () => { await waiting.promise; records[0].conversation.draft = ""; });
    act(() => input("#ai-director-prompt", "请继续这个镜头"));
    await act(async () => button("发送").click());
    act(() => input("#ai-director-prompt", "")); act(() => input("#ai-director-prompt", "请继续这个镜头"));
    await act(async () => flushQuitDrafts());
    await act(async () => waiting.resolve());
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("请继续这个镜头");
    await act(async () => flushQuitDrafts()); expect(records[0].conversation.draft).toBe("请继续这个镜头");
    expect(api.send).toHaveBeenCalledOnce();
  });
  it("admits only one send from same-render duplicate submit events", async () => {
    await renderChat(); const waiting = deferred<void>(); vi.mocked(api.send).mockImplementation(() => waiting.promise);
    await act(async () => {
      const form = host.querySelector(".ai-composer")!;
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const attempts = vi.mocked(api.send).mock.calls.length; await act(async () => waiting.resolve());
    expect(attempts).toBe(1);
  });
  it.each(["streaming", "completed"] as const)("keeps newer %s reply content and loaded history when the post-send read returns an old snapshot", async status => {
    records[0].messages = [{ id: "earlier", conversationId: "first", role: "user", text: "已经加载的更早历史", status: "completed", createdAt: "" }];
    await renderChat(); const waiting = deferred<AiConversationDetail>();
    vi.mocked(api.send).mockImplementationOnce(async () => {
      const reply = { id: "new-reply", conversationId: "first", role: "assistant" as const, text: "新版导演", status: "streaming" as const, createdAt: "" };
      records[0].messages = [reply]; records[0].conversation.draft = ""; notify({ type: "message", message: reply });
    });
    vi.mocked(api.conversation).mockImplementationOnce(() => waiting.promise);
    await act(async () => button("发送").click()); const snapshot = structuredClone(records[0]);
    act(() => notify({ type: "delta", conversationId: "first", messageId: "new-reply", text: "方案已继续补完" }));
    if (status === "completed") act(() => notify({ type: "message", message: { ...records[0].messages[0], text: "新版导演方案已继续补完", status } }));
    await act(async () => waiting.resolve(snapshot));
    expect(host.querySelector(".ai-transcript")!.textContent).toContain("新版导演方案已继续补完");
    expect(host.querySelector(".ai-transcript")!.textContent).toContain("已经加载的更早历史");
    expect(Boolean(button("停止"))).toBe(status === "streaming"); expect(api.send).toHaveBeenCalledOnce();
  });
  it("does not restore old metadata or permissions from the post-send conversation snapshot", async () => {
    await renderChat(); const waiting = deferred<AiConversationDetail>();
    vi.mocked(api.send).mockImplementationOnce(async () => { records[0].conversation.draft = ""; });
    vi.mocked(api.conversation).mockImplementationOnce(() => waiting.promise);
    await act(async () => button("发送").click()); const snapshot = structuredClone(records[0]);
    act(() => renameTrigger().click()); act(() => input("#ai-conversation-name", "发送后刚确认的新片名"));
    await act(async () => button("保存名称").click());
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => button("撤销授权").click());
    act(() => input("#ai-director-prompt", "发送后继续写的新内容"));
    await act(async () => waiting.resolve(snapshot));
    expect(renameTrigger().textContent).toBe("发送后刚确认的新片名"); expect(host.querySelector(".ai-file-list")).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("发送后继续写的新内容");
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).toHaveBeenCalledOnce();
  });
  it("distinguishes a failed local refresh from an already accepted send without resubmitting", async () => {
    await renderChat(); vi.mocked(api.conversation).mockRejectedValueOnce(Error("本机读取失败"));
    await act(async () => button("发送").click());
    expect(host.querySelector('.ai-composer-status')!.textContent).toContain("回复请求已接受");
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("不要重复发送");
    expect(api.send).toHaveBeenCalledOnce();
  });
  it("takes post-send snapshot activity before discarding older events covered by its watermark", async () => {
    await renderChat(); vi.mocked(api.send).mockImplementationOnce(async () => {
      records[0].messages = [{ id: "quick-reply", conversationId: "first", role: "assistant", text: "已经完成的快速回复", status: "completed", createdAt: "" }];
      records[0].conversation.draft = ""; records[0].eventSequence = 40; records[0].activity = { stage: "回复完成", error: "" };
    });
    await act(async () => button("发送").click());
    act(() => notify({ type: "stage", conversationId: "first", label: "过期的正在连接", sequence: 39 }));
    expect(host.querySelector('.ai-composer-status')!.textContent).toBe("回复完成");
    expect(host.querySelector(".ai-transcript")!.textContent).toContain("已经完成的快速回复"); expect(api.send).toHaveBeenCalledOnce();
  });
  it("clears only the consumed draft after an accepted send with no subsequent edit", async () => {
    await renderChat();
    vi.mocked(api.send).mockImplementationOnce(async () => { records[0].conversation.draft = ""; });
    await act(async () => button("发送").click());
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("");
    await act(async () => flushQuitDrafts()); expect(records[0].conversation.draft).toBe("");
    expect(api.send).toHaveBeenCalledOnce();
  });
  it.each(["streaming", "completed"] as const)("accepts a fresher %s reply snapshot rather than always retaining older visible text", async status => {
    await renderChat();
    vi.mocked(api.send).mockImplementationOnce(async () => {
      const reply = { id: "fresh-reply", conversationId: "first", role: "assistant" as const, text: "完整的新导演方案", status, createdAt: "" };
      records[0].messages = [reply]; records[0].conversation.draft = "";
      notify({ type: "message", message: { ...reply, text: "完整的", status: "streaming" } });
    });
    await act(async () => button("发送").click());
    expect(host.querySelector(".ai-transcript")!.textContent).toContain("完整的新导演方案");
    expect(Boolean(button("停止"))).toBe(status === "streaming"); expect(api.send).toHaveBeenCalledOnce();
  });
  it("releases send admission on failure while keeping the next edited draft for an explicit retry", async () => {
    await renderChat(); const waiting = deferred<void>();
    vi.mocked(api.send).mockImplementationOnce(() => waiting.promise);
    await act(async () => button("发送").click());
    act(() => input("#ai-director-prompt", "下一段不能因失败而丢失"));
    await act(async () => waiting.reject(Error("模型尚未接受请求")));
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe("下一段不能因失败而丢失");
    expect(host.querySelector('[role="alert"]')!.textContent).not.toContain("回复请求已接受");
    await act(async () => button("发送").click());
    expect(api.send).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.send).mock.calls[1][0].text).toBe("下一段不能因失败而丢失");
  });
  it.each(["send", "attachment"] as const)("excludes a same-render competing composer operation after %s admission", async firstOperation => {
    await renderChat(); const sending = deferred<void>(), picking = deferred<AiConversation | null>();
    vi.mocked(api.send).mockImplementationOnce(() => sending.promise);
    vi.mocked(api.pickAttachments).mockImplementationOnce(() => picking.promise);
    const submit = () => host.querySelector(".ai-composer")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(async () => {
      if (firstOperation === "send") { submit(); button("添加文件／图片").click(); }
      else { button("添加文件／图片").click(); submit(); }
    });
    expect(api.send).toHaveBeenCalledTimes(firstOperation === "send" ? 1 : 0);
    expect(api.pickAttachments).toHaveBeenCalledTimes(firstOperation === "attachment" ? 1 : 0);
    await act(async () => { sending.resolve(); picking.resolve(null); });
  });
  it("collapses file access by default; local preview does not grant cloud analysis or send content", async () => {
    await renderChat(); expect(api.listFiles).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    expect(host.querySelector(".ai-file-preview")?.textContent).toContain("仅在本机查看的脚本");
    expect(button("引用到消息").disabled).toBe(false);
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    expect(host.querySelector<HTMLElement>(".ai-director-dock")!.hidden).toBe(true);
    expect(host.querySelector(".ai-file-preview")?.textContent).toContain("仅在本机查看的脚本");
  });
  it("keeps local organization collapsed and read-only until the user enables workspace writing", async () => {
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    expect(host.querySelector<HTMLDetailsElement>(".ai-file-organizer")?.open).toBe(false); expect(api.fileOperations).not.toHaveBeenCalled();
    await act(async () => { const tools = host.querySelector<HTMLDetailsElement>(".ai-file-organizer")!; tools.open = true; tools.dispatchEvent(new Event("toggle")); });
    expect(api.fileOperations).toHaveBeenCalledWith("first"); expect(button("检查并确认操作").disabled).toBe(true); expect(api.organizeFile).not.toHaveBeenCalled();
  });
  it("organizes a previewed local file with an exact version and native-confirmable request, without cloud permission", async () => {
    records[0].conversation.workspace = { ...workspace, mode: "workspace-write" };
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    expect(host.querySelector<HTMLInputElement>('[aria-label="整理源文件路径"]')!.value).toBe(`${workspace.root}\\script.txt`);
    act(() => { input('[aria-label="本地文件操作"]', "rename"); input('[aria-label="整理目标路径"]', `${workspace.root}\\new.txt`); });
    await act(async () => button("检查并确认操作").click());
    expect(api.organizeFile).toHaveBeenCalledWith("first", { requestId: expect.any(String), action: "rename", path: `${workspace.root}\\script.txt`, destination: `${workspace.root}\\new.txt`, expectedVersion: "a".repeat(64) });
    expect(host.textContent).toContain("文件整理已完成"); expect(api.listFiles).toHaveBeenCalledTimes(2); expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("retains a partial operation warning and prevents blind repeat after the preview clears", async () => {
    records[0].conversation.workspace = { ...workspace, mode: "workspace-write" };
    vi.mocked(api.organizeFile).mockImplementation(async (_id, input) => ({ requestId: input.requestId, action: input.action, path: input.path, status: "partial", message: "保留两端，请核对", createdAt: "", updatedAt: "" }));
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    act(() => input('[aria-label="整理目标路径"]', "copy.txt")); await act(async () => button("检查并确认操作").click());
    expect(host.textContent).toContain("部分完成，需核对"); expect(button("检查并确认操作").disabled).toBe(true); expect(api.organizeFile).toHaveBeenCalledOnce();
  });
  it("selects a browsed folder and uses its whole-tree version for native-confirmable organization", async () => {
    records[0].conversation.workspace = { ...workspace, mode: "workspace-write" };
    const folder = `${workspace.root}\\素材`;
    vi.mocked(api.listFiles).mockImplementation(async (_id, candidate) => ({ path: candidate ?? workspace.root, entries: candidate === folder ? [] : [{ path: folder, name: "素材", directory: true, size: 0 }], nextCursor: null }));
    vi.mocked(api.fileInfo).mockResolvedValue({ path: folder, name: "素材", directory: true, size: 0, version: "a".repeat(64), modifiedAt: "" });
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    expect(host.querySelector<HTMLInputElement>('[aria-label="整理源文件路径"]')!.value).toBe(folder);
    act(() => input('[aria-label="整理目标路径"]', `${workspace.root}\\新素材`)); await act(async () => button("检查并确认操作").click());
    expect(api.folderInfo).toHaveBeenCalledWith("first", folder);
    expect(api.organizeFile).toHaveBeenCalledWith("first", expect.objectContaining({ directory: true, path: folder, expectedVersion: "b".repeat(64) }));
    expect(api.readFile).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled(); expect(api.configureWorkspace).not.toHaveBeenCalled();
  });
  it("does not submit a folder when its complete scan is refused", async () => {
    records[0].conversation.workspace = { ...workspace, mode: "workspace-write" };
    vi.mocked(api.fileInfo).mockResolvedValue({ path: `${workspace.root}\\素材`, name: "素材", directory: true, size: 0, version: "a".repeat(64), modifiedAt: "" });
    vi.mocked(api.folderInfo).mockRejectedValue(new Error("文件夹包含敏感文件，整项停止"));
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    act(() => { input('[aria-label="整理源文件路径"]', "素材"); input('[aria-label="整理目标路径"]', "新素材"); });
    await act(async () => button("检查并确认操作").click());
    expect(host.textContent).toContain("敏感文件"); expect(api.organizeFile).not.toHaveBeenCalled();
  });
  it("reconciles a lost reply by its original UUID and refreshes the same receipt, never repeats the mutation", async () => {
    records[0].conversation.workspace = { ...workspace, mode: "workspace-write" }; let receipt: any;
    vi.mocked(api.organizeFile).mockImplementation(async (_id, value) => { receipt = { ...value, status: "running", message: "系统处理中", createdAt: "", updatedAt: "" }; throw new Error("IPC回复丢失"); });
    vi.mocked(api.fileOperations).mockImplementation(async () => receipt ? [receipt] : []);
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    act(() => { input('[aria-label="整理源文件路径"]', "素材.bin"); input('[aria-label="整理目标路径"]', "新素材.bin"); });
    await act(async () => button("检查并确认操作").click());
    expect(api.fileOperations).toHaveBeenCalledWith("first", receipt.requestId); expect(button("检查并确认操作").disabled).toBe(true);
    receipt = { ...receipt, status: "completed", message: "原操作已完成" };
    await act(async () => button("刷新记录").click());
    expect(host.textContent).toContain("原操作已完成"); expect(button("检查并确认操作").disabled).toBe(false); expect(api.organizeFile).toHaveBeenCalledOnce();
  });
  it("offers stop independently of the file-operation lock while preserving the eventual receipt", async () => {
    records[0].conversation.workspace = { ...workspace, mode: "workspace-write" }; let release!: () => void;
    vi.mocked(api.organizeFile).mockImplementation(async (_id, value) => new Promise(resolve => { release = () => resolve({ requestId: value.requestId, action: value.action, path: value.path, status: "cancelled", message: "已停止，未回收原目录", createdAt: "", updatedAt: "" }); }));
    vi.mocked(api.stopWorkspaceOperations).mockImplementation(async () => { release(); });
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    act(() => { input('[aria-label="整理源文件路径"]', "素材.bin"); input('[aria-label="整理目标路径"]', "新素材.bin"); });
    await act(async () => button("检查并确认操作").click());
    expect(button("检查并确认操作").disabled).toBe(true); expect(button("停止本地处理").disabled).toBe(false);
    await act(async () => button("停止本地处理").click()); expect(api.stopWorkspaceOperations).toHaveBeenCalledExactlyOnceWith("first");
    expect(host.textContent).toContain("已停止，未回收原目录"); expect(api.organizeFile).toHaveBeenCalledOnce();
  });
  it("can create a folder locally without reading source bytes or invoking the model", async () => {
    records[0].conversation.workspace = { ...workspace, mode: "workspace-write" };
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    act(() => { input('[aria-label="本地文件操作"]', "mkdir"); input('[aria-label="整理目标路径"]', "参考素材"); });
    await act(async () => button("检查并确认操作").click());
    expect(api.organizeFile).toHaveBeenCalledWith("first", { requestId: expect.any(String), action: "mkdir", path: "参考素材" }); expect(api.fileInfo).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("searches file content locally and opens a matching file without sending it to the model", async () => {
    vi.mocked(api.searchContentPage).mockResolvedValue(contentPage([2]));
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    act(() => { input('[aria-label="文件搜索方式"]', "content"); input('[aria-label="搜索工作区文件"]', "产品"); });
    await act(async () => host.querySelector(".ai-file-search")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(api.searchContentPage).toHaveBeenCalledWith("first", { query: "产品", path: workspace.root }); expect(api.searchContent).not.toHaveBeenCalled(); expect(api.searchFiles).not.toHaveBeenCalled(); expect(api.searchFilesPage).not.toHaveBeenCalled();
    expect(host.querySelector(".ai-content-matches")?.textContent).toContain("第 2 行"); expect(host.textContent).toContain("结果不是全部");
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-content-matches button")!.click());
    expect(api.readFile).toHaveBeenCalledWith("first", `${workspace.root}\\script.txt`); expect(api.send).not.toHaveBeenCalled(); expect(api.configureWorkspace).not.toHaveBeenCalled();
  });
  const filenamePage = (names: string[], nextCursor: string | null = "fixture:1", totalScannedEntries = 100): AiFileSearchPage => ({ path: workspace.root, query: "asset", files: names.map(name => ({ name, path: `${workspace.root}\\${name}`, directory: false, size: 20 })), nextCursor, totalScannedEntries, scannedEntries: 100, skippedDirectories: 0, truncated: Boolean(nextCursor) });
  const contentPage = (lines: number[], nextCursor: string | null = "fixture:1", totalScannedLines = 100): AiContentSearchPage => ({ path: workspace.root, query: "产品", matches: lines.map(line => ({ path: `${workspace.root}\\script.txt`, line, preview: `第${line}行：产品特写` })), scannedFiles: 1, skippedFiles: 0, scannedEntries: 1, totalScannedEntries: 1, totalScannedFiles: 1, totalSkippedFiles: 0, skippedDirectories: 0, scannedBytes: 200, totalScannedBytes: 200, scannedLines: 100, totalScannedLines, nextCursor, truncated: Boolean(nextCursor) });
  const submitFileSearch = async () => { await act(async () => { host.querySelector(".ai-file-search")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); };
  it("continues content search once per click and appends unique file/line matches without changing the director draft", async () => {
    const wait = deferred<AiContentSearchPage>();
    api.searchContentPage = vi.fn().mockResolvedValueOnce(contentPage([1, 2])).mockImplementationOnce(() => wait.promise);
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    act(() => { input('[aria-label="文件搜索方式"]', "content"); input('[aria-label="搜索工作区文件"]', "产品"); }); await submitFileSearch();
    await act(async () => { button("继续搜索").click(); button("继续搜索").click(); });
    expect(api.searchContentPage).toHaveBeenCalledTimes(2); expect(api.searchContentPage).toHaveBeenLastCalledWith("first", { query: "产品", path: workspace.root, cursor: "fixture:1" });
    await act(async () => wait.resolve(contentPage([2, 3], null, 230)));
    expect(host.querySelectorAll(".ai-content-matches button")).toHaveLength(3); expect(host.querySelector(".ai-file-list")).toBeNull(); expect(button("继续搜索")).toBeUndefined();
    expect(host.querySelector('[aria-label="正文搜索进度"]')!.textContent).toContain("已搜索 1 个文本 · 找到 3 行 · 搜索完成");
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft); expect(api.send).not.toHaveBeenCalled(); expect(api.configureWorkspace).not.toHaveBeenCalled();
  });
  it("scopes content search to the browsed folder without replacing workspace permissions", async () => {
    const folder = `${workspace.root}\\参考素材`;
    api.listFiles = vi.fn().mockResolvedValueOnce({ path: workspace.root, entries: [{ name: "参考素材", path: folder, directory: true, size: 0 }], nextCursor: null }).mockResolvedValueOnce({ path: folder, entries: [], nextCursor: null });
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click()); await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    act(() => { input('[aria-label="文件搜索方式"]', "content"); input('[aria-label="正文搜索范围"]', "directory"); input('[aria-label="搜索工作区文件"]', "产品"); }); await submitFileSearch();
    expect(api.searchContentPage).toHaveBeenLastCalledWith("first", { query: "产品", path: folder }); expect(host.querySelector(".ai-file-search-path")!.getAttribute("title")).toBe(folder); expect(api.configureWorkspace).not.toHaveBeenCalled();
  });
  it("preserves content matches after expiry and restarts explicitly without the old cursor", async () => {
    api.searchContentPage = vi.fn().mockResolvedValueOnce(contentPage([1])).mockRejectedValueOnce(Error("正文搜索游标已过期，请重新搜索")).mockResolvedValueOnce(contentPage([8], null));
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    act(() => { input('[aria-label="文件搜索方式"]', "content"); input('[aria-label="搜索工作区文件"]', "产品"); }); await submitFileSearch(); await act(async () => button("继续搜索").click());
    expect(host.querySelector(".ai-content-matches")!.textContent).toContain("第 1 行"); expect(button("继续搜索")).toBeUndefined(); expect(host.textContent).toContain("正文搜索游标已过期");
    await act(async () => button("重新搜索").click()); expect(api.searchContentPage).toHaveBeenLastCalledWith("first", { query: "产品", path: workspace.root });
    expect(host.querySelector(".ai-content-matches")!.textContent).toContain("第 8 行"); expect(host.querySelector(".ai-content-matches")!.textContent).not.toContain("第 1 行");
  });
  it("discards stale content replies and errors after text, scope or permissions change", async () => {
    const renderPanel = async (grant: AiWorkspaceGrant) => { await act(async () => root.render(createElement(AiWorkspacePanel, { conversation: { ...first, workspace: grant }, onChanged: vi.fn(), onReference: vi.fn() }))); await settle(); };
    await renderPanel(workspace);
    for (const change of ["query", "scope", "grant"] as const) {
      const pending = deferred<AiContentSearchPage>(); api.searchContentPage = vi.fn().mockImplementationOnce(() => pending.promise);
      act(() => { input('[aria-label="文件搜索方式"]', "content"); input('[aria-label="搜索工作区文件"]', "产品"); }); await submitFileSearch();
      if (change === "query") act(() => input('[aria-label="搜索工作区文件"]', "新的词"));
      if (change === "scope") act(() => input('[aria-label="正文搜索范围"]', "directory"));
      if (change === "grant") await renderPanel({ ...workspace, cloudAnalysis: true });
      await act(async () => change === "query" ? pending.reject(Error("过时正文搜索失败")) : pending.resolve(contentPage([93])));
      expect(host.querySelector(".ai-content-matches")).toBeNull(); expect(host.querySelector('[aria-label="正文搜索进度"]')).toBeNull(); expect(host.textContent).not.toContain("过时正文搜索失败");
    }
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("continues filename discovery once per click and appends unique paths without calling the model", async () => {
    const wait = deferred<AiFileSearchPage>();
    api.searchFilesPage = vi.fn().mockResolvedValueOnce(filenamePage(["asset-a.txt"])).mockImplementationOnce(() => wait.promise);
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    act(() => input('[aria-label="搜索工作区文件"]', "asset")); await submitFileSearch();
    expect(api.searchFilesPage).toHaveBeenCalledWith("first", { query: "asset", path: workspace.root });
    await act(async () => { button("继续搜索").click(); button("继续搜索").click(); });
    expect(api.searchFilesPage).toHaveBeenCalledTimes(2); expect(api.searchFilesPage).toHaveBeenLastCalledWith("first", { query: "asset", path: workspace.root, cursor: "fixture:1" });
    await act(async () => wait.resolve(filenamePage(["asset-a.txt", "asset-b.txt"], null, 201)));
    expect(host.querySelectorAll(".ai-file-list button")).toHaveLength(2); expect(button("继续搜索")).toBeUndefined();
    expect(host.querySelector('[aria-label="文件名搜索进度"]')!.textContent).toContain("已检查 201 项 · 找到 2 项 · 搜索完成");
    expect(api.send).not.toHaveBeenCalled(); expect(api.searchFiles).not.toHaveBeenCalled(); expect(api.configureWorkspace).not.toHaveBeenCalled();
  });
  it("can narrow a filename search to the folder being browsed without changing file permissions", async () => {
    const folder = `${workspace.root}\\参考素材`;
    api.listFiles = vi.fn().mockResolvedValueOnce({ path: workspace.root, entries: [{ name: "参考素材", path: folder, directory: true, size: 0 }], nextCursor: null })
      .mockResolvedValueOnce({ path: folder, entries: [], nextCursor: null });
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    act(() => { input('[aria-label="文件名搜索范围"]', "directory"); input('[aria-label="搜索工作区文件"]', "asset"); }); await submitFileSearch();
    expect(api.searchFilesPage).toHaveBeenLastCalledWith("first", { query: "asset", path: folder });
    expect(host.querySelector(".ai-file-search-path")!.getAttribute("title")).toBe(folder); expect(api.configureWorkspace).not.toHaveBeenCalled();
  });
  it("discards late filename pages and errors after the search text changes", async () => {
    const older = deferred<AiFileSearchPage>(); api.searchFilesPage = vi.fn().mockImplementationOnce(() => older.promise).mockResolvedValueOnce(filenamePage(["asset-old.txt"]));
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    act(() => input('[aria-label="搜索工作区文件"]', "asset")); await submitFileSearch();
    act(() => input('[aria-label="搜索工作区文件"]', "new")); await act(async () => older.reject(Error("过时的文件搜索失败")));
    expect(host.textContent).not.toContain("过时的文件搜索失败"); expect(host.querySelector(".ai-file-search-progress")).toBeNull();
    act(() => input('[aria-label="搜索工作区文件"]', "asset")); await submitFileSearch();
    expect(button("继续搜索")).toBeDefined();
    const continuation = deferred<AiFileSearchPage>(); api.searchFilesPage = vi.fn().mockImplementationOnce(() => continuation.promise);
    await act(async () => button("继续搜索").click()); act(() => input('[aria-label="搜索工作区文件"]', "new"));
    await act(async () => continuation.resolve(filenamePage(["asset-stale.txt"], null, 200)));
    expect(host.textContent).not.toContain("asset-stale.txt"); expect(host.querySelector(".ai-file-search-progress")).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft);
  });
  it("keeps prior matches but offers a new search instead of replaying an expired continuation", async () => {
    api.searchFilesPage = vi.fn().mockResolvedValueOnce(filenamePage(["asset-a.txt"])).mockRejectedValueOnce(Error("搜索游标已过期，请重新搜索"))
      .mockResolvedValueOnce(filenamePage(["asset-b.txt"], null, 1));
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    act(() => input('[aria-label="搜索工作区文件"]', "asset")); await submitFileSearch(); await act(async () => button("继续搜索").click());
    expect(host.querySelector(".ai-file-list")!.textContent).toContain("asset-a.txt"); expect(button("继续搜索")).toBeUndefined();
    await act(async () => button("重新搜索").click());
    expect(api.searchFilesPage).toHaveBeenLastCalledWith("first", { query: "asset", path: workspace.root });
    expect(host.querySelector(".ai-file-list")!.textContent).not.toContain("asset-a.txt"); expect(host.querySelector(".ai-file-list")!.textContent).toContain("asset-b.txt");
  });
  it("invalidates a held search when its scope or workspace permission changes", async () => {
    const held = deferred<AiFileSearchPage>(); api.searchFilesPage = vi.fn().mockImplementationOnce(() => held.promise);
    const renderPanel = async (grant: AiWorkspaceGrant) => { await act(async () => root.render(createElement(AiWorkspacePanel, { conversation: { ...first, workspace: grant }, onChanged: vi.fn(), onReference: vi.fn() }))); await settle(); };
    await renderPanel(workspace); act(() => input('[aria-label="搜索工作区文件"]', "asset")); await submitFileSearch();
    await renderPanel({ ...workspace, cloudAnalysis: true }); await act(async () => held.resolve(filenamePage(["asset-must-not-appear.txt"])));
    expect(host.textContent).not.toContain("asset-must-not-appear.txt"); expect(host.querySelector(".ai-file-search-progress")).toBeNull();
    const heldScope = deferred<AiFileSearchPage>(); api.searchFilesPage = vi.fn().mockImplementationOnce(() => heldScope.promise);
    await submitFileSearch(); act(() => input('[aria-label="文件名搜索范围"]', "directory")); await act(async () => heldScope.resolve(filenamePage(["asset-old-scope.txt"])));
    expect(host.textContent).not.toContain("asset-old-scope.txt"); expect(api.configureWorkspace).not.toHaveBeenCalled();
  });
  it("restores a text history version through the main-process API, passing the exact displayed version", async () => {
    records[0].conversation.workspace = { ...workspace, mode: "workspace-write" };
    vi.mocked(api.readFile).mockResolvedValueOnce({ path: `${workspace.root}\\script.txt`, text: "当前版本", version: "a".repeat(64) })
      .mockResolvedValue({ path: `${workspace.root}\\script.txt`, text: "恢复后的版本", version: "b".repeat(64) });
    vi.mocked(api.textBackups).mockResolvedValue([{ id: "backup-fixture", path: `${workspace.root}\\script.txt`, size: 20, createdAt: new Date().toISOString() }]);
    vi.mocked(api.restoreTextBackup).mockResolvedValue({ path: `${workspace.root}\\script.txt`, version: "b".repeat(64), backupId: "before-restore", changed: true });
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    await act(async () => { const details = host.querySelector<HTMLDetailsElement>(".ai-text-backups")!; details.open = true; details.dispatchEvent(new Event("toggle")); });
    await act(async () => button("恢复此版本").click());
    expect(api.restoreTextBackup).toHaveBeenCalledWith("first", "backup-fixture", "a".repeat(64));
    expect(host.textContent).toContain("恢复前的版本也已保留"); expect(api.send).not.toHaveBeenCalled(); expect(api.configureWorkspace).not.toHaveBeenCalled();
    expect(api.readFile).toHaveBeenCalledTimes(2);
    expect(host.querySelector(".ai-file-preview pre")?.textContent).toBe("恢复后的版本");
    expect(host.querySelector(".ai-file-list small")?.textContent).toBe(`${new TextEncoder().encode("恢复后的版本").byteLength} B`);
  });
  it("applies independently selected grants and exposes immediate revocation", async () => {
    function Harness() {
      const [grant, setGrant] = useState<AiWorkspaceGrant | null>(workspace);
      return createElement(AiWorkspacePanel, { conversation: { ...first, workspace: grant }, onChanged: setGrant, onReference: vi.fn() });
    }
    act(() => root.render(createElement(Harness))); await settle();
    act(() => { input('[aria-label="文件权限"]', "workspace-write"); host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
    await act(async () => button("应用目录与权限").click());
    expect(api.configureWorkspace).toHaveBeenCalledWith("first", { ...workspace, mode: "workspace-write", cloudAnalysis: true, platformUpload: false });
    expect(host.querySelector(".ai-file-grant-status")?.textContent).toContain("云端分析已允许");
    await act(async () => button("撤销授权").click());
    expect(api.revokeWorkspace).toHaveBeenCalledWith("first"); expect(host.querySelector(".ai-file-list")).toBeNull();
  });
  const dropWorkspace = (path: string) => {
    vi.mocked(api.droppedFilePath).mockReturnValue(path);
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files: [new File([], "新工作区")], types: ["Files"], items: [{ kind: "file" }] } });
    act(() => host.querySelector('[aria-label="拖入本地工作区目录"]')!.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
  };
  it("stages a dropped directory without granting access, scanning or attaching files; Apply resets a new root to read-only", async () => {
    const changed = vi.fn();
    act(() => root.render(createElement(AiWorkspacePanel, { conversation: { ...first, workspace: { ...workspace, mode: "full-access", cloudAnalysis: true, platformUpload: true } }, onChanged: changed, onReference: vi.fn() })));
    await settle(); const reads = vi.mocked(api.listFiles).mock.calls.length;
    dropWorkspace("D:\\参考资料");
    expect(host.querySelector<HTMLInputElement>('[aria-label="工作区文件夹路径"]')!.value).toBe("D:\\参考资料");
    expect(host.querySelector<HTMLSelectElement>('[aria-label="文件权限"]')!.value).toBe("read-only");
    expect([...host.querySelectorAll<HTMLInputElement>('.ai-file-permissions input[type="checkbox"]')].every(item => !item.checked)).toBe(true);
    expect(host.textContent).toContain("工作区尚未更换"); expect(host.querySelector(".ai-directory-heading")!.textContent).toContain(workspace.root);
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(changed).not.toHaveBeenCalled(); expect(api.listFiles).toHaveBeenCalledTimes(reads);
    expect(api.addAttachments).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled(); expect(api.organizeFile).not.toHaveBeenCalled();
    await act(async () => button("应用目录与权限").click());
    expect(api.configureWorkspace).toHaveBeenCalledExactlyOnceWith("first", { root: "D:\\参考资料", mode: "read-only", cloudAnalysis: false, platformUpload: false });
    expect(changed).toHaveBeenCalledWith({ root: "D:\\参考资料", mode: "read-only", cloudAnalysis: false, platformUpload: false });
  });
  it("keeps the granted workspace and conversation draft when an ordinary file is dropped and directory validation fails", async () => {
    api.configureWorkspace = vi.fn().mockRejectedValue(Error("工作区必须是普通文件夹"));
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    dropWorkspace(`${workspace.root}\\script.txt`);
    expect(api.configureWorkspace).not.toHaveBeenCalled();
    await act(async () => button("应用目录与权限").click());
    expect(host.textContent).toContain("工作区必须是普通文件夹"); expect(host.querySelector(".ai-directory-heading")!.textContent).toContain(workspace.root);
    expect(records[0].conversation.workspace).toEqual(workspace); expect(host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!.value).toBe(first.draft);
    expect(api.addAttachments).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled(); expect(api.organizeFile).not.toHaveBeenCalled();
  });
  it("ignores directory drops while a read is in flight, without replacing its state or starting another operation", async () => {
    const waiting = deferred<Awaited<ReturnType<AiApi["listFiles"]>>>(); api.listFiles = vi.fn(() => waiting.promise);
    act(() => root.render(createElement(AiWorkspacePanel, { conversation: first, onChanged: vi.fn(), onReference: vi.fn() })));
    dropWorkspace("D:\\参考资料");
    expect(api.droppedFilePath).not.toHaveBeenCalled(); expect(host.querySelector<HTMLInputElement>('[aria-label="工作区文件夹路径"]')!.value).toBe(workspace.root);
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.listFiles).toHaveBeenCalledTimes(1);
    await act(async () => waiting.resolve({ path: workspace.root, entries: [], nextCursor: null }));
  });
  it("preserves unsaved text edits when a new workspace directory is dropped", async () => {
    api.readFile = vi.fn().mockResolvedValue({ path: `${workspace.root}\\script.txt`, text: "原始脚本", version: "a".repeat(64) });
    act(() => root.render(createElement(AiWorkspacePanel, { conversation: { ...first, workspace: { ...workspace, mode: "workspace-write" } }, onChanged: vi.fn(), onReference: vi.fn() })));
    await settle(); await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    act(() => button("编辑文本").click());
    act(() => input('[aria-label="编辑本地文本"]', "还没有保存的改稿")); await settle();
    expect(button("选择文件夹").disabled).toBe(true);
    await act(async () => button("选择文件夹").click());
    expect(api.pickWorkspace).not.toHaveBeenCalled();
    dropWorkspace("D:\\不能覆盖编辑的目录");
    expect(host.querySelector<HTMLInputElement>('[aria-label="工作区文件夹路径"]')!.value).toBe(workspace.root);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="编辑本地文本"]')!.value).toBe("还没有保存的改稿");
    expect(host.textContent).toContain("暂不能拖入替换目录"); expect(api.droppedFilePath).not.toHaveBeenCalled(); expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.organizeFile).not.toHaveBeenCalled();
  });
  it("does not stage a replacement directory during permission revocation", async () => {
    const waiting = deferred<void>(); api.revokeWorkspace = vi.fn(() => waiting.promise);
    act(() => root.render(createElement(AiWorkspacePanel, { conversation: first, onChanged: vi.fn(), onReference: vi.fn() })));
    await settle(); await act(async () => button("撤销授权").click()); dropWorkspace("D:\\不能抢在撤权时更换");
    expect(host.querySelector<HTMLInputElement>('[aria-label="工作区文件夹路径"]')!.value).toBe(workspace.root);
    expect(api.droppedFilePath).not.toHaveBeenCalled(); expect(api.configureWorkspace).not.toHaveBeenCalled();
    await act(async () => waiting.resolve());
  });
  it("adds a permitted file reference to the draft without submitting automatically", async () => {
    records[0].conversation.workspace = { ...workspace, cloudAnalysis: true };
    await renderChat();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    await act(async () => button("引用到消息").click());
    expect(api.addAttachments).toHaveBeenCalledWith("first", [`${workspace.root}\\script.txt`]);
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("保存的草稿");
    expect(host.querySelector('[aria-label="待发送附件"]')?.textContent).toContain("script.txt");
    expect(api.send).not.toHaveBeenCalled();
    act(() => notify({ type: "stage", conversationId: "second", label: "旧对话状态" }));
    expect(host.textContent).not.toContain("旧对话状态");
  });
  it("preserves the reader's viewport when earlier messages are prepended", async () => {
    records[0].messages = [{ id: "latest", conversationId: "first", role: "assistant", text: "最近消息", status: "completed", createdAt: "" }];
    records[0].olderCursor = "latest";
    vi.mocked(api.conversation).mockImplementation(async (id, before) => before ? { conversation: records[0].conversation, messages: [{ ...records[0].messages[0], id: "old", text: "更早消息" }], olderCursor: null } : structuredClone(records.find(item => item.conversation.id === id)!));
    await renderChat(); const transcript = host.querySelector<HTMLDivElement>(".ai-transcript")!;
    Object.defineProperty(transcript, "scrollHeight", { configurable: true, get: () => host.querySelectorAll(".ai-message").length * 400 });
    Object.defineProperty(transcript, "clientHeight", { configurable: true, value: 100 });
    transcript.scrollTop = 40;
    act(() => transcript.dispatchEvent(new Event("scroll", { bubbles: true })));
    await act(async () => button("加载更早的消息").click());
    expect(transcript.scrollTop).toBe(440); expect(host.querySelector(".ai-jump-latest")).toBeNull();
  });
  it("restores attachment drafts across conversation switches and removes only the reference", async () => {
    records[0].conversation.draftAttachments = [{ id: "attachment-one", path: `${workspace.root}\\script.txt`, name: "script.txt", kind: "text", size: 20, sourceVersion: "a".repeat(64) }];
    await renderChat(); expect(host.querySelector('[aria-label="待发送附件"]')?.textContent).toContain("script.txt");
    expect(button("发送").disabled).toBe(true); expect(button("发送").title).toContain("完全访问");
    expect(host.querySelector(".ai-attachment-permission, .ai-attachment-scope")).toBeNull();
    await act(async () => button("另一段创作").click()); expect(host.querySelector('[aria-label="待发送附件"]')).toBeNull();
    await act(async () => button("宣传片构思").click()); expect(host.querySelector('[aria-label="待发送附件"]')?.textContent).toContain("script.txt");
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="移除附件 script.txt"]')!.click());
    expect(api.removeAttachment).toHaveBeenCalledWith("first", "attachment-one"); expect(host.querySelector('[aria-label="待发送附件"]')).toBeNull();
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("保存的草稿"); expect(api.organizeFile).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  const orderedAttachments = () => ["first", "second", "third"].map(name => ({ id: `attachment-${name}`, name: `${name}.png`, path: `${workspace.root}\\${name}.png`, kind: "image" as const, size: 20, sourceVersion: "a".repeat(64) }));
  const pendingOrder = () => [...host.querySelectorAll('[aria-label="待发送附件"] .ai-attachment-chip')].map(item => item.getAttribute("data-attachment-id"));
  it("saves and sends the exact reordered draft, with immutable sent-message attachments", async () => {
    const items = orderedAttachments(); records[0].conversation.draftAttachments = items; records[0].conversation.workspace = { ...workspace, cloudAnalysis: true };
    records[0].messages = [{ id: "sent", conversationId: "first", role: "user", text: "历史消息", status: "completed", createdAt: "", attachments: structuredClone(items) }];
    await renderChat();
    expect(host.querySelector('[aria-label="消息附件"] [aria-label^="前移附件"]')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('[aria-label="前移附件 first.png"]')!.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('[aria-label="后移附件 third.png"]')!.disabled).toBe(true);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="前移附件 third.png"]')!.click());
    expect(api.reorderAttachments).toHaveBeenCalledExactlyOnceWith("first", { expectedIds: items.map(item => item.id), attachmentIds: [items[0].id, items[2].id, items[1].id] });
    expect(pendingOrder()).toEqual([items[0].id, items[2].id, items[1].id]);
    expect(host.textContent).toContain("图1、图2按当前图片顺序编号");
    await act(async () => button("另一段创作").click()); await act(async () => button("宣传片构思").click());
    expect(pendingOrder()).toEqual([items[0].id, items[2].id, items[1].id]);
    expect(records[0].messages[0].attachments).toEqual(items);
    await act(async () => button("发送").click());
    expect(api.send).toHaveBeenCalledWith({ conversationId: "first", text: "保存的草稿", attachmentIds: [items[0].id, items[2].id, items[1].id] });
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.organizeFile).not.toHaveBeenCalled();
  });
  it("serializes reorder with send and remove, and preserves edits typed during the receipt", async () => {
    const items = orderedAttachments(); records[0].conversation.draftAttachments = items; records[0].conversation.workspace = { ...workspace, cloudAnalysis: true };
    const waiting = deferred<AiConversation>(); api.reorderAttachments = vi.fn(() => waiting.promise); await renderChat();
    await act(async () => { const move = host.querySelector<HTMLButtonElement>('[aria-label="前移附件 third.png"]')!; move.click(); move.click(); button("发送").click(); });
    expect(api.reorderAttachments).toHaveBeenCalledOnce(); expect(api.send).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLButtonElement>('[aria-label="移除附件 first.png"]')!.disabled).toBe(true);
    act(() => input("#ai-director-prompt", "排序等待时写下的新草稿"));
    await act(async () => waiting.resolve({ ...records[0].conversation, draft: "不能覆盖编辑框的旧回执", draftAttachments: [items[0], items[2], items[1]] }));
    expect(pendingOrder()).toEqual([items[0].id, items[2].id, items[1].id]);
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("排序等待时写下的新草稿");
  });
  it("retains draft/order after a stale reorder error, and disables sorting during replies", async () => {
    const items = orderedAttachments(); records[0].conversation.draftAttachments = items; api.reorderAttachments = vi.fn().mockRejectedValue(Error("附件草稿已变化，请重新查看后排序"));
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="前移附件 third.png"]')!.click());
    expect(pendingOrder()).toEqual(items.map(item => item.id)); expect(host.textContent).toContain("附件草稿已变化");
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("保存的草稿");
    act(() => notify({ type: "message", message: { id: "stream", conversationId: "first", role: "assistant", text: "正在分析", status: "streaming", createdAt: "" } }));
    expect(host.querySelector<HTMLButtonElement>('[aria-label="前移附件 third.png"]')!.disabled).toBe(true);
    expect(api.send).not.toHaveBeenCalled();
  });
  it("supports attachment-only messages and retains the attachment when send fails", async () => {
    records[0].conversation.workspace = { ...workspace, cloudAnalysis: true }; records[0].conversation.draft = "";
    records[0].conversation.draftAttachments = [{ id: "attachment-one", path: `${workspace.root}\\script.txt`, name: "script.txt", kind: "text", size: 20, sourceVersion: "a".repeat(64) }];
    vi.mocked(api.send).mockRejectedValueOnce(new Error("附件已变化，请重新添加")); await renderChat(); expect(button("发送").disabled).toBe(false);
    await act(async () => button("发送").click());
    expect(api.send).toHaveBeenCalledWith({ conversationId: "first", text: "", attachmentIds: ["attachment-one"] });
    expect(host.querySelector('[aria-label="待发送附件"]')?.textContent).toContain("script.txt"); expect(host.textContent).toContain("附件已变化");
  });
  it("previews a message image locally without expanding permissions, and Escape dismisses it", async () => {
    api.creativeContext = vi.fn().mockResolvedValue({ conversationId: "first", enabled: false, revision: 0, confirmed: null, proposal: null, updatedAt: "" });
    records[0].messages = [{ id: "image-message", conversationId: "first", role: "user", text: "", status: "completed", createdAt: "", attachments: [{ id: "attachment-image", path: `${workspace.root}\\reference.png`, name: "reference.png", kind: "image", size: 200, sourceVersion: "a".repeat(64) }] }];
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="预览附件 reference.png"]')!.click());
    expect(api.viewImage).toHaveBeenCalledWith("first", `${workspace.root}\\reference.png`);
    expect(host.querySelector<HTMLImageElement>('.ai-attachment-preview img')!.src).toContain("data:image/jpeg;base64,"); expect(host.textContent).not.toContain("未收到回复");
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))); expect(host.querySelector(".ai-attachment-preview")).toBeNull();
    expect(host.querySelector<HTMLElement>(".ai-director-dock")?.hidden).toBe(false);
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("备忘");
  });
  it("does not show the current file as the old attachment when its identity changed", async () => {
    records[0].conversation.draftAttachments = [{ id: "attachment-one", path: `${workspace.root}\\script.txt`, name: "script.txt", kind: "text", size: 20, sourceVersion: "b".repeat(64) }];
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="预览附件 script.txt"]')!.click());
    expect(host.querySelector(".ai-attachment-preview")?.textContent).toContain("原附件已变化"); expect(api.readFile).not.toHaveBeenCalled();
  });
  it("previews the message-owned archive without reading or substituting the current source file", async () => {
    records[0].conversation.workspace = { ...workspace, mode: "workspace-write" };
    records[0].messages = [{ id: "old-message", conversationId: "first", role: "user", text: "", status: "completed", createdAt: "", attachments: [{ id: "old-attachment", path: `${workspace.root}\\script.txt`, name: "script.txt", kind: "text", size: 20, sourceVersion: "a".repeat(64), archive: { messageId: "old-message", sha256: "a".repeat(64), createdAt: "" } }] }];
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="预览附件 script.txt"]')!.click());
    expect(api.previewAttachmentArchive).toHaveBeenCalledWith("first", "old-message", "old-attachment");
    expect(api.fileInfo).not.toHaveBeenCalled(); expect(api.readFile).not.toHaveBeenCalled(); expect(host.textContent).toContain("发送时保存的原件");
    expect(host.textContent).toContain("已归档"); expect(host.textContent).toContain("原文件移动或删除不影响此副本");
    await act(async () => button("另存原件").click()); expect(api.exportAttachmentArchive).toHaveBeenCalledWith("first", "old-message", "old-attachment");
    expect(host.textContent).toContain("已取消另存"); expect(api.send).not.toHaveBeenCalled();
  });
  it("does not fall back to a changed source when an archive preview is denied or corrupt", async () => {
    records[0].messages = [{ id: "old-message", conversationId: "first", role: "user", text: "", status: "completed", createdAt: "", attachments: [{ id: "old-attachment", path: `${workspace.root}\\script.txt`, name: "script.txt", kind: "text", size: 20, sourceVersion: "a".repeat(64), archive: { messageId: "old-message", sha256: "a".repeat(64), createdAt: "" } }] }];
    vi.mocked(api.previewAttachmentArchive).mockRejectedValueOnce(Error("归档原件校验失败")); await renderChat();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="预览附件 script.txt"]')!.click());
    expect(host.textContent).toContain("归档原件校验失败"); expect(api.fileInfo).not.toHaveBeenCalled(); expect(api.readFile).not.toHaveBeenCalled(); expect(button("另存原件").disabled).toBe(true);
  });
  it("keeps the draft when the file picker is cancelled, without granting access or sending", async () => {
    await renderChat(); await act(async () => button("添加文件／图片").click());
    expect(api.pickAttachments).toHaveBeenCalledWith("first", "files"); expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("保存的草稿");
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("converts an actual dropped-file reference through the preload, without uploading or sending", async () => {
    await renderChat(); const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files: [new File(["fixture"], "script.txt")] } });
    await act(async () => host.querySelector(".ai-composer")!.dispatchEvent(event));
    expect(api.droppedFilePath).toHaveBeenCalledOnce(); expect(api.addAttachments).toHaveBeenCalledWith("first", [`${workspace.root}\\script.txt`]);
    expect(host.querySelector('[aria-label="待发送附件"]')?.textContent).toContain("script.txt"); expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("routes an internal generated image drop by IDs, preserves ongoing text edits and ignores duplicate drops while pending", async () => {
    const ownId = "c1234567-1234-4234-8234-123456789abc", submissionId = "d1234567-1234-4234-8234-123456789abc";
    records[0].conversation.id = ownId;
    const gate = deferred<AiConversation | null>(); api.referenceChatMedia = vi.fn(() => gate.promise);
    await renderChat();
    const payload = { conversationId: ownId, submissionId, resultId: "job:image" };
    const drop = () => { const event = new Event("drop", { bubbles: true, cancelable: true }); Object.defineProperty(event, "dataTransfer", { value: { types: [AI_CHAT_RESULT_MIME], files: [], getData: () => JSON.stringify(payload) } }); host.querySelector(".ai-composer")!.dispatchEvent(event); return event; };
    await act(async () => { expect(drop().defaultPrevented).toBe(true); });
    expect(api.referenceChatMedia).toHaveBeenCalledExactlyOnceWith(ownId, submissionId, "job:image", []);
    act(() => input("#ai-director-prompt", "把图一放进图二的场景，正在编辑"));
    await act(async () => { drop(); }); expect(api.referenceChatMedia).toHaveBeenCalledOnce();
    const attachment = { id: "a1234567-1234-4234-8234-123456789abc", path: `${workspace.root}\\original.png`, name: "original.png", kind: "image" as const, size: 1024, sourceVersion: "a".repeat(64) };
    await act(async () => gate.resolve({ ...records[0].conversation, draft: "不能覆盖的新旧草稿", draftAttachments: [attachment] }));
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("把图一放进图二的场景，正在编辑");
    expect(host.querySelector(".ai-attachment-reference")!.textContent).toBe("@图1"); expect(api.addAttachments).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled(); expect(api.droppedFilePath).not.toHaveBeenCalled();
  });
  it("rejects foreign or URL-bearing internal drags instead of adding arbitrary remote links as images", async () => {
    api.referenceChatMedia = vi.fn(); await renderChat();
    for (const payload of [{ conversationId: "c1234567-1234-4234-8234-123456789abc", submissionId: "d1234567-1234-4234-8234-123456789abc", resultId: "job:image" }, { url: "https://evil.invalid/fake.png" }]) {
      const event = new Event("drop", { bubbles: true, cancelable: true }); Object.defineProperty(event, "dataTransfer", { value: { types: [AI_CHAT_RESULT_MIME], files: [], getData: () => JSON.stringify(payload) } });
      await act(async () => host.querySelector(".ai-composer")!.dispatchEvent(event));
    }
    expect(api.referenceChatMedia).not.toHaveBeenCalled(); expect(api.addAttachments).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("保存的草稿");
  });
  it("dismisses the attachment menu with Escape and restores keyboard focus", async () => {
    await renderChat(); const menu = host.querySelector<HTMLDetailsElement>(".ai-attachment-picker")!; menu.open = true;
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))); expect(menu.open).toBe(false); expect(document.activeElement).toBe(menu.querySelector("summary"));
  });
  it("does not drag a reader to the bottom during streaming; lets them explicitly follow again", async () => {
    records[0].messages = [{ id: "latest", conversationId: "first", role: "assistant", text: "最近消息", status: "streaming", createdAt: "" }];
    await renderChat(); const transcript = host.querySelector<HTMLDivElement>(".ai-transcript")!;
    Object.defineProperty(transcript, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(transcript, "clientHeight", { configurable: true, value: 300 });
    transcript.scrollTop = 50; act(() => transcript.dispatchEvent(new Event("scroll", { bubbles: true })));
    act(() => notify({ type: "delta", conversationId: "first", messageId: "latest", text: "新的回复" }));
    expect(transcript.scrollTop).toBe(50); expect(button("回到最新消息 ↓")).toBeTruthy();
    act(() => button("回到最新消息 ↓").click()); expect(transcript.scrollTop).toBe(1000);
    expect(host.querySelector(".ai-jump-latest")).toBeNull();
  });
  it("labels document extraction limits without silently treating the preview as complete", async () => {
    vi.mocked(api.readFile).mockResolvedValue({ path: `${workspace.root}\\brief.pdf`, text: "第一页内容", format: "pdf", totalPages: 120, truncated: true, warnings: ["扫描件需另行 OCR"] });
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    const preview = host.querySelector(".ai-file-preview")!;
    expect(preview.textContent).toContain("PDF 文字提取 · 共 120 页"); expect(preview.textContent).toContain("不是全文"); expect(preview.textContent).toContain("扫描件需另行 OCR");
    expect(api.send).not.toHaveBeenCalled();
  });
  it("previews a local image without granting cloud access or automatically submitting it", async () => {
    vi.mocked(api.listFiles).mockResolvedValue({ path: workspace.root, entries: [{ name: "reference.png", path: `${workspace.root}\\reference.png`, directory: false, size: 2048 }], nextCursor: null });
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    expect(api.viewImage).toHaveBeenCalledWith("first", `${workspace.root}\\reference.png`);
    expect(host.querySelector<HTMLImageElement>('.ai-file-preview img')?.src).toBe("data:image/jpeg;base64,/9j/2Q==");
    expect(host.querySelector(".ai-file-preview")?.textContent).toContain("原图 240 × 360");
    expect(button("引用到消息").disabled).toBe(false); expect(api.readFile).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("reveals previews within the sidebar without moving the chat, then restores the file-list position", async () => {
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    const sidebar = host.querySelector<HTMLElement>(".ai-file-sidebar")!; sidebar.scrollTop = 30;
    vi.spyOn(sidebar, "getBoundingClientRect").mockReturnValue({ top: 100 } as DOMRect);
    const rectangle = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return this.classList.contains("ai-file-preview") ? { top: 480 } as DOMRect : rectangle.call(this); });
    const transcript = host.querySelector<HTMLElement>(".ai-transcript")!; transcript.scrollTop = 55;
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    expect(sidebar.scrollTop).toBe(410); expect(transcript.scrollTop).toBe(55);
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="关闭文件预览"]')!.click());
    expect(sidebar.scrollTop).toBe(30); expect(transcript.scrollTop).toBe(55);
  });
  it.each([
    { label: "below", top: 720, bottom: 760, expected: 820 },
    { label: "above", top: 40, bottom: 80, expected: 140 },
    { label: "already visible", top: 250, bottom: 300, expected: 200 },
    { label: "taller than the viewport", top: 720, bottom: 1420, expected: 820 },
  ])("reveals workspace error feedback $label without scrolling or focusing the director chat", async ({ top, bottom, expected }) => {
    vi.mocked(api.readFile).mockRejectedValue(Error("文档无法解析；原文件未修改"));
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    const sidebar = host.querySelector<HTMLElement>(".ai-file-sidebar")!, transcript = host.querySelector<HTMLElement>(".ai-transcript")!;
    sidebar.scrollTop = 200; transcript.scrollTop = 55;
    vi.spyOn(sidebar, "getBoundingClientRect").mockReturnValue({ top: 100, bottom: 600 } as DOMRect);
    const rectangle = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("role") === "alert" && this.closest(".ai-file-panel") ? { top, bottom } as DOMRect : rectangle.call(this);
    });
    const composer = host.querySelector<HTMLTextAreaElement>("#ai-director-prompt")!; composer.focus();
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    expect(host.querySelector('.ai-file-panel [role="alert"]')?.textContent).toBe("文档无法解析；原文件未修改");
    expect(sidebar.scrollTop).toBe(expected); expect(transcript.scrollTop).toBe(55); expect(document.activeElement).toBe(composer);
    expect(composer.value).toBe(first.draft); expect(api.readFile).toHaveBeenCalledTimes(1);
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled(); expect(api.addAttachments).not.toHaveBeenCalled();
  });
  it("reveals identical workspace error feedback again after the user scrolls away", async () => {
    vi.mocked(api.readFile).mockRejectedValue(Error("同样的文档错误"));
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    const sidebar = host.querySelector<HTMLElement>(".ai-file-sidebar")!;
    vi.spyOn(sidebar, "getBoundingClientRect").mockReturnValue({ top: 100, bottom: 600 } as DOMRect);
    const rectangle = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("role") === "alert" && this.closest(".ai-file-panel") ? { top: 720, bottom: 760 } as DOMRect : rectangle.call(this);
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      sidebar.scrollTop = 35;
      await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
      expect(sidebar.scrollTop).toBe(655);
    }
    expect(api.readFile).toHaveBeenCalledTimes(2); expect(api.send).not.toHaveBeenCalled();
  });
  it("clears workspace error feedback when the same panel changes conversation", async () => {
    vi.mocked(api.readFile).mockRejectedValue(Error("仅属于旧对话的文件错误"));
    const renderPanel = (conversation: AiConversation) => act(async () => root.render(createElement(AiWorkspacePanel, { conversation, onChanged: vi.fn(), onReference: vi.fn() })));
    await renderPanel(first); await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("仅属于旧对话");
    await renderPanel({ ...first, id: "second" });
    expect(host.querySelector('[role="alert"]')).toBeNull(); expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("allows revocation while a preview is loading and ignores its late result", async () => {
    let release!: (value: any) => void;
    vi.mocked(api.readFile).mockImplementation(() => new Promise(resolve => { release = resolve; }));
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    expect(button("撤销授权").disabled).toBe(false);
    await act(async () => button("撤销授权").click()); expect(api.revokeWorkspace).toHaveBeenCalledWith("first");
    await act(async () => release({ path: "script.txt", text: "已撤销的旧内容" }));
    expect(host.querySelector(".ai-file-preview")).toBeNull(); expect(host.textContent).not.toContain("已撤销的旧内容");
  });
  it("shows video specifications separately and extracts only the requested local frame", async () => {
    vi.mocked(api.listFiles).mockResolvedValue({ path: workspace.root, entries: [{ name: "portrait.mp4", path: `${workspace.root}\\portrait.mp4`, directory: false, size: 2048 }], nextCursor: null });
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    expect(host.querySelector(".ai-file-preview")?.textContent).toContain("12.00 秒 · 180 × 320 · 含音轨");
    expect(api.videoFrame).not.toHaveBeenCalled(); act(() => input('[aria-label="抽帧时间（秒）"]', "2.5"));
    await act(async () => button("查看此刻画面").click());
    expect(api.videoFrame).toHaveBeenCalledWith("first", `${workspace.root}\\portrait.mp4`, 2.5);
    expect(host.querySelector('[alt="指定时间的视频抽帧"]')).toBeTruthy(); expect(host.querySelector(".ai-file-preview")?.textContent).toContain("单帧不能代表全片审核");
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
  });
  it("keeps multi-frame preview collapsed and local, honors the range and reuses a selected frame", async () => {
    vi.mocked(api.listFiles).mockResolvedValue({ path: workspace.root, entries: [{ name: "portrait.mp4", path: `${workspace.root}\\portrait.mp4`, directory: false, size: 2048 }], nextCursor: null });
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    expect(host.querySelector<HTMLDetailsElement>(".ai-video-storyboard-controls")!.open).toBe(false); expect(api.videoStoryboard).not.toHaveBeenCalled();
    act(() => { input('[aria-label="多帧抽样张数"]', "2"); input('[aria-label="多帧开始秒数"]', "2"); input('[aria-label="多帧结束秒数"]', "6"); });
    await act(async () => button("提取多帧预览").click());
    expect(api.videoStoryboard).toHaveBeenCalledWith("first", `${workspace.root}\\portrait.mp4`, { count: 2, startSeconds: 2, endSeconds: 6 });
    expect(host.querySelectorAll(".ai-video-storyboard-grid img")).toHaveLength(2); expect(host.textContent).toContain("不是全片审核");
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="查看抽样画面 3.00 秒"]')!.click());
    expect(host.querySelector('[alt="指定时间的视频抽帧"]')).toBeTruthy(); expect(api.videoFrame).not.toHaveBeenCalled();
    expect(api.configureWorkspace).not.toHaveBeenCalled(); expect(api.send).not.toHaveBeenCalled();
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="关闭文件预览"]')!.click()); expect(host.querySelector(".ai-video-storyboard")).toBeNull();
  });
  it.each(["preview", "filename", "storyboard"] as const)("discards a late %s result after stopping without revoking permissions", async kind => {
    const pending = deferred<any>();
    if (kind === "preview") vi.mocked(api.readFile).mockReturnValueOnce(pending.promise);
    if (kind === "filename") vi.mocked(api.searchFilesPage).mockReturnValueOnce(pending.promise);
    if (kind === "storyboard") {
      vi.mocked(api.videoStoryboard).mockReturnValueOnce(pending.promise);
      vi.mocked(api.listFiles).mockResolvedValue({ path: workspace.root, entries: [{ name: "portrait.mp4", path: `${workspace.root}\\portrait.mp4`, directory: false, size: 2048 }], nextCursor: null });
    }
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    if (kind === "filename") {
      act(() => input('[aria-label="搜索工作区文件"]', "late-after-stop")); await submitFileSearch();
    } else {
      await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
      if (kind === "storyboard") await act(async () => button("提取多帧预览").click());
    }
    await act(async () => button("停止本地处理").click());
    await act(async () => pending.resolve(kind === "preview" ? { path: `${workspace.root}\\script.txt`, text: "late-after-stop" }
      : kind === "filename" ? { path: workspace.root, query: "late-after-stop", files: [{ name: "late-after-stop.txt", path: `${workspace.root}\\late-after-stop.txt`, directory: false, size: 1 }], totalScannedEntries: 1, skippedDirectories: 0, nextCursor: null, truncated: false }
      : { path: `${workspace.root}\\portrait.mp4`, size: 1024, durationSeconds: 12, startSeconds: 0, endSeconds: 12, sampling: "uniform-midpoints", frames: [], warnings: ["late-after-stop"] }));
    expect(host.querySelector(".ai-file-preview")?.textContent ?? "").not.toContain("late-after-stop");
    expect(host.querySelector(".ai-file-list")?.textContent ?? "").not.toContain("late-after-stop");
    expect(host.querySelector(".ai-file-search-progress")).toBeNull();
    expect(host.querySelector(".ai-video-storyboard")).toBeNull();
    expect(host.textContent).toContain("已请求停止本地处理");
    expect(button("撤销授权")).toBeDefined(); expect(api.revokeWorkspace).not.toHaveBeenCalled();
    expect(api.send).not.toHaveBeenCalled(); expect(api.organizeFile).not.toHaveBeenCalled();
  });
  it.each(["stop", "revoke"] as const)("does not replace the current feedback with an obsolete read error after %s", async action => {
    const pending = deferred<Awaited<ReturnType<AiApi["readFile"]>>>(); vi.mocked(api.readFile).mockReturnValueOnce(pending.promise);
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    await act(async () => button(action === "stop" ? "停止本地处理" : "撤销授权").click());
    await act(async () => pending.reject(Error("late-failure-before-cancellation")));
    expect(host.textContent).not.toContain("late-failure-before-cancellation");
    if (action === "stop") expect(host.textContent).toContain("已请求停止本地处理");
    expect(host.querySelector(".ai-file-preview")).toBeNull(); expect(api.send).not.toHaveBeenCalled();
  });
  it("does not let a stopped folder navigation alter the selected source or back stack", async () => {
    const folder = `${workspace.root}\\参考素材`, waiting = deferred<Awaited<ReturnType<AiApi["listFiles"]>>>();
    vi.mocked(api.listFiles).mockResolvedValueOnce({ path: workspace.root, entries: [{ name: "参考素材", path: folder, directory: true, size: 0 }], nextCursor: null }).mockReturnValueOnce(waiting.promise);
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    await act(async () => button("停止本地处理").click());
    await act(async () => waiting.resolve({ path: folder, entries: [], nextCursor: null }));
    expect(host.querySelector<HTMLButtonElement>('[aria-label="返回上级文件夹"]')!.disabled).toBe(true);
    expect(host.querySelector<HTMLInputElement>('[aria-label="整理源文件路径"]')!.value).not.toBe(folder);
    expect(host.querySelector(".ai-directory-heading")!.textContent).toContain(workspace.root);
  });
  it("does not let a late initial directory error replace a successful stop request", async () => {
    const waiting = deferred<Awaited<ReturnType<AiApi["listFiles"]>>>(); vi.mocked(api.listFiles).mockReturnValueOnce(waiting.promise);
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => button("停止本地处理").click());
    await act(async () => waiting.reject(Error("late-initial-directory-failure")));
    expect(host.textContent).not.toContain("late-initial-directory-failure");
    expect(host.textContent).toContain("已请求停止本地处理");
  });
  it("allows stopping a storyboard and hides late results after revocation", async () => {
    let release!: (value: any) => void; vi.mocked(api.videoStoryboard).mockImplementation(() => new Promise(resolve => { release = resolve; }));
    vi.mocked(api.listFiles).mockResolvedValue({ path: workspace.root, entries: [{ name: "portrait.mp4", path: `${workspace.root}\\portrait.mp4`, directory: false, size: 2048 }], nextCursor: null });
    await renderChat(); await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="切换本地文件工作区"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".ai-file-list button")!.click());
    await act(async () => button("提取多帧预览").click()); expect(button("停止本地处理").disabled).toBe(false);
    await act(async () => button("停止本地处理").click()); expect(api.stopWorkspaceOperations).toHaveBeenCalledWith("first");
    await act(async () => button("撤销授权").click());
    await act(async () => release({ frames: [], warnings: ["late-secret-frame"] }));
    expect(host.querySelector(".ai-file-preview")).toBeNull(); expect(host.textContent).not.toContain("late-secret-frame");
  });
});
