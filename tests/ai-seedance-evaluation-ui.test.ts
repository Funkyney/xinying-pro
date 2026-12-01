// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiSeedanceEvaluationSettings } from "../src/renderer/AiSeedanceEvaluationSettings";
import type { AiApi, AiEvent, AiSkill } from "../src/shared/ai-contracts";
import type { XinyingApi } from "../src/shared/contracts";
import type { SeedanceEvaluationPreview, SeedanceEvaluationReport } from "../src/shared/seedance-evaluation";

let root: Root, host: HTMLDivElement, api: AiApi, skill: AiSkill, notify: (event: AiEvent) => void;
const acquire = vi.fn(() => true), release = vi.fn();
const preview = (): SeedanceEvaluationPreview => ({ token: "a".repeat(64), version: "6.6.0", preparedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString(), rubric: "fixture", cases: [
  { id: "standalone_case", prompt: "Image1 prompt", assertions: ["one camera move"], skills: ["seedance-prompt"], sequence: false, critical: false,
    files: [{ path: "SKILL.md", sha256: "b".repeat(64), characters: 13000, includedCharacters: 12000, truncated: true }] },
  { id: "continuation_case", prompt: "Accepted observed endpoint", assertions: ["do not replay"], skills: ["seedance-continuation"], sequence: true, critical: true, files: [] },
] });
const report = (id = "test-run", extra: Partial<SeedanceEvaluationReport> = {}): SeedanceEvaluationReport => ({ id, revision: 1, token: "a".repeat(64), version: "6.6.0", baseUrl: "https://fixture.invalid/v1", model: "gpt-6.1-sol",
  startedAt: "2026-11-29T00:00:00Z", status: "completed", scope: "selection", totalCases: 2, requests: 2, maxRequests: 2, inputTokens: null, outputTokens: null, usageRequests: 0,
  results: [{ id: "standalone_case", sequence: false, critical: false, status: "completed", response: "Image1 candidate", note: "Synthetic judgment" }], aggregate: { passed: false, legacyAverage: 2, sequenceAverage: null }, note: "所选案例评审未通过", ...extra });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  skill = { name: "seedance-20", version: "6.6.0", enabled: true } as AiSkill; acquire.mockReset().mockReturnValue(true); release.mockReset();
  api = { previewSeedanceEvaluation: vi.fn(async () => preview()), seedanceEvaluationStatus: vi.fn(async () => null),
    runSeedanceEvaluation: vi.fn(async input => report(input.requestId)), stopSeedanceEvaluation: vi.fn(async id => report(id, { status: "cancelled" })),
    onEvent: vi.fn(callback => { notify = callback; return vi.fn(); }) } as unknown as AiApi; window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const render = (props = {}) => act(async () => root.render(createElement(AiSeedanceEvaluationSettings, { skill, disabled: false, acquire, release, ...props })));
const toggle = (open = true) => act(async () => { const node = host.querySelector("details")!; node.open = open; node.dispatchEvent(new Event("toggle")); });
const click = (text: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent!.includes(text))!.click());
const select = () => act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
describe("deliberate optional Seedance20 evaluation, not an automatic creative step", () => {
  it("starts collapsed, only loads metadata on request and never preselects or runs cases", async () => {
    await render(); expect(host.querySelector("details")!.open).toBe(false); expect(api.seedanceEvaluationStatus).not.toHaveBeenCalled(); expect(api.previewSeedanceEvaluation).not.toHaveBeenCalled();
    await toggle(); expect(api.seedanceEvaluationStatus).toHaveBeenCalled(); await click("预览评测案例");
    expect(host.querySelectorAll('input:checked')).toHaveLength(0); expect(api.runSeedanceEvaluation).not.toHaveBeenCalled(); expect(host.textContent).toContain("有截断");
    expect(host.textContent).toContain("不证明动态子技能激活"); expect(host.textContent).toContain("4096");
    const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent!.includes("评测所选"))!; expect(button.disabled).toBe(true);
    expect(button.closest(".ai-actions")).not.toBeNull();
  });
  it("passes one explicit selection and a fresh request ID to native approval, showing partial usage honestly", async () => {
    await render(); await toggle(); await click("预览评测案例"); await select(); await click("评测所选");
    expect(api.runSeedanceEvaluation).toHaveBeenCalledExactlyOnceWith({ token: "a".repeat(64), requestId: expect.stringMatching(/^[a-f0-9-]{36}$/), caseIds: ["standalone_case"] }, true);
    expect(host.textContent).toContain("仅选择范围"); expect(host.textContent).toContain("已登记／发起 2/2 次"); expect(host.textContent).toContain("未返回不代表零费用"); expect(host.textContent).toContain("所选范围评分：未通过"); expect(release).toHaveBeenCalledTimes(2);
  });
  it("holds the synchronous gate on repeated clicks and can stop before the first event", async () => {
    let finish!: (value: SeedanceEvaluationReport) => void; vi.mocked(api.runSeedanceEvaluation).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render(); await toggle(); await click("预览评测案例"); await select();
    await act(async () => { const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent!.includes("评测所选"))!; button.click(); button.click(); });
    expect(api.runSeedanceEvaluation).toHaveBeenCalledOnce(); const input = vi.mocked(api.runSeedanceEvaluation).mock.calls[0][0];
    await click("停止评测"); expect(api.stopSeedanceEvaluation).toHaveBeenCalledWith(input.requestId);
    await act(async () => finish(report(input.requestId, { status: "cancelled" }))); expect(release).toHaveBeenCalledTimes(2);
  });
  it("cancels on collapse and ignores the late operation result", async () => {
    let finish!: (value: SeedanceEvaluationReport) => void; vi.mocked(api.runSeedanceEvaluation).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render(); await toggle(); await click("预览评测案例"); await select(); await click("评测所选");
    const input = vi.mocked(api.runSeedanceEvaluation).mock.calls[0][0]; await toggle(false); expect(api.stopSeedanceEvaluation).toHaveBeenCalledWith(input.requestId);
    await act(async () => finish(report(input.requestId, { note: "LATE_NOT_VISIBLE" }))); expect(host.textContent).not.toContain("LATE_NOT_VISIBLE");
  });
  it("does not overwrite a newer report event with a delayed read or stale revision", async () => {
    let finish!: (value: SeedanceEvaluationReport | null) => void; vi.mocked(api.seedanceEvaluationStatus).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render(); await toggle(); act(() => notify({ type: "seedance-evaluation", report: report("new", { revision: 5, note: "LATEST" }) }));
    act(() => notify({ type: "seedance-evaluation", report: report("new", { revision: 2, note: "OLD_EVENT" }) }));
    await act(async () => finish(null)); expect(host.textContent).toContain("LATEST"); expect(host.textContent).not.toContain("OLD_EVENT");
    act(() => notify({ type: "seedance-evaluation", report: null })); expect(host.textContent).not.toContain("LATEST");
  });
  it("rejects a foreign operation receipt instead of showing its result", async () => {
    vi.mocked(api.runSeedanceEvaluation).mockResolvedValueOnce(report("different-run", { note: "FOREIGN" }));
    await render(); await toggle(); await click("预览评测案例"); await select(); await click("评测所选");
    expect(host.textContent).toContain("回执不属于本次选择"); expect(host.textContent).not.toContain("FOREIGN");
  });
  it("honors the parent maintenance lock and skill enable state without reading or starting anything", async () => {
    acquire.mockReturnValue(false); await render(); await toggle(); await click("预览评测案例"); expect(api.previewSeedanceEvaluation).not.toHaveBeenCalled(); expect(release).not.toHaveBeenCalled();
    skill = { ...skill, enabled: false }; await render(); expect(host.querySelector<HTMLButtonElement>("button")!.disabled).toBe(true);
  });
  it("stops its own pending request on unmount without keeping a hidden paid evaluation running", async () => {
    let finish!: (value: SeedanceEvaluationReport) => void; vi.mocked(api.runSeedanceEvaluation).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render(); await toggle(); await click("预览评测案例"); await select(); await click("评测所选");
    const input = vi.mocked(api.runSeedanceEvaluation).mock.calls[0][0]; await act(async () => root.unmount());
    expect(api.stopSeedanceEvaluation).toHaveBeenCalledWith(input.requestId); await act(async () => finish(report(input.requestId, { status: "cancelled" }))); root = createRoot(host);
    expect(release).toHaveBeenCalledTimes(2);
  });
  it("shows a recovered result as interrupted without resuming, selecting or stopping paid work", async () => {
    vi.mocked(api.seedanceEvaluationStatus).mockResolvedValueOnce(report("recovered", { status: "interrupted", aggregate: null,
      results: [{ id: "standalone_case", sequence: false, critical: false, status: "interrupted", response: "部分正文", note: "缺少回执，不自动重发" }], note: "上次评测中断，不会自动续跑" }));
    await render(); await toggle();
    expect(host.textContent).toContain("本地记录跨重启保存"); expect(host.textContent).toContain("上次中断"); expect(host.textContent).toContain("部分正文");
    expect(host.textContent).not.toContain("仅本次启动保存"); expect(host.textContent).not.toContain("所选范围评分");
    expect(host.querySelector('[aria-busy="true"]')).toBeNull();
    expect(api.runSeedanceEvaluation).not.toHaveBeenCalled(); expect(api.previewSeedanceEvaluation).not.toHaveBeenCalled();
    await toggle(false); expect(api.stopSeedanceEvaluation).not.toHaveBeenCalled();
  });
});
