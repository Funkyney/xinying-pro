// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiFullAccessSwitch } from "../src/renderer/AiFullAccessSwitch";
import { aiWorkspacePrompt, hasAiFullAccess } from "../src/shared/ai-access";
import type { AiConversation, AiWorkspaceGrant } from "../src/shared/ai-contracts";

const analysisGrant: AiWorkspaceGrant = { root: "C:\\synthetic\\references", mode: "full-access", cloudAnalysis: true,
  automaticAnalysis: true, platformUpload: false };
const conversation = (workspace: AiWorkspaceGrant | null): AiConversation => ({ id: "reference-chat", title: "Synthetic references",
  projectId: null, engineThreadId: null, workspace, skillName: null, draft: "保留提示词与参考", createdAt: "", updatedAt: "" });
let host: HTMLDivElement, root: Root, setAccess: ReturnType<typeof vi.fn>, changed: ReturnType<typeof vi.fn>, pending: ReturnType<typeof vi.fn>;
const access = () => host.querySelector<HTMLButtonElement>('[role="switch"][aria-label="完全访问"]')!;
const upgrade = () => host.querySelector<HTMLButtonElement>('[aria-label="开启参考自动送审"]');
const render = async (workspace: AiWorkspaceGrant | null, busy = false, disabled = false) => {
  function Fixture() {
    const [value, setValue] = useState(workspace);
    return createElement(AiFullAccessSwitch, { conversation: conversation(value), busy, disabled, compact: true,
      onPending: pending, onChanged: grant => { changed(grant); setValue(grant); } });
  }
  await act(async () => root.render(createElement(Fixture)));
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  setAccess = vi.fn(async (_id, enabled) => enabled ? { ...analysisGrant, platformUpload: true } : null);
  changed = vi.fn(); pending = vi.fn();
  Object.defineProperty(window, "xinying", { configurable: true, value: { ai: { setFullAccess: setAccess } } });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("explicit reference-upload permission without disabling existing analysis", () => {
  it("does not silently upgrade an old analysis-only grant on render", async () => {
    await render(analysisGrant);
    expect(access().getAttribute("aria-checked")).toBe("true");
    expect(upgrade()).not.toBeNull(); expect(host.textContent).toContain("仅素材分析");
    expect(setAccess).not.toHaveBeenCalled(); expect(changed).not.toHaveBeenCalled();
  });
  it("requests a single explicit upgrade and leaves full access enabled", async () => {
    await render(analysisGrant); await act(async () => upgrade()!.click());
    expect(setAccess).toHaveBeenCalledExactlyOnceWith("reference-chat", true);
    expect(changed).toHaveBeenCalledWith({ ...analysisGrant, platformUpload: true });
    expect(access().getAttribute("aria-checked")).toBe("true"); expect(upgrade()).toBeNull();
    expect(host.textContent).toContain("参考自动送审已允许");
  });
  it("preserves old analysis permission when the native upgrade is cancelled", async () => {
    setAccess.mockResolvedValueOnce(analysisGrant); await render(analysisGrant);
    await act(async () => upgrade()!.click());
    expect(access().getAttribute("aria-checked")).toBe("true"); expect(upgrade()).not.toBeNull();
    expect(changed).toHaveBeenCalledWith(analysisGrant);
  });
  it("keeps a failed upgrade explicit instead of showing upload as approved", async () => {
    setAccess.mockRejectedValueOnce(Error("synthetic permission cancellation")); await render(analysisGrant);
    await act(async () => upgrade()!.click());
    expect(changed).not.toHaveBeenCalled(); expect(upgrade()).not.toBeNull();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("synthetic permission cancellation");
  });
  it("serializes double clicks and does not optimistically grant while waiting", async () => {
    let resolve!: (value: AiWorkspaceGrant) => void;
    setAccess.mockImplementationOnce(() => new Promise<AiWorkspaceGrant>(yes => { resolve = yes; }));
    await render(analysisGrant); act(() => { upgrade()!.click(); upgrade()!.click(); });
    expect(setAccess).toHaveBeenCalledOnce(); expect(changed).not.toHaveBeenCalled(); expect(upgrade()!.disabled).toBe(true);
    await act(async () => resolve({ ...analysisGrant, platformUpload: true }));
    expect(upgrade()).toBeNull(); expect(pending.mock.calls.map(call => call[0])).toEqual([true, false]);
  });
  it.each([[true, false], [false, true]])("does not broaden permission during busy=%s disabled=%s", async (busy, disabled) => {
    await render(analysisGrant, busy, disabled); expect(upgrade()!.disabled).toBe(true);
    await act(async () => upgrade()!.click()); expect(setAccess).not.toHaveBeenCalled();
  });
  it("still lets an analysis-only conversation revoke access during a turn", async () => {
    await render(analysisGrant, true); expect(access().disabled).toBe(false);
    await act(async () => access().click());
    expect(setAccess).toHaveBeenCalledExactlyOnceWith("reference-chat", false);
    expect(access().getAttribute("aria-checked")).toBe("false");
  });
  it("hides the upgrade for new or already-approved conversations", async () => {
    await render(null); expect(upgrade()).toBeNull();
    await act(async () => access().click()); expect(upgrade()).toBeNull();
    expect(access().title).toContain("点击生成前"); expect(access().title).toContain("普通聊天分析附件不会因此上传心影");
  });
  it("discards the UI receipt after its component is unmounted", async () => {
    let resolve!: (value: AiWorkspaceGrant) => void;
    setAccess.mockImplementationOnce(() => new Promise<AiWorkspaceGrant>(yes => { resolve = yes; }));
    await render(analysisGrant); act(() => upgrade()!.click()); await act(async () => root.unmount());
    root = createRoot(host); await act(async () => resolve({ ...analysisGrant, platformUpload: true }));
    expect(changed).not.toHaveBeenCalled();
  });
});

describe("the model sees the real upload grant separately from file analysis", () => {
  it("preserves the old full-access predicate and does not claim an old grant can upload", () => {
    expect(hasAiFullAccess(analysisGrant)).toBe(true);
    expect(aiWorkspacePrompt(analysisGrant)).toContain("尚未允许向心影上传生成参考");
    expect(aiWorkspacePrompt(analysisGrant)).toContain("不要要求每条视频重复手动授权");
  });
  it("describes only generation-reference preauthorization, never attachment or paid generation permission", () => {
    const prompt = aiWorkspacePrompt({ ...analysisGrant, platformUpload: true });
    expect(prompt).toContain("本对话已明确允许生成参考自动上传");
    expect(prompt).toContain("普通聊天分析附件、本地浏览或打开历史不会因此上传心影");
    expect(prompt).toContain("自动申请不代表官方审核通过");
    expect(prompt).toContain("付费生成不由此自动批准");
  });
});
