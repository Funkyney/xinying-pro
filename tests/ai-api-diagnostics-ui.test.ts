// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiApiDiagnosticsSettings } from "../src/renderer/AiApiDiagnosticsSettings";
import type { AiApi, AiEvent } from "../src/shared/ai-contracts";
import { AI_MODEL } from "../src/shared/ai-contracts";
import { AI_API_DIAGNOSTIC_LABELS, type AiApiDiagnosticReport, type AiApiDiagnosticName } from "../src/shared/ai-api-diagnostics";
import type { XinyingApi } from "../src/shared/contracts";
let root: Root, host: HTMLDivElement, api: AiApi, notify: (event: AiEvent) => void;
const report = (extra: Partial<AiApiDiagnosticReport> = {}): AiApiDiagnosticReport => ({ id: "test-run", revision: 1, baseUrl: "https://fixture.invalid/v1", model: AI_MODEL, status: "completed", startedAt: "2026-11-28T00:00:00Z", requests: 5, inputTokens: 100, outputTokens: 25, usageRequests: 4, note: "仅证明本次测试",
  steps: (Object.keys(AI_API_DIAGNOSTIC_LABELS) as AiApiDiagnosticName[]).map(name => ({ name, status: name === "image" ? "failed" : "passed", note: name === "image" ? "图片不吻合" : "已核实" })), ...extra });
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  api = { apiDiagnostics: vi.fn(async () => null), runApiDiagnostics: vi.fn(async () => report()), stopApiDiagnostics: vi.fn(async () => report({ status: "cancelled" })), onEvent: vi.fn(callback => { notify = callback; return vi.fn(); }) } as unknown as AiApi;
  window.xinying = { ai: api } as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const render = (props = {}) => act(async () => root.render(createElement(AiApiDiagnosticsSettings, { configured: true, ...props })));
const expand = () => act(async () => { const node = host.querySelector("details")!; node.open = true; node.dispatchEvent(new Event("toggle")); });
const click = (text: string) => act(async () => [...host.querySelectorAll("button")].find(node => node.textContent!.includes(text))!.click());
describe("low-interruption evidence-bound API diagnostic settings", () => {
  it("starts collapsed and never probes or reads status automatically", async () => {
    await render(); expect(host.querySelector("details")!.open).toBe(false); expect(api.apiDiagnostics).not.toHaveBeenCalled(); expect(api.runApiDiagnostics).not.toHaveBeenCalled();
    await expand(); expect(api.apiDiagnostics).toHaveBeenCalled(); expect(api.runApiDiagnostics).not.toHaveBeenCalled();
  });
  it("asks main process for native approval and shows separate failures, partial usage and limits", async () => {
    await render(); await expand(); await click("逐项验证 API");
    expect(api.runApiDiagnostics).toHaveBeenCalledExactlyOnceWith(true); expect(host.querySelectorAll('[data-status="passed"]')).toHaveLength(4);
    expect(host.querySelector('[data-status="failed"]')!.textContent).toContain("图片不吻合"); expect(host.textContent).toContain("4/5");
    expect(host.textContent).toContain("未返回不代表零费用"); expect(host.textContent).toContain("无法鉴定");
  });
  it("ignores stale result revisions and does not overwrite a live event with an earlier status read", async () => {
    let resolve!: (value: AiApiDiagnosticReport | null) => void; vi.mocked(api.apiDiagnostics).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await render(); await expand(); act(() => notify({ type: "api-diagnostics", report: report({ revision: 5, note: "最新结果" }) }));
    act(() => notify({ type: "api-diagnostics", report: report({ revision: 2, note: "过期结果" }) })); await act(async () => resolve(report({ note: "旧读取" })));
    expect(host.textContent).toContain("最新结果"); expect(host.textContent).not.toContain("过期结果"); expect(host.textContent).not.toContain("旧读取");
  });
  it("locks duplicate clicks synchronously while retaining an available stop action", async () => {
    let done!: (value: AiApiDiagnosticReport) => void; vi.mocked(api.runApiDiagnostics).mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    await render(); await expand(); const button = host.querySelector("button")!;
    act(() => { button.click(); button.click(); }); expect(api.runApiDiagnostics).toHaveBeenCalledOnce();
    act(() => notify({ type: "api-diagnostics", report: report({ status: "running" }) })); await click("停止验证"); expect(api.stopApiDiagnostics).toHaveBeenCalledWith("test-run");
    await act(async () => done(report({ status: "cancelled" })));
  });
  it("stops remaining requests on unmount but never restarts after cancellation or an error", async () => {
    await render(); act(() => notify({ type: "api-diagnostics", report: report({ status: "awaiting-confirmation" }) }));
    await act(async () => root.unmount()); expect(api.stopApiDiagnostics).toHaveBeenCalledExactlyOnceWith("test-run");
    expect(api.runApiDiagnostics).not.toHaveBeenCalled(); root = createRoot(host);
  });
  it("clears old capability results when saved credentials change, and does not enable without configuration", async () => {
    await render({ configured: false }); expect(host.querySelector("button")!.disabled).toBe(true);
    act(() => notify({ type: "api-diagnostics", report: report() })); expect(host.textContent).toContain("图片不吻合");
    act(() => notify({ type: "api-diagnostics", report: null })); expect(host.querySelectorAll("li")).toHaveLength(0); expect(api.runApiDiagnostics).not.toHaveBeenCalled();
  });
});
