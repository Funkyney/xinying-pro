// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdvancedGenerationControls } from "../src/renderer/components/AdvancedGenerationControls";
import type { GenerationCapabilities, GenerationOptions, ProjectMode, XinyingApi } from "../src/shared/contracts";

let host: HTMLDivElement;
let root: Root;
let sync: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  sync = vi.fn();
  window.xinying = { generationCapabilities: sync } as unknown as XinyingApi;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function render(value: GenerationOptions & { modelName?: string; mode?: ProjectMode; networkEnabled?: boolean }, onChange = vi.fn()) {
  act(() => root.render(createElement(AdvancedGenerationControls, { value, onChange })));
  return onChange;
}

function checkbox(label: string): HTMLInputElement {
  const row = [...host.querySelectorAll(".switch-row")].find((element) => element.querySelector("strong")?.textContent === label);
  if (!row) throw new Error(`Missing switch: ${label}`);
  return row.querySelector("input")!;
}

function syncButton(): HTMLButtonElement {
  return [...host.querySelectorAll("button")].find((button) => /同步官网选项|读取中/.test(button.textContent ?? ""))!;
}

describe("official generation controls", () => {
  it.each([true, false])("hides video portrait audit and its consent for native image generation (saved audit=%s)", autoPortraitAudit => {
    const change = render({ modelName: "Seedream 5.5", mode: "image-generation", autoPortraitAudit });
    expect(host.textContent).not.toContain("自动图片人像审核"); expect(host.textContent).not.toContain("合规承诺与授权确认书");
    expect(host.textContent).toContain("无需提前注册视频角色库"); expect(host.textContent).toContain("官方内容审核仍生效");
    expect(change).not.toHaveBeenCalled(); expect(sync).not.toHaveBeenCalled();
  });

  it.each(["autoPortraitAudit", "smartBalance", "draftMode"] as const)("lets the user turn %s on and off without changing unrelated switches", key => {
    const labels = { autoPortraitAudit: "自动图片人像审核", smartBalance: "智能均衡模式", draftMode: "样片模式" };
    const change = render({ modelName: "Seedance 2.5 全能参考", autoPortraitAudit: false, smartBalance: false, draftMode: false });
    act(() => checkbox(labels[key]).click());
    expect(change).toHaveBeenCalledWith(key === "draftMode" ? { draftMode: true, resolution: "480p", videoFormat: "mp4", smartBalance: false } : { [key]: true });
    change.mockClear();
    render({ modelName: "Seedance 2.5 全能参考", autoPortraitAudit: false, smartBalance: false, draftMode: false, [key]: true }, change);
    act(() => checkbox(labels[key]).click());
    expect(change).toHaveBeenCalledWith({ [key]: false });
  });
  it("allows turning an unsupported saved optimizer off but never silently enables it", () => {
    const change = render({ modelName: "Seedance 2.5 全能参考", promptOptimizer: true });
    expect(checkbox("提示词优化").checked).toBe(true); expect(checkbox("提示词优化").disabled).toBe(false);
    act(() => checkbox("提示词优化").click());
    expect(change).toHaveBeenCalledWith({ promptOptimizer: false });
    render({ modelName: "Seedance 2.5 全能参考", promptOptimizer: false }, change);
    expect(checkbox("提示词优化").disabled).toBe(true);
  });
  it("disables unsupported Seedance options without requiring an extra network request", () => {
    render({ modelName: "Seedance 2.0 全能参考" });
    expect(checkbox("自动图片人像审核").checked).toBe(true);
    expect(checkbox("提示词优化").disabled).toBe(true);
    expect(checkbox("样片模式").disabled).toBe(true);
    expect(checkbox("智能均衡模式").disabled).toBe(false);
    expect(sync).not.toHaveBeenCalled();

    render({ modelName: "Seedance 2.5 全能参考" });
    expect(checkbox("样片模式").disabled).toBe(false);
  });

  it("lets live account capability flags override the verified defaults", async () => {
    sync.mockResolvedValue({ models: [{ name: "Seedance 2.5 全能参考", autoPortraitAudit: false,
      promptOptimizer: true, draftMode: false, smartBalance: false, inspiration: false }], inspirations: {} } satisfies GenerationCapabilities);
    const change = render({ modelName: "Seedance 2.5 全能参考" });
    await act(async () => syncButton().click());
    expect(sync).toHaveBeenCalledTimes(1);
    expect(checkbox("提示词优化").disabled).toBe(false);
    expect(checkbox("样片模式").disabled).toBe(true);
    // An unsupported saved option may still be turned off; it is never silently
    // reset, and the submission adapter must independently verify the website.
    expect(checkbox("自动图片人像审核").disabled).toBe(false);
    act(() => checkbox("自动图片人像审核").click());
    expect(change).toHaveBeenCalledWith({ autoPortraitAudit: false });
  });

  it("passes the draft constraints atomically and prevents smart balance in draft mode", () => {
    const change = render({ modelName: "Seedance 2.5 全能参考", smartBalance: true });
    act(() => checkbox("样片模式").click());
    expect(change).toHaveBeenCalledWith({ draftMode: true, resolution: "480p", videoFormat: "mp4", smartBalance: false });
    render({ modelName: "Seedance 2.5 全能参考", draftMode: true, smartBalance: true });
    expect(checkbox("智能均衡模式").disabled).toBe(true);
    expect(checkbox("智能均衡模式").checked).toBe(false);
  });

  it("shows a failed capability query and leaves a retry available", async () => {
    sync.mockRejectedValue(new Error("心影登录已失效"));
    render({ modelName: "Seedance 2.5 全能参考" });
    await act(async () => syncButton().click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("心影登录已失效");
    expect(syncButton().disabled).toBe(false);
  });
  it("does not let a late response from another model/mode disable the current draft", async () => {
    let finish!: (value: GenerationCapabilities) => void;
    sync.mockReturnValue(new Promise<GenerationCapabilities>(resolve => { finish = resolve; }));
    const change = render({ modelName: "Seedance 2.5 全能参考", mode: "reference-to-video" });
    act(() => syncButton().click());
    expect(sync).toHaveBeenCalledWith("reference-to-video");
    render({ modelName: "Seedance 2.5 全能参考", mode: "image-to-video" }, change);
    await act(async () => finish({ source: "official-mcp", models: [], inspirations: {} }));
    expect(checkbox("样片模式").disabled).toBe(false); expect(change).not.toHaveBeenCalled(); expect(syncButton().disabled).toBe(false);
  });
  it("does not reuse optimistic baseline after a successful directory read has no matching model", async () => {
    sync.mockResolvedValue({ source: "official-mcp", models: [], inspirations: {} });
    const change = render({ modelName: "Seedance 2.5 全能参考", autoPortraitAudit: false, smartBalance: false });
    await act(async () => syncButton().click());
    expect(checkbox("样片模式").disabled).toBe(true); expect(checkbox("自动图片人像审核").disabled).toBe(true);
    expect(host.textContent).toContain("未匹配所选模型"); expect(change).not.toHaveBeenCalled();
  });
  it("shows the selected value's actual field mapping without changing saved switches", async () => {
    sync.mockResolvedValue({ source: "official-mcp", models: [{ name: "Seedance 2.5 全能参考", autoPortraitAudit: true,
      promptOptimizer: false, draftMode: true, smartBalance: true, inspiration: false,
      optionTransmission: { networkEnabled: { on: "unconfirmed", off: "declared-default" }, smartBalance: { on: "declared-default", off: "unconfirmed" } },
    }], inspirations: {} } satisfies GenerationCapabilities);
    const value = { modelName: "Seedance 2.5 全能参考", networkEnabled: true, smartBalance: false };
    const change = render(value);
    await act(async () => syncButton().click());
    const status = () => host.querySelector('[aria-label="当前选项的 MCP 传递状态"]')!;
    expect(status().textContent).toContain("联网搜索（开启）：有效请求映射尚未核实");
    expect(status().textContent).toContain("智能均衡（关闭）：有效请求映射尚未核实");
    expect(status().textContent).toContain("不表示官网不支持");
    expect(change).not.toHaveBeenCalled(); expect(checkbox("智能均衡模式").checked).toBe(false);
    render({ ...value, networkEnabled: false, smartBalance: true }, change);
    expect(status().textContent).toContain("联网搜索（关闭）：仅与官方声明默认值一致");
    expect(status().textContent).toContain("智能均衡（开启）：仅与官方声明默认值一致");
    expect(status().querySelector(".danger-text")).toBeNull(); expect(change).not.toHaveBeenCalled();
    render({ ...value, draftMode: true }, change);
    expect(status().textContent).not.toContain("智能均衡（");
  });
  it("labels live-verified transport separately from declared fields, leaving balance off unchanged", async () => {
    sync.mockResolvedValue({ source: "official-mcp", models: [{ name: "Seedance 2.5 全能参考", autoPortraitAudit: true,
      promptOptimizer: false, draftMode: true, smartBalance: true, inspiration: false,
      optionTransmission: { networkEnabled: { on: "verified-field", off: "declared-default" }, smartBalance: { on: "declared-default", off: "unconfirmed" } },
    }], inspirations: {} } satisfies GenerationCapabilities);
    const change = render({ modelName: "Seedance 2.5 全能参考", networkEnabled: true, smartBalance: false });
    await act(async () => syncButton().click());
    const status = host.querySelector('[aria-label="当前选项的 MCP 传递状态"]')!;
    expect(status.textContent).toContain("联网搜索（开启）：MCP 实测映射，提交后核对官方回显");
    expect(status.textContent).toContain("智能均衡（关闭）：有效请求映射尚未核实");
    expect(status.textContent).not.toContain("接口已声明字段");
    expect(change).not.toHaveBeenCalled(); expect(checkbox("智能均衡模式").checked).toBe(false);
  });
});
