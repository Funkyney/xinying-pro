// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Thumbnail reads have their own tests; isolate the plan editing contracts.
vi.mock("../src/renderer/AiPlanMaterialThumbnail", () => ({ AiPlanMaterialThumbnail: () => null }));
import { AiGenerationPlanPanel, aiPlanRecoveryKey, type AiPlanTargetDraft } from "../src/renderer/AiGenerationPlanPanel";
import { reconcileStudioHandoffs, rememberStudioGenerationCount, studioGenerationCount } from "../src/renderer/studio-handoff";
import type { AiApi, AiGenerationPlan, AiGenerationSubmission } from "../src/shared/ai-contracts";
import type { Project, StudioHandoff, XinyingApi } from "../src/shared/contracts";
import { planFixture } from "./ai-generation-plan-fixture";

// Simulate the durable backend log; exercise the same reconciler used on boot.
const handoffLog: StudioHandoff[] = [];
const handoff = (projectId: string, value: Omit<StudioHandoff, "sequence">) => {
  if (!handoffLog.some(item => item.id === value.id)) handoffLog.push({ ...value, sequence: handoffLog.length + 1 });
  return reconcileStudioHandoffs({ id: projectId, studioHandoff: handoffLog.at(-1) } as Project, async after => ({ items: handoffLog.filter(item => item.sequence > after), head: handoffLog.length }));
};
const acceptStudioHandoff = (id: string, backupId: string, count: number) => handoff(id, { id: backupId, backupId, kind: "plan", count });
const restoreStudioHandoff = (id: string, backupId: string, restoredBackupId: string) => handoff(id, { id: backupId, backupId, restoredBackupId, kind: "restore" });

let host: HTMLDivElement; let root: Root; let api: Partial<AiApi>; let onChanged: ReturnType<typeof vi.fn>; let onApplied: ReturnType<typeof vi.fn>;
const submissionFixture = (): AiGenerationSubmission => ({ id: "submission", conversationId: "conversation", planId: "plan", planRevision: 1, requestId: "stable-request", target: planFixture().target,
  count: 3, status: "running", stage: "preparing", authorizationJobIds: [], generationJobIds: [], jobs: [], backupId: "backup", authorizedAt: "", updatedAt: "", successBoundary: null, error: null });
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent === text)!;
const input = (selector: string, value: string) => {
  const element = host.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector)!;
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
};
const render = async (plan = planFixture()) => { await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged, onApplied }))); };
beforeEach(() => {
  handoffLog.length = 0;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); localStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  onChanged = vi.fn(); onApplied = vi.fn();
  api = { saveGenerationPlan: vi.fn(async (_id, value, revision) => ({ ...planFixture(revision + 1), manifest: { ...planFixture().manifest, ...value } })),
    applyGenerationPlan: vi.fn(async () => ({ plan: { ...planFixture(2), appliedAt: "now" }, project: planFixture().project, count: 3, backupId: "backup", submitted: false })),
    pickGenerationMaterials: vi.fn().mockResolvedValue(["C:\\fixture\\new.png"]) };
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("editable generation plan and workbench handoff", () => {
  it("captures unsaved plan edits for rebinding even after the old target became stale", async () => {
    let capture!: () => AiPlanTargetDraft;
    const plan = planFixture();
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged, targetRevision: 1,
      registerForChat: (_id, _flush, forTarget) => { capture = forTarget!; return () => {}; } })));
    act(() => input('[aria-label="生成方案提示词"]', "新目标下保留我没保存的提示词"));
    const draft = capture();
    expect(draft.revision).toBe(1); expect(draft.input.prompt).toBe("新目标下保留我没保存的提示词");
    expect(draft.input.materials).toEqual(plan.manifest.materials);
    const next = { ...planFixture(2), targetRevision: 2, manifest: { ...plan.manifest, ...draft.input } };
    await act(async () => draft.accept(next));
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(draft.input.prompt);
    expect(onChanged).toHaveBeenCalledWith(next); expect(localStorage.getItem(aiPlanRecoveryKey(plan.conversationId))).toBeNull();
    expect(api.saveGenerationPlan).not.toHaveBeenCalled();
  });
  it("does not erase later typing when a rebind receipt arrives after the captured edit", async () => {
    let capture!: () => AiPlanTargetDraft; const plan = planFixture();
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged,
      registerForChat: (_id, _flush, forTarget) => { capture = forTarget!; return () => {}; } })));
    const draft = capture();
    act(() => input('[aria-label="生成方案提示词"]', "改绑等待期间刚输入的新文字"));
    await act(async () => draft.accept({ ...planFixture(2), targetRevision: 1 }));
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe("改绑等待期间刚输入的新文字");
    expect(localStorage.getItem(aiPlanRecoveryKey(plan.conversationId))).toContain("改绑等待期间刚输入的新文字");
    expect(onChanged).toHaveBeenCalledOnce();
  });
  it("retains incompatible image output settings but blocks apply and generation before IPC", async () => {
    const plan = planFixture();
    plan.manifest.settings = { ...plan.manifest.settings, mode: "image-generation", modelName: "GPT Image 2 稳定版", resolution: "4K", networkEnabled: false };
    api.submitGenerationPlan = vi.fn();
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged, onApplied, onSubmitted: vi.fn() })));
    expect(host.textContent).toContain("不支持 4K 分辨率");
    expect(button("填入工作台").disabled).toBe(true); expect(button("确认生成").disabled).toBe(true);
    await act(async () => { button("填入工作台").click(); button("确认生成").click(); });
    expect(api.applyGenerationPlan).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(plan.manifest.prompt);
    expect(button("保存方案").disabled).toBe(false);
  });
  it("requires revalidation after a model change, preserving prompt, ordered references and every setting", async () => {
    const plan = { ...planFixture(), generationModelsRevision: 1 };
    const generationModels = { imageModel: "Nanobanana 2.1 稳定版", videoModel: "Seedance 2.5 全能参考(海外版)" };
    api.submitGenerationPlan = vi.fn();
    api.saveGenerationPlan = vi.fn(async (_id, value, revision) => ({ ...plan, revision: revision + 1, generationModelsRevision: 2, manifest: { ...plan.manifest, ...value } }));
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged, onApplied, onSubmitted: vi.fn(), generationModels, generationModelsRevision: 2, modelSelectionLocked: true })));
    expect(host.textContent).toContain("模型选择已变化");
    expect(button("确认生成").disabled).toBe(true); expect(button("填入工作台").disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await act(async () => button("保存方案").click());
    expect(api.saveGenerationPlan).toHaveBeenCalledWith(plan.conversationId, expect.objectContaining({
      prompt: plan.manifest.prompt, materials: plan.manifest.materials,
      settings: expect.objectContaining({ ...plan.manifest.settings, modelName: generationModels.videoModel }),
    }), plan.revision);
    expect(host.textContent).not.toContain("模型选择已变化");
    expect(button("确认生成").disabled).toBe(false); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
  it("preserves the edited prompt if the newly selected model rejects its existing parameters", async () => {
    const plan = { ...planFixture(), generationModelsRevision: 1 };
    const generationModels = { imageModel: "Nanobanana 2.1 稳定版", videoModel: "Seedance 2.5 全能参考(海外版)" };
    api.saveGenerationPlan = vi.fn().mockRejectedValue(Error("所选模型不支持此分辨率，未降低参数"));
    let flush!: () => Promise<void>;
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged, generationModels, generationModelsRevision: 2, registerForChat: (_id, action) => { flush = action; return vi.fn(); } })));
    act(() => input('[aria-label="生成方案提示词"]', "保留我的修改"));
    await act(async () => { await expect(flush()).rejects.toThrow("未降低参数"); });
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe("保留我的修改");
    expect(localStorage.getItem(aiPlanRecoveryKey(plan.conversationId))).toContain("保留我的修改");
    expect(onChanged).not.toHaveBeenCalled(); expect(api.applyGenerationPlan).not.toHaveBeenCalled();
  });
  it("automatically commits unsaved material order and prompt changes before chat, without applying or submitting", async () => {
    let flush!: () => Promise<void>;
    const registerForChat = vi.fn((_id, action) => { flush = action; return vi.fn(); });
    const plan = planFixture();
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged, registerForChat })));
    act(() => input("[aria-label='生成方案提示词']", "按这个方案继续调整，不能丢失"));
    act(() => host.querySelector<HTMLButtonElement>("[aria-label='下移素材1']")!.click());
    await act(async () => flush());
    expect(api.saveGenerationPlan).toHaveBeenCalledExactlyOnceWith(plan.conversationId, expect.objectContaining({ prompt: "按这个方案继续调整，不能丢失", materials: [plan.manifest.materials[1], plan.manifest.materials[0]] }), 1);
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ revision: 2 }));
    expect(api.applyGenerationPlan).not.toHaveBeenCalled();
    await act(async () => flush()); expect(api.saveGenerationPlan).toHaveBeenCalledOnce();
  });
  it("refuses a chat flush on an incoming conflicting AI version, preserving the local edits", async () => {
    let flush!: () => Promise<void>; const registerForChat = (_id: string, action: () => Promise<void>) => { flush = action; return () => undefined; };
    const plan = planFixture();
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged, registerForChat })));
    act(() => input("[aria-label='生成方案提示词']", "我尚未保存的修改"));
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(2), busy: false, onChanged, registerForChat })));
    await act(async () => { await expect(flush()).rejects.toThrow("尚未合并"); });
    expect(host.querySelector<HTMLTextAreaElement>("[aria-label='生成方案提示词']")!.value).toBe("我尚未保存的修改");
    expect(api.saveGenerationPlan).not.toHaveBeenCalled();
  });
  it("allows reorder then native single-file replacement, retaining position/role but not the old authorization", async () => {
    const plan = planFixture();
    plan.manifest.materials[0] = { kind: "file", path: "C:\\fixture\\second.png", role: "character", containsPerson: false, authorizeAsPortrait: true };
    await render(plan);
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="下移素材1"]')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="替换素材2"]')!.click());
    expect(api.pickGenerationMaterials).toHaveBeenCalledWith("conversation", true);
    expect(host.querySelector<HTMLInputElement>('[aria-label="素材1路径"]')!.value).toBe("C:\\fixture\\first.png");
    expect(host.querySelector<HTMLInputElement>('[aria-label="素材2路径"]')!.value).toBe("C:\\fixture\\new.png");
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(plan.manifest.prompt);
    expect(button("填入工作台").disabled).toBe(true);
    await act(async () => button("保存方案").click());
    expect(api.saveGenerationPlan).toHaveBeenCalledWith("conversation", expect.objectContaining({ materials: [plan.manifest.materials[1], { kind: "file", path: "C:\\fixture\\new.png", role: "character" }], prompt: plan.manifest.prompt }), 1);
    expect(plan.manifest.materials[0]).toMatchObject({ path: "C:\\fixture\\second.png", containsPerson: false, authorizeAsPortrait: true });
    expect(api.applyGenerationPlan).not.toHaveBeenCalled();
  });
  it.each(["cancel", "multiple", "error"])("leaves all materials and numbering intact when a replacement picker returns %s", async mode => {
    api.pickGenerationMaterials = mode === "error" ? vi.fn().mockRejectedValue(Error("picker unavailable")) : vi.fn().mockResolvedValue(mode === "cancel" ? [] : ["C:\\a.png", "C:\\b.png"]);
    await render();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="替换素材1"]')!.click());
    expect(host.querySelector<HTMLInputElement>('[aria-label="素材1路径"]')!.value).toBe("C:\\fixture\\second.png");
    expect(host.querySelector<HTMLInputElement>('[aria-label="素材2路径"]')!.value).toBe("C:\\fixture\\first.png");
    expect(localStorage.getItem(aiPlanRecoveryKey("conversation"))).toBeNull();
    expect(api.saveGenerationPlan).not.toHaveBeenCalled(); expect(api.applyGenerationPlan).not.toHaveBeenCalled();
  });
  it.each(["png", "mp4"])("can replace an authorized portrait in place with a local %s, without inheriting its authorization", async extension => {
    const plan = planFixture();
    plan.manifest.materials[0] = { kind: "platform-portrait", portraitId: "authorized-video" };
    plan.materialLabels = ["@视频1", "@图1"];
    const original = structuredClone(plan);
    api.pickGenerationMaterials = vi.fn().mockResolvedValue([`C:\\fixture\\replacement.${extension}`]);
    api.submitGenerationPlan = vi.fn();
    await render(plan);
    const replacement = host.querySelector<HTMLButtonElement>('[aria-label="替换素材1"]');
    expect(replacement).not.toBeNull();
    await act(async () => replacement!.click());
    expect(api.pickGenerationMaterials).toHaveBeenCalledExactlyOnceWith("conversation", true);
    expect(host.querySelector<HTMLInputElement>('[aria-label="素材1路径"]')!.value).toBe(`C:\\fixture\\replacement.${extension}`);
    expect(host.querySelector<HTMLInputElement>('[aria-label="素材2路径"]')!.value).toBe("C:\\fixture\\first.png");
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(plan.manifest.prompt);
    if (extension === "mp4") expect(host.textContent).toContain("等待授权");
    else expect(host.querySelector('[aria-label="素材1人物检查"]')).toBeNull();
    await act(async () => button("保存方案").click());
    expect(vi.mocked(api.saveGenerationPlan!).mock.calls[0][1].materials).toEqual([
      { kind: "file", path: `C:\\fixture\\replacement.${extension}` }, original.manifest.materials[1],
    ]);
    expect(plan).toEqual(original);
    expect(api.applyGenerationPlan).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
  it.each(["cancel", "multiple", "error"])("retains the portrait and recovery draft when its replacement picker returns %s", async mode => {
    const plan = planFixture(); plan.manifest.materials[0] = { kind: "platform-portrait", portraitId: "original-portrait" };
    const original = structuredClone(plan);
    api.pickGenerationMaterials = mode === "error" ? vi.fn().mockRejectedValue(Error("picker unavailable")) : vi.fn().mockResolvedValue(mode === "cancel" ? [] : ["C:\\a.png", "C:\\b.png"]);
    await render(plan);
    const replacement = host.querySelector<HTMLButtonElement>('[aria-label="替换素材1"]');
    expect(replacement).not.toBeNull();
    await act(async () => replacement!.click());
    expect(host.querySelector(".ai-plan-material-details")!.textContent).toContain("已授权人像original-portrait");
    expect(host.querySelector('[aria-label="素材1路径"]')).toBeNull();
    expect(localStorage.getItem(aiPlanRecoveryKey("conversation"))).toBeNull();
    expect(plan).toEqual(original); expect(api.saveGenerationPlan).not.toHaveBeenCalled();
  });
  it("discloses MCP-only execution even when a persisted plan retains the old compatibility policy", async () => {
    api.submitGenerationPlan = vi.fn();
    await render();
    expect(host.querySelector(".ai-plan-target")?.textContent).toContain("不会自动另开对话");
    const plan = planFixture(2); plan.manifest.execution = { conversationScope: "pro-local", webCompatibility: "new-owned-session" };
    await render(plan);
    expect(host.querySelector(".ai-plan-target")?.textContent).toContain("生成只使用官方 MCP，不自动新建网页会话");
    expect(host.querySelector(".ai-plan-target")?.textContent).not.toContain("需网页兼容时");
    expect(host.querySelector(".ai-plan-target")?.textContent).toContain("不切换原官方绑定");
    expect(api.applyGenerationPlan).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
  it("shows the immutable plan destination rather than the newer project snapshot or global selection", async () => {
    const plan = planFixture();
    plan.target = { ...plan.target, name: "原本地草稿", remoteProjectId: "original-remote", sessionId: "original-session" };
    plan.project = { ...plan.project, name: "之后改名的草稿", platformUrl: "https://blueaivideo.com/avpAgent?projectId=wrong-current&sessionId=wrong-session" };
    const original = structuredClone(plan); await render(plan);
    const binding = host.querySelector('.ai-plan-target [aria-label="生成目标绑定标识"]')!;
    expect([...binding.querySelectorAll("dd")].map(item => item.textContent)).toEqual(["原本地草稿", "original-remote", "original-session"]);
    expect(binding.textContent).not.toContain("wrong-current"); expect(binding.textContent).not.toContain("之后改名的草稿");
    expect(plan).toEqual(original); expect(api.applyGenerationPlan).not.toHaveBeenCalled(); expect(api.saveGenerationPlan).not.toHaveBeenCalled();
  });
  const backupFixture = () => ({ id: "backup", createdAt: "2026-11-27T12:00:00.000Z", projectId: "project-local", projectName: "恢复测试", promptPreview: "恢复原提示词", referenceCount: 2, portraitCount: 0, reason: "before-plan" as const });
  const previewFixture = () => ({ backup: backupFixture(), project: { ...planFixture().project, prompt: "恢复原提示词\n完整内容", materialOrder: ["reference:b", "reference:a"] },
    references: [{ id: "a", name: "第一张.png", mimeType: "image/png", role: "other" as const, position: 1 }, { id: "b", name: "第二张.png", mimeType: "image/png", role: "other" as const, position: 0 }], token: "a".repeat(64), issues: [] as string[] });
  const openHistory = async () => { await act(async () => { const details = host.querySelector<HTMLDetailsElement>(".ai-workbench-history")!; details.open = true; details.dispatchEvent(new Event("toggle")); }); };
  it("loads history only on expansion and previews the exact original text/material order before restoring", async () => {
    api.workbenchBackups = vi.fn().mockResolvedValue({ items: [backupFixture()], nextCursor: null });
    api.previewWorkbenchBackup = vi.fn().mockResolvedValue(previewFixture()); api.restoreWorkbenchBackup = vi.fn();
    await render(); expect(api.workbenchBackups).not.toHaveBeenCalled(); expect(api.previewWorkbenchBackup).not.toHaveBeenCalled();
    await openHistory(); expect(api.workbenchBackups).toHaveBeenCalledWith("conversation", undefined);
    await act(async () => host.querySelector<HTMLButtonElement>('.ai-workbench-backups button')!.click());
    expect(api.previewWorkbenchBackup).toHaveBeenCalledWith("conversation", "backup");
    expect(host.querySelector('[aria-label="备份提示词"]')!.textContent).toBe(previewFixture().project.prompt);
    expect([...host.querySelectorAll('[aria-label="备份素材顺序"] li')].map(item => item.textContent)).toEqual(["第二张.png", "第一张.png"]);
    expect(api.restoreWorkbenchBackup).not.toHaveBeenCalled(); expect(api.applyGenerationPlan).not.toHaveBeenCalled();
  });
  it("keeps a cancelled restore local and allows retry without losing the current proposal", async () => {
    const onRestored = vi.fn(); api.workbenchBackups = vi.fn().mockResolvedValue({ items: [backupFixture()], nextCursor: null });
    api.previewWorkbenchBackup = vi.fn().mockResolvedValue(previewFixture()); api.restoreWorkbenchBackup = vi.fn().mockRejectedValue(Error("已取消恢复，工作台未改变"));
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onApplied, onRestored })));
    await openHistory(); await act(async () => host.querySelector<HTMLButtonElement>('.ai-workbench-backups button')!.click());
    await act(async () => button("恢复这份工作台").click());
    expect(api.restoreWorkbenchBackup).toHaveBeenCalledWith("conversation", "backup", "a".repeat(64), true); expect(onRestored).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("已取消恢复"); expect(button("恢复这份工作台").disabled).toBe(false);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(planFixture().manifest.prompt);
  });
  it("preserves the proposal after restoring and disables stale apply/submit until saving again", async () => {
    const result = { project: previewFixture().project, plan: { ...planFixture(2), workbenchRestoredAt: "now" }, backupId: "before-restore", restoredBackupId: "backup", submitted: false as const };
    const onRestored = vi.fn(); api.workbenchBackups = vi.fn().mockResolvedValue({ items: [backupFixture()], nextCursor: null });
    api.previewWorkbenchBackup = vi.fn().mockResolvedValue(previewFixture()); api.restoreWorkbenchBackup = vi.fn().mockResolvedValue(result);
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onApplied, onRestored, onSubmitted: vi.fn() })));
    await openHistory(); await act(async () => host.querySelector<HTMLButtonElement>('.ai-workbench-backups button')!.click());
    await act(async () => button("恢复这份工作台").click());
    expect(onRestored).toHaveBeenCalledWith(result); expect(onChanged).toHaveBeenCalledWith(result.plan);
    expect(button("填入工作台").disabled).toBe(true); expect(button("确认生成").disabled).toBe(true); expect(button("保存方案").disabled).toBe(false);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(planFixture().manifest.prompt);
  });
  it("does not restore while there are unsaved proposal edits or integrity errors", async () => {
    api.workbenchBackups = vi.fn().mockResolvedValue({ items: [backupFixture()], nextCursor: null });
    api.previewWorkbenchBackup = vi.fn().mockResolvedValue({ ...previewFixture(), issues: ["素材副本缺失"] }); api.restoreWorkbenchBackup = vi.fn();
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onApplied, onRestored: vi.fn() })));
    await openHistory(); await act(async () => host.querySelector<HTMLButtonElement>('.ai-workbench-backups button')!.click());
    expect(button("恢复这份工作台").disabled).toBe(true); expect(host.textContent).toContain("素材副本缺失");
    act(() => input('[aria-label="生成方案提示词"]', "不要丢失的修改"));
    expect(button("恢复这份工作台").disabled).toBe(true); expect(host.textContent).toContain("请先保存方案中的修改"); expect(api.restoreWorkbenchBackup).not.toHaveBeenCalled();
  });
  it("retains a visible cache-handoff error after accepting the restored revision and does not announce full success", async () => {
    const result = { project: previewFixture().project, plan: { ...planFixture(2), workbenchRestoredAt: "now" }, backupId: "before-restore", restoredBackupId: "backup", submitted: false as const };
    api.workbenchBackups = vi.fn().mockResolvedValue({ items: [backupFixture()], nextCursor: null });
    api.previewWorkbenchBackup = vi.fn().mockResolvedValue(previewFixture()); api.restoreWorkbenchBackup = vi.fn().mockResolvedValue(result);
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onApplied, onRestored: async () => { throw Error("storage full"); } })));
    await openHistory(); await act(async () => host.querySelector<HTMLButtonElement>('.ai-workbench-backups button')!.click());
    await act(async () => button("恢复这份工作台").click());
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("页面缓存同步未完成"); expect(host.querySelector('[role="alert"]')!.textContent).toContain("storage full");
    expect(host.textContent).not.toContain("工作台已恢复，恢复前草稿另有备份；未上传或生成");
    expect(onChanged).toHaveBeenCalledWith(result.plan); expect(button("填入工作台").disabled).toBe(true);
  });
  it("restores browser-only draft/count archives and archives the displaced recovery state for undo", async () => {
    localStorage.setItem("xinying:studio-draft:v1:project", "原工作台最后输入"); rememberStudioGenerationCount("project", 7);
    await acceptStudioHandoff("project", "first-backup", 3);
    localStorage.setItem("xinying:studio-draft:v1:project", "填入后的最后输入");
    await restoreStudioHandoff("project", "second-backup", "first-backup");
    expect(localStorage.getItem("xinying:studio-draft:v1:project")).toBe("原工作台最后输入"); expect(studioGenerationCount("project")).toBe(7);
    await restoreStudioHandoff("project", "third-backup", "second-backup");
    expect(localStorage.getItem("xinying:studio-draft:v1:project")).toBe("填入后的最后输入"); expect(studioGenerationCount("project")).toBe(3);
  });
  it("does not overwrite an existing browser archive on duplicate handoff and clears a stale draft for legacy recovery", async () => {
    localStorage.setItem("xinying:studio-draft:v1:project", "原稿"); rememberStudioGenerationCount("project", 7); await acceptStudioHandoff("project", "backup", 3);
    await acceptStudioHandoff("project", "backup", 3); await restoreStudioHandoff("project", "restore-backup", "backup");
    expect(localStorage.getItem("xinying:studio-draft:v1:project")).toBe("原稿"); expect(studioGenerationCount("project")).toBe(7);
    await restoreStudioHandoff("project", "legacy-undo", "legacy-backup");
    expect(localStorage.getItem("xinying:studio-draft:v1:project")).toBeNull(); expect(studioGenerationCount("project")).toBe(7);
  });
  it("preserves the current browser draft if a restore archive cannot be saved", async () => {
    localStorage.setItem("xinying:studio-draft:v1:project", "重要未保存输入");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("storage full"); });
    await expect(restoreStudioHandoff("project", "new", "old")).rejects.toThrow("storage full");
    expect(localStorage.getItem("xinying:studio-draft:v1:project")).toBe("重要未保存输入");
  });
  it("blocks applying or submitting an old target until its proposal is explicitly saved again", async () => {
    const onSubmitted = vi.fn();
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), targetRevision: 1, busy: false, onChanged, onApplied, onSubmitted })));
    expect(host.textContent).toContain("旧生成目标"); expect(button("填入工作台").disabled).toBe(true); expect(button("确认生成").disabled).toBe(true);
    expect(button("保存方案").disabled).toBe(false); expect(api.applyGenerationPlan).not.toHaveBeenCalled();
  });
  it("shows separate project/session, exact prompt, count and no-upload boundary; does nothing until asked", async () => {
    await render();
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(planFixture().manifest.prompt);
    expect([...host.querySelectorAll('.ai-plan-target [aria-label="生成目标绑定标识"] dd')].map(item => item.textContent)).toEqual(["测试宣传片", "remote-project", "official-session"]); expect(host.querySelector(".ai-plan-heading .ai-caption")).toBeNull();
    expect(host.querySelector<HTMLInputElement>('[aria-label="方案生成数量"]')!.value).toBe("3");
    expect(api.saveGenerationPlan).not.toHaveBeenCalled(); expect(api.applyGenerationPlan).not.toHaveBeenCalled();
  });
  it("retains exact edited text and material order, requires saving edits, then fills only after explicit click", async () => {
    await render(); const exact = "  @图1 第一张\n不删空格、不自动改写。\n";
    act(() => { input('[aria-label="生成方案提示词"]', exact); input('[aria-label="方案生成数量"]', "4"); });
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="下移素材1"]')!.click());
    expect(button("填入工作台").disabled).toBe(true);
    await act(async () => button("保存方案").click());
    expect(api.saveGenerationPlan).toHaveBeenCalledWith("conversation", expect.objectContaining({ prompt: exact, count: 4, materials: [...planFixture().manifest.materials].reverse() }), 1);
    expect(api.applyGenerationPlan).not.toHaveBeenCalled(); expect(button("填入工作台").disabled).toBe(false);
    await act(async () => button("填入工作台").click());
    expect(api.applyGenerationPlan).toHaveBeenCalledWith("conversation", 2, true); expect(onApplied).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("已填入工作台，尚未提交生成");
  });
  it("immediately recovers unsaved plan edits after closing/reopening", async () => {
    await render(); act(() => input('[aria-label="生成方案提示词"]', "恢复我的方案草稿"));
    expect(localStorage.getItem(aiPlanRecoveryKey("conversation"))).toContain("恢复我的方案草稿");
    await act(async () => root.unmount()); root = createRoot(host); await render();
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe("恢复我的方案草稿");
    expect(button("填入工作台").disabled).toBe(true); expect(api.saveGenerationPlan).not.toHaveBeenCalled();
  });
  it("freezes all displayed settings when saving a recovered partial patch, not just the modified field", async () => {
    const plan = planFixture();
    Object.assign(plan.project, { modelName: "Seedance 2.5 全能参考(海外版)", audioEnabled: false, networkEnabled: false,
      autoPortraitAudit: false, promptOptimizer: true, draftMode: true, resolution: "480p", videoFormat: "mp4", smartBalance: false });
    const settings = { duration: 12 };
    localStorage.setItem(aiPlanRecoveryKey(plan.conversationId), JSON.stringify({ planId: plan.id, revision: plan.revision,
      input: { prompt: plan.manifest.prompt, count: plan.manifest.count, materials: plan.manifest.materials, settings } }));
    await render(plan); await act(async () => button("保存方案").click());
    const saved = vi.mocked(api.saveGenerationPlan!).mock.calls[0][1];
    expect(saved.settings).toEqual({ modelName: "Seedance 2.5 全能参考(海外版)", mode: "reference-to-video", aspectRatio: "9:16", duration: 12,
      resolution: "480p", audioEnabled: false, videoFormat: "mp4", networkEnabled: false, imageBackground: "default", imageOutputFormat: "default", autoPortraitAudit: false,
      promptOptimizer: true, draftMode: true, smartBalance: false, inspiration: {} });
    expect(saved.prompt).toBe(plan.manifest.prompt); expect(saved.materials).toEqual(plan.manifest.materials); expect(saved.count).toBe(plan.manifest.count);
    expect(api.applyGenerationPlan).not.toHaveBeenCalled();
  });
  it.each([
    { title: "inherits a disabled audit from its saved project", inherited: false, settings: { duration: 12 }, manual: true },
    { title: "keeps an explicit false override", inherited: true, settings: { autoPortraitAudit: false }, manual: true },
    { title: "keeps an explicit true override", inherited: false, settings: { autoPortraitAudit: true }, manual: false },
  ])("$title when recovering partial image settings", async ({ inherited, settings, manual }) => {
    const plan = planFixture(); plan.project.autoPortraitAudit = inherited;
    localStorage.setItem(aiPlanRecoveryKey(plan.conversationId), JSON.stringify({ planId: plan.id, revision: plan.revision,
      input: { prompt: plan.manifest.prompt, count: plan.manifest.count, materials: plan.manifest.materials, settings } }));
    await render(plan);
    const checks = host.querySelectorAll<HTMLSelectElement>('[aria-label$="人物检查"]');
    expect(checks).toHaveLength(manual ? 2 : 0);
    const advanced = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(item => item.textContent === "高级选项")!;
    act(() => advanced.click());
    const audit = [...host.querySelectorAll(".switch-row")].find(item => item.querySelector("strong")?.textContent === "自动图片人像审核")!.querySelector<HTMLInputElement>("input")!;
    expect(audit.checked).toBe(!manual);
    if (manual) {
      act(() => input('[aria-label="素材1人物检查"]', "none"));
      await act(async () => button("保存方案").click());
      expect(api.saveGenerationPlan).toHaveBeenCalledWith(plan.conversationId, expect.objectContaining({ settings: expect.objectContaining(settings),
        materials: [{ ...plan.manifest.materials[0], containsPerson: false }, plan.manifest.materials[1]] }), plan.revision);
    }
    expect(api.applyGenerationPlan).not.toHaveBeenCalled();
  });
  it("keeps original CRLF prompt bytes when editing another field despite textarea display normalization", async () => {
    const plan = planFixture(); plan.manifest.prompt = "  @图1 产品\r\n保留原始换行\r\n"; await render(plan);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe("  @图1 产品\n保留原始换行\n");
    act(() => input('[aria-label="方案生成数量"]', "4")); await act(async () => button("保存方案").click());
    expect(api.saveGenerationPlan).toHaveBeenCalledWith("conversation", expect.objectContaining({ prompt: plan.manifest.prompt, count: 4 }), 1);
  });
  it("keeps user typing when a newer AI plan arrives and will not silently overwrite either version", async () => {
    await render(); act(() => input('[aria-label="生成方案提示词"]', "用户还在编辑"));
    const next = planFixture(2); next.manifest.prompt = "AI保存的新版本"; await render(next);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe("用户还在编辑");
    expect(host.textContent).toContain("本地编辑已保留"); expect(button("保存方案").disabled).toBe(true);
    await act(async () => button("载入最新方案（放弃本地修改）").click());
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe("AI保存的新版本");
    expect(button("保存方案").disabled).toBe(false); expect(localStorage.getItem(aiPlanRecoveryKey("conversation"))).toBeNull();
  });
  it("keeps the picker attached to the version it opened, preserving its files and the newer AI plan separately", async () => {
    let choose!: (paths: string[]) => void;
    api.pickGenerationMaterials = vi.fn(() => new Promise(resolve => { choose = resolve; }));
    await render(); await act(async () => button("添加本地素材").click());
    const next = planFixture(2); next.manifest.prompt = "AI的新提示词，不可被旧选择覆盖";
    next.manifest.materials = [{ kind: "file", path: "C:\\fixture\\ai-new.png" }];
    next.materialLabels = ["@图1"]; await render(next);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(planFixture().manifest.prompt);
    await act(async () => choose(["C:\\fixture\\selected-b.png", "C:\\fixture\\selected-a.png"]));
    expect([...host.querySelectorAll<HTMLInputElement>('.ai-plan-materials input')].map(item => item.value)).toEqual([
      "C:\\fixture\\second.png", "C:\\fixture\\first.png", "C:\\fixture\\selected-b.png", "C:\\fixture\\selected-a.png",
    ]);
    const cached = JSON.parse(localStorage.getItem(aiPlanRecoveryKey("conversation"))!);
    expect(cached.revision).toBe(1); expect(cached.input.prompt).toBe(planFixture().manifest.prompt);
    expect(host.textContent).toContain("本地编辑已保留"); expect(button("保存方案").disabled).toBe(true);
    expect(button("填入工作台").disabled).toBe(true); expect(api.saveGenerationPlan).not.toHaveBeenCalled();
    await act(async () => button("载入最新方案（放弃本地修改）").click());
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(next.manifest.prompt);
    expect(host.querySelector<HTMLInputElement>('[aria-label="素材1路径"]')!.value).toBe("C:\\fixture\\ai-new.png");
  });
  it.each(["cancel", "reject"])("adopts the deferred AI version only after picker %s, without inventing a local edit", async outcome => {
    let finish!: () => void;
    api.pickGenerationMaterials = vi.fn(() => new Promise((resolve, reject) => { finish = () => outcome === "cancel" ? resolve([]) : reject(Error("选图失败，未添加素材")); }));
    await render(); await act(async () => button("添加本地素材").click());
    const next = planFixture(2); next.manifest.prompt = "选择器关闭后载入的新方案"; await render(next);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(planFixture().manifest.prompt);
    await act(async () => finish());
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe(next.manifest.prompt);
    expect(button("保存方案").disabled).toBe(false); expect(host.textContent).not.toContain("有未保存修改");
    expect(localStorage.getItem(aiPlanRecoveryKey("conversation"))).toBeNull(); expect(api.saveGenerationPlan).not.toHaveBeenCalled();
    if (outcome === "reject") expect(host.querySelector('[role="alert"]')!.textContent).toContain("选图失败");
  });
  it("does not reopen the native picker twice before React commits the disabled fieldset", async () => {
    let choose!: (paths: string[]) => void;
    api.pickGenerationMaterials = vi.fn(() => new Promise(resolve => { choose = resolve; }));
    await render(); const add = button("添加本地素材");
    await act(async () => { add.click(); add.click(); });
    expect(api.pickGenerationMaterials).toHaveBeenCalledOnce(); await act(async () => choose([]));
  });
  it.each(["save", "apply", "submit"])("admits only one %s operation before disabled buttons are committed", async operation => {
    let finish!: () => void;
    const target = operation === "save" ? "saveGenerationPlan" : operation === "apply" ? "applyGenerationPlan" : "submitGenerationPlan";
    const result = operation === "save" ? planFixture(2) : operation === "apply"
      ? { plan: { ...planFixture(2), appliedAt: "now" }, project: planFixture().project, count: 3, backupId: "backup", submitted: false as const }
      : submissionFixture();
    api[target] = vi.fn(() => new Promise(resolve => { finish = () => resolve(result); })) as any;
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onApplied, onSubmitted: vi.fn() })));
    const action = button(operation === "save" ? "保存方案" : operation === "apply" ? "填入工作台" : "确认生成");
    await act(async () => { action.click(); action.click(); });
    expect(api[target]).toHaveBeenCalledOnce(); await act(async () => finish());
  });
  it("retains existing unsaved edits when a cancelled picker also receives a newer AI proposal", async () => {
    let choose!: (paths: string[]) => void;
    api.pickGenerationMaterials = vi.fn(() => new Promise(resolve => { choose = resolve; }));
    await render(); act(() => input('[aria-label="生成方案提示词"]', "选图前已经输入的修改"));
    await act(async () => button("添加本地素材").click());
    const next = planFixture(2); next.manifest.prompt = "另一个新版本"; await render(next); await act(async () => choose([]));
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe("选图前已经输入的修改");
    expect(JSON.parse(localStorage.getItem(aiPlanRecoveryKey("conversation"))!).input.prompt).toBe("选图前已经输入的修改");
    expect(button("保存方案").disabled).toBe(true); expect(host.textContent).toContain("本地编辑已保留");
  });
  it("does not let an unmounted picker overwrite a newly opened editor's recovery entry", async () => {
    let choose!: (paths: string[]) => void;
    api.pickGenerationMaterials = vi.fn(() => new Promise(resolve => { choose = resolve; }));
    await render(); await act(async () => button("添加本地素材").click());
    await act(async () => root.unmount()); root = createRoot(host); await render();
    act(() => input('[aria-label="生成方案提示词"]', "重新打开后输入的提示词"));
    const cached = localStorage.getItem(aiPlanRecoveryKey("conversation"));
    await act(async () => choose(["C:\\fixture\\late.png"]));
    expect(localStorage.getItem(aiPlanRecoveryKey("conversation"))).toBe(cached);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')!.value).toBe("重新打开后输入的提示词");
  });
  it("does not clear newer recovery edits when an unmounted save returns late", async () => {
    let finish!: (plan: AiGenerationPlan) => void;
    api.saveGenerationPlan = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    await render(); act(() => input('[aria-label="生成方案提示词"]', "第一次保存的文字"));
    await act(async () => button("保存方案").click());
    await act(async () => root.unmount()); root = createRoot(host); await render();
    act(() => input('[aria-label="生成方案提示词"]', "重新打开后继续编辑的文字"));
    const cached = localStorage.getItem(aiPlanRecoveryKey("conversation"));
    const saved = planFixture(2); saved.manifest.prompt = "第一次保存的文字";
    await act(async () => finish(saved));
    expect(onChanged).toHaveBeenCalledWith(saved); expect(localStorage.getItem(aiPlanRecoveryKey("conversation"))).toBe(cached);
  });
  it("does not silently carry video person-check evidence over to a replacement file", async () => {
    const plan = planFixture(); plan.manifest.materials[0] = { kind: "file", path: "C:\\fixture\\person.mp4", containsPerson: true, personCheck: { verdict: "person", summary: "已检查全片", inspectionComplete: true } };
    plan.materialLabels = ["@视频1", "@图1"]; plan.authorizationCount = 1; await render(plan);
    act(() => input('[aria-label="素材1路径"]', "C:\\fixture\\replacement.mp4"));
    expect(host.querySelector('[aria-label="素材1人物检查"]')).toBeNull();
    expect(host.textContent).toContain("等待授权");
    await act(async () => button("保存方案").click());
    const saved = vi.mocked(api.saveGenerationPlan!).mock.calls[0][1].materials[0] as any;
    expect(saved.containsPerson).toBeUndefined(); expect(saved.personCheck).toBeUndefined();
  });
  it("keeps unsupported model parameters visible and editable instead of silently replacing them", async () => {
    await render();
    await act(async () => button("SEEDANCE 2.0最多 15 项 · 9 图 / 3 视频 / 3 音频 · 最长 15 秒 · 支持 4K").click());
    const format = host.querySelector<HTMLSelectElement>('.studio-model-options label:last-of-type select')!;
    expect(format.value).toBe("mov"); expect(format.disabled).toBe(false); expect(format.selectedOptions[0].textContent).toContain("当前模型不支持");
    expect(host.textContent).toContain("不会静默改值");
    act(() => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(format, "mp4"); format.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => button("保存方案").click());
    expect(vi.mocked(api.saveGenerationPlan!).mock.calls[0][1].settings).toMatchObject({ modelName: "Seedance 2.0 全能参考", videoFormat: "mp4" });
  });
  it("preserves the plan on native cancellation and never reports a submission", async () => {
    vi.mocked(api.applyGenerationPlan!).mockRejectedValue(new Error("已取消填入，工作台未改变")); await render();
    await act(async () => button("填入工作台").click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("已取消填入"); expect(onApplied).not.toHaveBeenCalled(); expect(button("填入工作台").disabled).toBe(false);
  });
  it("archives prior recovery text and preserves planned generation count when entering the workbench", async () => {
    localStorage.setItem("xinying:studio-draft:v1:project", "旧草稿和最后一次输入");
    await acceptStudioHandoff("project", "backup", 3);
    expect(localStorage.getItem("xinying:studio-before-plan:backup")).toBe("旧草稿和最后一次输入"); expect(localStorage.getItem("xinying:studio-draft:v1:project")).toBeNull(); expect(studioGenerationCount("project")).toBe(3);
    localStorage.setItem("xinying:studio-count:v1:project", "200"); expect(studioGenerationCount("project")).toBe(1);
  });
  it("does not discard the old recovery entry when its archive cannot be saved", async () => {
    localStorage.setItem("xinying:studio-draft:v1:project", "重要草稿");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage full"); });
    await expect(acceptStudioHandoff("project", "backup", 3)).rejects.toThrow("storage full"); expect(localStorage.getItem("xinying:studio-draft:v1:project")).toBe("重要草稿");
  });
  it("only starts a paid submission after an explicit click on a saved plan", async () => {
    const onSubmitted = vi.fn(); api.submitGenerationPlan = vi.fn().mockResolvedValue(submissionFixture());
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onApplied, onSubmitted })));
    expect(api.submitGenerationPlan).not.toHaveBeenCalled(); expect(button("确认生成").disabled).toBe(false);
    act(() => input('[aria-label="生成方案提示词"]', "未保存的修改")); expect(button("确认生成").disabled).toBe(true);
    await act(async () => button("保存方案").click());
    await act(async () => button("确认生成").click());
    expect(api.submitGenerationPlan).toHaveBeenCalledWith("conversation", 2, true); expect(onSubmitted).toHaveBeenCalledOnce();
    expect(api.applyGenerationPlan).not.toHaveBeenCalled();
  });
  it("keeps the plan editable and records no success on native generation cancellation", async () => {
    const onSubmitted = vi.fn(); api.submitGenerationPlan = vi.fn().mockRejectedValue(new Error("已取消生成，未上传或提交"));
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onApplied, onSubmitted })));
    await act(async () => button("确认生成").click());
    expect(onSubmitted).not.toHaveBeenCalled(); expect(button("确认生成").disabled).toBe(false); expect(host.querySelector('[role="alert"]')?.textContent).toContain("已取消生成");
  });
  it("shows durable partial receipts while enabling an explicit new batch", async () => {
    const value = { ...submissionFixture(), status: "attention" as const, stage: "submitting" as const, jobs: [
      { id: "job", status: "running", platformTaskId: "chat:remote-project:official-session:1", engine: "web", routeReason: "官方接口尚不支持自动审核参数，保留网页兼容", error: null }], error: "第二条回执未知" };
    api.generationSubmission = vi.fn().mockResolvedValue(value); api.submitGenerationPlan = vi.fn(); const onSubmissionChanged = vi.fn();
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onApplied, onSubmitted: vi.fn(), onSubmissionChanged, submission: value })));
    expect(button("重新生成").disabled).toBe(false); expect(host.textContent).toContain("1 / 3 条已确认"); expect(host.textContent).toContain("官方接口尚不支持自动审核参数");
    await act(async () => button("核对本地回执（不重提）").click());
    expect(api.generationSubmission).toHaveBeenCalledWith("conversation"); expect(onSubmissionChanged).toHaveBeenCalledWith(value); expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
  it("does not show full success or allow continuation for a stale submitted payload in another session", async () => {
    const value: AiGenerationSubmission = { ...submissionFixture(), status: "submitted", stage: "finished", successBoundary: "heart-generating", continuationCount: 2,
      jobs: [{ id: "wrong-target", status: "completed", platformTaskId: "chat:remote-project:other-session:0", engine: "web", receiptConfirmed: true, routeReason: null, error: null }] };
    const original = structuredClone(value);
    api.continueGenerationSubmission = vi.fn(); api.submitGenerationPlan = vi.fn();
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onApplied, onSubmitted: vi.fn(), submission: value })));
    const status = host.querySelector('[aria-label="心影提交状态"]')!;
    expect(status.textContent).toContain("回执目标不一致"); expect(status.textContent).toContain("0 / 3 条目标一致");
    expect(status.textContent).not.toContain("已达到生成中边界");
    expect([...status.querySelectorAll('[aria-label="生成目标绑定标识"] dd')].map(e => e.textContent)).toEqual(["测试宣传片", "remote-project", "official-session"]);
    expect([...status.querySelectorAll('[aria-label="第 1 条实际回执目标"] dd')].map(e => e.textContent)).toEqual(["remote-project", "other-session"]);
    expect([...status.querySelectorAll("button")].some(e => /继续剩余/.test(e.textContent ?? ""))).toBe(false);
    expect(api.continueGenerationSubmission).not.toHaveBeenCalled(); expect(api.submitGenerationPlan).not.toHaveBeenCalled(); expect(value).toEqual(original);
    expect(button("再生成一批").disabled).toBe(false);
  });
  const acceptedBatch = (): AiGenerationSubmission => ({ ...submissionFixture(), status: "submitted", stage: "finished", successBoundary: "heart-generating",
    jobs: Array.from({ length: 3 }, (_, index) => ({ id: `job-${index}`, status: "running", platformTaskId: `chat:remote-project:official-session:${index}`,
      engine: "official-mcp", receiptConfirmed: true, routeReason: null, error: null })) });
  it("offers an explicit repeat after acceptance, retains the exact plan and blocks rapid double clicks", async () => {
    const plan = planFixture(), previous = acceptedBatch(), onSubmitted = vi.fn();
    let resolve!: (value: { plan: AiGenerationPlan; submission: AiGenerationSubmission }) => void;
    api.repeatGenerationPlan = vi.fn(() => new Promise(done => { resolve = done; })); api.submitGenerationPlan = vi.fn();
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan, busy: false, onChanged, onSubmitted, submission: previous })));
    expect(button("再生成一批").disabled).toBe(false); expect(host.textContent).toContain("无需先保存");
    act(() => { button("再生成一批").click(); button("再生成一批").click(); });
    expect(api.repeatGenerationPlan).toHaveBeenCalledExactlyOnceWith("conversation", 1, "submission", true);
    expect(button("再生成一批").disabled).toBe(true); expect(api.saveGenerationPlan).not.toHaveBeenCalled();
    const nextPlan = { ...plan, revision: 2 }, next = { ...submissionFixture(), id: "second", planRevision: 2, repeatedFromSubmissionId: previous.id };
    await act(async () => { resolve({ plan: nextPlan, submission: next }); });
    expect(onChanged).toHaveBeenCalledWith(nextPlan); expect(onSubmitted).toHaveBeenCalledWith(next);
    expect(host.querySelector<HTMLTextAreaElement>('[aria-label="生成方案提示词"]')?.value).toBe(plan.manifest.prompt);
    expect(api.submitGenerationPlan).not.toHaveBeenCalled();
  });
  it("keeps the same repeat identity on IPC loss and leaves the plan unchanged on cancellation", async () => {
    const previous = acceptedBatch(); api.repeatGenerationPlan = vi.fn().mockRejectedValueOnce(Error("模拟回执丢失")).mockRejectedValueOnce(Error("已取消生成，未上传或提交"));
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onSubmitted: vi.fn(), submission: previous })));
    await act(async () => button("再生成一批").click()); expect(button("再生成一批").disabled).toBe(false);
    await act(async () => button("再生成一批").click());
    expect(api.repeatGenerationPlan).toHaveBeenNthCalledWith(1, "conversation", 1, previous.id, true);
    expect(api.repeatGenerationPlan).toHaveBeenNthCalledWith(2, "conversation", 1, previous.id, true);
    expect(onChanged).not.toHaveBeenCalled(); expect(api.saveGenerationPlan).not.toHaveBeenCalled();
  });
  it.each(["failed-before-queue", "unknown-receipt", "partial", "continuable"])("allows explicit regeneration of %s without requiring old receipt recovery", async condition => {
    const previous: AiGenerationSubmission = { ...submissionFixture(), status: condition === "failed-before-queue" ? "failed" : "attention", error: "旧批次未完成" };
    if (condition === "partial" || condition === "continuable") previous.jobs = acceptedBatch().jobs.slice(0, 1);
    if (condition === "continuable") previous.continuationCount = 2;
    const nextPlan = { ...planFixture(), revision: 2 }, next = { ...submissionFixture(), id: "new-batch", planRevision: 2, repeatedFromSubmissionId: previous.id };
    api.repeatGenerationPlan = vi.fn().mockResolvedValue({ plan: nextPlan, submission: next }); api.submitGenerationPlan = vi.fn();
    api.generationSubmission = vi.fn(); api.continueGenerationSubmission = vi.fn();
    const onSubmitted = vi.fn(), frozen = structuredClone(previous);
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onSubmitted, submission: previous })));
    expect(button("重新生成").disabled).toBe(false);
    await act(async () => button("重新生成").click());
    expect(api.repeatGenerationPlan).toHaveBeenCalledExactlyOnceWith("conversation", 1, previous.id, true);
    expect(onChanged).toHaveBeenCalledWith(nextPlan); expect(onSubmitted).toHaveBeenCalledWith(next);
    expect(api.submitGenerationPlan).not.toHaveBeenCalled(); expect(api.generationSubmission).not.toHaveBeenCalled();
    expect(api.continueGenerationSubmission).not.toHaveBeenCalled(); expect(previous).toEqual(frozen);
  });
  it.each(["dirty", "model", "target", "running"])("does not repeat with %s changes or an actively submitting batch", async condition => {
    const previous = acceptedBatch(); api.repeatGenerationPlan = vi.fn();
    if (condition === "running") previous.status = "running";
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onSubmitted: vi.fn(), submission: previous,
      ...(condition === "target" ? { targetRevision: 123 } : {}),
      ...(condition === "model" ? { generationModels: { imageModel: "Nanobanana 2.1 稳定版", videoModel: "Seedance 2.5 全能参考(海外版)" }, generationModelsRevision: 123 } : {}) })));
    if (condition === "dirty") act(() => input('[aria-label="生成方案提示词"]', "我的新提示词"));
    expect(host.querySelector<HTMLButtonElement>(".ai-plan-actions .primary")!.disabled).toBe(true);
    expect(api.repeatGenerationPlan).not.toHaveBeenCalled();
  });
  it("does not count an unscoped legacy receipt as proof of matching the approved destination", async () => {
    const value: AiGenerationSubmission = { ...submissionFixture(), status: "submitted", stage: "finished", successBoundary: "heart-generating", jobs: [
      { id: "wrong", status: "completed", platformTaskId: "chat:remote-project:other-session:0", engine: "web", receiptConfirmed: true, routeReason: null, error: null },
      { id: "legacy", status: "completed", platformTaskId: "legacy-receipt", engine: "web", receiptConfirmed: true, routeReason: null, error: null },
      { id: "matched", status: "completed", platformTaskId: "chat:remote-project:official-session:2", engine: "web", receiptConfirmed: true, routeReason: null, error: null },
    ] };
    await act(async () => root.render(createElement(AiGenerationPlanPanel, { plan: planFixture(), busy: false, onChanged, onApplied, onSubmitted: vi.fn(), submission: value })));
    const status = host.querySelector('[aria-label="心影提交状态"]')!;
    expect(status.textContent).toContain("1 / 3 条目标一致");
    expect(status.textContent).not.toContain("已达到生成中边界");
  });
});
