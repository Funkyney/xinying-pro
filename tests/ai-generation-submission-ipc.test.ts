import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiGenerationPlanService } from "../src/main/ai/generation-plan";
import { AiGenerationSubmissionService } from "../src/main/ai/generation-submission";
import { AiGenerationTargetService, projectGenerationTarget } from "../src/main/ai/generation-target";
import { AiAttachmentService } from "../src/main/ai/attachments";
import { AiToolServer, type AiToolContext } from "../src/main/ai/tool-server";
import { AiSkillManager } from "../src/main/ai/skills";
import { IPC } from "../src/shared/ipc";
import type { AiDirectorService } from "../src/main/ai/service";
import type { BrowserWindow } from "electron";

const electron = vi.hoisted(() => ({ handlers: new Map<string, (...args: any[]) => Promise<any>>(), showMessageBox: vi.fn(), showOpenDialog: vi.fn(), showSaveDialog: vi.fn(), trashItem: vi.fn() }));
vi.mock("electron", () => ({ BrowserWindow: class {}, dialog: { showMessageBox: electron.showMessageBox, showOpenDialog: electron.showOpenDialog, showSaveDialog: electron.showSaveDialog },
  shell: { trashItem: electron.trashItem },
  ipcMain: { removeHandler: (name: string) => electron.handlers.delete(name), handle: (name: string, handler: any) => electron.handlers.set(name, handler) } }));
import { registerAiIpc } from "../src/main/ai/ipc";

describe("paid AI plan IPC uses explicit human clicks; model requests require bounded approval", () => {
  let root: string; let db: XinyingDatabase; let core: XinyingService; let store: AiStore;
  let runs: AiGenerationSubmissionService; let plans: AiGenerationPlanService; let workspace: AiWorkspaceService;
  let id: string; let projectId: string; let cleanup: () => void; let event: any; let ensureAppReady: ReturnType<typeof vi.fn>;
  let targets: AiGenerationTargetService; let openTarget: ReturnType<typeof vi.fn>;
  let tools: AiToolServer; let active: AiToolContext | null; let windowDestroyed: boolean;
  let window: BrowserWindow; let windowVisible: boolean; let windowMinimized: boolean; let visibilityCalls: string[];
  let chatResults: { result: ReturnType<typeof vi.fn>; download: ReturnType<typeof vi.fn>; importEditReference: ReturnType<typeof vi.fn>; quickEdit: ReturnType<typeof vi.fn>; quickEditState: ReturnType<typeof vi.fn> };
  let chatReference: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-submit-ipc-")); const paths = createAppPaths(path.join(root, "data"));
    db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    const project = core.createProject({ name: "目标项目", mode: "text-to-video", platformWorkspaceId: "space", platformProjectId: "catalog",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=session" }); projectId = project.id;
    store = new AiStore(db, { available: () => false, encrypt: x => x, decrypt: x => x }); id = store.create(projectId).conversation.id;
    workspace = new AiWorkspaceService(store, db); plans = new AiGenerationPlanService(store, workspace, core);
    plans.save(id, { prompt: "海浪", count: 1, materials: [], settings: { mode: "text-to-video" } }, 0);
    targets = new AiGenerationTargetService(store, core);
    openTarget = vi.fn(async (project, sessionId) => { const url = new URL(project.platformUrl); url.searchParams.set("sessionId", sessionId ?? "new-official-session"); return projectGenerationTarget({ ...project, platformUrl: url.toString() }); });
    targets.configure({ conversations: async () => [], open: openTarget });
    ensureAppReady = vi.fn(async () => ({ ready: true }));
    runs = new AiGenerationSubmissionService(store, workspace, plans, core, { ensureAppReady, timeoutMs: 1000, sleep: async () => {
      core.listJobsByKind("generation").filter(job => job.status === "queued")
        .forEach(job => core.updateJob(job.id, { status: "running", platformTaskId: `official:fixture-${job.id}` }));
    } });
    const frame = { url: pathToFileURL(path.resolve("dist/index.html")).href };
    windowDestroyed = false;
    windowVisible = true; windowMinimized = false; visibilityCalls = [];
    window = { isDestroyed: () => windowDestroyed, isVisible: () => windowVisible, isMinimized: () => windowMinimized,
      restore: vi.fn(() => { visibilityCalls.push("restore"); windowMinimized = false; windowVisible = true; }),
      show: vi.fn(() => { visibilityCalls.push("show"); windowVisible = true; }), focus: vi.fn(() => { visibilityCalls.push("focus"); }),
      webContents: { id: 19, mainFrame: frame, send: vi.fn() } } as unknown as BrowserWindow;
    event = { sender: { id: 19 }, senderFrame: frame };
    chatResults = { result: vi.fn(() => ({ id: "result", name: "output.png", mediaKind: "image", previewUrl: null, canDownload: true })), download: vi.fn(async (_chat, _submission, _result, destination) => ({ path: destination })), importEditReference: vi.fn(async () => []),
      quickEditState: vi.fn(() => ({ submitted: false, pending: false })), quickEdit: vi.fn(async (_chat, _submission, _result, _input, confirm, check) => { check(); return { submitted: await confirm("exact original / model / prompt"), pending: false }; }) };
    chatReference = vi.fn(async (conversationId, _submission, _result, _expectedIds, assertWindow) => { assertWindow(); return store.getConversation(conversationId); });
    const ai = Object.assign(new EventEmitter(), { store, workspace, chatGenerations: chatResults, referenceChatImage: chatReference, attachments: new AiAttachmentService(store, workspace), generationPlans: plans, generationSubmissions: runs, generationTargets: targets, cancelSkillChanges: vi.fn(), setGenerationModels: (conversationId: string, models: any, expected: number) => store.setGenerationModels(conversationId, models, expected) });
    cleanup = registerAiIpc(window, ai as unknown as AiDirectorService);
    active = { conversationId: id, turnToken: "fixture-turn" };
    tools = new AiToolServer(workspace, new AiSkillManager(path.join(root, "private-ai")), () => active, plans, undefined, undefined, undefined, runs);
    electron.showMessageBox.mockReset().mockResolvedValue({ response: 0 });
    electron.trashItem.mockReset();
    electron.showOpenDialog.mockReset().mockResolvedValue({ canceled: true, filePaths: [] });
    electron.showSaveDialog.mockReset().mockResolvedValue({ canceled: true });
  });
  afterEach(async () => {
    tools.close(); cleanup(); await Promise.all([runs.shutdown(), targets.shutdown()]); db.close(); vi.restoreAllMocks();
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-submit-ipc-")) fs.rmSync(root, { recursive: true, force: true });
  });
  const submit = (version = 1, confirm: boolean = true, sender = event) => electron.handlers.get(IPC.aiGenerationPlanSubmit)!(sender, id, version, confirm);
  it("rebinds a trusted existing chat to an already-bound target without dialogs, remote switches or generation", async () => {
    const other = core.createProject({ name: "新 MCP 项目", platformWorkspaceId: "space-b", platformProjectId: "catalog-b",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-b&sessionId=session-b" });
    const input = { target: projectGenerationTarget(other), expectedRevision: 0, expectedPlanRevision: 1 };
    const handler = electron.handlers.get(IPC.aiGenerationTargetRebind)!;
    await expect(handler({ ...event, sender: { id: 999 } }, id, input)).rejects.toThrow("无权调用");
    for (const patch of [{ expectedRevision: -1 }, { approved: true }, { target: { ...input.target, apiKey: "forged" } }]) {
      await expect(handler(event, id, { ...input, ...patch })).rejects.toThrow();
    }
    expect(store.getConversation(id).projectId).toBe(projectId);
    const result = await handler(event, id, input);
    expect(result).toMatchObject({ conversation: { id, projectId: other.id }, revision: 1, generationPlan: { revision: 2, target: { localProjectId: other.id } } });
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(openTarget).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
    const toolsList = JSON.stringify(await toolRequest("tools/list", {}));
    expect(toolsList).not.toContain("rebind_generation_target"); expect(toolsList).not.toContain("submitFromUser");
  });
  it.each(["navigate", "dispose", "target", "plan"])("rechecks %s during asynchronous click preparation without any confirmation dialog", async change => {
    const prepare = core.prepareMedia.bind(core);
    vi.spyOn(core, "prepareMedia").mockImplementationOnce(async (files, copies, commit, check) => {
      if (change === "navigate") (window.webContents.mainFrame as any).url = "https://untrusted.invalid";
      if (change === "dispose") cleanup();
      if (change === "target") core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=changed" });
      if (change === "plan") plans.save(id, { prompt: "新版方案", count: 1, materials: [] }, 1);
      return prepare(files, copies, commit, check);
    });
    await expect(submit()).rejects.toThrow();
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0); expect(store.latestSubmission(id)).toBeNull();
  });
  it("quick image edit accepts only trusted strict IDs/settings and requires a cancel-default native confirmation", async () => {
    const handler = electron.handlers.get(IPC.aiChatImageQuickEdit)!, state = electron.handlers.get(IPC.aiChatImageQuickEditState)!;
    const submissionId = randomUUID(), input = { requestId: randomUUID(), prompt: "改为西装", modelName: "Seedream 5.5", aspectRatio: "1:1", resolution: "2K" };
    const untrusted = { ...event, sender: { id: 999 } };
    await expect(handler(untrusted, id, submissionId, "result", input)).rejects.toThrow("无权调用");
    await expect(state(untrusted, id, submissionId, "result", input.requestId)).rejects.toThrow("无权调用");
    for (const patch of [{ outputUrl: "https://evil.invalid/1.png" }, { filePath: "C:/private/secret" }, { autoPortraitAudit: false }, { requestId: "bad" }, { prompt: "  " }]) {
      await expect(handler(event, id, submissionId, "result", { ...input, ...patch })).rejects.toThrow();
    }
    expect(chatResults.quickEdit).not.toHaveBeenCalled(); expect(electron.showMessageBox).not.toHaveBeenCalled();
    electron.showMessageBox.mockResolvedValueOnce({ response: 0 });
    expect(await handler(event, id, submissionId, "result", input)).toEqual({ submitted: false, pending: false });
    expect(electron.showMessageBox.mock.calls[0][1]).toMatchObject({ title: "确认改图（可能扣费）", defaultId: 0, cancelId: 0 });
    const check = chatResults.quickEdit.mock.calls[0][5]; check();
    (window.webContents.mainFrame as any).url = "https://other.invalid/";
    expect(check).toThrow("页面已关闭或变化"); expect(core.listJobs()).toEqual([]);
  });
  it("accepts only strict chat/result IDs for editor drops through the trusted frame", async () => {
    const handler = electron.handlers.get(IPC.aiChatGenerationEditReference)!, source = { conversationId: id, submissionId: randomUUID(), resultId: "source-result" };
    const submissionId = randomUUID(), requestId = randomUUID();
    const invoke = (sender = event, value: unknown = source) => handler(sender, id, submissionId, "target-result", requestId, value);
    await expect(invoke({ ...event, sender: { id: 999 } })).rejects.toThrow("无权调用");
    await expect(invoke(event, { ...source, url: "https://evil.invalid/image.png" })).rejects.toThrow();
    await expect(invoke(event, { ...source, filePath: "C:/private/file.png" })).rejects.toThrow();
    await expect(invoke(event, { ...source, submissionId: "not-uuid" })).rejects.toThrow();
    expect(chatResults.importEditReference).not.toHaveBeenCalled();
    await expect(invoke()).resolves.toEqual([]);
    expect(chatResults.importEditReference).toHaveBeenCalledExactlyOnceWith(id, submissionId, "target-result", requestId, source, expect.any(Function));
    const assertWindow = chatResults.importEditReference.mock.calls[0][5]; assertWindow();
    (window.webContents.mainFrame as any).url = "https://other.invalid/"; expect(assertWindow).toThrow("页面已关闭或变化");
    expect(chatReference).not.toHaveBeenCalled(); expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
  });
  it("restricts repeat to trusted human IPC and submits the explicit new-batch click without a second dialog", async () => {
    const first = runs.start(id, 1, true); await runs.drain();
    const repeat = electron.handlers.get(IPC.aiGenerationPlanRepeat)!;
    await expect(repeat({ ...event, sender: { id: 999 } }, id, 1, first.id, true)).rejects.toThrow("无权调用");
    await expect(repeat(event, id, 1, first.id, false)).rejects.toThrow();
    await expect(repeat(event, id, 1, "bad-id", true)).rejects.toThrow();
    expect(electron.showMessageBox).not.toHaveBeenCalled();
    expect(store.generationPlan(id)?.revision).toBe(1); expect(core.listJobs()).toHaveLength(1);
    const next = await repeat(event, id, 1, first.id, true); await runs.drain();
    expect(next.submission.repeatedFromSubmissionId).toBe(first.id); expect(next.plan.revision).toBe(2);
    expect((await repeat(event, id, 1, first.id, true)).submission.id).toBe(next.submission.id);
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(2);
  });
  it("accepts an explicit new-plan click even when old task receipts remain unresolved without rewriting old tasks", async () => {
    const old = runs.start(id, 1, true); await runs.drain();
    const job = core.listJobsByKind("generation")[0];
    core.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialAttempt: { state: "sending", receiptRejected: true,
      returnedIdEvidence: { taskId: 2286845 }, returnedIds: { taskId: 2286845 } },
      officialReceiptInspection: { taskId: 2286845, status: "SUCCESS", checkedAt: new Date().toISOString(), receiptStillRejected: true,
        mismatches: [], optionMismatch: false, materialMismatch: false } },
    { status: "needs-human", platformTaskId: `official-pending:${job.id}`, errorCode: "OFFICIAL_SUBMISSION_UNKNOWN" });
    store.saveSubmission({ ...store.submission(old.id).submission, status: "attention", successBoundary: null });
    const frozen = core.getJob(job.id);
    plans.save(id, { prompt: "新的独立请求", count: 1, materials: [], settings: { mode: "text-to-video" } }, 1);
    expect(core.getJob(job.id)).toEqual(frozen); expect(core.listJobs()).toHaveLength(1);
    const next = await submit(2); await runs.drain();
    expect(next.id).not.toBe(old.id); expect(next.priorSubmissionConsent).toBeUndefined();
    expect(core.getJob(job.id)).toEqual(frozen); expect(core.listJobs()).toHaveLength(2); expect(electron.showMessageBox).not.toHaveBeenCalled();
  });
  it("validates image-reference IDs and exact expected attachments behind the trusted frame, without a save dialog or generation", async () => {
    const reference = electron.handlers.get(IPC.aiChatImageReference)!, submissionId = randomUUID();
    await expect(reference({ ...event, sender: { id: 20 } }, id, submissionId, "result", [])).rejects.toThrow("无权调用");
    await expect(reference(event, id, submissionId, { url: "https://evil.invalid" }, [])).rejects.toThrow();
    await expect(reference(event, id, submissionId, "result", ["not-an-id"])).rejects.toThrow();
    expect(chatReference).not.toHaveBeenCalled();
    expect(await reference(event, id, submissionId, "result", [])).toMatchObject({ id });
    expect(chatReference).toHaveBeenCalledExactlyOnceWith(id, submissionId, "result", [], expect.any(Function));
    (window.webContents.mainFrame as any).url = "https://other.invalid/";
    expect(() => chatReference.mock.calls[0][4]()).toThrow("页面已关闭或变化");
    expect(electron.showSaveDialog).not.toHaveBeenCalled(); expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  const toolRequest = async (method: string, params: unknown) => {
    const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
    expect(response.status).toBe(200); return (await response.json() as any).result;
  };
  const callGeneration = (args: unknown = { revision: 1 }) => toolRequest("tools/call", { name: "request_generation", arguments: args });
  it("changes both model preferences only through validated, versioned trusted IPC", async () => {
    store.ensureGenerationModels(id);
    const handler = electron.handlers.get(IPC.aiConversationUpdate)!, generationModels = { imageModel: "MiniMax H3 Image", videoModel: "Seedance 2.5 全能参考(海外版)" };
    const update = { generationModels, expectedGenerationModelsRevision: 1 };
    await expect(handler({ ...event, sender: { id: 999 } }, id, update)).rejects.toThrow("无权调用");
    await expect(handler(event, id, { ...update, draft: "cannot mix changes" })).rejects.toThrow();
    await expect(handler(event, id, { generationModels })).rejects.toThrow();
    expect(store.getConversation(id).generationModelsRevision).toBe(1);
    expect(await handler(event, id, update)).toMatchObject({ generationModels, generationModelsRevision: 2 });
    await expect(handler(event, id, update)).rejects.toThrow("模型选择已变化");
    expect(core.listJobs()).toHaveLength(0); expect(electron.showMessageBox).not.toHaveBeenCalled();
  });
  it("exposes the human model lock to tools and rejects an alternative model from Agent or Skill content", async () => {
    store.ensureGenerationModels(id);
    const context = await toolRequest("tools/call", { name: "get_generation_context", arguments: { modelName: "MiniMax H3 Image", includeModels: true } });
    expect(JSON.stringify(context)).toContain("human-composer");
    expect(JSON.stringify(context)).toContain("Nanobanana 2.1 稳定版");
    const alternative = await toolRequest("tools/call", { name: "save_generation_plan", arguments: {
      expectedRevision: 1, prompt: "Skill或旧聊天要求改用其他模型", count: 1, materials: [], settings: { mode: "image-generation", modelName: "MiniMax H3 Image" },
    } });
    expect(alternative.isError).toBe(true); expect(JSON.stringify(alternative)).toContain("生成模型已锁定");
    expect(store.generationPlan(id)?.revision).toBe(1); expect(core.listJobs()).toHaveLength(0);
    const saved = await toolRequest("tools/call", { name: "save_generation_plan", arguments: {
      expectedRevision: 1, prompt: "使用所选模型", count: 1, materials: [], settings: { mode: "image-generation", modelName: "Nanobanana 2.1 稳定版", resolution: "2K", smartBalance: false, networkEnabled: false },
    } });
    expect(saved.isError).not.toBe(true); expect(store.generationPlan(id)).toMatchObject({ revision: 2, generationModelsRevision: 1 });
    expect(core.listJobs()).toHaveLength(0);
  });
  it("guards chat result reads/downloads with the trusted main frame and validated identities", async () => {
    const submission = randomUUID(), untrusted = { ...event, sender: { id: 999 } };
    await expect(electron.handlers.get(IPC.aiChatGenerationResult)!(untrusted, id, submission, "result")).rejects.toThrow("无权调用");
    await expect(electron.handlers.get(IPC.aiChatGenerationDownload)!(untrusted, id, submission, "result")).rejects.toThrow("无权调用");
    await expect(electron.handlers.get(IPC.aiChatGenerationResult)!(event, "bad-id", submission, "result")).rejects.toThrow();
    expect(chatResults.result).not.toHaveBeenCalled(); expect(electron.showSaveDialog).not.toHaveBeenCalled();
    await electron.handlers.get(IPC.aiChatGenerationResult)!(event, id, submission, "result");
    expect(chatResults.result).toHaveBeenCalledExactlyOnceWith(id, submission, "result");
  });
  it("downloads a selected chat result through a native save dialog only, and does not treat cancel as success", async () => {
    const submission = randomUUID(), handler = electron.handlers.get(IPC.aiChatGenerationDownload)!;
    expect(await handler(event, id, submission, "result")).toBeNull(); expect(chatResults.download).not.toHaveBeenCalled();
    electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath: path.join(root, "original.png") });
    expect(await handler(event, id, submission, "result")).toEqual({ path: path.join(root, "original.png") });
    expect(chatResults.download).toHaveBeenCalledExactlyOnceWith(id, submission, "result", path.join(root, "original.png"));
    expect(core.listJobs()).toEqual([]); expect(ensureAppReady).not.toHaveBeenCalled();
  });
  it("blocks unverified originals, duplicate dialogs and late saves after disposal", async () => {
    const submission = randomUUID(), handler = electron.handlers.get(IPC.aiChatGenerationDownload)!;
    chatResults.result.mockReturnValueOnce({ canDownload: false });
    await expect(handler(event, id, submission, "result")).rejects.toThrow("原件尚未");
    expect(electron.showSaveDialog).not.toHaveBeenCalled();
    let release!: (value: unknown) => void;
    electron.showSaveDialog.mockImplementation(() => new Promise(done => { release = done; }));
    const first = handler(event, id, submission, "result");
    await expect(handler(event, id, submission, "result")).rejects.toThrow("正在下载");
    cleanup(); release({ canceled: false, filePath: path.join(root, "late.png") });
    expect(await first).toBeNull(); expect(chatResults.download).not.toHaveBeenCalled();
  });
  it("does not continue a download if the original trusted page navigated while the save dialog was open", async () => {
    electron.showSaveDialog.mockImplementation(async () => { (window.webContents.mainFrame as any).url = "https://other.invalid/"; return { canceled: false, filePath: path.join(root, "late.png") }; });
    await expect(electron.handlers.get(IPC.aiChatGenerationDownload)!(event, id, randomUUID(), "result")).rejects.toThrow("页面已关闭或变化");
    expect(chatResults.download).not.toHaveBeenCalled();
  });
  it.each(["hidden", "minimized", "visible"] as const)("reveals the existing %s owner before model-request approval without approving it", async state => {
    windowVisible = state === "visible"; windowMinimized = state === "minimized";
    const before = core.getProject(projectId), plan = store.generationPlan(id);
    electron.showMessageBox.mockResolvedValue({ response: 0 });
    await expect(runs.request(id, 1)).rejects.toThrow("已取消生成");
    expect(electron.showMessageBox).toHaveBeenCalledOnce(); expect(core.listJobs()).toEqual([]);
    expect(electron.showMessageBox.mock.calls[0][0]).toBe(window);
    expect(electron.showMessageBox.mock.calls[0][1]).toMatchObject({ defaultId: 0, cancelId: 0 });
    expect(windowVisible).toBe(true); expect(windowMinimized).toBe(false);
    expect(visibilityCalls).toEqual(state === "hidden" ? ["show", "focus"] : state === "minimized" ? ["restore", "focus"] : ["focus"]);
    expect(vi.mocked(window.focus).mock.invocationCallOrder[0]).toBeLessThan(electron.showMessageBox.mock.invocationCallOrder[0]);
    expect(core.getProject(projectId)).toEqual(before); expect(store.generationPlan(id)).toEqual(plan);
    expect(ensureAppReady).not.toHaveBeenCalled(); expect(openTarget).not.toHaveBeenCalled();
  });
  it("does not show a paid dialog or submit when revealing the existing owner fails", async () => {
    windowVisible = false; vi.mocked(window.show).mockImplementation(() => { throw Error("synthetic native show failure"); });
    await expect(runs.request(id, 1)).rejects.toThrow("synthetic native show failure");
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(window.focus).not.toHaveBeenCalled();
    expect(core.listJobs()).toEqual([]); expect(ensureAppReady).not.toHaveBeenCalled();
  });
  it("does not activate the app for untrusted initial or continuation requests", async () => {
    windowVisible = false;
    const untrusted = { ...event, sender: { id: 999 } };
    await expect(submit(1, true, untrusted)).rejects.toThrow("无权调用");
    await expect(electron.handlers.get(IPC.aiGenerationSubmissionContinue)!(untrusted, id, randomUUID(), true)).rejects.toThrow("无权调用");
    expect(visibilityCalls).toEqual([]); expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("bounds the model-request approval even for a huge multi-line prompt", async () => {
    const prompt = "这是很长的完整提示词，不应放进系统对话框。\n".repeat(3000);
    plans.save(id, { prompt, count: 1, materials: [] }, 1);
    const before = core.getProject(projectId), plan = store.generationPlan(id);
    await expect(runs.request(id, 2)).rejects.toThrow("已取消生成");
    const options = electron.showMessageBox.mock.calls[0][1];
    expect(options.message).toBe("AI 导演申请生成 1 条");
    expect(options.detail).toContain("项目：目标项目"); expect(options.detail).toContain("见右侧生成方案");
    expect(options.detail.length).toBeLessThan(600); expect(options.detail).not.toContain(prompt.slice(0, 40));
    expect(options).toMatchObject({ defaultId: 0, cancelId: 0 });
    expect(core.getProject(projectId)).toEqual(before); expect(store.generationPlan(id)).toEqual(plan);
    expect(ensureAppReady).not.toHaveBeenCalled(); expect(openTarget).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("shows the existing official destination in the cancelled local workbench confirmation without retargeting", async () => {
    const before = core.getProject(projectId);
    await expect(electron.handlers.get(IPC.aiGenerationPlanApply)!(event, id, 1, true)).rejects.toThrow("已取消");
    const options = electron.showMessageBox.mock.calls[0][1];
    expect(options.message).toBe("将方案填入本地草稿「目标项目」");
    expect(options.detail).toContain("本地草稿：目标项目\n心影项目 ID：remote\n心影会话：session");
    expect(core.getProject(projectId)).toEqual(before); expect(openTarget).not.toHaveBeenCalled(); expect(core.listJobs()).toEqual([]);
  });
  it("exposes only a revision in the model request schema, never an approval or a replacement target", async () => {
    const listed = await toolRequest("tools/list", {});
    const definition = listed.tools.find((tool: any) => tool.name === "request_generation");
    expect(Object.keys(definition.inputSchema.properties)).toEqual(["revision"]);
    expect(definition.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
    for (const args of [{ revision: 1, confirm: true }, { revision: 1, approved: true }, { revision: 1, conversationId: id }, { revision: 1, count: 10 }, { revision: 0 }, { revision: 1, projectId }]) {
      expect((await callGeneration(args)).isError).toBe(true);
    }
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
  });
  it("routes the actual model MCP request through the same native dialog and waits for a confirmed receipt without model polling", async () => {
    expect((await callGeneration()).isError).toBe(true); expect(core.listJobs()).toHaveLength(0);
    expect(electron.showMessageBox.mock.calls[0][1]).toMatchObject({ defaultId: 0, cancelId: 0, buttons: ["取消", "确认上传并生成"] });
    electron.showMessageBox.mockResolvedValue({ response: 1 });
    const accepted = await callGeneration(); expect(accepted.isError).toBeUndefined();
    const receipt = JSON.parse(accepted.content[0].text);
    expect(receipt).toMatchObject({ status: "submitted", count: 1, planRevision: 1, successBoundary: "heart-generating" });
    expect(receipt.jobs[0]).toMatchObject({ platformTaskId: expect.stringMatching(/^official:fixture-/), receiptConfirmed: true });
    expect(electron.showMessageBox.mock.calls[1][1].detail).toContain("完整提示词、素材和目标见右侧生成方案");
    const again = JSON.parse((await callGeneration()).content[0].text);
    expect(again.submissionId).toBe(receipt.submissionId); expect((await submit()).id).toBe(receipt.submissionId);
    expect(electron.showMessageBox).toHaveBeenCalledTimes(2); expect(ensureAppReady).toHaveBeenCalledOnce(); expect(core.listJobs()).toHaveLength(1);
  });
  it.each(["owner", "dispose", "destroy"] as const)("rejects a late model-request approval after %s", async action => {
    electron.showMessageBox.mockImplementation(async () => {
      if (action === "owner") active = { conversationId: id, turnToken: "different-turn" };
      if (action === "dispose") cleanup();
      if (action === "destroy") windowDestroyed = true;
      return { response: 1 };
    });
    expect((await callGeneration()).isError).toBe(true);
    expect(ensureAppReady).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0); expect(store.latestSubmission(id)).toBeNull();
  });
  it("guards multi-frame video IPC and rejects permission/approval flags in options", async () => {
    const preview = electron.handlers.get(IPC.aiVideoStoryboard)!; const inspect = vi.spyOn(workspace, "videoStoryboard").mockResolvedValue({ path: "fixture.mp4", size: 1, durationSeconds: 1, startSeconds: 0, endSeconds: 1, sampling: "uniform-midpoints", frames: [], warnings: [] });
    await expect(preview({ ...event, sender: { id: 999 } }, id, "fixture.mp4", {})).rejects.toThrow("无权调用");
    await expect(preview({ ...event, senderFrame: { url: "https://blueaivideo.com/" } }, id, "fixture.mp4", {})).rejects.toThrow("无权调用");
    for (const options of [{ count: 9 }, { approved: true }, { cloudAnalysis: true }]) await expect(preview(event, id, "fixture.mp4", options)).rejects.toThrow();
    expect(inspect).not.toHaveBeenCalled(); await preview(event, id, "fixture.mp4", { count: 2, startSeconds: 0, endSeconds: 1 });
    expect(inspect).toHaveBeenCalledExactlyOnceWith(id, "fixture.mp4", { count: 2, startSeconds: 0, endSeconds: 1 });
    expect(core.listJobs()).toHaveLength(0); expect(electron.showMessageBox).not.toHaveBeenCalled();
  });
  it("keeps workbench history/restore in the trusted main frame and requires a cancel-default native dialog", async () => {
    const applied = plans.apply(id, 1, true); const preview = plans.workbench.preview(id, applied.backupId);
    const restore = electron.handlers.get(IPC.aiWorkbenchBackupRestore)!;
    for (const channel of [IPC.aiWorkbenchBackups, IPC.aiWorkbenchBackupPreview, IPC.aiWorkbenchBackupRestore]) {
      await expect(electron.handlers.get(channel)!({ ...event, sender: { id: 987 } }, id, applied.backupId, preview.token, true)).rejects.toThrow("无权调用");
      await expect(electron.handlers.get(channel)!({ ...event, senderFrame: { ...event.senderFrame } }, id, applied.backupId, preview.token, true)).rejects.toThrow("无权调用");
    }
    await expect(restore(event, id, applied.backupId, preview.token, false)).rejects.toThrow(); expect(electron.showMessageBox).not.toHaveBeenCalled();
    await expect(restore(event, id, applied.backupId, preview.token, true)).rejects.toThrow("已取消恢复");
    const options = electron.showMessageBox.mock.calls[0][1]; expect(options).toMatchObject({ title: "恢复工作台草稿", defaultId: 0, cancelId: 0 }); expect(options.detail).toContain("不");
    electron.showMessageBox.mockResolvedValue({ response: 1 }); const result = await restore(event, id, applied.backupId, preview.token, true);
    expect(result.project.prompt).toBe(""); expect(result.submitted).toBe(false); expect(result.plan.workbenchRestoredAt).toBeTruthy();
    expect(core.listJobs()).toHaveLength(0); expect(ensureAppReady).not.toHaveBeenCalled();
  });
  it("rechecks the current workbench after native restore approval and rejects stale previews", async () => {
    const applied = plans.apply(id, 1, true); const preview = plans.workbench.preview(id, applied.backupId);
    electron.showMessageBox.mockImplementation(async () => { core.updateProject(projectId, { prompt: "原生确认期间的新输入" }); return { response: 1 }; });
    await expect(electron.handlers.get(IPC.aiWorkbenchBackupRestore)!(event, id, applied.backupId, preview.token, true)).rejects.toThrow("已变化");
    expect(core.getProject(projectId).prompt).toBe("原生确认期间的新输入"); expect(core.listJobs()).toHaveLength(0);
  });
  it("does not stack native restore approvals or write after shutdown while a dialog is open", async () => {
    const applied = plans.apply(id, 1, true); const preview = plans.workbench.preview(id, applied.backupId);
    let respond!: (value: { response: number }) => void;
    electron.showMessageBox.mockImplementation(() => new Promise(resolve => { respond = resolve; }));
    const restore = electron.handlers.get(IPC.aiWorkbenchBackupRestore)!;
    const first = restore(event, id, applied.backupId, preview.token, true);
    await expect(restore(event, id, applied.backupId, preview.token, true)).rejects.toThrow("正在确认恢复");
    plans.workbench.close(); respond({ response: 1 }); await expect(first).rejects.toThrow("正在退出");
    expect(core.getProject(projectId).prompt).toBe("海浪"); expect(electron.showMessageBox).toHaveBeenCalledOnce();
  });
  it("keeps attachment mutation behind the trusted frame and refuses injected draft attachment identities", async () => {
    const file = path.join(root, "script.txt"); fs.writeFileSync(file, "fixture"); workspace.grant(id, { root, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    for (const channel of [IPC.aiAttachmentsAdd, IPC.aiAttachmentRemove, IPC.aiAttachmentsPick]) await expect(electron.handlers.get(channel)!({ ...event, sender: { id: 987 } }, id, [file])).rejects.toThrow("无权调用");
    await expect(electron.handlers.get(IPC.aiConversationUpdate)!(event, id, { draftAttachments: [{ path: file, sourceVersion: "forged" }] })).rejects.toThrow();
    const result = await electron.handlers.get(IPC.aiAttachmentsAdd)!(event, id, [file]); expect(result.draftAttachments).toHaveLength(1); expect(result.workspace.cloudAnalysis).toBe(false);
    expect(electron.showOpenDialog).not.toHaveBeenCalled(); expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
  });
  it("cancels the attachment picker without a mutation or implicit grant, and validates selected source paths", async () => {
    const file = path.join(root, "script.txt"); fs.writeFileSync(file, "fixture"); const pick = electron.handlers.get(IPC.aiAttachmentsPick)!;
    await expect(pick(event, id, "files")).rejects.toThrow("授权本地工作区"); expect(electron.showOpenDialog).not.toHaveBeenCalled();
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: false, platformUpload: false }); expect(await pick(event, id, "files")).toBeNull(); expect(store.getConversation(id).draftAttachments).toBeUndefined();
    electron.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] }); const selected = await pick(event, id, "files");
    expect(selected.draftAttachments[0].path).toBe(file); expect(selected.workspace).toMatchObject({ cloudAnalysis: false, platformUpload: false });
  });
  it("keeps archived attachment reads/exports in the trusted frame and requires native destination choice", async () => {
    const file = path.join(root, "archived.txt"); fs.writeFileSync(file, "original fixture"); workspace.grant(id, { root, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    const service = new AiAttachmentService(store, workspace); service.add(id, [file]); const messageId = randomUUID();
    const stage = await service.archive.stage(id, messageId, service.forSend(id), new AbortController().signal, () => {});
    stage.commit(() => store.saveMessage({ id: messageId, conversationId: id, role: "user", text: "", attachments: stage.attachments, status: "completed", createdAt: new Date().toISOString() }));
    const attachmentId = stage.attachments[0].id; fs.unlinkSync(file);
    for (const channel of [IPC.aiAttachmentArchivePreview, IPC.aiAttachmentArchiveExport]) await expect(electron.handlers.get(channel)!({ ...event, sender: { id: 987 } }, id, messageId, attachmentId)).rejects.toThrow("无权调用");
    expect((await electron.handlers.get(IPC.aiAttachmentArchivePreview)!(event, id, messageId, attachmentId)).file.text).toBe("original fixture");
    expect(await electron.handlers.get(IPC.aiAttachmentArchiveExport)!(event, id, messageId, attachmentId)).toBeNull(); expect(fs.existsSync(file)).toBe(false);
    const restored = path.join(root, "restored.txt"); electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath: restored });
    expect(await electron.handlers.get(IPC.aiAttachmentArchiveExport)!(event, id, messageId, attachmentId)).toEqual({ path: restored }); expect(fs.readFileSync(restored, "utf8")).toBe("original fixture");
    expect(core.listJobs()).toHaveLength(0); expect(ensureAppReady).not.toHaveBeenCalled();
  });
  it.each(["revoke", "dispose"])("rejects late archive save choices after %s", async action => {
    const file = path.join(root, "archived.txt"); fs.writeFileSync(file, "fixture"); workspace.grant(id, { root, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    const service = new AiAttachmentService(store, workspace); service.add(id, [file]); const messageId = randomUUID();
    const stage = await service.archive.stage(id, messageId, service.forSend(id), new AbortController().signal, () => {});
    stage.commit(() => store.saveMessage({ id: messageId, conversationId: id, role: "user", text: "", attachments: stage.attachments, status: "completed", createdAt: new Date().toISOString() }));
    const target = path.join(root, "never-written.txt"); electron.showSaveDialog.mockImplementation(async () => { if (action === "revoke") workspace.revoke(id); else cleanup(); return { canceled: false, filePath: target }; });
    const request = electron.handlers.get(IPC.aiAttachmentArchiveExport)!(event, id, messageId, stage.attachments[0].id);
    if (action === "revoke") await expect(request).rejects.toThrow("权限已变化"); else expect(await request).toBeNull(); expect(fs.existsSync(target)).toBe(false);
  });
  it("rejects a late picker selection if workspace access changed while its native dialog was open", async () => {
    const file = path.join(root, "script.txt"); fs.writeFileSync(file, "fixture"); workspace.grant(id, { root, mode: "read-only", cloudAnalysis: false, platformUpload: false });
    electron.showOpenDialog.mockImplementation(async () => { workspace.revoke(id); return { canceled: false, filePaths: [file] }; });
    await expect(electron.handlers.get(IPC.aiAttachmentsPick)!(event, id, "files")).rejects.toThrow("权限已变化"); expect(store.getConversation(id).draftAttachments).toBeUndefined();
  });
  it("keeps target selection human-only and defaults native new-session confirmation to cancel", async () => {
    const select = electron.handlers.get(IPC.aiGenerationConversationSelect)!;
    const input = { action: "new", requestId: "ba3a5d6a-c990-4d19-80cc-acdaec544eee", expectedRevision: 0 };
    await expect(select({ ...event, sender: { id: 987 } }, id, input)).rejects.toThrow("无权调用");
    await expect(select(event, id, { ...input, approved: true })).rejects.toThrow(); expect(electron.showMessageBox).not.toHaveBeenCalled();
    await expect(select(event, id, input)).rejects.toThrow("已取消"); expect(openTarget).not.toHaveBeenCalled();
    const options = electron.showMessageBox.mock.calls[0][1]; expect(options.defaultId).toBe(0); expect(options.cancelId).toBe(0); expect(options.detail).toContain("不提交生成");
    expect(options.detail).toContain("本地草稿：目标项目\n心影项目 ID：remote\n心影会话：session");
    expect(options.detail).toContain("目标会话：由心影返回真实新会话编号");
    electron.showMessageBox.mockResolvedValue({ response: 1 });
    expect(await select(event, id, input)).toMatchObject({ target: { sessionId: "new-official-session" }, revision: 1 });
    expect(openTarget).toHaveBeenCalledOnce(); expect(core.listJobs()).toHaveLength(0);
  });
  it("requires native confirmation for local current-session adoption and never opens the remote gateway", async () => {
    const url = new URL(core.getProject(projectId).platformUrl); url.searchParams.set("sessionId", "current-workbench");
    core.updateProject(projectId, { platformUrl: url.toString() });
    const before = core.getProject(projectId), plan = store.generationPlan(id);
    const select = electron.handlers.get(IPC.aiGenerationConversationSelect)!;
    const choice = { action: "select", sessionId: "current-workbench", expectedRevision: 0 };
    await expect(select(event, id, choice)).rejects.toThrow("已取消");
    expect(targets.state(id).target?.sessionId).toBe("session");
    const options = electron.showMessageBox.mock.calls[0][1];
    expect(options).toMatchObject({ defaultId: 0, cancelId: 0 });
    expect(options.detail).toContain("仅让此 AI 对话采用工作台已经选定的当前会话");
    expect(options.detail).toContain("不处理或重试旧任务");
    expect(options.detail).not.toContain("会更新此项目工作台");
    electron.showMessageBox.mockResolvedValue({ response: 1 });
    expect(await select(event, id, choice)).toMatchObject({ revision: 1, matchesWorkbench: true, target: { sessionId: "current-workbench" } });
    expect(openTarget).not.toHaveBeenCalled(); expect(core.getProject(projectId)).toEqual(before);
    expect(store.generationPlan(id)).toEqual(plan); expect(core.listJobs()).toHaveLength(0);
  });
  it("keeps official project queries and local-only selection behind the trusted frame and validates inputs", async () => {
    const originalProject = core.getProject(projectId);
    const choice = { contextRef: "observed-official-project", projectId: "new-remote-project", projectName: "官方目录中的项目", teamId: "team-two", teamName: "团队", groupId: "group", groupName: "组织", spaceType: "TEAM" };
    const projects = vi.fn(async () => ({ items: [choice], total: 1, page: 1, pageSize: 25, hasMore: false }));
    const selection = vi.fn((ref: string) => { if (ref !== choice.contextRef) throw Error("目录已过期"); return choice; });
    targets.configure({ directory: { projects, selection }, conversations: async () => [], open: openTarget });
    const query = electron.handlers.get(IPC.aiGenerationProjects)!, select = electron.handlers.get(IPC.aiGenerationOfficialProjectSelect)!;
    for (const invalid of [{ ...event, sender: { id: 987 } }, { ...event, senderFrame: { url: "https://blueaivideo.com" } }]) {
      await expect(query(invalid, id, "", 1)).rejects.toThrow("无权调用"); await expect(select(invalid, id, choice.contextRef, 0)).rejects.toThrow("无权调用");
    }
    await expect(query(event, id, "x".repeat(201), 1)).rejects.toThrow(); await expect(query(event, id, "", 0)).rejects.toThrow();
    await expect(select(event, id, { ...choice, approved: true }, 0)).rejects.toThrow(); expect(projects).not.toHaveBeenCalled(); expect(selection).not.toHaveBeenCalled();
    expect(await query(event, id, "", 1)).toMatchObject({ total: 1 });
    await expect(select(event, id, "not-observed", 0)).rejects.toThrow("目录已过期");
    const result = await select(event, id, choice.contextRef, 0); expect(result.target).toMatchObject({ remoteProjectId: choice.projectId, sessionId: "" });
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(openTarget).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
    expect(core.getProject(projectId)).toEqual(originalProject);
  });
  it("does not switch sessions if the workbench changes while target confirmation is displayed", async () => {
    electron.showMessageBox.mockImplementation(async () => { core.updateProject(projectId, { prompt: "新草稿，不能覆盖" }); return { response: 1 }; });
    await expect(electron.handlers.get(IPC.aiGenerationConversationSelect)!(event, id, { action: "select", sessionId: "different", expectedRevision: 0 })).rejects.toThrow("确认期间");
    expect(openTarget).not.toHaveBeenCalled(); expect(core.getProject(projectId).prompt).toBe("新草稿，不能覆盖"); expect(targets.state(id).target?.sessionId).toBe("session");
  });
  it("organizes files only for the trusted frame after a cancel-default native dialog", async () => {
    const file = path.join(root, "source.bin"); fs.writeFileSync(file, "fixture");
    workspace.grant(id, { root, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    const input = { requestId: "ba3a5d6a-c990-4d19-80cc-acdaec544eee", action: "trash", path: file, expectedVersion: workspace.fileInfo(id, file).version };
    const organize = electron.handlers.get(IPC.aiFileOrganize)!;
    await expect(organize({ ...event, sender: { id: 20 } }, id, input)).rejects.toThrow("无权调用");
    await expect(organize(event, id, { ...input, confirm: true })).rejects.toThrow(); expect(electron.showMessageBox).not.toHaveBeenCalled();
    const cancelled = await organize(event, id, input); expect(cancelled.status).toBe("cancelled"); expect(electron.trashItem).not.toHaveBeenCalled();
    electron.showMessageBox.mockResolvedValue({ response: 1 }); electron.trashItem.mockImplementation(async candidate => { fs.unlinkSync(candidate); });
    const result = await organize(event, id, { ...input, requestId: "2d392d59-83d1-46cb-b7f0-9b744fc243d0" });
    expect(result.status).toBe("completed"); expect(electron.trashItem).toHaveBeenCalledExactlyOnceWith(file);
    const options = electron.showMessageBox.mock.calls.at(-1)![1]; expect(options.defaultId).toBe(0); expect(options.cancelId).toBe(0);
    expect(options.detail).toContain("不向模型传输文件内容"); expect(options.detail).toContain("不会改用永久删除");
  });
  it("scans and organizes a whole folder only for the trusted main frame, with cancel-default counts and recoverability disclosure", async () => {
    const folder = path.join(root, "fixture-folder"), target = path.join(root, "folder-copy"); fs.mkdirSync(folder); fs.mkdirSync(path.join(folder, "empty")); fs.writeFileSync(path.join(folder, "script.txt"), "fixture");
    workspace.grant(id, { root, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    const scan = electron.handlers.get(IPC.aiFolderInfo)!, organize = electron.handlers.get(IPC.aiFileOrganize)!, stop = electron.handlers.get(IPC.aiWorkspaceStop)!;
    await expect(scan({ ...event, senderFrame: { ...event.senderFrame } }, id, folder)).rejects.toThrow("无权调用");
    await expect(stop({ ...event, sender: { id: 20 } }, id)).rejects.toThrow("无权调用");
    const info = await scan(event, id, folder); expect(info).toMatchObject({ fileCount: 1, directoryCount: 1, versionScope: "tree" });
    const input = { requestId: randomUUID(), action: "copy", path: folder, destination: target, expectedVersion: info.version, directory: true };
    expect((await organize(event, id, input)).status).toBe("cancelled"); expect(fs.existsSync(target)).toBe(false);
    electron.showMessageBox.mockResolvedValue({ response: 1 });
    expect((await organize(event, id, { ...input, requestId: randomUUID() })).status).toBe("completed");
    const options = electron.showMessageBox.mock.calls.at(-1)![1]; expect(options.defaultId).toBe(0); expect(options.cancelId).toBe(0);
    expect(options.detail).toContain("1 个文件、1 个子文件夹"); expect(options.detail).toContain("系统回收站"); expect(options.detail).toContain("ACL");
    expect(electron.trashItem).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
    await expect(stop(event, id)).resolves.toBeUndefined();
  });
  it("rejects the webview, subframe and missing confirm before displaying the dialog", async () => {
    await expect(submit(1, true, { ...event, sender: { id: 20 } })).rejects.toThrow("无权调用");
    await expect(submit(1, true, { ...event, senderFrame: { ...event.senderFrame } })).rejects.toThrow("无权调用");
    await expect(submit(1, false)).rejects.toThrow();
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(core.listJobs()).toHaveLength(0);
  });
  it("cancels without changing the project, approving, uploading or creating any jobs", async () => {
    const before = core.getProject(projectId);
    await expect(runs.request(id, 1)).rejects.toThrow("已取消生成");
    expect(store.latestSubmission(id)).toBeNull(); expect(core.getProject(projectId)).toEqual(before); expect(ensureAppReady).not.toHaveBeenCalled();
  });
  it.each(["session", "draft", "plan"] as const)("rechecks %s after the human confirmation instead of trusting its earlier snapshot", async change => {
    electron.showMessageBox.mockImplementation(async () => {
      if (change === "session") core.updateProject(projectId, { platformUrl: "https://blueaivideo.com/agentlab?projectId=remote&sessionId=different" });
      if (change === "draft") core.updateProject(projectId, { prompt: "刚修改的提示词" });
      if (change === "plan") plans.save(id, { prompt: "新版方案", count: 2, materials: [] }, 1);
      return { response: 1 };
    });
    await expect(runs.request(id, 1)).rejects.toThrow(/变化|更新/);
    expect(store.latestSubmission(id)).toBeNull(); expect(core.listJobs()).toHaveLength(0);
  });
  it("submits the explicit plan click with a long prompt intact and no second dialog, deduplicating repeated IPC", async () => {
    const prompt = "很长的提示词。\n".repeat(5000);
    plans.save(id, { prompt, count: 1, materials: [] }, 1);
    const value = await submit(2); await runs.drain();
    const again = await submit(2); expect(again.id).toBe(value.id); expect(again.successBoundary).toBe("heart-generating");
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(ensureAppReady).toHaveBeenCalledOnce(); expect(core.listJobs()).toHaveLength(1);
    expect(core.listJobs()[0].promptSnapshot).toBe(prompt);
  });
  it("scopes official recovery to the trusted frame and requires cancel-default native confirmation of the exact task", async () => {
    electron.showMessageBox.mockResolvedValue({ response: 1 }); const submitted = await submit(); await runs.drain();
    const job = core.listJobsByKind("generation")[0];
    core.recordJobExecutionState(job.id, { executionEngine: "official-mcp", officialAttempt: { state: "sending" } }, { status: "needs-human", platformTaskId: `official-pending:${job.id}` });
    store.saveSubmission({ ...store.submission(submitted.id).submission, status: "attention", successBoundary: null });
    const selectionId = "ba3a5d6a-c990-4d19-80cc-acdaec544eee";
    const candidate = { selectionId, taskId: 81, eventId: 71, status: "PROCESSING", prompt: "海浪", modelVariant: "fixture", createdAt: null, matchesIntent: true, reason: "fixture" };
    const gateway = { describe: vi.fn(() => candidate), candidates: vi.fn(async () => ({ jobId: job.id, candidates: [candidate], checkedAt: "now", nextCursor: null, message: "fixture" })), bind: vi.fn(async (_job: string, _choice: string, guard: () => void) => { guard(); return core.updateJob(job.id, { status: "running", platformTaskId: "official:81" }); }) };
    runs.configureReceipts(gateway); electron.showMessageBox.mockReset().mockResolvedValue({ response: 0 });
    const query = electron.handlers.get(IPC.aiGenerationReceiptCandidates)!, reconcile = electron.handlers.get(IPC.aiGenerationReceiptReconcile)!;
    for (const channel of [query, reconcile]) await expect(channel({ ...event, sender: { id: 999 } }, id, submitted.id, job.id, selectionId)).rejects.toThrow("无权调用");
    expect((await query(event, id, submitted.id, job.id)).candidates).toEqual([candidate]); expect(electron.showMessageBox).not.toHaveBeenCalled();
    await expect(reconcile(event, id, submitted.id, job.id, selectionId)).rejects.toThrow("已取消关联"); expect(gateway.bind).not.toHaveBeenCalled();
    const options = electron.showMessageBox.mock.calls[0][1]; expect(options.defaultId).toBe(0); expect(options.cancelId).toBe(0); expect(options.detail).toContain("官方任务：81；事件：71"); expect(options.detail).toContain("不会上传、重新生成或扣费");
    electron.showMessageBox.mockResolvedValue({ response: 1 });
    expect(await reconcile(event, id, submitted.id, job.id, selectionId)).toMatchObject({ status: "submitted", successBoundary: "heart-generating" }); expect(gateway.bind).toHaveBeenCalledOnce(); expect(core.listJobs()).toHaveLength(1);
  });
  it("native continuation is fee-explicit and cannot resume an attempted or newly changed take", async () => {
    electron.showMessageBox.mockResolvedValue({ response: 1 }); const submitted = await submit(); await runs.drain();
    const job = core.listJobsByKind("generation")[0]; core.updateJob(job.id, { status: "queued", platformTaskId: null, platformExecutionId: null, submittedAt: null });
    store.saveSubmission({ ...store.submission(submitted.id).submission, status: "attention", successBoundary: null });
    const resume = electron.handlers.get(IPC.aiGenerationSubmissionContinue)!;
    electron.showMessageBox.mockReset().mockResolvedValue({ response: 0 });
    await expect(resume(event, id, submitted.id, false)).rejects.toThrow(); expect(electron.showMessageBox).not.toHaveBeenCalled();
    await expect(resume(event, id, submitted.id, true)).rejects.toThrow("已取消继续");
    const options = electron.showMessageBox.mock.calls[0][1]; expect(options.defaultId).toBe(0); expect(options.title).toContain("可能扣费"); expect(options.detail).toContain("不创建新批次");
    electron.showMessageBox.mockImplementation(async () => { core.updateJob(job.id, { submittedAt: new Date().toISOString() }); return { response: 1 }; });
    await expect(resume(event, id, submitted.id, true)).rejects.toThrow("不能自动重提"); expect(core.listJobs()).toHaveLength(1); expect(ensureAppReady).toHaveBeenCalledOnce();
  });
  it.each(["hidden", "minimized", "visible"] as const)("reveals the existing %s owner before continuation and preserves a cancelled batch", async state => {
    electron.showMessageBox.mockResolvedValue({ response: 1 }); const submitted = await submit(); await runs.drain();
    const job = core.listJobsByKind("generation")[0];
    core.updateJob(job.id, { status: "queued", platformTaskId: null, platformExecutionId: null, submittedAt: null });
    store.saveSubmission({ ...store.submission(submitted.id).submission, status: "attention", successBoundary: null });
    const before = core.getJob(job.id);
    visibilityCalls = []; windowVisible = state === "visible"; windowMinimized = state === "minimized";
    vi.mocked(window.focus).mockClear();
    electron.showMessageBox.mockReset().mockResolvedValue({ response: 0 });
    await expect(electron.handlers.get(IPC.aiGenerationSubmissionContinue)!(event, id, submitted.id, true)).rejects.toThrow("已取消继续");
    expect(electron.showMessageBox).toHaveBeenCalledOnce(); expect(core.getJob(job.id)).toEqual(before);
    expect(electron.showMessageBox.mock.calls[0][0]).toBe(window);
    expect(electron.showMessageBox.mock.calls[0][1]).toMatchObject({ defaultId: 0, cancelId: 0, buttons: ["取消", "确认继续剩余 1 条"] });
    expect(windowVisible).toBe(true); expect(windowMinimized).toBe(false);
    expect(visibilityCalls).toEqual(state === "hidden" ? ["show", "focus"] : state === "minimized" ? ["restore", "focus"] : ["focus"]);
    expect(vi.mocked(window.focus).mock.invocationCallOrder[0]).toBeLessThan(electron.showMessageBox.mock.invocationCallOrder[0]);
    expect(core.listJobs()).toHaveLength(1); expect(ensureAppReady).toHaveBeenCalledOnce();
  });
  it.each(["destroyed", "show-failed"] as const)("does not continue an unsent take if its owner is %s", async state => {
    electron.showMessageBox.mockResolvedValue({ response: 1 }); const submitted = await submit(); await runs.drain();
    const job = core.listJobsByKind("generation")[0];
    core.updateJob(job.id, { status: "queued", platformTaskId: null, platformExecutionId: null, submittedAt: null });
    store.saveSubmission({ ...store.submission(submitted.id).submission, status: "attention", successBoundary: null });
    const before = core.getJob(job.id);
    electron.showMessageBox.mockReset(); visibilityCalls = []; vi.mocked(window.focus).mockClear();
    windowDestroyed = state === "destroyed"; windowVisible = false;
    if (state === "show-failed") vi.mocked(window.show).mockImplementation(() => { throw Error("synthetic native show failure"); });
    await expect(electron.handlers.get(IPC.aiGenerationSubmissionContinue)!(event, id, submitted.id, true))
      .rejects.toThrow(state === "destroyed" ? "主窗口已关闭" : "synthetic native show failure");
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(window.focus).not.toHaveBeenCalled();
    expect(core.getJob(job.id)).toEqual(before); expect(core.listJobs()).toHaveLength(1); expect(ensureAppReady).toHaveBeenCalledOnce();
  });
  it.each(["progress", "checked", "completed"] as const)("continues only the unsent take through trusted native IPC when a prior take is %s during the dialog", async change => {
    plans.save(id, { prompt: "海浪", count: 2, materials: [], settings: { mode: "text-to-video" } }, 1);
    electron.showMessageBox.mockResolvedValue({ response: 1 });
    const submitted = await submit(2); await runs.drain();
    const jobs = core.listJobsByKind("generation"), accepted = jobs[0], waiting = jobs[1];
    // Synthetic partial-batch checkpoint only; no production state or network.
    core.updateJob(waiting.id, { status: "needs-human", errorCode: "AI_SUBMISSION_PERMISSION_CHANGED", platformTaskId: null, platformExecutionId: null, submittedAt: null });
    store.saveSubmission({ ...store.submission(submitted.id).submission, status: "attention", successBoundary: null });
    let acceptedBeforeResume = core.getJob(accepted.id);
    electron.showMessageBox.mockReset().mockImplementation(async (_owner, options) => {
      expect(options).toMatchObject({ defaultId: 0, cancelId: 0, buttons: ["取消", "确认继续剩余 1 条"] });
      expect(options.detail).toContain("已确认的 1 条不会重跑，不创建新批次");
      core.updateJob(accepted.id, change === "completed"
        ? { status: "completed", progress: 100, progressLabel: "生成完成", automationStage: "completed", completedAt: new Date().toISOString(), outputUrl: "https://fixture.invalid/original.mp4" }
        : change === "progress" ? { progress: 67, progressLabel: "心影生成中" } : { lastCheckedAt: new Date().toISOString() });
      runs.latest(id); // Mirrors the renderer's derived submission refresh.
      acceptedBeforeResume = core.getJob(accepted.id);
      return { response: 1 };
    });
    const resume = electron.handlers.get(IPC.aiGenerationSubmissionContinue)!;
    await resume(event, id, submitted.id, true); await runs.drain();
    expect(runs.latest(id)).toMatchObject({ id: submitted.id, requestId: submitted.requestId, status: "submitted", successBoundary: "heart-generating", continuationCount: 0 });
    expect(core.getJob(accepted.id)).toEqual(acceptedBeforeResume);
    expect(core.getJob(waiting.id)).toMatchObject({ status: "running", platformTaskId: `official:fixture-${waiting.id}` });
    expect(core.listJobsByKind("generation").map(job => job.id)).toEqual(jobs.map(job => job.id));
    expect(electron.showMessageBox).toHaveBeenCalledOnce(); expect(ensureAppReady).toHaveBeenCalledOnce();
  });
  it.each([false, true])("scopes the plan-button upload intent without a second dialog when cloud analysis permission is %s", async cloudAnalysis => {
    const media = path.join(root, "reference.png"); fs.writeFileSync(media, "fixture-image");
    const permissions = workspace.grant(id, { root, mode: "full-access", cloudAnalysis, platformUpload: false });
    plans.save(id, { prompt: "@图1 产品", count: 1, materials: [{ kind: "file", path: media }], settings: { mode: "reference-to-video" } }, 1);
    const submitted = await submit(2); await runs.drain();
    expect(runs.latest(id)).toMatchObject({ id: submitted.id, status: "submitted", uploadConsent: { scope: "confirmed-plan" } });
    expect(store.getConversation(id).workspace).toEqual(permissions);
    expect(core.listJobsByKind("generation")).toHaveLength(1); expect(electron.showMessageBox).not.toHaveBeenCalled();
  });
  it("rechecks upload grants revoked while the native confirmation is open", async () => {
    const media = path.join(root, "reference.png"); fs.writeFileSync(media, "fixture-image");
    workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: true });
    plans.save(id, { prompt: "@图1 产品", count: 1, materials: [{ kind: "file", path: media }], settings: { mode: "reference-to-video" } }, 1);
    electron.showMessageBox.mockImplementation(async () => { workspace.grant(id, { root, mode: "read-only", cloudAnalysis: true, platformUpload: false }); return { response: 1 }; });
    await expect(runs.request(id, 2)).rejects.toThrow("心影上传权限"); expect(store.latestSubmission(id)).toBeNull(); expect(core.listJobs()).toHaveLength(0);
  });
  it("does not expose text editing to a remote webview or accept a renderer-supplied approval flag", async () => {
    const file = path.join(root, "script.txt"); fs.writeFileSync(file, "原文本");
    workspace.grant(id, { root, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    const input = { path: file, text: "新文本", expectedVersion: workspace.read(id, file).version! };
    const edit = electron.handlers.get(IPC.aiTextEdit)!;
    await expect(edit({ ...event, sender: { id: 123 } }, id, input)).rejects.toThrow("无权调用");
    await expect(edit(event, id, { ...input, approved: true })).rejects.toThrow();
    expect(electron.showMessageBox).not.toHaveBeenCalled(); expect(fs.readFileSync(file, "utf8")).toBe("原文本");
  });
  it("uses cancel-default native approval for local-only editing and restores, without creating generation jobs", async () => {
    const file = path.join(root, "script.txt"); fs.writeFileSync(file, "原文本");
    workspace.grant(id, { root, mode: "workspace-write", cloudAnalysis: false, platformUpload: false });
    const input = { path: file, text: "确认后的文本", expectedVersion: workspace.read(id, file).version! };
    const edit = electron.handlers.get(IPC.aiTextEdit)!;
    await expect(edit(event, id, input)).rejects.toThrow("已取消文件修改");
    expect(fs.readFileSync(file, "utf8")).toBe("原文本");
    electron.showMessageBox.mockResolvedValue({ response: 1 });
    const result = await edit(event, id, input); expect(fs.readFileSync(file, "utf8")).toBe("确认后的文本");
    const options = electron.showMessageBox.mock.calls.at(-1)![1];
    expect(options.defaultId).toBe(0); expect(options.cancelId).toBe(0); expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.detail).toContain(file); expect(options.detail).toContain("不上传心影");
    expect(await electron.handlers.get(IPC.aiTextBackups)!(event, id, file)).toHaveLength(1);
    await electron.handlers.get(IPC.aiTextRestore)!(event, id, result.backupId, result.version);
    expect(fs.readFileSync(file, "utf8")).toBe("原文本"); expect(core.listJobs()).toHaveLength(0);
  });
});
