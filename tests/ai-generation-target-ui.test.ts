// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiGenerationTargetPicker } from "../src/renderer/AiGenerationTargetPicker";
import type { AiConversation } from "../src/shared/ai-contracts";

let host: HTMLDivElement, root: Root;
const target = { localProjectId: "local", name: "宣传片", workspaceId: "space", catalogProjectId: "catalog", remoteProjectId: "remote",
  sessionId: "official-session", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote&sessionId=official-session" };
const conversation = { id: "chat", generationTarget: target } as AiConversation;
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
describe("Director uses the application's single target selector", () => {
  it("shows the common target and opens the common picker without a per-chat binding step", () => {
    const onSelect = vi.fn();
    act(() => root.render(createElement(AiGenerationTargetPicker, { conversation, busy: false, onSelect })));
    expect(host.textContent).toContain("与工作台共用生成目标"); expect(host.textContent).toContain("宣传片");
    expect(host.textContent).not.toContain("绑定到此对话"); expect(host.querySelector("select")).toBeNull();
    expect(onSelect).not.toHaveBeenCalled(); act(() => host.querySelector("button")!.click()); expect(onSelect).toHaveBeenCalledTimes(1);
  });
  it("updates the displayed project/session without recreating the chat", () => {
    const onSelect = vi.fn();
    act(() => root.render(createElement(AiGenerationTargetPicker, { conversation, busy: false, onSelect })));
    act(() => root.render(createElement(AiGenerationTargetPicker, { conversation: { ...conversation, generationTarget: { ...target, name: "新项目", sessionId: "new-session" } }, busy: false, onSelect })));
    expect(host.textContent).toContain("新项目"); expect(host.textContent).not.toContain("宣传片"); expect(onSelect).not.toHaveBeenCalled();
  });
  it("blocks selection while a reply or target transition owns the context", () => {
    const onSelect = vi.fn(); act(() => root.render(createElement(AiGenerationTargetPicker, { conversation, busy: true, onSelect })));
    act(() => host.querySelector("button")!.click()); expect(onSelect).not.toHaveBeenCalled();
  });
  it("does not pretend an unbound project already has an MCP session", () => {
    act(() => root.render(createElement(AiGenerationTargetPicker, { conversation: { ...conversation, generationTarget: { ...target, sessionId: "" } }, busy: false, onSelect: vi.fn() })));
    expect(host.textContent).toContain("生成前需选择或新建 MCP 会话");
  });
});
